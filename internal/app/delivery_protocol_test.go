package app

import (
	"agentmux/internal/forge"
	"context"
	"strings"
	"testing"
)

func TestDeliveryFileScope(t *testing.T) {
	if !deliveryPaths([]string{"src/前端.ts", "docs/progress.md"}) {
		t.Fatal("valid scope")
	}
	for _, paths := range [][]string{nil, {"a", "A"}, {"a", "a/b"}, {"/etc/config"}, {"a/../b"}, {"a\\b"}, {"src/*"}, {"a/.env"}, {".github/workflows/test.yml"}, {"Jenkinsfile"}, {"debug.key"}, {"deploy/.ssh/id_ed25519"}, {"x\ny"}, {"x//y"}, {"a:b"}} {
		if deliveryPaths(paths) {
			t.Fatalf("unsafe scope %q", paths)
		}
	}
	before := []forge.File{{Path: "a", Exists: true, Content: "before"}, {Path: "b"}}
	for _, files := range [][]deliveryChange{
		{{"a", "before"}}, {{"a", ""}}, {{"b", "new"}, {"b", "again"}}, {{"other", "denied"}},
		{{"a", "glpat-12345678901234567890"}}, {{"a", strings.Repeat("x", deliveryBytes+1)}},
	} {
		if _, _, err := (deliveryReport{Files: files}).changes(before); err == nil {
			t.Fatal("accepted invalid change")
		}
	}
	report, err := decodeDelivery(`{"report":"fixed","evidence":"inspection only","files":[{"path":"b","content":"added"}]}`, "")
	if err != nil {
		t.Fatal(err)
	}
	after, changed, err := report.changes(before)
	if err != nil || len(changed) != 1 || !after[1].Exists || before[1].Exists || after[0] != before[0] {
		t.Fatal("wrong file snapshot")
	}
}

func TestDeliveryStrictReview(t *testing.T) {
	verdict := `{"report":"ok","evidence":"inspection only","decision":"approve","sha":"head"}`
	if _, err := decodeDelivery(verdict, "head"); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{
		"", verdict + verdict, verdict + " trailing", strings.Replace(verdict, "head", "old", 1),
		strings.Replace(verdict, "approve", "pass", 1), strings.Replace(verdict, "ok", "github_pat_1234567890123456789", 1),
		strings.Replace(verdict, `"decision":`, `"decision":"changes","decision":`, 1),
		strings.Replace(verdict, `"decision":`, `"Decision":"changes","decision":`, 1),
		strings.Replace(verdict, "inspection only", "", 1), strings.Replace(verdict, "{", `{"tools":[],`, 1),
		strings.Replace(verdict, "{", `{"files":null,`, 1),
	} {
		if _, err := decodeDelivery(bad, "head"); err == nil {
			t.Errorf("invalid verdict accepted %q", bad)
		}
	}
}

func TestDeliveryRecoveryDoesNotElevateOrReplay(t *testing.T) {
	h := newDeliveryFixture(t)
	h.input.AutoAccept = false
	r := h.start("review")
	rec, err := h.o.loadTeam(r.ID)
	if err != nil {
		t.Fatal(err)
	}
	rec.Status = "running"
	if err = h.o.saveTeam(&rec); err != nil {
		t.Fatal(err)
	}
	if err = recoverInterruptedTeams(h.o.core.Store); err != nil {
		t.Fatal(err)
	}
	stopped := h.wait(r.ID, "cancelled")
	events := stopped.Delivery.Events
	if events[len(events)-1].Kind != "cancel" || h.remote.commits != 1 {
		t.Fatal("uncertain work replayed")
	}
	h.deny(stopped, "accept", "")
}

func TestDeliveryRejectsReusedAgentAndEscapedPath(t *testing.T) {
	h := newDeliveryFixture(t)
	bad := h.input
	bad.Reviewers = []DeliveryWorker{h.input.Developer}
	if _, err := h.s.DeliveryStart(h.room, h.revision, bad); err == nil {
		t.Fatal("reviewing own work")
	}
	h.s.turn = func(context.Context, cloudBinding, string, string, string, func(string) error) (string, error) {
		return `{"report":"done","evidence":"read","files":[{"path":"unrelated.go","content":"bad"}]}`, nil
	}
	r := h.start("failed")
	if r.Delivery.Head != "" || h.remote.commits > 0 || h.remote.opens > 0 {
		t.Fatal("outside write")
	}
}
