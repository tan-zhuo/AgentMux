package kbparse

import (
	"strings"
	"testing"
)

func TestHiddenColumns(t *testing.T) {
	book := func(sheet string) []byte {
		return archive(t,
			"xl/workbook.xml", `<workbook xmlns:r="rel"><sheets><sheet name="Order" r:id="s1"/></sheets></workbook>`,
			"xl/_rels/workbook.xml.rels", `<Relationships><Relationship Id="s1" Target="worksheets/sheet1.xml" Type="test/worksheet"/></Relationships>`,
			"xl/sharedStrings.xml", `<sst><si><t>private</t></si></sst>`,
			"xl/worksheets/sheet1.xml", "<worksheet>"+sheet+"</worksheet>")
	}
	const cols = `<cols>
		<col min="2" max="2" hidden="1"/>
		<col min="4" max="5" hidden="true"/>
		<col min="5" max="6" hidden="1"/>
		<col min="7" max="7" hidden="0"/>
		<col min="27" max="27" hidden="1"/>
		<col min="16384" max="16384" hidden="1"/>
	</cols>`
	const rows = `<sheetData>
	<row r="1"><c r="A1"><v>order</v></c><c r="B1" t="s"><v>0</v></c><c r="C1"><v>1990</v></c>
		<c t="inlineStr"><is><t>private</t></is></c><c><v>private</v></c><c r="F1"><v>private</v></c>
		<c r="G1"><v>valid</v></c><c r="Z1"><v>USD</v></c><c><v>private</v></c>
		<c r="AB1"><v>tax</v></c><c r="XFD1"><v>private</v></c></row>
	<row><c><v>new</v></c><c><v>private</v></c></row>
	<row hidden="true"><c r="A3"><v>private</v></c></row>
	</sheetData>`
	text := read(t, "prices.xlsx", book(cols+rows))[0].Text
	if got := strings.Join(strings.Fields(text), " "); got != "A1=order C1=1990 G1=valid Z1=USD AB1=tax new" {
		t.Fatal(got)
	}
	// Bad coordinates and out-of-order visibility declarations fail closed.
	reject(t, "bad.xlsx", book(rows+cols), errInvalid)
	reject(t, "bad.xlsx", book(`<cols><col min="0" max="1" hidden="1"/></cols>`+rows), errInvalid)
	reject(t, "bad.xlsx", book(`<cols><col min="1" max="99999999" hidden="1"/></cols>`+rows), errInvalid)
	reject(t, "hidden.xlsx", book(cols+`<sheetData><row><c r="B1"><v>private</v></c></row></sheetData>`), errEmpty)
}

func TestWordHiddenRun(t *testing.T) {
	const doc = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p>
		<w:pPr><w:rPr><w:vanish/></w:rPr></w:pPr>
		<w:r><w:t>Order </w:t></w:r>
		<w:r><w:rPr><w:vanish/></w:rPr><w:t>private</w:t><w:br/><w:t>detail</w:t></w:r>
		<w:r><w:rPr><w:vanish w:val="1"/></w:rPr><w:t>private</w:t></w:r>
		<w:r><w:rPr><w:vanish w:val="true"/></w:rPr><w:tab/><w:t>private</w:t></w:r>
		<w:r><w:rPr><w:vanish w:val="off"/></w:rPr><w:t>1</w:t></w:r>
		<w:r><w:rPr><w:vanish w:val="0"/></w:rPr><w:t>9</w:t></w:r>
		<w:r><w:rPr><w:vanish w:val="false"/></w:rPr><w:t>9</w:t></w:r>
		<w:r><w:rPr><w:rPrChange><w:rPr><w:vanish/></w:rPr></w:rPrChange></w:rPr><w:t>0</w:t></w:r>
		<w:r><w:t>private</w:t><w:rPr><w:vanish/></w:rPr></w:r>
		<w:r><w:t> retained</w:t></w:r>
	</w:p></w:body></w:document>`
	res := read(t, "order.docx", archive(t, "word/document.xml", doc))
	if res[0].Text != "Order 1990 retained" {
		t.Fatal(res)
	}
}
