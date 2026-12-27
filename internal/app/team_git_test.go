//go:build !windows

package app

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"agentmux/internal/localx"
	"agentmux/internal/store"
	"github.com/google/uuid"
)

func teamTestGit(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", append([]string{
		"-c", "user.name=Test", "-c", "user.email=test@example.invalid",
		"-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null",
	}, args...)...)
	cmd.Dir = dir
	// A test running in a Git hook may inherit the invoking repo's index.
	for _, kv := range os.Environ() {
		if !strings.HasPrefix(kv, "GIT_") {
			cmd.Env = append(cmd.Env, kv)
		}
	}
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v: %s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

func teamTestFile(t *testing.T, ws store.Workspace, name, contents string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(ws.RemotePath, name), []byte(contents), 0600); err != nil {
		t.Fatal(err)
	}
}

func newTeamTestGit(t *testing.T) (*Core, store.Workspace, string) {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("Git unavailable")
	}
	service, _, server := newLaunchTest(t)
	c := service.core
	c.Local = localx.NewRunner()
	ws := store.Workspace{ServerID: server, RemotePath: filepath.Join(t.TempDir(), "a 'quoted' repo")}
	if err := os.Mkdir(ws.RemotePath, 0700); err != nil {
		t.Fatal(err)
	}
	teamTestGit(t, ws.RemotePath, "init", "-q")
	teamTestFile(t, ws, ".gitignore", "*.ignored\n")
	teamTestFile(t, ws, "tracked", "original\n")
	teamTestFile(t, ws, "delete-me", "gone soon\n")
	teamTestGit(t, ws.RemotePath, "add", ".")
	teamTestGit(t, ws.RemotePath, "commit", "-qm", "fixture")
	base, err := c.teamGitBase(t.Context(), ws)
	if err != nil || base != teamTestGit(t, ws.RemotePath, "rev-parse", "HEAD") {
		t.Fatalf("base: %q, %v", base, err)
	}
	return c, ws, base
}

func TestTeamGitTransfer(t *testing.T) {
	c, ws, base := newTeamTestGit(t)
	ctx := t.Context()
	teamTestFile(t, ws, "tracked", "private local edit\n")
	teamTestGit(t, ws.RemotePath, "add", "tracked")
	first, err := c.teamWorktree(ctx, ws, base, uuid.NewString(), nil)
	if err != nil {
		t.Fatal(err)
	}
	before, err := c.teamIndex(ctx, first)
	if err != nil {
		t.Fatal(err)
	}
	teamTestFile(t, first, "tracked", "first\n")
	teamTestFile(t, first, "new file", "one\n")
	teamTestFile(t, first, "local.ignored", "excluded\n")
	if err := os.Remove(filepath.Join(first.RemotePath, "delete-me")); err != nil {
		t.Fatal(err)
	}
	p1, err := c.teamPatch(ctx, first, before)
	if err != nil || strings.Contains(p1, "excluded") || !strings.Contains(p1, "deleted file mode") {
		t.Fatalf("first patch: %q, %v", p1, err)
	}
	if after, err := c.teamIndex(ctx, first); err != nil || after != before {
		t.Fatalf("agent index changed: %s, %v", after, err)
	}
	conflict, err := c.teamWorktree(ctx, ws, base, uuid.NewString(), []string{p1, p1})
	if err == nil || conflict.RemotePath == ws.RemotePath {
		t.Fatal("expected a conflict in a retained worktree")
	}
	if got := teamTestGit(t, conflict.RemotePath, "show", ":tracked"); got != "first" {
		t.Fatal("conflict lost the applied dependency")
	}
	second, err := c.teamWorktree(ctx, ws, base, uuid.NewString(), []string{p1})
	if err != nil {
		t.Fatal(err)
	}
	before, err = c.teamIndex(ctx, second)
	if err != nil {
		t.Fatal(err)
	}
	if p, err := c.teamPatch(ctx, second, before); err != nil || p != "" {
		t.Fatalf("inherited changes leaked into delta: %q, %v", p, err)
	}
	teamTestFile(t, second, "new file", "two\n")
	teamTestGit(t, second.RemotePath, "commit", "-qam", "agent changes")
	teamTestFile(t, second, "staged", "staged\n")
	teamTestGit(t, second.RemotePath, "add", "staged")
	p2, err := c.teamPatch(ctx, second, before)
	if err != nil || !strings.Contains(p2, "+two") || !strings.Contains(p2, "+staged") || strings.Contains(p2, "+first") {
		t.Fatalf("second patch: %q, %v", p2, err)
	}
	final, err := c.teamWorktree(ctx, ws, base, uuid.NewString(), []string{p1, p2})
	if err != nil {
		t.Fatal(err)
	}
	if got := teamTestGit(t, final.RemotePath, "show", ":new file"); got != "two" {
		t.Fatalf("wrong result: %q", got)
	}
	if got := teamTestGit(t, ws.RemotePath, "show", ":tracked"); got != "private local edit" {
		t.Fatalf("source index changed: %q", got)
	}
	if got := teamTestGit(t, ws.RemotePath, "diff", "--name-only"); got != "" {
		t.Fatalf("source files changed: %q", got)
	}
}

