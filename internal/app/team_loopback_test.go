//go:build linux && agentmux_loopback

package app

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/pem"
	"errors"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"agentmux/internal/store"
	"golang.org/x/crypto/ssh"
)

// Opt in with -tags headless,agentmux_loopback. Each fixture accepts only a
// temporary test key on loopback. The session handler decides which SSH
// requests are supported, so terminal tests need not run any commands.
func loopbackEndpoint(t *testing.T, core *Core, name string, serve func(ssh.Channel, <-chan *ssh.Request)) store.Server {
	t.Helper()
	pub, key, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	pair, err := ssh.MarshalPrivateKey(key, "test")
	if err != nil {
		t.Fatal(err)
	}
	keyfile := filepath.Join(t.TempDir(), "test-key")
	if err := os.WriteFile(keyfile, pem.EncodeToMemory(pair), 0600); err != nil {
		t.Fatal(err)
	}
	client, err := ssh.NewPublicKey(pub)
	if err != nil {
		t.Fatal(err)
	}
	cfg := &ssh.ServerConfig{PublicKeyCallback: func(_ ssh.ConnMetadata, k ssh.PublicKey) (*ssh.Permissions, error) {
		if !bytes.Equal(client.Marshal(), k.Marshal()) {
			return nil, errors.New("unexpected test key")
		}
		return nil, nil
	}}
	_, hostKey, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	signer, err := ssh.NewSignerFromKey(hostKey)
	if err != nil {
		t.Fatal(err)
	}
	cfg.AddHostKey(signer)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { listener.Close() })
	server, err := core.Store.SaveServer(store.ServerInput{
		Name: name, Kind: store.KindSSH, Host: "127.0.0.1", Port: listener.Addr().(*net.TCPAddr).Port,
		Username: "fixture", AuthType: "key", KeyPath: keyfile,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { core.Pool.Disconnect(server.ID) })
	go func() {
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		s, channels, requests, err := ssh.NewServerConn(conn, cfg)
		if err != nil {
			return
		}
		defer s.Close()
		go ssh.DiscardRequests(requests)
		for ch := range channels {
			if ch.ChannelType() != "session" {
				ch.Reject(ssh.UnknownChannelType, "session required")
				continue
			}
			channel, incoming, err := ch.Accept()
			if err != nil {
				return
			}
			go func() {
				defer channel.Close()
				serve(channel, incoming)
			}()
		}
	}()
	return server
}

// The endpoints share the Linux kernel and filesystem. Separate checkouts
// make unintended cross-host assumptions visible.
func teamEndpoint(t *testing.T, o *OrchService, name, home string) store.Server {
	t.Helper()
	return loopbackEndpoint(t, o.core, name, func(channel ssh.Channel, incoming <-chan *ssh.Request) {
		for req := range incoming {
			var msg struct{ Command string }
			if req.Type != "exec" || ssh.Unmarshal(req.Payload, &msg) != nil || !strings.Contains(msg.Command, home+"/") {
				req.Reply(false, nil)
				continue
			}
			req.Reply(true, nil)
			cmd := exec.Command("/bin/sh", "-c", msg.Command)
			cmd.Dir, cmd.Env = home, []string{"HOME=" + home, "PATH=/usr/bin:/bin"}
			cmd.Stdin, cmd.Stdout, cmd.Stderr = channel, channel, channel.Stderr()
			var code uint32
			if err := cmd.Run(); err != nil {
				code = 1
			}
			channel.SendRequest("exit-status", false, ssh.Marshal(struct{ Code uint32 }{code}))
			return
		}
	})
}

func newSSHTeam(t *testing.T, fixture string) (*OrchService, TeamRequest) {
	t.Helper()
	o, req, initial := newTeamServiceTest(t)
	req.Members, req.Planner = nil, "manual"
	for _, cli := range []string{"codex", "claude", "gemini"} {
		home := t.TempDir()
		server := teamEndpoint(t, o, cli+"-host", home)
		bin := filepath.Join(home, "bin")
		if err := os.Mkdir(bin, 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(bin, cli), []byte(fixture), 0700); err != nil {
			t.Fatal(err)
		}
		ws, err := o.core.Store.SaveWorkspace(store.Workspace{ProjectID: initial.ProjectID, ServerID: server.ID,
			Name: "repo", RemotePath: filepath.Join(home, "repo"), Env: map[string]string{"PATH": bin}})
		if err != nil {
			t.Fatal(err)
		}
		if cli == "codex" {
			teamTestGit(t, home, "init", "-q", ws.RemotePath)
			teamTestFile(t, ws, "base", "approved\n")
			teamTestGit(t, ws.RemotePath, "add", "base")
			teamTestGit(t, ws.RemotePath, "commit", "-qm", "fixture")
			initial = ws
		} else {
			teamTestGit(t, home, "clone", "--no-hardlinks", "-q", initial.RemotePath, ws.RemotePath)
		}
		agent, err := o.core.Store.SaveAgent(store.Agent{Name: cli, Command: cli, WorkspaceID: ws.ID})
		if err != nil {
			t.Fatal(err)
		}
		req.Members = append(req.Members, TeamMember{AgentID: agent.ID})
	}
	return o, req
}

func TestTeamAcrossSSHFixtures(t *testing.T) {
	o, req := newSSHTeam(t, sshTeamCLI)
	for _, git := range []bool{false, true} {
		req.Git = git
		draft, err := o.TeamPlan(req)
		if err != nil {
			t.Fatal(err)
		}
		var plan []TeamAssignment
		for i, task := range draft.Tasks {
			item := task.TeamAssignment
			item.Instruction = []string{"write client", "write server", "check both"}[i]
			plan = append(plan, item)
		}
		if _, err := o.TeamStart(draft.ID, draft.Revision, plan); err != nil {
			t.Fatal(err)
		}
		result := waitTeam(t, o, draft.ID, "review")
		o.core.teams.wg.Wait()
		want := "only reports"
		if git {
			want = "checked v1"
		}
		if result.Tasks[2].Result != want {
			t.Fatalf("Git=%v, reviewer: %+v", git, result.Tasks[2])
		}
		for i, task := range result.Tasks {
			if (task.Worktree != "") != git || (task.PatchBytes > 0) != (git && i < 2) {
				t.Fatalf("Git=%v: unexpected handoff: %+v", git, task)
			}
		}
		t.Logf("Git=%v, reviewer confirmed %s", git, want)
	}
}

// Both runs must deliver the reports. Only Git mode should supply files
// from the other checkouts, even if both writers have uncommitted changes.
const sshTeamCLI = `#!/bin/sh
set -eu
prompt=$(/bin/cat)
[ "$(/bin/cat base)" = approved ]
case "${0##*/}" in
  codex) echo v1 > client.txt; echo "client report" ;;
  claude) echo ready > server.txt; echo "server report" ;;
  gemini)
    [ "$1 $2" = "--approval-mode plan" ]
    case "$prompt" in *"client report"*"server report"*) ;; *) exit 32 ;; esac
    if [ "$PWD" = "$HOME/repo" ]; then
      [ ! -e client.txt ] && [ ! -e server.txt ] || exit 31
      echo "only reports"
    else
      [ "$(/bin/cat client.txt)" = v1 ]
      [ "$(/bin/cat server.txt)" = ready ]
      echo "checked v1"
    fi ;;
esac
`
