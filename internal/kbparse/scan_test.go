package kbparse

import (
	"bytes"
	"fmt"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func scanFixture(n int) []byte {
	const content = "q 30 0 0 30 0 0 cm /Im1 Do Q"
	objects := []string{
		"<< /Type /Catalog /Pages 2 0 R >>",
		"",
		"<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1 >>\nstream\nx\nendstream",
		fmt.Sprintf("<< /Length %d >>\nstream\n%s\nendstream", len(content), content),
	}
	var kids strings.Builder
	for i := 0; i < n; i++ {
		fmt.Fprintf(&kids, " %d 0 R", i+5)
		objects = append(objects, "<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im1 3 0 R >> >> /MediaBox [0 0 30 30] /Contents 4 0 R >>")
	}
	objects[1] = fmt.Sprintf("<< /Type /Pages /Count %d /Kids [%s] >>", n, kids.String())
	return buildPDF(objects)
}

func TestScanLimits(t *testing.T) {
	reject(t, "large.pdf", scanFixture(maxScanPages+1), errLarge)
	d := document{ctx: t.Context()}
	if err := d.scanPDF(make([]byte, maxScanBytes+1), 1); err != errLarge {
		t.Fatal(err)
	}
}

// Exercise the complete multipage path without assuming either dependency
// exists on a user's machine. The renderer only accepts the bounded stdin
// mode and fails on the second page in the final scenario.
func TestScanOCR(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("uses POSIX tool stubs")
	}
	dir := t.TempDir()
	t.Setenv("PATH", dir)
	t.Setenv("AGENTMUX_TOKEN", "sentinel")
	write := func(name string, data []byte) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), data, 0700); err != nil {
			t.Fatal(err)
		}
	}
	var img bytes.Buffer
	if err := png.Encode(&img, image.NewGray(image.Rect(0, 0, 32, 32))); err != nil {
		t.Fatal(err)
	}
	write("pdftoppm.png", img.Bytes())
	write("pdftoppm", []byte(`#!/bin/sh
[ -z "$AGENTMUX_TOKEN" ] || exit 60
[ "$*" = "-singlefile -hide-annotations -f $4 -l $4 -scale-to 1800 -png -" ] || exit 62
/bin/cat >/dev/null
if [ "$4" = "2" ] && [ -e "$0.fail" ]; then exit 63; fi
/bin/cat "$0.png"
`))
	write("tesseract", []byte(`#!/bin/sh
[ -z "$AGENTMUX_TOKEN" ] || exit 60
if [ "$*" = "--list-langs" ]; then echo eng; exit 0; fi
[ "$*" = "stdin stdout -l eng" ] || exit 62
/bin/cat >/dev/null
echo "Order number 1990"
`))
	data := scanFixture(2)
	parts := read(t, "order.pdf", data)
	if len(parts) != 2 || parts[0].Location != "page 1 · OCR" || parts[1] != (Section{"page 2 · OCR", "Order number 1990"}) {
		t.Fatal(parts)
	}
	write("pdftoppm.fail", nil)
	reject(t, "order.pdf", data, errOCRFailed)
}
