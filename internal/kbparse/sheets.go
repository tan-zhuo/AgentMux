package kbparse

import (
	"encoding/xml"
	"fmt"
	"strconv"
	"strings"
)

func (p *office) workbook() error {
	files, err := p.targets("xl", "workbook.xml", "worksheet")
	if err != nil {
		return err
	}
	var sheets []xml.StartElement
	if err := p.scan("xl/workbook.xml", "workbook", func(t xml.Token) error {
		if e, ok := t.(xml.StartElement); ok && e.Name.Local == "sheet" {
			if len(sheets) >= MaxSections {
				return errLarge
			}
			sheets = append(sheets, e.Copy())
		}
		return nil
	}); err != nil {
		return err
	}
	var stringsTable []string
	if p.files["xl/sharedStrings.xml"] != nil {
		var b strings.Builder
		inText := false
		err = p.scan("xl/sharedStrings.xml", "sst", func(t xml.Token) error {
			switch e := t.(type) {
			case xml.StartElement:
				inText = e.Name.Local == "t"
			case xml.CharData:
				if inText {
					b.Write(e)
				}
			case xml.EndElement:
				inText = false
				if e.Name.Local == "si" {
					if len(stringsTable) >= 250000 || b.Len() > MaxTextBytes {
						return errLarge
					}
					stringsTable = append(stringsTable, b.String())
					b.Reset()
				}
			}
			return nil
		})
		if err != nil {
			return err
		}
	}
	for i, s := range sheets {
		file := files[attr(s, "id")]
		if file == "" || attr(s, "state") == "hidden" || attr(s, "state") == "veryHidden" {
			// A workbook can also contain standalone charts.
			continue
		}
		if err := p.worksheet(file, sheetLabel(i+1, attr(s, "name")), stringsTable); err != nil {
			return err
		}
	}
	return nil
}

// XLSX columns are one-based, ending at XFD. Accumulate range endpoints
// before sheetData so even overlapping full-width hidden ranges cost O(1)
// per declaration. Reject late visibility rules rather than leak prior cells.
const lastColumn = 16384

