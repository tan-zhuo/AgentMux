//go:build !windows

package app

import (
	"errors"
	"slices"
	"strings"
	"testing"

	"agentmux/internal/store"
	"github.com/google/uuid"
)

func bossHireGroup(t *testing.T) (*OrchService, RoomHireRequest, store.Workspace, store.Agent) {
	t.Helper()
	o, _, req := employeeFixture(t)
	lead, err := o.RoomHire(req)
	if err != nil {
		t.Fatal(err)
	}
	ws, err := o.core.Store.GetWorkspace(req.WorkspaceID)
	if err != nil {
		t.Fatal(err)
	}
	d, err := o.RoomDirectory()
	if err != nil {
		t.Fatal(err)
	}
	req.RoomID = uuid.NewString()
	d.Groups = []RoomGroup{{
		ID: req.RoomID, Name: "研发组", MemberIDs: []string{lead.ID}, LeaderID: lead.ID, ProjectID: ws.ProjectID, Roles: map[string][]string{"backend": {lead.ID}},
	}}
	d, err = o.SaveRoomDirectory(d)
	if err != nil {
		t.Fatal(err)
	}
	req.Revision = d.Revision
	return o, req, ws, lead
}

func TestBossHireGroupRolesAndVirtualBinding(t *testing.T) {
	o, req, ws, lead := bossHireGroup(t)
	hires := []BossHire{{"宋文", "pm", "确认排期"}, {"艾琳", "tech", "负责接口方案"}, {"墨言", "backend", "交付接口"}, {"苏琪", "qa", "回归验收"}}
	ids := []string{uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()}
	batch, err := o.bossConvert(req.RoomID, req.Revision, ws.ID, "claude", hires, ids, nil)
	if err != nil || len(batch) != len(hires) {
		t.Fatalf("created %v: %v", batch, err)
	}
	d, err := o.RoomDirectory()
	if err != nil || d.Revision != req.Revision+1 || len(d.Profiles) != len(hires)+1 {
		t.Fatalf("directory %v: %v", d, err)
	}
	g := d.Groups[0]
	if g.LeaderID != lead.ID || !slices.Equal(g.Roles["backend"], []string{lead.ID, batch[2].ID}) || g.RoleSkills["backend"] != "" {
		t.Fatalf("existing membership or disabled preset was overridden: %+v", g)
	}
	if g.RoleSkills["pm"] != "sprint-plan-v1" || g.RoleSkills["tech"] != "architecture-decision-v1" || g.RoleSkills["qa"] == "" {
		t.Fatalf("missing role skills: %+v", g.RoleSkills)
	}
	avatars := map[string]bool{d.Profiles[0].Avatar: true}
	for i, a := range batch {
		h := hires[i]
		p, err := d.member(req.RoomID, a.ID)
		if err != nil || p.BossID != ids[i] || p.Nickname != h.Name || p.Title != bossTitles[h.Role] || p.Duty != h.Duty || p.Avatar == "" || avatars[p.Avatar] || g.memberRole(a.ID) != h.Role {
			t.Fatalf("bad profile %+v, err=%v", p, err)
		}
		avatars[p.Avatar] = true
		if a.Command != "claude" || a.WorkspaceID != ws.ID || a.EmployeeNo <= lead.EmployeeNo || a.TmuxSession != "agentmux/staff/"+a.ID || a.Status != store.StatusUnknown {
			t.Fatalf("unexpected executable definition: %+v", a)
		}
	}
	if mux := o.core.Tmux.(*launchMux); len(mux.dirs) > 0 || len(mux.sent) > 0 {
		t.Fatal("hiring started an interactive command")
	}
	// Ignore injected IDs, even if an older client removed a linked profile.
	d.Profiles[0].BossID = ids[0]
	d.Profiles[1].BossID = uuid.NewString()
	d.Profiles = d.Profiles[:len(d.Profiles)-1]
	d, err = o.SaveRoomDirectory(d)
	if err != nil {
		t.Fatal(err)
	}
	if d.Profiles[0].BossID != "" || d.Profiles[1].BossID != ids[0] {
		t.Fatal("client replaced a server-owned chat identity")
	}
	for _, id := range ids {
		if _, err := o.bossConvert(req.RoomID, d.Revision, ws.ID, "gemini", []BossHire{{"新同事", "frontend", "开发页面"}}, []string{id}, nil); err == nil {
			t.Fatal("repeated virtual employee conversion")
		}
	}
	for _, role := range []string{"pm", "tech"} {
		if _, err := o.bossHire(req.RoomID, d.Revision, ws.ID, "codex", []BossHire{{"新同事", role, "接手工作"}}); err == nil {
			t.Fatal("replaced an existing manager")
		}
	}
}

