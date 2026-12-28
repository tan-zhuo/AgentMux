package app

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/png"
	"strings"
	"testing"
)

func TestRoomStickerPNGValidation(t *testing.T) {
	picture := func(w int) string {
		var b bytes.Buffer
		if err := png.Encode(&b, image.NewNRGBA(image.Rect(0, 0, w, 1))); err != nil {
			t.Fatal(err)
		}
		b.WriteString("sensitive trailing data")
		return base64.StdEncoding.EncodeToString(b.Bytes())
	}
	clean, err := canonicalRoomSticker(picture(320))
	if err != nil {
		t.Fatal(err)
	}
	raw, err := base64.StdEncoding.DecodeString(clean)
	if err != nil || bytes.Contains(raw, []byte("sensitive")) {
		t.Fatal("trailing data", err)
	}
	if _, err := png.Decode(bytes.NewReader(raw)); err != nil {
		t.Fatal(err)
	}
	for _, s := range []string{"", "<svg/>", base64.StdEncoding.EncodeToString([]byte("<svg/>")), picture(321), strings.Repeat("X", 600000)} {
		if _, err := canonicalRoomSticker(s); err == nil {
			t.Fatal("invalid PNG accepted")
		}
	}
}
