package app

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"

	"agentmux/internal/store"
	"github.com/google/uuid"
)

func onboardTask(t *testing.T, o *OrchService, room string, revision int, status string, chat bool) {
	t.Helper()
	r := teamRecord{TeamRun: TeamRun{TeamInfo: store.TeamInfo{
		ID: uuid.NewString(), RoomID: room, Status: status, Chat: chat, Goal: "unshared-order-body",
	}, Tasks: []TeamTask{{Result: "unshared-result"}}}, directoryRevision: revision}
	err := persistTeam(o.core.Store, &r)
	if err != nil {
		t.Fatal(err)
	}
}

func TestRoomOnboardingProgressScope(t *testing.T) {
	o, d, _, _, _ := newPluginTest(t)
	room := d.Groups[0].ID
	for _, state := range []string{"draft", "queued", "scheduled", "todo", "scheduling", "running", "review", "failed", "accepted", "cancelled"} {
		onboardTask(t, o, room, d.Revision, state, false)
	}
	onboardTask(t, o, room, d.Revision, "running", true)
	onboardTask(t, o, "all", d.Revision, "failed", false)
	for i := 0; i < 110; i++ {
		onboardTask(t, o, d.Groups[1].ID, d.Revision, "accepted", false)
	}
	preview, err := o.RoomOnboarding(room)
	want := store.RoomProgress{Queued: 4, Running: 1, Review: 1, Blocked: 1, Accepted: 1}
	if err != nil || len(preview) != 2 || preview[0].Progress != want || preview[0].Project != "" {
		t.Fatalf("unexpected progress or leaked other scope: %+v %v", preview, err)
	}
	first := d.Groups[0]
	d.Groups = d.Groups[1:]
	d, err = o.SaveRoomDirectory(d)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := o.RoomOnboarding(room); err == nil {
		t.Fatal("removed group still present")
	}
	d.Groups = append(d.Groups, first)
	if _, err = o.SaveRoomDirectory(d); err != nil {
		t.Fatal(err)
	}
	after, err := o.RoomOnboarding(room)
	if err != nil || len(after) != 2 || after[0].Progress != (store.RoomProgress{}) {
		t.Fatalf("orphaned runs visible: %+v %v", after, err)
	}
}

