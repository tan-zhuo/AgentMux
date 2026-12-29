package app

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/zalando/go-keyring"
)

func TestBossCancelAndRetry(t *testing.T) {
	keyring.MockInit()
	t.Setenv("AGENTMUX_DATA_DIR", t.TempDir())
	s := bossTestService(t)
	st := grantBossTest(t, s, "all", true)
	entered := make(chan context.Context, 2)
	first, second := make(chan error, 1), make(chan error, 1)
	release := make(chan struct{})
	s.bossTurn = func(ctx context.Context, _ pluginBook, _, _, _, _ string) (string, error) {
		entered <- ctx
		// Simulate a provider that can still return a successful result
		// after the request is cancelled.
		select {
		case <-release:
		case <-time.After(4 * time.Second):
			return "", context.DeadlineExceeded
		}
		return bossTestTeam, nil
	}
	start := func(text string, done chan error) context.Context {
		go func() {
			_, err := s.BossSpeak("all", st.Revision, "", text)
			done <- err
		}()
		select {
		case ctx := <-entered:
			return ctx
		case err := <-done:
			t.Fatalf("unexpected early exit %v", err)
		case <-time.After(3 * time.Second):
			t.Fatal("model did not start")
		}
		return nil
	}
	ctx := start("取消这条", first)
	if s.BossCancel("all", st.Revision+1) == nil || s.BossCancel("another", st.Revision) == nil || ctx.Err() != nil {
		t.Fatal("version or room mismatch cancelled a pending turn")
	}
	if err := s.BossCancel("all", st.Revision); err != nil || !errors.Is(context.Cause(ctx), errBossStopped) {
		t.Fatal("cancel did not stop inference", err)
	}
	if s.BossCancel("all", st.Revision) == nil {
		t.Fatal("duplicate cancel")
	}
	if next := start("保存这条", second); next.Err() != nil {
		t.Fatal(next.Err())
	}
	close(release)
	if err := <-first; !errors.Is(err, errBossStopped) {
		t.Fatal("late response not ignored", err)
	}
	if err := <-second; err != nil {
		t.Fatal("retry failed", err)
	}
	messages, err := NewOrchService(s.core).RoomMessages("all", 0)
	if err != nil || len(messages) != 2 || messages[0].Text != "保存这条" {
		t.Fatal("wrong persisted turn", messages, err)
	}
}

func TestBossCommittedSnapshot(t *testing.T) {
	keyring.MockInit()
	t.Setenv("AGENTMUX_DATA_DIR", t.TempDir())
	s := bossTestService(t)
	// Change the directory exactly after commit, before the caller gets the
	// result. The write already succeeded and should not be retried.
	var events int
	var revision int64
	s.core.SetEmitter(func(name string, data any) {
		if name != "rooms:changed" || data != "all" {
			return
		}
		events++
		if revision != 0 && s.BossCancel("all", revision) == nil {
			t.Fatal("accepted cancellation after commit")
		}
		o := NewOrchService(s.core)
		d, err := o.RoomDirectory()
		if err != nil {
			t.Fatal(err)
		}
		if _, err := o.SaveRoomDirectory(d); err != nil {
			t.Fatal(err)
		}
	})
	grantBossTest(t, s, "all", true)
	st, err := s.BossOptions("all")
	if err != nil || !st.Enabled {
		t.Fatal("lost committed grant", err)
	}
	revision = st.Revision
	s.bossTurn = func(context.Context, pluginBook, string, string, string, string) (string, error) {
		return bossTestTeam, nil
	}
	res, err := s.BossSpeak("all", revision, "", "保留成功回复")
	if err != nil || len(res.Messages) != 2 || len(res.State.Employees) != 2 || events != 2 {
		t.Fatal("committed turn reported as failed", err, events)
	}
	all, err := NewOrchService(s.core).RoomMessages("all", 0)
	if err != nil || len(all) != 2 || all[1].ID != res.Messages[1].ID {
		t.Fatal("persisted messages not returned", err)
	}
}

func TestBossCancelDesktopScope(t *testing.T) {
	s, e := desktopDeliveryFixture(t, "codex")
	o, _, _ := newRoomFixture(t)
	s.core = o.core
	st, err := s.BossOptions("all")
	if err != nil {
		t.Fatal(err)
	}
	list, err := s.Connect("all", st.Revision, CloudInput{Name: "Local", Provider: "codex", Identity: e.Identity}, "")
	if err != nil {
		t.Fatal(err)
	}
	id := list.Accounts[0].ID
	st, err = s.BossSet("all", list.Revision, BossGrant{SourceID: id}, "")
	if err != nil {
		t.Fatal(err)
	}
	s.bossTurn = func(ctx context.Context, _ pluginBook, _, _, _, _ string) (string, error) {
		web := NewCloudService(s.core, false)
		if web.BossCancel("all", st.Revision) == nil || ctx.Err() != nil {
			t.Fatal("web cancelled desktop-only CLI")
		}
		if _, err := s.Disconnect("all", st.Revision, id); err != nil || !errors.Is(context.Cause(ctx), errBossChanged) {
			t.Fatal("disconnect did not cancel active turn", err)
		}
		return "", ctx.Err()
	}
	if _, err := s.BossSpeak("all", st.Revision, "", "检查"); !errors.Is(err, errBossChanged) {
		t.Fatal("disconnected account kept working", err)
	}
}
