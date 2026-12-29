package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"agentmux/internal/forge"
	"agentmux/internal/store"
)

const (
	deliveryTestToken = "repo-token-kept-private"
	deliveryTestPath  = "src/answer.go"
	deliveryTestBase  = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
)

// Only the cloud and forge boundaries are simulated. The room, encrypted
// account book, run snapshots, approval checks and scheduler are real.
type deliveryFixture struct {
	t            *testing.T
	o            *OrchService
	s            *CloudService
	room         string
	revision     int64
	input        DeliveryInput
	remote       deliveryOrigin
	turns        []string
	rejectRounds int
}

type deliveryOrigin struct {
	base, branch, head, ci string
	contents               map[string]string
	commits, opens, checks int
	lostResponse           bool
}

func (f *deliveryOrigin) Head(_ context.Context, branch string) (string, error) {
	if branch == "main" {
		return f.base, nil
	}
	if branch == "" || branch != f.branch {
		return "", errors.New("wrong branch")
	}
	return f.head, nil
}
func (f *deliveryOrigin) Read(_ context.Context, sha, path string) (forge.File, error) {
	body, ok := f.contents[sha]
	if !ok || path != deliveryTestPath {
		return forge.File{}, errors.New("unexpected file or SHA")
	}
	return forge.File{Path: path, Content: body, Exists: true}, nil
}
func (f *deliveryOrigin) Commit(_ context.Context, branch, expected, _ string, files []forge.File, first bool) (string, error) {
	if first != (f.commits == 0) || !strings.HasPrefix(branch, "agentmux/") || first && expected != f.base || !first && (branch != f.branch || expected != f.head) || len(files) != 1 || !files[0].Exists || files[0].Path != deliveryTestPath {
		return "", errors.New("wrong write target")
	}
	f.commits++
	f.branch, f.head = branch, fmt.Sprintf("%040x", f.commits)
	f.contents[f.head] = files[0].Content
	if f.lostResponse {
		return "", errors.New("write outcome unknown")
	}
	return f.head, nil
}
func (f *deliveryOrigin) Open(ctx context.Context, branch, base, _, _ string) (forge.Request, error) {
	f.opens++
	return f.Check(ctx, 9, branch, base)
}
func (f *deliveryOrigin) Check(_ context.Context, n int, branch, base string) (forge.Request, error) {
	if f.opens != 1 || n != 9 || branch != f.branch || base != "main" {
		return forge.Request{}, errors.New("wrong proposal")
	}
	return forge.Request{Number: n, URL: "https://github.com/acme/app/pull/9", Head: f.head, Open: true}, nil
}
func (f *deliveryOrigin) Checks(_ context.Context, sha string) (string, error) {
	if sha == "" || sha != f.head {
		return "", errors.New("stale checks")
	}
	f.checks++
	return f.ci, nil
}

func newDeliveryFixture(t *testing.T) *deliveryFixture {
	t.Helper()
	o, d, a, b, p := newPluginTest(t)
	t.Cleanup(o.core.teams.shutdown)
	h := &deliveryFixture{t: t, o: o, s: NewCloudService(o.core, false), room: d.Groups[0].ID}
	h.remote = deliveryOrigin{base: deliveryTestBase, contents: map[string]string{deliveryTestBase: "original-source"}, ci: "success"}
	h.s.hosted = func(string, string) hostedClient { return cloudTestHost{} }
	h.s.forge = func(repo deliveryRepoSecret) deliveryForge {
		if repo.Token != deliveryTestToken || repo.Repository != "acme/app" || repo.Project != d.Groups[0].ProjectID {
			t.Error("wrong repository authorization")
		}
		return &h.remote
	}
	h.s.turn = h.turn
	revision := p.Revision
	var workers []DeliveryWorker
	for i, agent := range []string{a, b, ""} {
		provider, model := "openai", "test-model"
		if i == 1 {
			provider, model = "anthropic", "agent_qa"
		}
		input := CloudInput{AgentID: agent, Provider: provider, EnvironmentID: fmt.Sprintf("env_%d", i), Name: []string{"Dev", "QA", "Ops"}[i]}
		state, err := h.s.Connect(h.room, revision, input, "private-cloud-key-"+input.Name)
		if err != nil {
			t.Fatal(err)
		}
		revision = state.Revision
		workers = append(workers, DeliveryWorker{AccountID: state.Accounts[i].ID, Model: model})
	}
	options, err := h.s.DeliveryRepo(h.room, revision, DeliveryRepo{Provider: "github", Repository: "acme/app", Base: "main"}, deliveryTestToken)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = h.s.DeliveryRepo(h.room, revision, *options.Repo, deliveryTestToken); !errors.Is(err, store.ErrRoomPluginsChanged) {
		t.Fatal("stale repository binding", err)
	}
	other, err := h.s.DeliveryOptions(d.Groups[1].ID)
	if err != nil || other.Repo != nil || len(other.Accounts) > 0 {
		t.Fatal("cross-room credential exposure", err)
	}
	h.revision = options.Revision
	h.input = DeliveryInput{Goal: "Fix the answer", Developer: workers[0], Reviewers: workers[1:], Paths: []string{deliveryTestPath}, MaxRepairs: 1, AutoAccept: true, RequireCI: true}
	h.assertPublic(options)
	return h
}

