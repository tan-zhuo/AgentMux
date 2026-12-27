package app

import (
	"context"
	"errors"
	"fmt"
	"path"
	"regexp"
	"strings"
	"unicode/utf8"

	"agentmux/internal/posixenv"
	"agentmux/internal/sshx"
	"agentmux/internal/store"
	"github.com/google/uuid"
)

// ExecInput retains the final 128 KiB. Staying strictly below that makes a
// truncated diff indistinguishable from an oversized one: both are refused.
const teamPatchLimit = 96 << 10

var (
	teamObjectID   = regexp.MustCompile(`^([0-9a-f]{40}|[0-9a-f]{64})$`)
	teamUnsafeDiff = regexp.MustCompile(`(?m)^(GIT binary patch$|Binary files |(new file mode|deleted file mode|old mode|new mode|index [0-9a-f.]+) (120000|160000)$)`)
)

// Run on the same POSIX host as the agent. Never let environment overrides
// redirect Git to the server process's own repository, worktree or index.
func (c *Core) teamGit(ctx context.Context, ws store.Workspace, script, input string) (string, error) {
	dir := strings.TrimRight(ws.RemotePath, "/")
	if !path.IsAbs(dir) || path.Clean(dir) != dir || strings.ContainsAny(dir, "\x00\r\n") {
		return "", errors.New("team workspace must be an absolute Git repository root")
	}
	server, err := c.Store.GetServer(ws.ServerID)
	if err != nil {
		return "", errors.New("team workspace host is unavailable")
	}
	cmd := posixenv.PathPrelude + `set -eu
unset ` + teamGitLocationEnv + `
export LC_ALL=C GIT_TERMINAL_PROMPT=0 GIT_NO_REPLACE_OBJECTS=1
dir=` + sshx.ShellQuote(dir) + `
if [ -L "$dir" ]; then exit 100; fi
cd -P "$dir" || exit 100
repo=$(git rev-parse --show-toplevel)
if [ "$repo" != "$(pwd -P)" ]; then exit 100; fi
` + script
	var res sshx.ExecResult
	switch server.Kind {
	case store.KindLocal:
		res, err = c.Local.ExecInput(ctx, ws.ServerID, cmd, input)
	case store.KindSSH:
		res, err = c.Pool.ExecInput(ctx, ws.ServerID, cmd, input)
	default:
		return "", errors.New("team worktrees require a POSIX host")
	}
	if err != nil {
		return "", err
	}
	// Diagnostics from git apply can contain the patch itself.
	switch res.Code {
	case 0:
		return res.Stdout, nil
	case 100:
		return "", errors.New("select the physical Git repository root")
	case 101:
		return "", errors.New("Git HEAD changed since approval")
	case 102:
		return "", errors.New("cannot create a fresh worktree alongside the repository")
	case 103:
		return "", errors.New("expected the original linked team worktree")
	case 127:
		return "", errors.New("Git or a required POSIX utility was not found on the host")
	default:
		return "", fmt.Errorf("team Git command failed (exit %d)", res.Code)
	}
}

func (c *Core) teamGitBase(ctx context.Context, ws store.Workspace) (string, error) {
	return c.teamGitID(ctx, ws, "git rev-parse --verify 'HEAD^{commit}'")
}

func (c *Core) teamGitID(ctx context.Context, ws store.Workspace, command string) (string, error) {
	out, err := c.teamGit(ctx, ws, command, "")
	if err != nil {
		return "", err
	}
	id := strings.TrimSpace(out)
	if !teamObjectID.MatchString(id) {
		return "", errors.New("expected a full Git object ID")
	}
	return id, nil
}

// Git scans sibling metadata under .git/worktrees while adding a tree.
// Concurrent adds can observe an unfinished commondir (Git exits 128).
// Worktrees at different paths can share this directory, so gate only
// the add step per host. Patch application and CLI execution stay parallel.
func (c *teamControl) acquireWorktreeAdd(ctx context.Context, host string) (func(), error) {
	c.mu.Lock()
	if c.worktreeAdds == nil {
		c.worktreeAdds = make(map[string]chan struct{})
	}
	slot := c.worktreeAdds[host]
	if slot == nil {
		slot = make(chan struct{}, 1)
		c.worktreeAdds[host] = slot
	}
	c.mu.Unlock()
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case slot <- struct{}{}:
		return func() { <-slot }, nil
	}
}

