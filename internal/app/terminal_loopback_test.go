//go:build linux && agentmux_loopback

package app

import (
	"encoding/base64"
	"fmt"
	"io"
	"testing"
	"time"

	"agentmux/internal/sshx"
	"agentmux/internal/store"
	"github.com/zalando/go-keyring"
	"golang.org/x/crypto/ssh"
)

// Decode RFC 4254 wire values independently of the client's (height, width)
// function signatures. Only simulate a PTY; never execute received input.
func serveLoopbackPTY(ch ssh.Channel, requests <-chan *ssh.Request) {
	var pty struct {
		Term                                string
		Cols, Rows, PixelWidth, PixelHeight uint32
		Modes                               string
	}
	req := <-requests
	if req == nil || req.Type != "pty-req" || ssh.Unmarshal(req.Payload, &pty) != nil {
		return
	}
	req.Reply(true, nil)
	req = <-requests
	if req == nil || req.Type != "shell" {
		return
	}
	req.Reply(true, nil)
	fmt.Fprintf(ch, "\x1b[32m就绪 %s %dx%d\x1b[0m\r\n", pty.Term, pty.Cols, pty.Rows)
	go io.Copy(ch, ch)
	for req := range requests {
		var size struct{ Cols, Rows, PixelWidth, PixelHeight uint32 }
		if req.Type != "window-change" || ssh.Unmarshal(req.Payload, &size) != nil {
			return
		}
		fmt.Fprintf(ch, "窗口 %dx%d\r\n", size.Cols, size.Rows)
	}
}

func TestTerminalServiceSSHResize(t *testing.T) {
	t.Setenv("AGENTMUX_DATA_DIR", t.TempDir())
	keyring.MockInit()
	db, err := store.Open()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	core := &Core{Store: db}
	core.Pool = sshx.NewPool(core, 0, nil)
	t.Cleanup(core.Pool.Stop)
	events := make(chan sshx.TermData, 16)
	core.Shells = sshx.NewShellManager(core.Pool, func(_ string, payload any) {
		if e, ok := payload.(sshx.TermData); ok {
			events <- e
		}
	})
	server := loopbackEndpoint(t, core, "terminal", serveLoopbackPTY)
	t.Cleanup(core.Shells.CloseAll)
	term := NewTerminalService(core)
	sh, err := term.OpenShell(server.ID, 117, 31)
	if err != nil {
		t.Fatal(err)
	}
	// Output is chunked arbitrarily, including within a multi-byte glyph.
	var got, want string
	expect := func(text string) {
		t.Helper()
		want += text
		timeout := time.After(5 * time.Second)
		for len(got) < len(want) {
			select {
			case event := <-events:
				data, err := base64.StdEncoding.DecodeString(event.Base64)
				if event.ID != sh.ID || err != nil {
					t.Fatalf("unexpected terminal event %q: %v", event.ID, err)
				}
				got += string(data)
			case <-timeout:
				t.Fatalf("waiting for %q, received %q", want, got)
			}
		}
		if got != want {
			t.Fatalf("output %q, want %q", got, want)
		}
	}
	expect("\x1b[32m就绪 xterm-256color 117x31\x1b[0m\r\n")
	for _, size := range [][2]int{{61, 19}, {143, 42}} {
		cols, rows := size[0], size[1]
		if err := term.Resize(sh.ID, cols, rows); err != nil {
			t.Fatal(err)
		}
		expect(fmt.Sprintf("窗口 %dx%d\r\n", cols, rows))
		live := term.List()
		if len(live) != 1 || !live[0].Alive || live[0].ID != sh.ID || live[0].Cols != cols || live[0].Rows != rows {
			t.Fatalf("unexpected shell after resize: %+v", live)
		}
	}
	const input = "echo 连接正常\r"
	if err := term.WriteSeq(sh.ID, "fixture", 1, base64.StdEncoding.EncodeToString([]byte(input))); err != nil {
		t.Fatal(err)
	}
	expect(input)
	if replay, err := term.Scrollback(sh.ID); err != nil || replay != base64.StdEncoding.EncodeToString([]byte(want)) {
		t.Fatalf("scrollback disagrees with live output: %v", err)
	}
}
