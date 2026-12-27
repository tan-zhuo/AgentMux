package app

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"path"
	"slices"
	"strings"

	"agentmux/internal/agentkit"
	"agentmux/internal/sshx"
	"agentmux/internal/store"
)

// Team turns are separate, non-interactive processes. Only the binary name
// comes from an agent definition. Never inherit its interactive command line.
var teamCommands = map[string]struct{ plan, edit string }{
	"codex":  {"codex exec -s read-only -", "codex exec -s workspace-write -"},
	"claude": {"claude -p --permission-mode plan", "claude -p --permission-mode acceptEdits"},
	// Gemini appends the fixed -p instruction to the input piped on stdin.
	"gemini": {"gemini --approval-mode plan -p 'Respond to the supplied task.'", "gemini --approval-mode auto_edit -p 'Respond to the supplied task.'"},
}

func teamCLI(command string) string {
	id := strings.TrimSpace(command)
	if _, ok := teamCommands[id]; ok {
		return id
	}
	return ""
}

// A child Git command must discover the selected worktree from its cwd.
const teamGitLocationEnv = "GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES"

func teamCommand(ws store.Workspace, cli string, readOnly bool) (string, error) {
	args, ok := teamCommands[cli]
	if !ok {
		return "", errors.New("team agents must use plain codex, claude or gemini")
	}
	dir := strings.TrimRight(ws.RemotePath, "/")
	if !path.IsAbs(dir) || path.Clean(dir) != dir || strings.ContainsAny(dir, "\x00\r\n") {
		return "", errors.New("team agents require an absolute POSIX workspace path")
	}
	var b strings.Builder
	b.WriteString(agentkit.PathPrelude())
	b.WriteString("unset " + teamGitLocationEnv + "\n")
	// The login shell can lack even /usr/bin. Resolve the env launcher
	// before applying workspace overrides (including a private CLI PATH).
	b.WriteString("am_env=/usr/bin/env\n[ -x \"$am_env\" ] || am_env=/bin/env\n[ -x \"$am_env\" ] || am_env=env\n")
	b.WriteString("cd -P " + sshx.ShellQuote(dir) + " || exit 125\nexec \"$am_env\" ")
	// Give the environment to the CLI directly, without evaluating shell
	// assignments or changing the shell's own environment before cd.
	ignored := strings.Fields(teamGitLocationEnv)
	for _, k := range slices.Sorted(maps.Keys(ws.Env)) {
		if slices.Contains(ignored, k) {
			continue
		}
		v := ws.Env[k]
		if !workspaceEnvKey.MatchString(k) || strings.ContainsRune(v, 0) {
			return "", errors.New("invalid workspace environment variable")
		}
		b.WriteString(sshx.ShellQuote(k+"="+v) + " ")
	}
	if readOnly {
		b.WriteString(args.plan)
	} else {
		b.WriteString(args.edit)
	}
	return b.String(), nil
}

func (c *Core) runTeamCLI(ctx context.Context, ws store.Workspace, cli, prompt string, readOnly bool) (string, error) {
	cmd, err := teamCommand(ws, cli, readOnly)
	if err != nil {
		return "", err
	}
	server, err := c.Store.GetServer(ws.ServerID)
	if err != nil {
		return "", errors.New("team agent host is unavailable")
	}
	var res sshx.ExecResult
	switch server.Kind {
	case store.KindLocal:
		res, err = c.Local.ExecInput(ctx, ws.ServerID, cmd, prompt)
	case store.KindSSH:
		res, err = c.Pool.ExecInput(ctx, ws.ServerID, cmd, prompt)
	default:
		return "", errors.New("team agents require a local POSIX or SSH host")
	}
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	if err != nil {
		return "", fmt.Errorf("could not run %s, check the host connection and shell", cli)
	}
	if res.Code != 0 {
		return "", teamCLIError(cli, res)
	}
	answer := strings.TrimSpace(res.Stdout)
	if answer == "" {
		return "", fmt.Errorf("%s returned no answer", cli)
	}
	return answer, nil
}

// CLI diagnostics can include the entire prompt or credentials. Map common
// failures to actionable messages without copying either stream into errors.
func teamCLIError(cli string, res sshx.ExecResult) error {
	output := strings.ToLower(res.Stderr + "\n" + res.Stdout)
	contains := func(messages ...string) bool {
		for _, message := range messages {
			if strings.Contains(output, message) {
				return true
			}
		}
		return false
	}
	switch {
	case res.Code == 125:
		return errors.New("cannot enter the workspace, check the directory and its permissions")
	case res.Code == 127:
		return fmt.Errorf("%s not found, check its installation and PATH on the host", cli)
	case res.Code == 126 || contains("permission denied", "access denied", "operation not permitted"):
		return fmt.Errorf("permission denied, check %s and workspace permissions", cli)
	case contains("not logged in", "login required", "please log in", "please run /login", "authentication", "unauthorized", "api key", "api_key", "401"):
		return fmt.Errorf("check the %s login or API credentials on the host", cli)
	case contains("unknown option", "unexpected argument", "unknown argument", "unrecognized option", "invalid choice"):
		return fmt.Errorf("check that the installed %s version supports the requested non-interactive mode", cli)
	default:
		return fmt.Errorf("%s exited with code %d", cli, res.Code)
	}
}
