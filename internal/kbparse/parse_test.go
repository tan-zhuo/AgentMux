package kbparse

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	"image/png"
	"os"
	"runtime"
	"strings"
	"testing"

	"golang.org/x/text/encoding/simplifiedchinese"
	utf "golang.org/x/text/encoding/unicode"
)

// The app normally handles this branch before starting any services.
func TestMain(m *testing.M) {
	if len(os.Args) == 2 && os.Args[1] == "--kb-pdf-reader" {
		PDFWorker()
		return
	}
	os.Exit(m.Run())
}

func read(t *testing.T, filename string, data []byte) []Section {
	t.Helper()
	parts, err := Parse(t.Context(), filename, data)
	if err != nil || len(parts) == 0 {
		t.Fatalf("%s: %+v %v", filename, parts, err)
	}
	return parts
}

func reject(t *testing.T, filename string, data []byte, want error) {
	t.Helper()
	parts, err := Parse(t.Context(), filename, data)
	if len(parts) != 0 || !errors.Is(err, want) {
		t.Fatalf("%s: %d sections, got %v, expected %v", filename, len(parts), err, want)
	}
}

func TestText(t *testing.T) {
	const source = "订单：单位为分\n1990"
	gb, _ := simplifiedchinese.GB18030.NewEncoder().Bytes([]byte(source))
	utf16, _ := utf.UTF16(utf.LittleEndian, utf.UseBOM).NewEncoder().Bytes([]byte(source))
	for _, b := range [][]byte{[]byte(source), []byte("\ufeff" + source), gb, utf16} {
		if got := read(t, "a.MD", b)[0].Text; got != source {
			t.Fatal(got)
		}
	}
	h := "<title>接口</title><script>alert('do not copy')</script><style>X {}</style><p>Unit &amp; code <b>1990</b></p>"
	if s := read(t, "x.html", []byte(h))[0].Text; !strings.Contains(s, "Unit & code 1990") || strings.Contains(s, "alert") || strings.Contains(s, "X {}") {
		t.Fatal(s)
	}
	csv := read(t, "orders.csv", []byte(strings.Repeat("a,,\"b,c\"\n", 51)))
	if len(csv) != 2 || csv[1].Location != "lines 51–51" || csv[1].Text != "a,,\"b,c\"" {
		t.Fatal(csv)
	}
	for _, ext := range []string{"yaml", "json", "ts", "sql", "tsv", "py", "toml", "xml", "go", "proto", "txt"} {
		if s := read(t, "a."+ext, []byte(source))[0].Text; s != source {
			t.Fatal(ext, s)
		}
	}
	reject(t, "a.exe", []byte("not supported"), errUnsupported)
	reject(t, "a.txt", []byte("a\x00b"), errInvalid)
	reject(t, "a.txt", []byte("%PDF-1.5"), errInvalid)
	reject(t, "a.txt", []byte(" \r\n"), errEmpty)
	reject(t, "a.txt", bytes.Repeat([]byte("a"), MaxTextBytes+1), errLarge)
	reject(t, "a.txt", make([]byte, MaxBytes+1), errLarge)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := Parse(ctx, "x.txt", []byte(source)); err != context.Canceled {
		t.Error(err)
	}
}