// Each destination is reserved exactly once, even if an earlier attempt
// stopped halfway through. A conflict leaves the worktree for inspection.
func (c *Core) teamWorktree(ctx context.Context, ws store.Workspace, base, key string, patches []string) (store.Workspace, error) {
	id, err := uuid.Parse(key)
	if err != nil || id.String() != key || !teamObjectID.MatchString(base) {
		return ws, errors.New("invalid team worktree ID or base commit")
	}
	dest := path.Join(path.Dir(path.Clean(ws.RemotePath)), ".agentmux-team-"+key)
	release, err := c.teams.acquireWorktreeAdd(ctx, ws.ServerID)
	if err != nil {
		return ws, err
	}
	_, err = c.teamGit(ctx, ws, `
if [ "$(git rev-parse --verify 'HEAD^{commit}')" != `+base+` ]; then exit 101; fi
dest=`+sshx.ShellQuote(dest)+`
mkdir -m 700 "$dest" || exit 102
git -c core.hooksPath=/dev/null -c submodule.recurse=false -c worktree.useRelativePaths=false worktree add --detach --quiet -- "$dest" `+base, "")
	release()
	if err != nil {
		return ws, fmt.Errorf("creating an isolated worktree next to the repository: %w", err)
	}
	ws.RemotePath = dest
	for i, patch := range patches {
		if patch == "" {
			continue
		}
		if err := checkTeamPatch(patch); err != nil {
			return ws, fmt.Errorf("dependency patch %d: %w", i+1, err)
		}
		// Keep Git's built-in path protections. --index also makes each
		// dependency part of the baseline for the next step.
		_, err := c.teamGit(ctx, ws, teamLinkedTree+"git -c core.hooksPath=/dev/null -c apply.ignoreWhitespace=no apply --index --whitespace=nowarn -", patch)
		if err != nil {
			return ws, fmt.Errorf("dependency patch %d could not be applied, check for conflicts: %w", i+1, err)
		}
	}
	return ws, nil
}

const teamLinkedTree = `case "$repo" in */.agentmux-team-*) ;; *) exit 103;; esac
if [ ! -f .git ] || [ -L .git ]; then exit 103; fi
meta=$(git rev-parse --absolute-git-dir)
if [ "$(cat "$meta/gitdir")" != "$repo/.git" ]; then exit 103; fi
`

// Remember the exact tree after applying dependencies, before the agent
// touches the index. This also works if the agent stages or commits its work.
func (c *Core) teamIndex(ctx context.Context, ws store.Workspace) (string, error) {
	return c.teamGitID(ctx, ws, teamLinkedTree+"git write-tree")
}

func (c *Core) teamPatch(ctx context.Context, ws store.Workspace, tree string) (string, error) {
	if !teamObjectID.MatchString(tree) {
		return "", errors.New("invalid team baseline")
	}
	// An intent-to-add on a disposable index lets Git include new files with
	// normal ignore rules without staging anything in the agent's checkout.
	out, err := c.teamGit(ctx, ws, teamLinkedTree+`
tmp=$(mktemp -d /tmp/agentmux-team.XXXXXXXX)
trap 'rm -f "$tmp/index" "$tmp/index.lock"; rmdir "$tmp"' 0
export GIT_INDEX_FILE="$tmp/index"
git -c core.hooksPath=/dev/null read-tree `+tree+`
git -c core.hooksPath=/dev/null add --intent-to-add --all -- .
git diff --binary --full-index --no-color --no-renames --no-ext-diff --no-textconv --src-prefix=a/ --dst-prefix=b/ --submodule=short `+tree+` --`, "")
	if err != nil {
		return "", err
	}
	if err := checkTeamPatch(out); err != nil {
		return "", err
	}
	return out, nil
}

func checkTeamPatch(patch string) error {
	if len(patch) > teamPatchLimit {
		return errors.New("team patch exceeds 96 KiB")
	}
	if patch != "" && (!strings.HasPrefix(patch, "diff --git ") || !strings.HasSuffix(patch, "\n") ||
		!utf8.ValidString(patch) || strings.ContainsRune(patch, 0) || teamUnsafeDiff.MatchString(patch)) {
		return errors.New("team transfer requires a UTF-8 Git diff of regular text files")
	}
	return nil
}
