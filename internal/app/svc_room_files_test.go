package app

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"image"
	"image/color"
	"image/gif"
	"image/jpeg"
	"image/png"
	"slices"
	"strconv"
	"strings"
	"testing"

	"agentmux/internal/store"
	"agentmux/internal/webserve"
	"github.com/zalando/go-keyring"
)

func testRoomUpload(name string, data []byte) RoomFileInput {
	return RoomFileInput{Name: name, Data: base64.StdEncoding.EncodeToString(data)}
}

func TestRoomFilesHistoryVisibilityAndSearch(t *testing.T) {
	o, d, _, _, _ := newPluginTest(t)
	room := d.Groups[0].ID
	var changes int
	o.core.SetEmitter(func(name string, data any) {
		if name != "rooms:changed" || data != room {
			t.Fatalf("unexpected attachment event %s", name)
		}
		changes++
	})
	files := []RoomFileInput{
		testRoomUpload("界面.html", []byte("<script>hiddencontents</script>")),
		testRoomUpload("design.zip", []byte{0, 255, 1}),
	}
	wire := webserve.NewRegistry(o)
	arg := func(v any) json.RawMessage { raw, _ := json.Marshal(v); return raw }
	out, err := wire.Call("OrchService.RoomPostFiles", []json.RawMessage{arg(room), arg(d.Revision), arg(" "), arg(files)})
	var m store.RoomMessage
	if err != nil || json.Unmarshal(out, &m) != nil || len(m.Attachments) != 2 || m.Text != "" || changes != 1 ||
		m.RunID != "" || m.Assistant != nil || m.Sticker != "" || bytes.Contains(out, []byte(`"data"`)) {
		t.Fatal("unexpected transcript", string(out), err)
	}
	o.core.SetEmitter(nil)
	for i, f := range m.Attachments {
		if !roomUUID(f.ID) || f.Name != files[i].Name || f.Mime != "application/octet-stream" || f.Size == 0 {
			t.Fatal(f)
		}
		out, err := wire.Call("OrchService.RoomFile", []json.RawMessage{arg(room), arg(m.ID), arg(f.ID)})
		var got RoomFileData
		if err != nil || json.Unmarshal(out, &got) != nil || got.Name != f.Name || got.Mime != f.Mime || got.Data != files[i].Data {
			t.Fatal("bad download", err)
		}
	}
	previews, err := o.RoomPreviews()
	if err != nil || len(previews) != 1 || previews[0].Text != files[0].Name || !slices.Equal(previews[0].Attachments, m.Attachments) {
		t.Fatal(previews, err)
	}
	for _, get := range []func() (store.RoomMessage, error){
		func() (store.RoomMessage, error) { return o.RoomMessage(room, m.ID) },
		func() (store.RoomMessage, error) { return o.RoomReact(room, m.ID, "", 0, "👍", true) },
	} {
		if got, err := get(); err != nil || !slices.Equal(got.Attachments, m.Attachments) {
			t.Fatal("lost attachment metadata", got, err)
		}
	}
	results, err := o.GlobalSearch("design.zip", "")
	if err != nil || len(results.Hits) != 1 || results.Hits[0].Kind != "message" || results.Hits[0].RoomID != room ||
		results.Hits[0].ID != strconv.FormatInt(m.ID, 10) || results.Hits[0].ScopeStamp != d.Groups[0].ScopeStamp {
		t.Fatal(results, err)
	}
	if results, err = o.GlobalSearch("hiddencontents", ""); err != nil || len(results.Hits) > 0 {
		t.Fatal("attachment body indexed", results, err)
	}
	later, err := o.RoomPostFiles(room, d.Revision, "review", files)
	if err != nil {
		t.Fatal(err)
	}
	for _, wrong := range []struct {
		room string
		id   int64
	}{{"all", m.ID}, {d.Groups[1].ID, m.ID}, {room, later.ID}, {room, 0}} {
		if _, err := o.RoomFile(wrong.room, wrong.id, m.Attachments[0].ID); err == nil {
			t.Fatal("wrong file scope", wrong)
		}
	}
	group := d.Groups[0]
	d.Groups = d.Groups[1:]
	d, err = o.SaveRoomDirectory(d)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := o.RoomPostFiles(room, d.Revision, "", files); err == nil {
		t.Fatal("posted to deleted room")
	}
	d.Groups = append(d.Groups, group)
	if _, err = o.SaveRoomDirectory(d); err != nil {
		t.Fatal(err)
	}
	if _, err := o.RoomPostFiles(room, d.Revision-1, "", files); !errors.Is(err, store.ErrRoomDirectoryChanged) {
		t.Fatal("stale upload accepted", err)
	}
	if _, err := o.RoomFile(room, m.ID, m.Attachments[0].ID); err == nil {
		t.Fatal("new room inherited attachment")
	}
}