func archive(t *testing.T, files ...string) []byte {
	t.Helper()
	var b bytes.Buffer
	w := zip.NewWriter(&b)
	for i := 0; i < len(files); i += 2 {
		part, err := w.Create(files[i])
		if err != nil {
			t.Fatal(err)
		}
		if _, err = part.Write([]byte(files[i+1])); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestOffice(t *testing.T) {
	doc := `<w:document xmlns:w="test"><w:body><w:p><w:r><w:t>Pay</w:t></w:r><w:r><w:t>ment</w:t></w:r></w:p><w:del><w:t>removed</w:t></w:del><w:tbl><w:tr><w:tc><w:p><w:t>1990</w:t></w:p></w:tc></w:tr></w:tbl></w:body></w:document>`
	d := read(t, "order.docx", archive(t, "word/document.xml", doc, "word/comments.xml", "private"))
	if d[0].Text != "Payment\n1990" {
		t.Fatal(d)
	}
	slides := archive(t,
		"ppt/presentation.xml", `<presentation xmlns:r="rel"><sldId id="12" r:id="s2"/><sldId id="11" r:id="s1"/></presentation>`,
		"ppt/_rels/presentation.xml.rels", `<Relationships><Relationship Id="s1" Target="slides/slide1.xml" Type="test/slide"/><Relationship Id="s2" Target="slides/slide2.xml" Type="test/slide"/></Relationships>`,
		"ppt/slides/slide1.xml", `<sld><t>second</t></sld>`,
		"ppt/slides/slide2.xml", `<sld><t>first</t></sld>`,
		"ppt/slides/slide3.xml", `<sld><t>deleted</t></sld>`,
	)
	s := read(t, "t.pptx", slides)
	if len(s) != 2 || s[0] != (Section{"slide 1", "first"}) || s[1].Text != "second" {
		t.Fatal(s)
	}
	sheet := archive(t,
		"xl/workbook.xml", `<workbook xmlns:r="test"><sheets><sheet name="订单" r:id="s"/><sheet name="secret" state="hidden" r:id="z"/></sheets></workbook>`,
		"xl/_rels/workbook.xml.rels", `<Relationships><Relationship Type="test/worksheet" Id="s" Target="/xl/worksheets/sheet1.xml"/><Relationship Type="test/worksheet" Id="z" Target="worksheets/sheet2.xml"/></Relationships>`,
		"xl/sharedStrings.xml", `<sst><si><r><t>整</t></r><r><t>数分</t></r></si></sst>`,
		"xl/worksheets/sheet1.xml", `<worksheet><sheetData><row r="20"><c r="A20" t="s"><v>0</v></c><c r="C20"><f>private formula</f><v>1990</v></c><c r="D20" t="inlineStr"><is><t>金额</t></is></c></row><row r="21" hidden="true"><c><v>private</v></c></row></sheetData></worksheet>`,
		"xl/worksheets/sheet2.xml", `<worksheet><row><c><v>private</v></c></row></worksheet>`)
	w := read(t, "book.XLSX", sheet)
	if len(w) != 1 || w[0].Text != "A20=整数分\tC20=1990\tD20=金额" || !strings.Contains(w[0].Location, "订单") {
		t.Fatal(w)
	}
	for ext, wrapper := range map[string]string{".odt": "text", ".ods": "spreadsheet", ".odp": "presentation"} {
		content := fmt.Sprintf(`<document-content><body><%[1]s><p>code <span>1990</span></p><annotation><p>private</p></annotation></%[1]s></body></document-content>`, wrapper)
		if r := read(t, "a"+ext, archive(t, "content.xml", content)); r[0].Text != "code 1990" {
			t.Fatal(ext, r)
		}
	}
}

func TestRejectUnsafePackages(t *testing.T) {
	reject(t, "old.doc", []byte("unsupported"), errUnsupported)
	reject(t, "doc.docx", []byte("not an archive"), errInvalid)
	reject(t, "doc.docx", []byte("\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"), errEncrypted)
	for _, doc := range []string{"<document><t>partial</t>", "<a/>", "<document/><document/>", `<!DOCTYPE a SYSTEM "file:///not-read"><document/>`} {
		reject(t, "doc.docx", archive(t, "word/document.xml", doc), errInvalid)
	}
	reject(t, "a.docx", archive(t, "word/document.xml", "<document/>", "word/vbaProject.bin", "macro"), errUnsupported)
	reject(t, "a.docx", archive(t, "word/document.xml", "<document/>", "../private", "sample"), errInvalid)
	reject(t, "a.docx", archive(t, "word/document.xml", "<document/>", "word/document.xml", "duplicate"), errInvalid)
	reject(t, "a.docx", archive(t, "word/document.xml", strings.Repeat(" ", (24<<20)+1)), errLarge)
	reject(t, "a.ods", archive(t, "META-INF/manifest.xml", "<manifest><encryption-data/></manifest>"), errEncrypted)
	reject(t, "t.pptx", archive(t, "ppt/_rels/presentation.xml.rels", `<Relationships><Relationship Id="s" TargetMode="External" Target="http://example.invalid/data" Type="test/slide"/></Relationships>`), errInvalid)
}

func simplePDF(content, cmap string) []byte {
	objs := []string{
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
		"<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 5 0 R >> >> /MediaBox [0 0 600 900] /Contents 4 0 R >>",
		fmt.Sprintf("<< /Length %d >>\nstream\n%s\nendstream", len(content), content),
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
	}
	if cmap != "" {
		objs[4] = "<< /Type /Font /Subtype /Type3 /Encoding << /Type /Encoding /Differences [0 /g0] >> /ToUnicode 6 0 R >>"
		objs = append(objs, fmt.Sprintf("<< /Length %d >>\nstream\n%s\nendstream", len(cmap), cmap))
	}
	return buildPDF(objs)
}

func buildPDF(objs []string) []byte {
	var out bytes.Buffer
	out.WriteString("%PDF-1.4\n")
	var xref strings.Builder
	for i, obj := range objs {
		fmt.Fprintf(&xref, "%010d 00000 n \n", out.Len())
		fmt.Fprintf(&out, "%d 0 obj\n%s\nendobj\n", i+1, obj)
	}
	fmt.Fprintf(&out, "xref\n0 %d\n0000000000 65535 f \n%strailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", len(objs)+1, xref.String(), len(objs)+1, out.Len())
	return out.Bytes()
}

func TestPDF(t *testing.T) {
	result := read(t, "a.pdf", simplePDF("BT /F1 12 Tf 40 700 Td (Order 1990) Tj ET", ""))
	if len(result) != 1 || result[0] != (Section{"page 1", "Order 1990"}) {
		t.Fatal(result)
	}
	reject(t, "a.pdf", simplePDF("q Q", ""), errEmpty)
	reject(t, "a.pdf", []byte("%PDF-1.7\nmalformed"), errInvalid)
}

func TestChinesePDF(t *testing.T) {
	// Chromium uses single-byte Type 3 glyphs in some print-to-PDF
	// documents. /ActualText overrides the radical shown by the glyph.
	const mapping = "2 beginbfchar <B5> <8BA2> <CA> <5355> endbfchar 1 beginbfrange <11> <1A> <0030> endbfrange"
	const body = "BT /F1 24 Tf <B5CA> Tj /Span << /ActualText <FEFF91D1> >> BDC <AD> Tj EMC [<12> -3 <1A1A11>] TJ ET"
	if r := read(t, "chinese.pdf", simplePDF(body, mapping)); r[0].Text != "订单金1990" {
		t.Fatal(r)
	}
}

func TestNoOCR(t *testing.T) {
	t.Setenv("PATH", t.TempDir())
	var b bytes.Buffer
	if err := png.Encode(&b, image.NewGray(image.Rect(0, 0, 64, 64))); err != nil {
		t.Fatal(err)
	}
	reject(t, "a.jpg", b.Bytes(), errInvalid)
	reject(t, "a.png", []byte("file:/etc/passwd"), errInvalid)
	if runtime.GOOS != "darwin" {
		reject(t, "a.png", b.Bytes(), errOCRMissing)
	}
}
