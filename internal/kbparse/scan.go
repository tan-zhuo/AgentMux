package kbparse

import (
	"bytes"
	"context"
	"image/png"
	"os"
	"os/exec"
	"strconv"
	"time"

	"github.com/ledongthuc/pdf"
)

const (
	maxScanBytes = 4 << 20
	maxScanPages = 6
	scanEdge     = 1800
)

// Restrict the optional Poppler path to small, image-based scans. Blank
// pages, unsupported font/graphics-only PDFs and mixed text documents
// should not trigger OCR or silently drop a failed page.
func checkScans(r *pdf.Reader, pages int) error {
	if pages > maxScanPages {
		return errLarge
	}
	for i := 1; i <= pages; i++ {
		res := r.Page(i).Resources().Key("XObject")
		keys := res.Keys()
		if len(keys) == 0 {
			return errEmpty
		}
		if len(keys) > 32 {
			return errLarge
		}
		pixels := int64(0)
		for _, k := range keys {
			img := res.Key(k)
			if img.Key("Subtype").Name() != "Image" || !img.Key("F").IsNull() {
				return errEmpty
			}
			w, h := img.Key("Width").Int64(), img.Key("Height").Int64()
			if w <= 0 || h <= 0 || w > 12000 || h > 12000 {
				return errLarge
			}
			pixels += w * h
			if pixels > 16000000 {
				return errLarge
			}
		}
	}
	return nil
}

func (d *document) scanPDF(data []byte, pages int) error {
	if len(data) > maxScanBytes || pages > maxScanPages {
		return errLarge
	}
	if _, err := ocrTool("tesseract"); err != nil {
		return errOCRMissing
	}
	bin, err := ocrTool("pdftoppm")
	if err != nil {
		return errOCRMissing
	}
	ctx, cancel := context.WithTimeout(d.ctx, 30*time.Second)
	defer cancel()
	for page := 1; page <= pages; page++ {
		// No prefix or path arguments. Render exactly one page from stdin
		// to stdout, ignoring annotations and not storing a source copy.
		n := strconv.Itoa(page)
		cmd := exec.CommandContext(ctx, bin, "-singlefile", "-hide-annotations", "-f", n, "-l", n,
			"-scale-to", strconv.Itoa(scanEdge), "-png", "-")
		cmd.Env = []string{"HOME=" + os.DevNull, "XDG_CACHE_HOME=" + os.DevNull}
		raw, err := run(cmd, data, 12<<20)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err != nil {
			return errOCRFailed
		}
		config, err := png.DecodeConfig(bytes.NewReader(raw))
		if err != nil || config.Width > scanEdge || config.Height > scanEdge {
			return errOCRFailed
		}
		img := document{ctx: ctx}
		if err := img.ocr(".png", raw); err != nil {
			return err
		}
		if len(img.sections) != 1 {
			return errEmpty
		}
		if err := d.add("page "+n+" · OCR", img.sections[0].Text); err != nil {
			return err
		}
	}
	return nil
}
