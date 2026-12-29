// Package cloudlogin talks only to the installed, native Codex and Claude
// executables. The CLIs own sign-in, browser callbacks and credential storage.
package cloudlogin

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

var (
	errMissing  = errors.New("install the native provider CLI and restart AgentMux")
	errProvider = errors.New("unsupported cloud login provider")
	errHome     = errors.New("the local user's home directory is unavailable")
	errLogin    = errors.New("browser login did not complete, sign in using the official CLI and refresh")
)

// executable uses absolute directories only. A desktop launched from Finder
// does not generally get Homebrew or the user's npm and native install paths.
func executable(home, provider string) (string, string, error) {
	if provider != "codex" && provider != "claude" {
		return "", "", errProvider
	}
	dirs := filepath.SplitList(os.Getenv("PATH"))
	for _, sub := range []string{".local/bin", "bin", ".claude/local", ".npm-global/bin", ".volta/bin", ".bun/bin"} {
		dirs = append(dirs, filepath.Join(home, sub))
	}
	if runtime.GOOS != "windows" {
		dirs = append(dirs, "/opt/homebrew/bin", "/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin")
		for _, sub := range []string{".nvm/versions/node/*/bin", ".local/share/fnm/node-versions/*/installation/bin"} {
			paths, _ := filepath.Glob(filepath.Join(home, sub))
			dirs = append(dirs, paths...)
		}
	} else {
		// Never run .cmd/.bat through a shell with an agent prompt.
		provider += ".exe"
	}
	var paths []string
	var bin string
	for _, d := range dirs {
		if !filepath.IsAbs(d) || strings.ContainsRune(d, os.PathListSeparator) {
			continue
		}
		paths = append(paths, d)
		if bin == "" {
			if path, err := exec.LookPath(filepath.Join(d, provider)); err == nil {
				bin = path
			}
		}
	}
	if bin == "" {
		return "", "", errMissing
	}
	return bin, strings.Join(paths, string(os.PathListSeparator)), nil
}

// Preserve the desktop session and system settings required by the official
// browser login and OS credential store. Do not inherit provider API keys,
// injected access tokens, endpoints, browser commands, hooks or workspace env.
func commandEnvironment(path string) []string {
	env := []string{"PATH=" + path}
	for _, name := range []string{
		"HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "SHELL", "TMPDIR", "TMP", "TEMP",
		"DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR", "XDG_CURRENT_DESKTOP",
		"SystemRoot", "WINDIR", "USERPROFILE", "USERNAME", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "HOMEDRIVE", "HOMEPATH",
		"HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy", "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS",
	} {
		if v := os.Getenv(name); v != "" {
			env = append(env, name+"="+v)
		}
	}
	for _, name := range []string{"CODEX_HOME", "CLAUDE_CONFIG_DIR", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"} {
		if v := os.Getenv(name); filepath.IsAbs(v) {
			env = append(env, name+"="+v)
		}
	}
	return env
}

// Command builds a command for the desktop user's installed CLI. Pass only
// fixed options, never a user-selected executable or a shell command string.
// Its working directory is independent of the current project.
func Command(ctx context.Context, provider string, args ...string) (*exec.Cmd, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	home, err := os.UserHomeDir()
	if err != nil || !filepath.IsAbs(home) {
		return nil, errHome
	}
	bin, path, err := executable(home, provider)
	if err != nil {
		return nil, err
	}
	cmd := exec.CommandContext(ctx, bin, args...)
	cmd.Dir = home
	cmd.Env = commandEnvironment(path)
	cmd.WaitDelay = time.Second
	configure(cmd)
	return cmd, nil
}

// Login lets the official CLI open the system browser. Never extract the URL,
// the callback, or the device code. Success still requires a fresh Inspect.
func Login(ctx context.Context, provider string) error {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	args := []string{"login"}
	if provider == "claude" {
		args = []string{"auth", "login"}
	}
	cmd, err := Command(ctx, provider, args...)
	if err != nil {
		return err
	}
	// No stdin, stdout or stderr: login links and diagnostics can be sensitive.
	err = cmd.Run()
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if err != nil {
		return errLogin
	}
	return nil
}
