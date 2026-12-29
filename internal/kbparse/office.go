package kbparse

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"fmt"
	"io"
	"path"
	"strconv"
	"strings"
)

// Only named XML parts in this in-memory package are ever read. Limits cover
// both original sizes and actual reads, including repeated references.
type office struct {
	*document
	files map[string]*zip.File
	left  int
}

func (d *document) office(ext string, data []byte) error {
	if bytes.HasPrefix(data, []byte("\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1")) {
		// Encrypted Office Open XML is wrapped in an OLE container.
		return errEncrypted
	}
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return errInvalid
	}
	if len(z.File) > 4096 {
		return errLarge
	}
	p := &office{document: d, files: make(map[string]*zip.File), left: maxExpanded}
	remaining := uint64(maxExpanded)
	for _, f := range z.File {
		if f.Flags&1 != 0 {
			return errEncrypted
		}
		if f.UncompressedSize64 > remaining {
			return errLarge
		}
		remaining -= f.UncompressedSize64
		if f.FileInfo().IsDir() {
			continue
		}
		if path.Clean(f.Name) != f.Name || !f.Mode().IsRegular() || strings.HasPrefix(f.Name, "/") ||
			strings.HasPrefix(f.Name, "../") || strings.Contains(f.Name, "\\") || p.files[f.Name] != nil {
			return errInvalid
		}
		if strings.EqualFold(path.Base(f.Name), "vbaProject.bin") {
			return errUnsupported
		}
		p.files[f.Name] = f
	}
	switch ext {
	case ".docx":
		return p.prose("word/document.xml", "document", "text")
	case ".xlsx":
		return p.workbook()
	case ".pptx":
		return p.slides()
	default:
		return p.openDocument(ext)
	}
}

// A token visitor is used for all XML parts, never a DOM sized by the
// document. External entities and DTDs are not permitted.
func (p *office) scan(name, root string, visit func(xml.Token) error) error {
	f := p.files[name]
	if f == nil {
		return errInvalid
	}
	if f.UncompressedSize64 > 24<<20 || int(f.UncompressedSize64) > p.left {
		return errLarge
	}
	p.left -= int(f.UncompressedSize64)
	r, err := f.Open()
	if err != nil {
		return errInvalid
	}
	defer r.Close()
	x := xml.NewDecoder(io.LimitReader(r, int64(f.UncompressedSize64)+1))
	depth, tokens, started := 0, 0, false
	for {
		if err := p.ctx.Err(); err != nil {
			return err
		}
		t, err := x.Token()
		if err == io.EOF && started && depth == 0 {
			return nil
		}
		if err != nil {
			return errInvalid
		}
		tokens++
		if tokens > 2000000 || depth > 100 {
			return errLarge
		}
		switch e := t.(type) {
		case xml.Directive:
			return errInvalid
		case xml.StartElement:
			if depth == 0 {
				if started || e.Name.Local != root {
					return errInvalid
				}
				started = true
			}
			depth++
		case xml.EndElement:
			depth--
		case xml.CharData:
			if depth == 0 && len(bytes.TrimSpace(e)) != 0 {
				return errInvalid
			}
		}
		if err = visit(t); err != nil {
			return err
		}
	}
}

func attr(e xml.StartElement, name string) string {
	for _, a := range e.Attr {
		if a.Name.Local == name {
			return a.Value
		}
	}
	return ""
}

// Open XML uses relationships for the actual display order. Unreferenced
// worksheets, notes and hidden slides should not show up in the index.
func (p *office) targets(base, part, kind string) (map[string]string, error) {
	m := map[string]string{}
	err := p.scan(base+"/_rels/"+part+".rels", "Relationships", func(t xml.Token) error {
		e, ok := t.(xml.StartElement)
		if !ok || e.Name.Local != "Relationship" || !strings.HasSuffix(attr(e, "Type"), "/"+kind) {
			return nil
		}
		id, target := attr(e, "Id"), attr(e, "Target")
		if attr(e, "TargetMode") == "External" || id == "" || target == "" || m[id] != "" ||
			strings.ContainsAny(target, "\\:") || strings.Contains(target, "..") {
			return errInvalid
		}
		if !strings.HasPrefix(target, "/") {
			target = base + "/" + target
		}
		target = strings.TrimPrefix(target, "/")
		if !strings.HasPrefix(target, base+"/") || !strings.HasSuffix(target, ".xml") || p.files[target] == nil {
			return errInvalid
		}
		m[id] = target
		return nil
	})
	return m, err
}