func TestBossHireNoPartialHires(t *testing.T) {
	o, req, ws, _ := bossHireGroup(t)
	badWS := ws
	badWS.ID = ""
	badWS.RemotePath = "relative"
	badWS, err := o.core.Store.SaveWorkspace(badWS)
	if err != nil {
		t.Fatal(err)
	}
	project, err := o.core.Store.SaveProject(store.Project{Name: "另一个项目"})
	if err != nil {
		t.Fatal(err)
	}
	other, err := o.core.Store.SaveWorkspace(store.Workspace{ProjectID: project.ID, ServerID: ws.ServerID, Name: "外部", RemotePath: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	valid := BossHire{"Nova", "tech", "梳理方案"}
	for _, row := range []BossHire{
		{"ＮＯＶＡ", "qa", "回归测试"}, {"＠同事", "qa", "交接"}, {"小盒", "ops", "巡检"}, {"#013", "backend", "交付接口"},
		{"主管", "tech", "架构评审"}, {"访客", "unknown", "评审"}, {"设计师", "frontend", " "}, {"设计师", "frontend", "DB_PASSWORD=secret123"},
		{"Nova\n2", "qa", "回归测试"}, {"新同事", "qa", strings.Repeat("长", 2001)},
	} {
		if result, err := o.bossHire(req.RoomID, req.Revision, ws.ID, "codex", []BossHire{valid, row}); err == nil || result != nil {
			t.Fatalf("unexpected batch for %q", row.Name)
		}
	}
	for _, change := range []struct{ room, workspace, command string }{
		{"", ws.ID, "codex"}, {uuid.NewString(), ws.ID, "codex"}, {req.RoomID, badWS.ID, "codex"},
		{req.RoomID, ws.ID, "codex --edit"}, {req.RoomID, uuid.NewString(), "claude"}, {req.RoomID, other.ID, "codex"},
	} {
		if _, err := o.bossHire(change.room, req.Revision, change.workspace, change.command, []BossHire{valid}); err == nil {
			t.Fatalf("unexpected target %+v", change)
		}
	}
	id := uuid.NewString()
	for _, ids := range [][]string{nil, {id}, {"", id}, {id, id}} {
		if _, err := o.bossConvert(req.RoomID, req.Revision, ws.ID, "codex", []BossHire{valid, {"小雅", "qa", "回归测试"}}, ids, nil); err == nil {
			t.Fatalf("malformed conversion accepted: %v", ids)
		}
	}
	for _, n := range []int{0, 9} {
		if _, err := o.bossHire(req.RoomID, req.Revision, ws.ID, "codex", make([]BossHire, n)); err == nil {
			t.Fatal("bad count accepted")
		}
	}
	if _, err := o.bossHire(req.RoomID, req.Revision-1, ws.ID, "codex", []BossHire{valid}); !errors.Is(err, store.ErrRoomDirectoryChanged) {
		t.Fatalf("stale authorization: %v", err)
	}
	if people, err := o.core.Store.ListAgentRecords(); err != nil || len(people) != 1 {
		t.Fatalf("partial hires %+v: %v", people, err)
	}
	if d, err := o.RoomDirectory(); err != nil || d.Revision != req.Revision || len(d.Profiles) != 1 {
		t.Fatalf("partial roster %+v: %v", d, err)
	}
}

func TestBossHireAllHands(t *testing.T) {
	o, _, req := employeeFixture(t)
	hires := []BossHire{{"小周", "tech", "核对方案"}, {"小姜", "qa", "测试计划"}}
	agents, err := o.bossHire("all", 0, req.WorkspaceID, "gemini", hires)
	if err != nil || len(agents) != len(hires) {
		t.Fatalf("all-hands hires %+v: %v", agents, err)
	}
	d, err := o.RoomDirectory()
	if err != nil || len(d.Groups) != 0 || len(d.Profiles) != 2 || d.Profiles[1].Title != "测试工程师" || d.Profiles[0].BossID != "" {
		t.Fatalf("all-hands profile %+v: %v", d, err)
	}
}

func TestBossHireRejectStalePlacement(t *testing.T) {
	o, req, ws, _ := bossHireGroup(t)
	changed := ws
	changed.Env = map[string]string{"PATH": "/new"}
	if _, err := o.core.Store.SaveWorkspace(changed); err != nil {
		t.Fatal(err)
	}
	newAgent := store.Agent{ID: uuid.NewString(), Name: "新员工", WorkspaceID: ws.ID, Command: "claude"}
	if _, err := o.core.Store.HireRoomEmployees(ws, []store.Agent{newAgent}, req.Revision, "invalid"); err == nil {
		t.Fatal("changed target accepted")
	}
	if d, err := o.RoomDirectory(); err != nil || d.Revision != req.Revision {
		t.Fatalf("workspace conflict broke roster: %v, %v", d, err)
	}
}
