package posixenv

import (
	"errors"
	"strings"
	"testing"
)

func TestParseTmux(t *testing.T) {
	const header = "login banner\r\n\r\n" + tmuxMarker + "/opt/homebrew/bin/tmux\r\n"
	got := ParseTmux(header+"tmux 3.8a\r\n", "", 0, nil)
	if !got.Available || got.Path != "/opt/homebrew/bin/tmux" || got.Version != "tmux 3.8a" {
		t.Fatalf("version probe: %+v", got)
	}
	for _, tt := range []struct {
		stdout, stderr string
		code           int
		err            error
		reason, detail string
	}{
		{"tmux 3.8a\n", "interrupted login", 1, nil, "probe_failed", "interrupted login"},
		{"", "", -1, errors.New("SSH disconnected"), "probe_failed", "SSH disconnected"},
		{"\n" + tmuxMarker + "\n", "", 127, nil, "missing", "host PATH"},
		{header + "tmux 3.8a\n", "permission denied", 126, nil, "not_executable", "permission denied"},
		{header + "invalid version\n", "", 0, nil, "not_executable", "check execute permissions"},
	} {
		got := ParseTmux(tt.stdout, tt.stderr, tt.code, tt.err)
		if got.Available || got.Version != "" || got.Reason != tt.reason || !strings.Contains(got.Error, tt.detail) {
			t.Errorf("expected %q (%s), got %+v", tt.reason, tt.detail, got)
		}
	}
}