func (p *office) slides() error {
	targets, err := p.targets("ppt", "presentation.xml", "slide")
	if err != nil {
		return err
	}
	var slides []string
	err = p.scan("ppt/presentation.xml", "presentation", func(t xml.Token) error {
		if e, ok := t.(xml.StartElement); ok && e.Name.Local == "sldId" {
			// sldId has both a numeric id and a namespaced r:id.
			for _, a := range e.Attr {
				if a.Name.Local == "id" && a.Name.Space != "" && targets[a.Value] != "" {
					slides = append(slides, targets[a.Value])
					if len(slides) > MaxSections {
						return errLarge
					}
					return nil
				}
			}
			return errInvalid
		}
		return nil
	})
	if err != nil {
		return err
	}
	for i, name := range slides {
		if err = p.prose(name, "sld", fmt.Sprintf("slide %d", i+1)); err != nil {
			return err
		}
	}
	return nil
}

// Text runs preserve significant spaces and are concatenated within each
// paragraph. Do not extract field instructions, deleted text, or edit notes.
func (p *office) prose(name, root, loc string) error {
	var b bytes.Buffer
	text, hidden, deleted := false, false, 0
	var parents []string
	var runStarts []int
	var hiddenRun int
	err := p.scan(name, root, func(t xml.Token) error {
		if b.Len() > MaxTextBytes {
			return errLarge
		}
		switch e := t.(type) {
		case xml.StartElement:
			parents = append(parents, e.Name.Local)
			if e.Name.Local == "r" {
				runStarts = append(runStarts, b.Len())
			}
			if hiddenRun != 0 {
				return nil
			}
			switch e.Name.Local {
			case "vanish":
				// Only a direct run property is effective. Ignore paragraph
				// defaults and historical properties in rPrChange.
				n := len(parents)
				if root == "document" && n >= 3 && parents[n-2] == "rPr" && parents[n-3] == "r" {
					switch strings.ToLower(attr(e, "val")) {
					case "0", "false", "off":
					default:
						hiddenRun = n - 2
						b.Truncate(runStarts[len(runStarts)-1])
					}
				}
			case "sld":
				hidden = attr(e, "show") == "0" || attr(e, "show") == "false"
			case "del", "moveFrom":
				deleted++
			case "t":
				text = true
			case "tab":
				b.WriteByte('\t')
			case "br", "cr":
				b.WriteByte('\n')
			}
		case xml.CharData:
			if text && !hidden && deleted == 0 && hiddenRun == 0 {
				b.Write(e)
			}
		case xml.EndElement:
			if e.Name.Local == "r" {
				runStarts = runStarts[:len(runStarts)-1]
			}
			parents = parents[:len(parents)-1]
			if hiddenRun != 0 {
				if hiddenRun > len(parents) {
					hiddenRun = 0
				}
				return nil
			}
			switch e.Name.Local {
			case "del", "moveFrom":
				deleted--
			case "t":
				text = false
			case "p", "tr":
				b.WriteByte('\n')
			case "tc":
				b.WriteByte('\t')
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	return p.add(loc, b.String())
}

// Sheet names are labels, never XML filenames or instructions.
func sheetLabel(n int, name string) string {
	label := "sheet " + strconv.Itoa(n)
	name = strings.Join(strings.Fields(name), " ")
	if name != "" && len(name) <= 120 && strings.IndexFunc(name, illegal) == -1 {
		label += " · " + name
	}
	return label
}