func (h *deliveryFixture) assertPublic(v any) {
	h.t.Helper()
	data, err := json.Marshal(v)
	if err != nil {
		h.t.Fatal(err)
	}
	for _, private := range []string{deliveryTestToken, "private-cloud-key", "original-source", "source-version", "private-session"} {
		if strings.Contains(string(data), private) {
			h.t.Fatalf("private data in public projection %T", v)
		}
	}
}

func (h *deliveryFixture) turn(_ context.Context, e cloudBinding, model, branch, prompt string, onSession func(string) error) (string, error) {
	name := e.Account.Name
	h.turns = append(h.turns, name)
	if err := onSession(fmt.Sprintf("private-session-%d", len(h.turns))); err != nil {
		return "", err
	}
	var p struct {
		Round                                    int
		Employee, SHA, Feedback, DeveloperReport string
		CurrentFiles, OriginalFiles              []forge.File
	}
	payload := prompt[strings.LastIndex(prompt, "\n")+1:]
	if err := json.Unmarshal([]byte(payload), &p); err != nil {
		return "", err
	}
	if p.Employee != name || model == "" || p.SHA == "" || len(p.CurrentFiles) != 1 || p.CurrentFiles[0].Content != h.remote.contents[p.SHA] || strings.Contains(prompt, deliveryTestToken) || strings.Contains(prompt, "private-cloud-key") {
		return "", errors.New("unexpected assignment")
	}
	if branch != "main" && branch != h.remote.branch || p.Round > 1 && branch != h.remote.branch {
		return "", errors.New("wrong session branch")
	}
	result := deliveryReport{Report: name + " update", Evidence: "Checked file"}
	if name == "Dev" {
		if p.Round == 2 && h.rejectRounds > 0 && (!strings.Contains(p.Feedback, "QA update") || !strings.Contains(p.Feedback, "Ops update")) {
			return "", errors.New("missing combined feedback")
		}
		if p.Round > 1 && p.Feedback == "" {
			return "", errors.New("missing feedback")
		}
		result.Files = []deliveryChange{{Path: deliveryTestPath, Content: fmt.Sprintf("source-version-%d", p.Round)}}
	} else {
		if len(p.OriginalFiles) != 1 || p.OriginalFiles[0].Content != "original-source" || p.SHA != h.remote.head || !strings.Contains(p.DeveloperReport, "Dev update") {
			return "", errors.New("wrong review context")
		}
		result.SHA, result.Decision = p.SHA, "approve"
		if p.Round <= h.rejectRounds {
			result.Decision = "changes"
		}
	}
	out, err := json.Marshal(result)
	return string(out), err
}

