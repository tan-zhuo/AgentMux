package kbparse

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"time"

	"github.com/ledongthuc/pdf"
)

// PDF interpretation is isolated from the coordinator. Even a parser
// panic or an unexpectedly expensive font map must not take down a room.
func (d *document) pdf(data []byte) error {
	if !bytes.HasPrefix(data, []byte("%PDF-")) {
		return errInvalid
	}
	exe, err := os.Executable()
	if err != nil {
		return errInvalid
	}
	ctx, cancel := context.WithTimeout(d.ctx, 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, exe, "--kb-pdf-reader")
	cmd.Env = []string{"GOMEMLIMIT=96MiB", "GOMAXPROCS=2"}
	out, err := run(cmd, data, 8<<20)
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if err != nil {
		if cmd.ProcessState != nil && cmd.ProcessState.ExitCode() == 64 {
			return errLarge
		}
		return errInvalid
	}
	var result pdfResult
	if json.Unmarshal(out, &result) != nil {
		return errInvalid
	}
	switch result.Code {
	case "encrypted":
		return errEncrypted
	case "no_text":
		return errEmpty
	case "too_large":
		return errLarge
	case "":
		if len(result.Sections) == 0 && result.ScanPages > 0 {
			return d.scanPDF(data, result.ScanPages)
		}
		for _, section := range result.Sections {
			if err := d.add(section.Location, section.Text); err != nil {
				return err
			}
		}
		return nil
	default:
		return errInvalid
	}
}

type pdfResult struct {
	Code      string
	ScanPages int
	Sections  []Section
}

// PDFWorker is the dedicated --kb-pdf-reader mode of the same executable.
// It accepts bytes on stdin only, without needing any UI, account or DB.
func PDFWorker() {
	// GOMEMLIMIT is a soft GC target. Stop this dedicated process if a
	// pathological input is keeping a much larger heap live.
	stop := make(chan struct{})
	defer close(stop)
	go func() {
		tick := time.NewTicker(50 * time.Millisecond)
		defer tick.Stop()
		for {
			select {
			case <-stop:
				return
			case <-tick.C:
				var stats runtime.MemStats
				runtime.ReadMemStats(&stats)
				if stats.HeapAlloc > 192<<20 {
					os.Exit(64)
				}
			}
		}
	}()
	data, err := io.ReadAll(io.LimitReader(os.Stdin, MaxBytes+1))
	if err != nil || len(data) > MaxBytes {
		return
	}
	d := &document{ctx: context.Background()}
	result := pdfResult{}
	if err := d.readPDF(data, &result); err != nil {
		result.Code = err.Error()
	} else {
		result.Sections = d.sections
	}
	enc := json.NewEncoder(os.Stdout)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(result)
}

func (d *document) readPDF(data []byte, result *pdfResult) (err error) {
	// Low-level stream and object access can panic on malformed files.
	defer func() {
		if problem := recover(); problem == errLarge {
			err = errLarge
		} else if problem != nil {
			err = errInvalid
		}
	}()
	r, err := pdf.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		if errors.Is(err, pdf.ErrInvalidPassword) || strings.Contains(err.Error(), "encryption") {
			return errEncrypted
		}
		return errInvalid
	}
	if !r.Trailer().Key("Encrypt").IsNull() {
		return errEncrypted
	}
	pages := r.NumPage()
	if pages < 1 {
		return errInvalid
	}
	if pages > 1000 {
		return errLarge
	}
	// Count expanded page streams and font maps before the text decoder
	// consumes them. Skip images, embedded files and annotation actions.
	remaining := int64(maxExpanded)
	check := func(stream pdf.Value) error {
		if stream.IsNull() {
			return nil
		}
		if stream.Kind() != pdf.Stream {
			return errInvalid
		}
		r := stream.Reader()
		defer r.Close()
		n, err := io.Copy(io.Discard, io.LimitReader(r, remaining+1))
		if err != nil {
			return errInvalid
		}
		remaining -= n
		if remaining < 0 {
			return errLarge
		}
		return nil
	}
	for i := 1; i <= pages; i++ {
		p := r.Page(i)
		if p.V.IsNull() {
			return errInvalid
		}
		s := p.V.Key("Contents")
		if s.Kind() == pdf.Array {
			for j := 0; j < s.Len(); j++ {
				if err := check(s.Index(j)); err != nil {
					return err
				}
			}
		} else if err := check(s); err != nil {
			return err
		}
		maps := map[string]map[byte]string{}
		for _, name := range p.Fonts() {
			font := p.Font(name).V
			cmap := font.Key("ToUnicode")
			if err := check(cmap); err != nil {
				return err
			}
			if font.Key("Subtype").Name() == "Type3" && cmap.Kind() == pdf.Stream {
				if maps[name], err = type3Map(cmap); err != nil {
					return err
				}
			}
		}
		var text string
		if len(maps) > 0 && !s.IsNull() {
			text, err = type3Page(p, maps)
		} else {
			text, err = p.GetPlainText(nil)
		}
		if err != nil {
			return errInvalid
		}
		// Embedded ToUnicode maps sometimes decode text-movement commands
		// as a control glyph. Treat these as separators, not binary file data.
		text = strings.Map(func(r rune) rune {
			if illegal(r) {
				return '\n'
			}
			return r
		}, text)
		if err := d.add(fmt.Sprintf("page %d", i), text); err != nil {
			return err
		}
	}
	if len(d.sections) == 0 {
		if err := checkScans(r, pages); err != nil {
			return err
		}
		result.ScanPages = pages
	}
	return nil
}