func (p *office) worksheet(file, label string, table []string) error {
	var rows, cell strings.Builder
	var kind, col string
	var number, start, count, column int
	var hiddenRow, hiddenCell, inText bool
	var hiddenColumns []int
	flush := func() error {
		loc := fmt.Sprintf("%s · rows %d–%d", label, start, number)
		err := p.add(loc, rows.String())
		rows.Reset()
		count = 0
		return err
	}
	err := p.scan(file, "worksheet", func(t xml.Token) error {
		if rows.Len()+cell.Len() > MaxTextBytes {
			return errLarge
		}
		switch e := t.(type) {
		case xml.StartElement:
			switch e.Name.Local {
			case "col":
				if attr(e, "hidden") != "1" && attr(e, "hidden") != "true" {
					break
				}
				first, err1 := strconv.Atoi(attr(e, "min"))
				last, err2 := strconv.Atoi(attr(e, "max"))
				if number != 0 || err1 != nil || err2 != nil || first < 1 || first > last || last > lastColumn {
					return errInvalid
				}
				if hiddenColumns == nil {
					hiddenColumns = make([]int, lastColumn+2)
				}
				hiddenColumns[first]++
				hiddenColumns[last+1]--
			case "row":
				if number == 0 && hiddenColumns != nil {
					for i := 1; i <= lastColumn; i++ {
						hiddenColumns[i] += hiddenColumns[i-1]
					}
				}
				column = 0
				number++
				if r, err := strconv.Atoi(attr(e, "r")); err == nil && r > 0 && r <= 1048576 {
					number = r
				}
				hiddenRow = attr(e, "hidden") == "1" || attr(e, "hidden") == "true"
				if count == 0 {
					start = number
				}
				count++
			case "c":
				kind = attr(e, "t")
				address := attr(e, "r")
				col = strings.TrimRight(address, "0123456789")
				// Omitted cell references advance from the preceding column,
				// including cells hidden or skipped earlier in this row.
				if address == "" {
					column++
				} else {
					if col == "" || len(col) > 3 || strings.Trim(col, "ABCDEFGHIJKLMNOPQRSTUVWXYZ") != "" {
						return errInvalid
					}
					column = 0
					for _, c := range col {
						column = column*26 + int(c-'A') + 1
					}
				}
				if number == 0 || column > lastColumn {
					return errInvalid
				}
				hiddenCell = hiddenRow || hiddenColumns != nil && hiddenColumns[column] > 0
				cell.Reset()
			case "v", "t":
				// Only stored values. Formula tags and references are not evaluated.
				inText = true
			}
		case xml.CharData:
			if inText && !hiddenCell {
				cell.Write(e)
			}
		case xml.EndElement:
			switch e.Name.Local {
			case "v", "t":
				inText = false
			case "c":
				s := cell.String()
				if hiddenCell || s == "" {
					return nil
				}
				if kind == "s" {
					i, err := strconv.Atoi(s)
					if err != nil || i < 0 || i >= len(table) {
						return errInvalid
					}
					s = table[i]
				} else if kind == "b" {
					if s == "1" {
						s = "TRUE"
					} else if s == "0" {
						s = "FALSE"
					}
				}
				if col != "" {
					rows.WriteString(col + strconv.Itoa(number) + "=")
				}
				rows.WriteString(s)
				rows.WriteByte('\t')
				cell.Reset()
			case "row":
				rows.WriteByte('\n')
				if count == 50 {
					return flush()
				}
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	return flush()
}

func (p *office) openDocument(ext string) error {
	if p.files["META-INF/manifest.xml"] != nil {
		if err := p.scan("META-INF/manifest.xml", "manifest", func(t xml.Token) error {
			if e, ok := t.(xml.StartElement); ok && e.Name.Local == "encryption-data" {
				return errEncrypted
			}
			return nil
		}); err != nil {
			return err
		}
	}
	want := map[string]string{".ods": "spreadsheet", ".odp": "presentation", ".odt": "text"}[ext]
	var b strings.Builder
	var inBody, inContent, matched bool
	var paragraphs, skipped, n int
	loc := "text"
	err := p.scan("content.xml", "document-content", func(t xml.Token) error {
		if b.Len() > MaxTextBytes {
			return errLarge
		}
		switch e := t.(type) {
		case xml.StartElement:
			name := e.Name.Local
			if skipped > 0 || name == "annotation" || name == "tracked-changes" || name == "notes" || name == "scripts" {
				skipped++
				return nil
			}
			if name == "body" {
				inBody = true
			}
			if inBody && name == want {
				inContent, matched = true, true
			}
			if !inContent {
				return nil
			}
			switch name {
			case "p", "h":
				paragraphs++
			case "tab":
				b.WriteByte('\t')
			case "s":
				b.WriteByte(' ')
			case "line-break":
				b.WriteByte('\n')
			case "table":
				if ext == ".ods" {
					n++
					loc = sheetLabel(n, attr(e, "name"))
				}
			case "page":
				if ext == ".odp" {
					n++
					loc = fmt.Sprintf("slide %d", n)
				}
			}
		case xml.CharData:
			if inContent && skipped == 0 && paragraphs > 0 {
				b.Write(e)
			}
		case xml.EndElement:
			if skipped > 0 {
				skipped--
				return nil
			}
			name := e.Name.Local
			if name == "body" {
				inBody = false
			}
			if name == want {
				inContent = false
			}
			if !inContent {
				return nil
			}
			if name == "p" || name == "h" {
				paragraphs--
				b.WriteByte('\n')
			}
			if ext == ".ods" && name == "table" || ext == ".odp" && name == "page" {
				err := p.add(loc, b.String())
				b.Reset()
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	if !matched {
		return errInvalid
	}
	return p.add(loc, b.String())
}