func TestRoomOnboardingBatchRoleScope(t *testing.T) {
	o, _, req := employeeFixture(t)
	lead, err := o.RoomHire(req)
	if err != nil {
		t.Fatal(err)
	}
	previous, err := o.readRoomDirectory()
	if err != nil {
		t.Fatal(err)
	}
	room, dept := uuid.NewString(), uuid.NewString()
	dir, err := o.SaveRoomDirectory(RoomDirectory{
		Revision:    previous.Revision,
		Groups:      []RoomGroup{{ID: room, Name: "研发工作群", MemberIDs: []string{lead.ID}}},
		Departments: []RoomDepartment{{ID: dept, Name: "交付部"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	req.Revision, req.RoomID, req.DepartmentID = dir.Revision, room, dept
	req.Nickname, req.Role, req.Duty = "星野", "qa", "验收购物车"
	other := req
	other.Role, other.Nickname, other.Title, other.Duty = "", "青柠", "定制", "核对原型"
	if _, err := o.RoomHireBatch([]RoomHireRequest{req, other}); err != nil {
		t.Fatal(err)
	}
	now, err := o.RoomOnboarding(room)
	if err != nil || len(now) != 3 {
		t.Fatalf("preview %+v %v", now, err)
	}
	idx := slices.IndexFunc(now, func(v OnboardingBrief) bool { return v.Name == req.Nickname })
	otherIdx := slices.IndexFunc(now, func(v OnboardingBrief) bool { return v.Name == other.Nickname })
	if idx < 0 || now[idx].Department != "交付部" || now[idx].Role != "测试工程师" ||
		now[idx].Duty != req.Duty || !slices.Equal(now[idx].Skills, []string{"测试覆盖与缺陷回归"}) || otherIdx < 0 || len(now[otherIdx].Skills) != 0 {
		t.Fatal(now)
	}
	all, err := o.RoomOnboarding("all")
	if err != nil || len(all) != 3 || len(all[0].Skills)+len(all[1].Skills)+len(all[2].Skills) != 0 {
		t.Fatalf("project preset leaked: %+v %v", all, err)
	}
	dir, err = o.RoomDirectory()
	if err != nil {
		t.Fatal(err)
	}
	req.Revision, req.Nickname = dir.Revision, "新同事"
	for _, invalid := range []RoomHireRequest{
		{Role: "ops", RoomID: "all"},
		{Role: "unknown", RoomID: room},
	} {
		bad := req
		bad.Role, bad.RoomID = invalid.Role, invalid.RoomID
		if _, err := o.RoomHire(bad); err == nil {
			t.Fatal("bad role accepted")
		}
	}
	req.Role = "pm"
	another := req
	another.Nickname = "又一位"
	if got, err := o.RoomHireBatch([]RoomHireRequest{req, another}); err == nil || len(got) != 0 {
		t.Fatal("duplicate managers partially created")
	}
	if _, err := o.RoomHire(req); err != nil {
		t.Fatal(err)
	}
}

func TestRoomOnboardingChatAndWorkspace(t *testing.T) {
	o, d, worker, _, p := newPluginTest(t)
	s := NewCloudService(o.core, false)
	room := d.Groups[0].ID
	launch, err := s.LaunchBrief(room, p.Revision, "完善库存", "接口已确定", true)
	if err != nil || launch.Brief == "" {
		t.Fatal(err)
	}
	st := grantBossTest(t, s, room, true)
	if _, err := o.RoomPost(room, "unshared-note"); err != nil {
		t.Fatal(err)
	}
	onboardTask(t, o, room, d.Revision, "review", false)
	onboardTask(t, o, d.Groups[1].ID, d.Revision, "accepted", false)
	var inputs []string
	s.bossTurn = func(_ context.Context, _ pluginBook, _, _, _, input string) (string, error) {
		inputs = append(inputs, input)
		return bossTestTeam, nil
	}
	hired, err := s.BossSpeak(room, st.Revision, "", "请组建库存团队")
	if err != nil || len(hired.State.Employees) != 1 {
		t.Fatalf("unexpected hire %+v %v", hired, err)
	}
	target := hired.State.Employees[0].ID
	preview, err := o.RoomOnboarding(room)
	if err != nil || len(preview) != 3 || preview[0].ID != target || preview[0].Avatar != hired.State.Employees[0].Avatar || preview[0].Goal != "请组建库存团队" ||
		len(preview[0].Skills) != 1 || preview[0].Project != launch.Brief || preview[0].Progress.Review != 1 {
		t.Fatalf("missing brief: %+v %v", preview, err)
	}
	ctx := func(room string) (string, string) {
		t.Helper()
		hash, ref, err := o.roomTaskContext(d, room, worker, d.Groups[0].ProjectID, "target")
		if err != nil {
			t.Fatal(err)
		}
		return hash, ref.prompt()
	}
	hash, before := ctx(room)
	if !strings.Contains(before, "完善库存") || !strings.Contains(before, `"review":1`) {
		t.Fatal(before)
	}
	_, other := ctx(d.Groups[1].ID)
	if strings.Contains(other, "完善库存") || strings.Contains(other, "roomWorkOrders") {
		t.Fatal(other)
	}
	onboardTask(t, o, room, d.Revision, "failed", false)
	afterHash, after := ctx(room)
	if afterHash != hash || !strings.Contains(after, `"blocked":1`) {
		t.Fatal("counts invalidated dispatch or failed to update", after)
	}
	reply, err := s.BossSpeak(room, hired.State.Revision, target, "现在进度如何")
	if err != nil || len(inputs) != 2 {
		t.Fatal(err)
	}
	for _, expected := range []string{"接口已确定", "完善库存", "梳理接口契约", "请组建库存团队", `"room":"test"`, `"blocked":1`, `"accepted":0`} {
		if !strings.Contains(inputs[1], expected) {
			t.Fatalf("missing %q: %s", expected, inputs[1])
		}
	}
	for _, bad := range []string{"unshared-note", "unshared-order-body", "unshared-result", bossTestKey} {
		if strings.Contains(strings.Join(inputs, "")+after, bad) {
			t.Fatal("unexpected private data")
		}
	}
	disabled, err := s.LaunchBrief(room, reply.State.Revision, "未授权内容", "新阶段", false)
	if err != nil {
		t.Fatal(err)
	}
	newHash, without := ctx(room)
	if newHash == hash || strings.Contains(without, "roomWorkOrders") || strings.Contains(without, "未授权内容") {
		t.Fatal("stale approval", without)
	}
	last, err := s.BossSpeak(room, disabled.Revision, target, "再问一次")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(inputs[2], "roomWorkOrders") || strings.Contains(inputs[2], "未授权内容") || strings.Contains(inputs[2], "现在进度如何") {
		t.Fatal(inputs[2])
	}
	// Conversion retains duty and the new project-role preset. The chat
	// identity and its original question must not become a global profile.
	employee, err := o.core.Store.GetAgent(worker)
	if err != nil {
		t.Fatal(err)
	}
	converted, err := s.BossWorkspace(room, last.State.Revision, []string{target}, employee.WorkspaceID, "codex")
	if err != nil || len(converted) != 1 {
		t.Fatalf("conversion: %v", err)
	}
	now, err := o.RoomOnboarding(room)
	if err != nil || len(now) != 3 {
		t.Fatalf("unexpected roster: %+v %v", now, err)
	}
	idx := slices.IndexFunc(now, func(v OnboardingBrief) bool { return v.ID == converted[0].ID })
	if idx < 0 || now[idx].Kind != "workspace" || now[idx].Goal != "" || now[idx].Duty != "梳理接口契约" || len(now[idx].Skills) != 1 {
		t.Fatal("lost conversion context", now)
	}
}

func TestDeliveryOnboardingConsent(t *testing.T) {
	for _, share := range []bool{false, true} {
		h := newDeliveryFixture(t)
		h.input.IncludeOnboarding = true
		if _, err := h.s.DeliveryStart(h.room, h.revision, h.input); !errors.Is(err, errOnboardingChanged) {
			t.Fatal("accepted missing brief", err)
		}
		launch, err := h.s.LaunchBrief(h.room, h.revision, "完善库存", "接口已确定", true)
		if err != nil {
			t.Fatal(err)
		}
		opts, err := h.s.DeliveryOptions(h.room)
		if err != nil || opts.Onboarding == "" || opts.Onboarding != launch.Brief {
			t.Fatal("preview mismatch", err)
		}
		preview, err := h.o.RoomOnboarding(h.room)
		if err != nil || len(preview) != 5 {
			t.Fatalf("bad cloud preview %+v %v", preview, err)
		}
		h.assertPublic(preview)
		h.revision = opts.Revision
		h.input.IncludeOnboarding = share
		h.input.AutoAccept = false
		h.s.turn = func(ctx context.Context, e cloudBinding, model, branch, prompt string, onSession func(string) error) (string, error) {
			var p struct {
				Onboarding *sharedOnboarding `json:"onboarding"`
			}
			body := prompt[strings.LastIndex(prompt, "\n")+1:]
			if json.Unmarshal([]byte(body), &p) != nil || share != (p.Onboarding != nil) || share && (p.Onboarding.Project != opts.Onboarding || p.Onboarding.Progress.Running != 1) {
				return "", errors.New("incorrect delivery scope")
			}
			return h.turn(ctx, e, model, branch, prompt, onSession)
		}
		r := h.start("review")
		if r.Delivery.IncludeOnboarding != share {
			t.Fatal("receipt mismatch")
		}
		opts, err = h.s.DeliveryOptions(h.room)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = h.s.LaunchBrief(h.room, opts.Revision, "改成另一个目标", "最新进度", true); err != nil {
			t.Fatal(err)
		}
		if share {
			h.deny(r, "return", "重新检查")
		} else {
			h.action(r, "accept", "", "accepted")
		}
	}
}

func TestOnboardingRejectsDeploymentSecret(t *testing.T) {
	h := newDeliveryFixture(t)
	d, err := h.o.readRoomDirectory()
	if err != nil {
		t.Fatal(err)
	}
	g := d.Groups[0]
	const value = "deployment-credential<&>0123"
	id := g.MemberIDs[0]
	d.Profiles = []RoomProfile{{AgentID: id, Duty: "Do not copy this " + value}}
	d, err = h.o.SaveRoomDirectory(d)
	if err != nil {
		t.Fatal(err)
	}
	b, err := h.o.readBook(h.room, true)
	if err != nil {
		t.Fatal(err)
	}
	b.Launch = &launchConfig{Project: g.ProjectID, Goal: "approved", Share: true, Targets: []launchBinding{{Token: value, RepoID: b.Repo.ID}}}
	if err := b.persist(h.o.core); err != nil {
		t.Fatal(err)
	}
	h.revision = b.version()
	preview, err := h.o.RoomOnboarding(h.room)
	if err != nil {
		t.Fatal(err)
	}
	for _, v := range preview {
		if strings.Contains(v.Duty, value) || strings.Contains(v.Project, value) {
			t.Fatal("launch credential in preview")
		}
	}
	if _, _, err = h.o.roomTaskContext(d, h.room, id, g.ProjectID, "approved"); err == nil {
		t.Fatal("leaked deployment token into a workspace prompt")
	}
	h.remote.contents[deliveryTestBase] = value
	r := h.start("failed")
	if len(h.turns) != 0 || h.remote.commits != 0 || !strings.Contains(r.Tasks[0].Error, "凭据") {
		t.Fatalf("deployment token reached worker: %v", r.Tasks[0].Error)
	}
}