func TestTeamGitRejectsUnsafeTransfer(t *testing.T) {
	c, ws, base := newTeamTestGit(t)
	ctx := t.Context()
	child := ws
	child.RemotePath = filepath.Join(ws.RemotePath, "sub")
	if err := os.Mkdir(child.RemotePath, 0700); err != nil {
		t.Fatal(err)
	}
	if _, err := c.teamGitBase(ctx, child); err == nil {
		t.Fatal("accepted subdirectory")
	}
	child.RemotePath = filepath.Join(ws.RemotePath, "alias")
	if err := os.Symlink(ws.RemotePath, child.RemotePath); err != nil {
		t.Fatal(err)
	}
	if _, err := c.teamGitBase(ctx, child); err == nil {
		t.Fatal("accepted alias that would create a sibling inside the source repository")
	}
	if _, err := c.teamWorktree(ctx, ws, base, "../bad", nil); err == nil {
		t.Fatal("accepted invalid key")
	}
	if _, err := c.teamWorktree(ctx, ws, strings.Repeat("0", len(base)), uuid.NewString(), nil); err == nil {
		t.Fatal("accepted changed base")
	}
	key := uuid.NewString()
	work, err := c.teamWorktree(ctx, ws, base, key, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.teamWorktree(ctx, ws, base, key, nil); err == nil {
		t.Fatal("reused an existing worktree")
	}
	before, err := c.teamIndex(ctx, work)
	if err != nil {
		t.Fatal(err)
	}
	for _, text := range []string{"binary\x00data", strings.Repeat("a", 160<<10), "\xff\xfe"} {
		teamTestFile(t, work, "example", text)
		if patch, err := c.teamPatch(ctx, work, before); err == nil || patch != "" {
			t.Fatal("accepted non-text or truncated patch")
		}
	}
	teamTestFile(t, work, "example", "normal text")
	if err := os.Symlink("../outside", filepath.Join(work.RemotePath, "link")); err != nil {
		t.Fatal(err)
	}
	if _, err := c.teamPatch(ctx, work, before); err == nil {
		t.Fatal("accepted symlink")
	}
	unsafe := "diff --git a/../escape b/../escape\nnew file mode 100644\n--- /dev/null\n+++ b/../escape\n@@ -0,0 +1 @@\n+escape\n"
	for _, patch := range []string{unsafe, "diff --git a/file b/file\nmalformed\n"} {
		failed, err := c.teamWorktree(ctx, ws, base, uuid.NewString(), []string{patch})
		if err == nil || failed.RemotePath == ws.RemotePath {
			t.Fatal("invalid patch accepted or worktree path lost")
		}
		if _, err := os.Stat(filepath.Join(failed.RemotePath, ".git")); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := os.Stat(filepath.Join(filepath.Dir(ws.RemotePath), "escape")); !os.IsNotExist(err) {
		t.Fatal("unsafe patch left its worktree")
	}
}

// A blocked checkout on one host must neither delay another host nor
// force a canceled task to start a Git operation when the slot opens.
func TestTeamWorktreeReservation(t *testing.T) {
	c, ws, base := newTeamTestGit(t)
	release, err := c.teams.acquireWorktreeAdd(t.Context(), ws.ServerID)
	if err != nil {
		t.Fatal(err)
	}
	other, err := c.teams.acquireWorktreeAdd(t.Context(), "another-host")
	if err != nil {
		t.Fatal(err)
	}
	other()
	ctx, stop := context.WithCancel(t.Context())
	stop()
	if _, err := c.teamWorktree(ctx, ws, base, uuid.NewString(), nil); !errors.Is(err, context.Canceled) {
		t.Fatalf("waiting for a canceled checkout: %v", err)
	}
	release()

	// Use the scheduler's full concurrency against one fresh repository.
	results := make(chan error, 6)
	for range cap(results) {
		go func() {
			tree, err := c.teamWorktree(t.Context(), ws, base, uuid.NewString(), nil)
			if err == nil {
				_, err = c.teamIndex(t.Context(), tree)
			}
			results <- err
		}()
	}
	for range cap(results) {
		if err := <-results; err != nil {
			t.Error(err)
		}
	}
}
