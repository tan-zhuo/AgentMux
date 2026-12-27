package posixenv

import (
	"fmt"
	"strings"
)

// TmuxInfo distinguishes a file on disk from a working tmux client. Opening
// the socket and listing sessions are separate operations and can still fail.
type TmuxInfo struct {
	Available bool   `json:"available"`
	Path      string `json:"path"`
	Version   string `json:"version"`
	Reason    string `json:"reason"`
	Error     string `json:"error"`
}

const tmuxMarker = "agentmux:tmux:"

// TmuxCheck must be the last command after PathPrelude. A toolkit scan runs
// its other probes first in the same shell. Mark the path so a login banner
// cannot be mistaken for a successful version check.
const TmuxCheck = `
if p=$(command -v tmux 2>/dev/null); then
  printf '\n` + tmuxMarker + `%s\n' "$p"
  command tmux -V
else
  # Some shells skip non-executable files in command -v.
  dirs="${PATH-}:"
  while [ -n "$dirs" ]; do
    dir=${dirs%%:*}
    dirs=${dirs#*:}
    if [ -f "${dir:-.}/tmux" ]; then
      printf '\n` + tmuxMarker + `%s\n' "${dir:-.}/tmux"
      exit 126
    fi
  done
  printf '\n` + tmuxMarker + `\n'
  exit 127
fi
`

const TmuxProbe = PathPrelude + TmuxCheck

func ParseTmux(stdout, stderr string, code int, err error) TmuxInfo {
	if err != nil {
		return TmuxInfo{Reason: "probe_failed", Error: err.Error()}
	}
	_, rest, ok := strings.Cut(stdout, "\n"+tmuxMarker)
	if !ok {
		return TmuxInfo{Reason: "probe_failed", Error: fmt.Sprintf("tmux probe failed (exit %d): %s", code, strings.TrimSpace(stderr))}
	}
	path, version, _ := strings.Cut(rest, "\n")
	path = strings.TrimSuffix(path, "\r")
	if path == "" {
		return TmuxInfo{Reason: "missing", Error: "tmux not found on the host PATH or in common install directories. Install tmux in the toolkit or add it to the host's non-interactive PATH, then retry."}
	}
	version = strings.TrimSpace(version)
	if code != 0 || !strings.HasPrefix(version, "tmux ") {
		detail := strings.TrimSpace(stderr)
		if detail == "" {
			detail = "check execute permissions and the tmux installation"
		}
		return TmuxInfo{Path: path, Reason: "not_executable", Error: fmt.Sprintf("%s -V failed (exit %d): %s", path, code, detail)}
	}
	return TmuxInfo{Available: true, Path: path, Version: version}
}
