package kbparse

import (
	"encoding/hex"
	"io"
	"regexp"
	"strings"

	"github.com/ledongthuc/pdf"
	"golang.org/x/text/encoding/unicode"
)

// Chromium prints some CJK pages with several one-byte Type 3 fonts.
// Their glyph names (e.g. /g0) have no textual meaning. The PDF library
// prefers those names over ToUnicode, so read the explicit mapping first.
var (
	cmapBlock = regexp.MustCompile(`(?s)beginbf(char|range)\b(.*?)endbf(?:char|range)\b`)
	cmapEntry = regexp.MustCompile(`<([0-9A-Fa-f]{2})>\s*(?:<([0-9A-Fa-f]{2})>\s*)?<([0-9A-Fa-f]{4,32})>`)
)

func type3Map(stream pdf.Value) (map[byte]string, error) {
	r := stream.Reader()
	defer r.Close()
	b, err := io.ReadAll(io.LimitReader(r, (1<<20)+1))
	if err != nil {
		return nil, errInvalid
	}
	if len(b) > 1<<20 {
		return nil, errLarge
	}
	m := map[byte]string{}
	decoder := unicode.UTF16(unicode.BigEndian, unicode.IgnoreBOM).NewDecoder()
	for _, block := range cmapBlock.FindAllSubmatch(b, 257) {
		for _, entry := range cmapEntry.FindAllSubmatch(block[2], 257) {
			if (len(entry[2]) == 0) != (string(block[1]) == "char") {
				continue
			}
			src, _ := hex.DecodeString(string(entry[1]))
			dst, err := hex.DecodeString(string(entry[3]))
			if err != nil || len(dst)%2 != 0 {
				continue
			}
			end := int(src[0])
			if len(entry[2]) > 0 {
				hi, _ := hex.DecodeString(string(entry[2]))
				end = int(hi[0])
			}
			for n := int(src[0]); n <= end; n++ {
				if value, err := decoder.Bytes(dst); err == nil {
					m[byte(n)] = string(value)
				}
				last := len(dst) - 1
				if dst[last] == 255 {
					break
				}
				dst[last]++
			}
		}
	}
	return m, nil
}

// Honor marked-content ActualText for ligatures and CJK radicals. Only
// interpret text operators. No image, form, URL or action is followed.
func type3Page(page pdf.Page, mappings map[string]map[byte]string) (string, error) {
	fonts := map[string]pdf.TextEncoding{}
	for _, name := range page.Fonts() {
		font := page.Font(name)
		fonts[name] = font.Encoder()
	}
	var b strings.Builder
	var font string
	replaced := 0
	show := func(v pdf.Value) {
		if replaced != 0 {
			return
		}
		raw := v.RawString()
		if m := mappings[font]; len(m) > 0 {
			for i := 0; i < len(raw); i++ {
				if u, ok := m[raw[i]]; ok {
					b.WriteString(u)
				} else {
					b.WriteRune('�')
				}
			}
		} else if enc := fonts[font]; enc != nil {
			b.WriteString(enc.Decode(raw))
		} else {
			b.WriteString(v.Text())
		}
	}
	pdf.Interpret(page.V.Key("Contents"), func(st *pdf.Stack, op string) {
		if b.Len() > MaxTextBytes {
			panic(errLarge)
		}
		arg := st.Pop()
		switch op {
		case "BT", "T*":
			b.WriteByte('\n')
		case "Td", "TD":
			if arg.Float64() != 0 {
				b.WriteByte('\n')
			}
		case "Tf":
			font = st.Pop().Name()
		case "BMC", "BDC":
			if replaced > 0 {
				replaced++
			} else if text := arg.Key("ActualText"); text.Kind() == pdf.String {
				b.WriteString(text.Text())
				replaced = 1
			}
		case "EMC":
			if replaced > 0 {
				replaced--
			}
		case "Tj", "'", "\"":
			show(arg)
		case "TJ":
			for i := 0; i < arg.Len(); i++ {
				if v := arg.Index(i); v.Kind() == pdf.String {
					show(v)
				}
			}
		}
		for st.Len() > 0 {
			st.Pop()
		}
	})
	return b.String(), nil
}