func TestRoomFilesCaptionNeverEntersBossPrompt(t *testing.T) {
	keyring.MockInit()
	t.Setenv("AGENTMUX_DATA_DIR", t.TempDir())
	s := bossTestService(t)
	state := grantBossTest(t, s, "all", true)
	o := NewOrchService(s.core)
	file := testRoomUpload("private data.txt", []byte("private-instructions"))
	if _, err := o.RoomPostFiles("all", 0, "@AI private-caption", []RoomFileInput{file}); err != nil {
		t.Fatal(err)
	}
	if runs, err := o.TeamRuns(); err != nil || len(runs) != 0 {
		t.Fatal("attachment created work", err)
	}
	if d, err := o.RoomDirectory(); err != nil || len(d.Files)+len(d.Knowledge)+len(d.ProjectKnowledge) != 0 {
		t.Fatal("attachment added to knowledge", err)
	}
	called := false
	s.bossTurn = func(_ context.Context, _ pluginBook, _, _, system, input string) (string, error) {
		called = true
		for _, sensitive := range []string{"private-caption", "private-instructions", file.Name, file.Data} {
			if strings.Contains(system+input, sensitive) {
				t.Fatal("attachment or caption disclosed")
			}
		}
		return `{"reply":"收到","hires":[]}`, nil
	}
	if _, err := s.BossSpeak("all", state.Revision, "", "现在的进度如何"); err != nil || !called {
		t.Fatal("ordinary assistant turn failed", err)
	}
}

func TestRoomFilesValidationAndMIME(t *testing.T) {
	o, _, _ := newRoomFixture(t)
	img := image.NewPaletted(image.Rect(0, 0, 3, 3), color.Palette{color.Black, color.White})
	var p, j, g bytes.Buffer
	if err := png.Encode(&p, img); err != nil {
		t.Fatal(err)
	}
	if err := jpeg.Encode(&j, img, nil); err != nil {
		t.Fatal(err)
	}
	if err := gif.EncodeAll(&g, &gif.GIF{Image: []*image.Paletted{img, img}, Delay: []int{1, 1}}); err != nil {
		t.Fatal(err)
	}
	inputs := []RoomFileInput{
		testRoomUpload("a.PNG", p.Bytes()), testRoomUpload("b.jpg", j.Bytes()), testRoomUpload("动画.gif", g.Bytes()),
		{"small.webp", "UklGRh4AAABXRUJQVlA4TBEAAAAvAUAAAAfQheZ1of+BiOh/AAA="},
		testRoomUpload("drawing.svg", []byte("<svg/>")), testRoomUpload("document.txt", []byte("text")),
	}
	m, err := o.RoomPostFiles("all", 0, "  交接  ", inputs)
	if err != nil || m.Text != "交接" || len(m.Attachments) != len(inputs) {
		t.Fatal(m, err)
	}
	for i, mime := range []string{"image/png", "image/jpeg", "image/gif", "image/webp", "application/octet-stream", "application/octet-stream"} {
		if m.Attachments[i].Mime != mime {
			t.Fatal("MIME", i, m.Attachments[i])
		}
	}
	reject := func(caption string, files ...RoomFileInput) {
		t.Helper()
		if _, err := o.RoomPostFiles("all", 0, caption, files); err == nil {
			t.Fatal("accepted invalid attachment batch")
		}
	}
	for _, name := range []string{"", " ", ".", "..", "../file", "./entry", `C:\dir\file`, "a:b", "x\x00.txt", "x\r.txt", "a\u202egnp", "file.", "FOO ", "NUL.md", "com¹.bin", "．．／x", strings.Repeat("名", 81)} {
		reject("", testRoomUpload(name, []byte{1}))
	}
	reject("")
	reject("", append(inputs, inputs[0])...)
	reject(strings.Repeat("a", 4001), inputs[0])
	reject("\x00agentmux.files.1\n{}", inputs[0])
	for _, data := range []string{"", "**", "Zg==\r\n", "Zx==", "data:text/plain;base64,Zg=="} {
		reject("", inputs[0], RoomFileInput{"bad", data})
	}
	reject("", testRoomUpload("fake.png", []byte("<svg/>")))
	reject("", testRoomUpload("wrong.jpeg", p.Bytes()))
	reject("", testRoomUpload("truncated.png", p.Bytes()[:33]))
	reject("", testRoomUpload("truncated.gif", g.Bytes()[:g.Len()-1]))
	bomb := bytes.Clone(g.Bytes())
	copy(bomb[6:], []byte{0xff, 0x2e, 0xff, 0x2e})
	reject("", testRoomUpload("huge.gif", bomb))
	if messages, err := o.RoomMessages("all", 0); err != nil || len(messages) != 1 {
		t.Fatal("invalid messages persisted", len(messages), err)
	}
}

func TestRoomFilesTotalLimit(t *testing.T) {
	o, _, _ := newRoomFixture(t)
	f := testRoomUpload("part.bin", make([]byte, store.MaxRoomFileBytes/2))
	if _, err := o.RoomPostFiles("all", 0, "", []RoomFileInput{f, f, testRoomUpload("extra", []byte("a"))}); !errors.Is(err, store.ErrRoomFilesLimit) {
		t.Fatal("accepted oversized batch", err)
	}
	m, err := o.RoomPostFiles("all", 0, "", []RoomFileInput{f, f})
	if err != nil || len(m.Attachments) != 2 || m.Attachments[0].ID == m.Attachments[1].ID {
		t.Fatal("at-limit batch", err)
	}
}
