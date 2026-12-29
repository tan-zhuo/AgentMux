package app

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"agentmux/internal/store"
	"github.com/google/uuid"
	"github.com/zalando/go-keyring"
)

func employeeFixture(t *testing.T) (*OrchService, *AgentService, RoomHireRequest) {
	t.Helper()
	keyring.MockInit()
	svc, _, host := newLaunchTest(t)
	project, err := svc.core.Store.SaveProject(store.Project{Name: "商品"})
	if err != nil {
		t.Fatal(err)
	}
	ws, err := svc.core.Store.SaveWorkspace(store.Workspace{ProjectID: project.ID, ServerID: host, Name: "提交", RemotePath: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	return NewOrchService(svc.core), svc, RoomHireRequest{WorkspaceID: ws.ID, Command: "codex", Nickname: "小盒", RoomID: "all"}
}

func TestRoomEmployeeLifecycle(t *testing.T) {
	o, svc, req := employeeFixture(t)
	lead, err := o.RoomHire(req)
	if err != nil {
		t.Fatal(err)
	}
	dir, err := o.RoomDirectory()
	if err != nil || len(dir.Profiles) != 1 || dir.Profiles[0].Avatar == "" || lead.EmployeeNo < 1 || lead.Archived {
		t.Fatalf("initial: %+v, %+v, %v", lead, dir, err)
	}
	group, dept := uuid.NewString(), uuid.NewString()
	dir.Departments = []RoomDepartment{{ID: dept, Name: "产品研发"}}
	dir.Groups = []RoomGroup{{ID: group, Name: "API", LeaderID: lead.ID, MemberIDs: []string{lead.ID}}}
	dir, err = o.SaveRoomDirectory(dir)
	if err != nil {
		t.Fatal(err)
	}
	req.RoomID, req.DepartmentID, req.Revision = group, dept, dir.Revision
	req.Nickname, req.Title, req.Duty = "小何", "后端", "确认验收标准"
	dev, err := o.RoomHire(req)
	if err != nil || dev.TmuxSession == lead.TmuxSession || dev.EmployeeNo <= lead.EmployeeNo {
		t.Fatalf("second hire: %+v %v", dev, err)
	}
	if len(svc.core.Tmux.(*launchMux).dirs) != 0 {
		t.Fatal("hiring must not start sessions")
	}
	if _, err = o.RoomHire(req); !errors.Is(err, store.ErrRoomDirectoryChanged) {
		t.Fatalf("stale hire: %v", err)
	}
	dir, err = o.RoomDirectory()
	if err != nil || len(dir.Profiles) != 2 || dir.Profiles[0].Avatar == dir.Profiles[1].Avatar || dir.Profiles[1].DepartmentID != dept || !slices.Equal(dir.Groups[0].MemberIDs, []string{lead.ID, dev.ID}) {
		t.Fatalf("unexpected roster: %+v %v", dir, err)
	}
	ws, _ := svc.core.Store.GetWorkspace(req.WorkspaceID)
	file := filepath.Join(ws.RemotePath, "keep")
	if err := os.WriteFile(file, []byte("test"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := o.RoomPost(group, "keep"); err != nil {
		t.Fatal(err)
	}
	archived, err := o.RoomSetArchived(dev.ID, true)
	if err != nil || !archived.Archived || archived.EmployeeNo != dev.EmployeeNo {
		t.Fatalf("archive: %+v %v", archived, err)
	}
	if _, err := o.SaveRoomDirectory(dir); !errors.Is(err, store.ErrRoomDirectoryChanged) {
		t.Fatal("archive did not invalidate old directory")
	}
	if active, err := svc.List(); err != nil || len(active) != 1 || active[0].ID != lead.ID {
		t.Fatalf("active: %+v %v", active, err)
	}
	if _, err := svc.Start(dev.ID); !errors.Is(err, store.ErrArchived) {
		t.Fatalf("archived employee start: %v", err)
	}
	if _, err := svc.Save(dev); !errors.Is(err, store.ErrArchived) {
		t.Fatalf("archived employee edit: %v", err)
	}
	if _, _, _, err := o.teamTarget(TeamMember{AgentID: dev.ID}); !errors.Is(err, store.ErrArchived) {
		t.Fatalf("team target: %v", err)
	}
	if _, err := NewTerminalService(svc.core).AttachAgent(dev.ID, 80, 30); !errors.Is(err, store.ErrArchived) {
		t.Fatalf("terminal target: %v", err)
	}
	if msg, err := o.RoomMessages(group, 0); err != nil || len(msg) != 1 || msg[0].Text != "keep" {
		t.Fatalf("history: %v %v", msg, err)
	}
	if data, err := os.ReadFile(file); err != nil || string(data) != "test" {
		t.Fatal("directory affected")
	}
	if _, err := svc.Save(store.Agent{Name: dev.Name, Command: dev.Command, WorkspaceID: dev.WorkspaceID}); !errors.Is(err, errEmployeeTaken) {
		t.Fatal("archived name reused")
	}
	db, err := store.Open()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	fresh := NewOrchService(&Core{Store: db})
	if pool, err := fresh.RoomArchived(); err != nil || len(pool) != 1 || pool[0].ID != dev.ID {
		t.Fatalf("pool: %+v %v", pool, err)
	}
	restored, err := fresh.RoomSetArchived(dev.ID, false)
	if err != nil || restored.EmployeeNo != dev.EmployeeNo || restored.ID != dev.ID || restored.Archived {
		t.Fatalf("restore: %+v %v", restored, err)
	}
	next, err := o.RoomDirectory()
	if err != nil || next.Revision != dir.Revision+2 || len(next.Profiles) != 2 || next.Profiles[1].Duty != req.Duty || !slices.Contains(next.Groups[0].MemberIDs, dev.ID) {
		t.Fatalf("restore lost employee data: %+v %v", next, err)
	}
	if err := svc.Delete(dev.ID); err != nil {
		t.Fatal(err)
	}
	req.Revision = next.Revision
	replacement, err := o.RoomHire(req)
	if err != nil || replacement.EmployeeNo <= dev.EmployeeNo {
		t.Fatalf("reused a retired id: %+v %v", replacement, err)
	}
}

func TestRoomEmployeeBusyAndNameGuards(t *testing.T) {
	o, svc, req := employeeFixture(t)
	req.Nickname = "Alice"
	a, err := o.RoomHire(req)
	if err != nil {
		t.Fatal(err)
	}
	req.Revision = 1
	req.Nickname = "  ａＬＩＣＥ  "
	if _, err := o.RoomHire(req); !errors.Is(err, errEmployeeTaken) {
		t.Fatalf("normalized alias: %v", err)
	}
	req.Nickname = "Bob"
	req.Command = "codex; exit"
	if _, err := o.RoomHire(req); err == nil {
		t.Fatal("unrecognized command")
	}
	req.Command = "codex"
	b, err := svc.Save(store.Agent{WorkspaceID: req.WorkspaceID, Command: "gemini", Name: "Bob", EmployeeNo: a.EmployeeNo, Archived: true})
	if err != nil || b.EmployeeNo == a.EmployeeNo || b.Archived {
		t.Fatalf("spoofed identity: %+v %v", b, err)
	}
	b.Name = "aLIcE"
	if _, err := svc.Save(b); !errors.Is(err, errEmployeeTaken) {
		t.Fatalf("rename: %v", err)
	}
	dir, err := o.RoomDirectory()
	if err != nil {
		t.Fatal(err)
	}
	dir.Profiles[0].Nickname = "Ｂob"
	if _, err := o.SaveRoomDirectory(dir); !errors.Is(err, errEmployeeTaken) {
		t.Fatalf("alias vs unprofiled name: %v", err)
	}
	_, end, err := svc.core.teams.begin("planning", time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := o.RoomSetArchived(a.ID, true); !errors.Is(err, errEmployeeBusy) {
		t.Fatalf("active coordinator: %v", err)
	}
	end()
	if _, err := svc.Start(a.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := o.RoomSetArchived(a.ID, true); err == nil || !strings.Contains(err.Error(), "session is still open") {
		t.Fatalf("active session: %v", err)
	}
	if ok, _ := svc.core.Tmux.HasSession("", a.TmuxSession); !ok {
		t.Fatal("archive must not kill a live session")
	}
}

func TestRoomEmployeeConcurrentHire(t *testing.T) {
	o, svc, req := employeeFixture(t)
	var wg sync.WaitGroup
	results := make(chan error, 10)
	for range 10 {
		wg.Go(func() {
			_, err := NewOrchService(o.core).RoomHire(req)
			results <- err
		})
	}
	wg.Wait()
	close(results)
	n := 0
	for err := range results {
		if err == nil {
			n++
		} else if !errors.Is(err, store.ErrRoomDirectoryChanged) {
			t.Error(err)
		}
	}
	agents, err := svc.List()
	if n != 1 || err != nil || len(agents) != 1 {
		t.Fatalf("concurrent hires: %d %+v %v", n, agents, err)
	}
}

func TestRoomEmployeeNoCannotBeSpoofed(t *testing.T) {
	o, svc, req := employeeFixture(t)
	for _, alias := range []string{"#123", "＃０００１", "#\u200b0\ufe0f01", "＃٢٣", "# 007"} {
		req.Nickname = alias
		if _, err := o.RoomHire(req); !errors.Is(err, errEmployeeInvalid) {
			t.Fatalf("accepted %q: %v", alias, err)
		}
		if _, err := svc.Save(store.Agent{Name: alias, WorkspaceID: req.WorkspaceID, Command: "codex"}); !errors.Is(err, errEmployeeInvalid) {
			t.Fatalf("accepted %q through agent service: %v", alias, err)
		}
	}
	req.Nickname = "Project #1"
	a, err := o.RoomHire(req)
	if err != nil {
		t.Fatal(err)
	}
	dir, err := o.RoomDirectory()
	if err != nil {
		t.Fatal(err)
	}
	dir.Profiles[0].Nickname = "＃０００１"
	if _, err := o.SaveRoomDirectory(dir); !errors.Is(err, errEmployeeInvalid) {
		t.Fatalf("profile reassigned: %v", err)
	}
	a.Name = "#123"
	if _, err := svc.Save(a); !errors.Is(err, errEmployeeInvalid) {
		t.Fatalf("renamed to employee number: %v", err)
	}
}

func TestRoomEmployeeArchivedLaunchRequestCannotRestart(t *testing.T) {
	o, svc, req := employeeFixture(t)
	ws, err := svc.core.Store.GetWorkspace(req.WorkspaceID)
	if err != nil {
		t.Fatal(err)
	}
	mux := svc.core.Tmux.(*launchMux)
	mux.createErr = errors.New("unavailable")
	request := uuid.NewString()
	launch := func() (QuickLaunch, error) {
		return svc.LaunchInDirRequest(ws.ServerID, ws.RemotePath, "codex", request)
	}
	first, err := launch()
	if err != nil || first.State != "pending" || first.AgentID == "" {
		t.Fatalf("receipt: %+v %v", first, err)
	}
	mux.createErr = nil
	if _, err := o.RoomSetArchived(first.AgentID, true); err != nil {
		t.Fatal(err)
	}
	if _, err := launch(); !errors.Is(err, store.ErrArchived) {
		t.Fatalf("replay: %v", err)
	}
	if len(mux.dirs) != 0 || len(mux.sent) != 0 {
		t.Fatal("pending request reopened a session")
	}
	if _, err := o.RoomSetArchived(first.AgentID, false); err != nil {
		t.Fatal(err)
	}
	if len(mux.dirs) != 0 {
		t.Fatal("restore restarted the agent")
	}
}

func TestRoomEmployeeBatchValidation(t *testing.T) {
	o, svc, req := employeeFixture(t)
	existing, err := o.RoomHire(req)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := o.RoomSetArchived(existing.ID, true); err != nil {
		t.Fatal(err)
	}
	before, err := o.RoomDirectory()
	if err != nil {
		t.Fatal(err)
	}
	req.Nickname, req.Revision = "Nova", before.Revision
	tests := []struct {
		name string
		edit func(*RoomHireRequest)
		want error
	}{
		{"duplicate row", func(r *RoomHireRequest) { r.Nickname = "ＮＯＶＡ" }, errEmployeeTaken},
		{"archived nickname", func(r *RoomHireRequest) { r.Nickname = existing.Name }, errEmployeeTaken},
		{"reserved ID", func(r *RoomHireRequest) { r.Nickname = "#012" }, errEmployeeInvalid},
		{"CLI", func(r *RoomHireRequest) { r.Command = "codex -q" }, nil},
		{"wrong workspace", func(r *RoomHireRequest) { r.WorkspaceID = uuid.NewString() }, nil},
		{"wrong room", func(r *RoomHireRequest) { r.RoomID = uuid.NewString() }, nil},
		{"unknown department", func(r *RoomHireRequest) { r.DepartmentID = uuid.NewString() }, nil},
		{"title", func(r *RoomHireRequest) { r.Title = strings.Repeat("x", 61) }, nil},
		{"changed revision", func(r *RoomHireRequest) { r.Revision-- }, store.ErrRoomDirectoryChanged},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			second := req
			second.Nickname = "Ben"
			tc.edit(&second)
			if saved, err := o.RoomHireBatch([]RoomHireRequest{req, second}); saved != nil || err == nil || tc.want != nil && !errors.Is(err, tc.want) {
				t.Fatalf("saved %v, error %v", saved, err)
			}
		})
	}
	for _, n := range []int{0, 51} {
		if _, err := o.RoomHireBatch(make([]RoomHireRequest, n)); err == nil || !strings.Contains(err.Error(), "1–50") {
			t.Fatalf("count %d: %v", n, err)
		}
	}
	dir, err := o.RoomDirectory()
	if err != nil || dir.Revision != before.Revision || len(dir.Profiles) != 1 {
		t.Fatalf("invalid batch changed roster: %+v, %v", dir, err)
	}
	if active, err := svc.List(); err != nil || len(active) != 0 {
		t.Fatalf("partial hires: %+v, %v", active, err)
	}
}

func TestRoomEmployeeBatchConcurrentHire(t *testing.T) {
	o, svc, first := employeeFixture(t)
	lead, err := o.RoomHire(first)
	if err != nil {
		t.Fatal(err)
	}
	dept, room := uuid.NewString(), uuid.NewString()
	d, err := o.RoomDirectory()
	if err != nil {
		t.Fatal(err)
	}
	d.Departments = []RoomDepartment{{ID: dept, Name: "研发"}}
	d.Groups = []RoomGroup{{ID: room, Name: "订单", LeaderID: lead.ID, MemberIDs: []string{lead.ID}}}
	d, err = o.SaveRoomDirectory(d)
	if err != nil {
		t.Fatal(err)
	}
	first.Nickname, first.RoomID, first.Revision, first.DepartmentID = "阿岚", room, d.Revision, dept
	second, third := first, first
	second.Nickname, second.Title, second.Command, second.Duty = "小满", "开发", "claude", "联调"
	third.Nickname, third.Command, third.Avatar, third.DepartmentID = "星野", "gemini", "🐼", ""
	requests := []RoomHireRequest{first, second, third}
	type result struct {
		saved []store.Agent
		err   error
	}
	results := make(chan result, 6)
	for range cap(results) {
		go func() {
			saved, err := NewOrchService(o.core).RoomHireBatch(requests)
			results <- result{saved, err}
		}()
	}
	var hires []store.Agent
	for range cap(results) {
		r := <-results
		if r.err == nil && hires == nil {
			hires = r.saved
		} else if !errors.Is(r.err, store.ErrRoomDirectoryChanged) || r.saved != nil {
			t.Errorf("unexpected concurrent result %+v", r)
		}
	}
	dir, err := o.RoomDirectory()
	if err != nil || dir.Revision != d.Revision+1 || len(dir.Profiles) != 4 || len(hires) != 3 || len(dir.Groups[0].MemberIDs) != 4 {
		t.Fatalf("roster %+v, hires %+v, %v", dir, hires, err)
	}
	avatars := map[string]bool{dir.Profiles[0].Avatar: true}
	sessions := map[string]bool{lead.TmuxSession: true}
	for i, a := range hires {
		profile, request := dir.Profiles[i+1], requests[i]
		if a.Name != request.Nickname || a.Command != request.Command || profile.Title != request.Title ||
			profile.Duty != request.Duty || profile.DepartmentID != request.DepartmentID || profile.AgentID != a.ID ||
			dir.Groups[0].MemberIDs[i+1] != a.ID || a.EmployeeNo != lead.EmployeeNo+int64(i)+1 ||
			avatars[profile.Avatar] || sessions[a.TmuxSession] || a.Archived {
			t.Fatalf("row %d: %+v, %+v", i+1, a, profile)
		}
		avatars[profile.Avatar], sessions[a.TmuxSession] = true, true
	}
	if dir.Profiles[3].Avatar != third.Avatar || len(svc.core.Tmux.(*launchMux).dirs) != 0 {
		t.Fatal("lost explicit avatar or started a session")
	}
}

func TestRoomEmployeePortraitPool(t *testing.T) {
	counts := map[string]int{"🐼": 1, "portrait:4": 1}
	for i := 0; i < 143; i++ {
		avatar := nextEmployeeAvatar(counts)
		if avatar == "" || counts[avatar] != 0 {
			t.Fatal("reused avatar before pool was exhausted", avatar)
		}
		counts[avatar]++
	}
	for i := 0; i < 144; i++ {
		avatar := nextEmployeeAvatar(counts)
		if counts[avatar] != 1 || avatar == "🐼" {
			t.Fatal("unbalanced avatar fallback", avatar)
		}
		counts[avatar]++
	}
}
