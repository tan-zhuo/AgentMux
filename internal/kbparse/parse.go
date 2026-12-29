// Package kbparse extracts visible document text for the knowledge index.
// Inputs are untrusted bytes. No user filename is opened on the host and
// neither external references, scripts nor embedded attachments are executed.
package kbparse

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"path"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/net/html"
	"golang.org/x/text/encoding/simplifiedchinese"
	utf "golang.org/x/text/encoding/unicode"
)

const (
	MaxBytes     = 12 << 20
	MaxTextBytes = 2 << 20
	MaxSections  = 5000
	maxExpanded  = 48 << 20
)

var (
	errInvalid     = errors.New("invalid")
	errLarge       = errors.New("too_large")
	errEncrypted   = errors.New("encrypted")
	errEmpty       = errors.New("no_text")
	errUnsupported = errors.New("unsupported")
)

// Location is a human-readable source anchor, never a path to be opened.
type Section struct {
	Location string
	Text     string
}

type document struct {
	ctx      context.Context
	sections []Section
	size     int
}

func (d *document) add(loc, text string) error {
	if err := d.ctx.Err(); err != nil {
		return err
	}
	text = strings.TrimSpace(text)
	if text == "" {
		return nil
	}
	if len(d.sections) >= MaxSections || len(text) > MaxTextBytes-d.size {
		return errLarge
	}
	if !utf8.ValidString(text) || strings.IndexFunc(text, illegal) >= 0 {
		return errInvalid
	}
	d.size += len(text)
	d.sections = append(d.sections, Section{loc, text})
	return nil
}

func illegal(r rune) bool {
	return unicode.IsControl(r) && r != '\t' && r != '\n' && r != '\r'
}

// Parse returns no partial text on any error. Errors contain only stable
// reason codes or context cancellation, never private document contents.
func Parse(ctx context.Context, filename string, data []byte) (sections []Section, err error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if len(data) > MaxBytes {
		return nil, errLarge
	}
	if len(data) == 0 {
		return nil, errEmpty
	}
	ext := strings.ToLower(path.Ext(filename))
	d := &document{ctx: ctx}
	switch ext {
	case ".docx", ".xlsx", ".pptx", ".odt", ".ods", ".odp":
		err = d.office(ext, data)
	case ".pdf":
		err = d.pdf(data)
	case ".png", ".jpg", ".jpeg":
		err = d.ocr(ext, data)
	case ".txt", ".md", ".markdown", ".rst", ".log", ".csv", ".tsv",
		".json", ".jsonl", ".ndjson", ".yaml", ".yml", ".toml", ".ini",
		".conf", ".sql", ".xml", ".html", ".htm", ".go", ".py", ".java",
		".js", ".jsx", ".ts", ".tsx", ".vue", ".css", ".c", ".h", ".cpp",
		".hpp", ".cs", ".rs", ".rb", ".php", ".sh", ".bash", ".swift",
		".kt", ".kts", ".lua", ".proto":
		err = d.plain(ext, data)
	default:
		return nil, errUnsupported
	}
	if err != nil {
		return nil, err
	}
	if len(d.sections) == 0 {
		return nil, errEmpty
	}
	return d.sections, nil
}

func decode(data []byte) (string, error) {
	// UTF-16 needs a BOM. GB18030 also handles common GBK exports.
	var err error
	switch {
	case bytes.HasPrefix(data, []byte{0xff, 0xfe}) || bytes.HasPrefix(data, []byte{0xfe, 0xff}):
		data, err = utf.UTF16(utf.BigEndian, utf.ExpectBOM).NewDecoder().Bytes(data)
	case bytes.HasPrefix(data, []byte{0xef, 0xbb, 0xbf}):
		data = data[3:]
		if !utf8.Valid(data) {
			return "", errInvalid
		}
	case !utf8.Valid(data):
		data, err = simplifiedchinese.GB18030.NewDecoder().Bytes(data)
	}
	if err != nil || bytes.Contains(data, []byte("\uFFFD")) || bytes.IndexFunc(data, illegal) >= 0 {
		return "", errInvalid
	}
	return strings.ReplaceAll(strings.ReplaceAll(string(data), "\r\n", "\n"), "\r", "\n"), nil
}

func (d *document) plain(ext string, data []byte) error {
	if bytes.HasPrefix(data, []byte("%PDF-")) || bytes.HasPrefix(data, []byte("PK\x03\x04")) {
		return errInvalid
	}
	text, err := decode(data)
	if err != nil {
		return err
	}
	switch ext {
	case ".html", ".htm":
		return d.html(text)
	case ".csv", ".tsv":
		// Preserve exact quotes, separators, empty columns and multiline values.
		// Line numbers, not record numbers, remain valid for quoted newlines.
		line := 1
		for text != "" {
			before := text
			start := line
			for line-start < 50 && text != "" {
				_, text, _ = strings.Cut(text, "\n")
				line++
			}
			if err := d.add(fmt.Sprintf("lines %d–%d", start, line-1), before[:len(before)-len(text)]); err != nil {
				return err
			}
		}
		return nil
	default:
		return d.add("text", text)
	}
}

// The tokenizer never builds a DOM or loads styles, images or linked pages.
func (d *document) html(text string) error {
	t := html.NewTokenizer(strings.NewReader(text))
	t.SetMaxBuf(MaxTextBytes)
	var b strings.Builder
	skip := 0
	for {
		if err := d.ctx.Err(); err != nil {
			return err
		}
		if b.Len() > MaxTextBytes {
			return errLarge
		}
		switch kind := t.Next(); kind {
		case html.ErrorToken:
			if t.Err() == html.ErrBufferExceeded {
				return errLarge
			}
			if t.Err() != io.EOF {
				return errInvalid
			}
			return d.add("text", b.String())
		case html.StartTagToken, html.EndTagToken, html.SelfClosingTagToken:
			name, _ := t.TagName()
			switch string(name) {
			case "script", "style", "noscript", "template", "svg", "iframe":
				if kind == html.StartTagToken {
					skip++
				} else if kind == html.EndTagToken && skip > 0 {
					skip--
				}
			case "p", "div", "br", "tr", "li", "title", "section", "h1", "h2", "h3", "h4", "h5", "h6":
				if skip == 0 {
					b.WriteByte('\n')
				}
			case "td", "th":
				if skip == 0 && kind == html.EndTagToken {
					b.WriteByte('\t')
				}
			}
		case html.TextToken:
			if skip == 0 {
				b.Write(t.Text())
			}
		}
	}
}