func (h *deliveryFixture) wait(id, status string) TeamRun {
	h.t.Helper()
	done := make(chan struct{})
	go func() {
		h.s.core.teams.wg.Wait()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(30 * time.Second):
		h.t.Fatal("delivery did not finish")
	}
	r, err := h.o.TeamGet(id)
	if err != nil || r.Delivery == nil || r.Status != status {
		h.t.Fatalf("wanted %s, got %s, delivery %+v: %v", status, r.Status, r.Delivery, err)
	}
	h.assertPublic(r)
	return r
}
func (h *deliveryFixture) start(status string) TeamRun {
	h.t.Helper()
	r, err := h.s.DeliveryStart(h.room, h.revision, h.input)
	if err != nil || r.Status != "running" || r.Delivery == nil {
		h.t.Fatalf("launch status %q: %v", r.Status, err)
	}
	done := h.wait(r.ID, status)
	if _, err = h.s.DeliveryStart(h.room, h.revision, h.input); !errors.Is(err, store.ErrRoomPluginsChanged) {
		h.t.Fatalf("confirmation reused: %v", err)
	}
	return done
}
func (h *deliveryFixture) action(r TeamRun, action, feedback, status string) TeamRun {
	h.t.Helper()
	if _, err := h.s.DeliveryAction(r.ID, r.Revision, action, feedback); err != nil {
		h.t.Fatal(action, err)
	}
	return h.wait(r.ID, status)
}
func (h *deliveryFixture) deny(r TeamRun, action, feedback string) {
	h.t.Helper()
	if _, err := h.s.DeliveryAction(r.ID, r.Revision, action, feedback); err == nil {
		h.t.Fatalf("accepted invalid %s action", action)
	}
}

func TestDeliveryAllReviewersRepeatOnSameProposal(t *testing.T) {
	h := newDeliveryFixture(t)
	h.rejectRounds = 1
	r := h.start("accepted")
	if r.Delivery.Round != 2 || r.Delivery.CI != "success" || r.Delivery.Head != h.remote.head || h.remote.checks != 1 || h.remote.commits != 2 || h.remote.opens != 1 || !slices.Equal(h.turns, []string{"Dev", "QA", "Ops", "Dev", "QA", "Ops"}) {
		t.Fatalf("unexpected run %+v, turns %v", r.Delivery, h.turns)
	}
	record, err := h.o.loadTeam(r.ID)
	if err != nil || len(record.Binding.Sessions) != 6 || len(record.Binding.Approvals) != 2 {
		t.Fatal("missing private run state", err)
	}
	for _, reviewer := range h.input.Reviewers {
		if record.Binding.Approvals[reviewer.AccountID] != r.Delivery.Head {
			t.Fatal("approval was not bound to latest commit")
		}
	}
	messages, err := h.o.RoomMessages(h.room, 0)
	if err != nil || len(messages) != 1 || messages[0].RunID != r.ID || messages[0].RunRevision != r.Revision {
		t.Fatalf("room timeline: %+v, %v", messages, err)
	}
	var kinds []string
	for _, e := range r.Delivery.Events {
		kinds = append(kinds, e.Kind)
		if e.Kind == "approve" && (e.SHA != r.Delivery.Head || e.AccountID == "") {
			t.Fatalf("stale approval: %+v", e)
		}
	}
	if got := strings.Join(kinds, " "); got != "receipt start report commit proposal review changes review changes return start report commit review approve review approve ci accepted" {
		t.Fatal(got)
	}
	h.deny(r, "return", "late")
}

func TestDeliveryManualReviewAndCI(t *testing.T) {
	h := newDeliveryFixture(t)
	h.input.AutoAccept = false
	h.remote.ci = "failed"
	failed := h.start("failed")
	if failed.Delivery.CI != "failed" || failed.Delivery.Phase != "ci" {
		t.Fatal(failed.Delivery)
	}
	h.deny(failed, "accept", "")
	h.remote.ci = "success"
	waiting := h.action(failed, "recheck", "", "review")
	if h.remote.checks != 2 || len(h.turns) != 3 {
		t.Fatal("CI retry replayed work")
	}
	h.deny(failed, "recheck", "")
	if _, err := h.o.TeamAccept(waiting.ID, waiting.Revision); err == nil {
		t.Fatal("generic accept bypass")
	}
	h.deny(waiting, "return", "")
	revised := h.action(waiting, "return", "Please improve the error message", "review")
	h.deny(waiting, "accept", "")
	if revised.Delivery.Round != 2 || len(h.turns) != 6 || h.remote.opens != 1 {
		t.Fatal("manual return did not repeat review")
	}
	accepted := h.action(revised, "accept", "", "accepted")
	if accepted.Delivery.Head != revised.Delivery.Head || h.remote.checks != 4 || len(h.turns) != 6 {
		t.Fatal("accept did not reverify the same commit")
	}
}

func TestDeliveryStoppedPublication(t *testing.T) {
	t.Run("stale approval after split decision", func(t *testing.T) {
		h := newDeliveryFixture(t)
		var approved string
		h.s.turn = func(ctx context.Context, employee cloudBinding, model, branch, prompt string, session func(string) error) (string, error) {
			reply, err := h.turn(ctx, employee, model, branch, prompt, session)
			if err != nil {
				return "", err
			}
			switch employee.Account.Name {
			case "QA":
				if approved == "" {
					approved = h.remote.head
				} else {
					// Replaying the old approval must halt this round.
					reply = strings.Replace(reply, h.remote.head, approved, 1)
				}
			case "Ops":
				if h.remote.commits == 1 {
					reply = strings.Replace(reply, "approve", "changes", 1)
				}
			}
			return reply, nil
		}
		r := h.start("failed")
		if r.Delivery.Round != 2 || h.remote.commits != 2 || h.remote.checks != 0 || len(h.turns) != 5 {
			t.Fatal("stale approval accepted or earlier approval incorrectly reused")
		}
		h.deny(r, "accept", "")
	})
	t.Run("revision limit", func(t *testing.T) {
		h := newDeliveryFixture(t)
		h.rejectRounds = 2
		r := h.start("failed")
		if r.Delivery.Round != 2 || h.remote.commits != 2 || h.remote.checks != 0 || len(h.turns) != 6 {
			t.Fatal("wrong retry limit")
		}
		h.deny(r, "accept", "")
		h.deny(r, "recheck", "")
		h.action(r, "return", "try the suggested fix", "accepted")
	})
	t.Run("moved head", func(t *testing.T) {
		h := newDeliveryFixture(t)
		h.input.AutoAccept = false
		h.input.RequireCI = false
		r := h.start("review")
		if r.Delivery.CI != "skipped" || h.remote.checks != 0 {
			t.Fatal("unexpected CI state")
		}
		h.remote.head = "externally-edited"
		h.action(r, "accept", "", "failed")
		if len(h.turns) != 3 || h.remote.commits != 1 {
			t.Fatal("continued after external update")
		}
	})
	t.Run("lost write response", func(t *testing.T) {
		h := newDeliveryFixture(t)
		h.remote.lostResponse = true
		r := h.start("failed")
		if h.remote.commits != 1 || h.remote.opens != 0 || len(h.turns) != 1 || r.Delivery.Head != "" {
			t.Fatal("replayed ambiguous write")
		}
		h.deny(r, "return", "retry")
		h.deny(r, "recheck", "")
	})
	t.Run("revoked authorization", func(t *testing.T) {
		h := newDeliveryFixture(t)
		h.input.AutoAccept = false
		r := h.start("review")
		options, err := h.s.DeliveryOptions(h.room)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = h.s.DeliveryRepo(h.room, options.Revision, *options.Repo, "rotated-token"); err != nil {
			t.Fatal(err)
		}
		h.deny(r, "accept", "")
		h.deny(r, "return", "another revision")
	})
	t.Run("stop while waiting for owner", func(t *testing.T) {
		h := newDeliveryFixture(t)
		h.input.AutoAccept = false
		r := h.start("review")
		stopped := h.action(r, "cancel", "", "cancelled")
		if stopped.Delivery.URL != r.Delivery.URL || len(h.turns) != 3 {
			t.Fatal("stopping review lost proposal or triggered more work")
		}
		h.deny(stopped, "accept", "")
	})
	t.Run("duplicate employee", func(t *testing.T) {
		h := newDeliveryFixture(t)
		h.input.Reviewers[0] = h.input.Developer
		if _, err := h.s.DeliveryStart(h.room, h.revision, h.input); err == nil {
			t.Fatal("self-approval allowed")
		}
	})
}

func TestDeliveryCancellation(t *testing.T) {
	h := newDeliveryFixture(t)
	entered := make(chan struct{})
	h.s.turn = func(ctx context.Context, _ cloudBinding, _, _, _ string, onSession func(string) error) (string, error) {
		if err := onSession("private-session"); err != nil {
			return "", err
		}
		close(entered)
		<-ctx.Done()
		return "", ctx.Err()
	}
	r, err := h.s.DeliveryStart(h.room, h.revision, h.input)
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("assignment not dispatched")
	}
	running, err := h.o.TeamGet(r.ID)
	if err != nil {
		t.Fatal(err)
	}
	cancelled := h.action(running, "cancel", "", "cancelled")
	events := cancelled.Delivery.Events
	if events[len(events)-1].Kind != "cancel" || h.remote.commits != 0 {
		t.Fatal("continued after cancel")
	}
	h.deny(cancelled, "return", "retry")
}
