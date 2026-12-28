package app

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"agentmux/internal/store"
	"agentmux/internal/webserve"
	"github.com/google/uuid"
	"github.com/zalando/go-keyring"
)

func newRoomFixture(t *testing.T) (*OrchService, string, string) {
	t.Helper()
	keyring.MockInit()
	svc, _, host := newLaunchTest(t)
	db := svc.core.Store
	project, err := db.SaveProject(store.Project{Name: "test"})
	if err != nil {
		t.Fatal(err)
	}
	ws, err := db.SaveWorkspace(store.Workspace{Name: "app", ProjectID: project.ID, ServerID: host, RemotePath: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	add := func(command string) string {
		a, err := db.SaveAgent(store.Agent{WorkspaceID: ws.ID, Name: "duplicate", Command: command})
		if err != nil {
			t.Fatal(err)
		}
		return a.ID
	}
	return NewOrchService(svc.core), add(`"/opt/test agent/Codex.exe" --flag`), add("gemini")
}

func TestRoomRegistryAndPersistence(t *testing.T) {
	o, a, b := newRoomFixture(t)
	// Exercise the same RPC names and JSON arguments as the desktop binder
	// with two HTTP clients attached to a temporary Linux/desktop core.
	hub := webserve.NewHub()
	o.core.SetEmitter(hub.Emit)
	token := uuid.NewString()
	server := httptest.NewServer(webserve.New(webserve.NewRegistry(o), hub, nil, token).Handler())
	defer server.Close()
	writer, reader := server.Client(), &http.Client{Timeout: 15 * time.Second}
	writer.Timeout = 15 * time.Second

	listen, err := http.NewRequest(http.MethodGet, server.URL+"/api/events", nil)
	if err != nil {
		t.Fatal(err)
	}
	listen.Header.Set("Authorization", "Bearer "+token)
	stream, err := reader.Do(listen)
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Body.Close()
	events := bufio.NewScanner(stream.Body)
	expectChange := func(id string) {
		t.Helper()
		// The event names only the room to reload, never the message or profile.
		if !events.Scan() || events.Text() != `data: {"name":"rooms:changed","data":"`+id+`"}` || !events.Scan() || events.Text() != "" {
			t.Fatalf("unexpected room event: %q, %v", events.Text(), events.Err())
		}
	}
	call := func(client *http.Client, method string, args ...any) string {
		t.Helper()
		input, err := json.Marshal(map[string]any{"name": "agentmux/internal/app.OrchService." + method, "args": args})
		if err != nil {
			t.Fatal(err)
		}
		req, err := http.NewRequest(http.MethodPost, server.URL+"/api/call", bytes.NewReader(input))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Authorization", "Bearer "+token)
		resp, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		result, err := io.ReadAll(resp.Body)
		if err != nil || resp.StatusCode != http.StatusOK {
			t.Fatalf("%s: HTTP %d: %s, %v", method, resp.StatusCode, result, err)
		}
		return string(result)
	}
	if got := call(reader, "RoomDirectory"); got != `{"revision":0,"profiles":[],"groups":[],"departments":[],"projectKnowledge":[]}` {
		t.Fatal(got)
	}
	g := RoomGroup{ID: uuid.NewString(), Name: "Delivery", MemberIDs: []string{a, b}, LeaderID: b}
	dir := RoomDirectory{Groups: []RoomGroup{g}, Profiles: []RoomProfile{{AgentID: b, Nickname: "Leader"}}}
	saved := call(writer, "SaveRoomDirectory", dir)
	expectChange("")
	if !strings.Contains(saved, `"revision":1`) || call(reader, "RoomDirectory") != saved {
		t.Fatal(saved)
	}
	if _, err := o.SaveRoomDirectory(dir); !errors.Is(err, store.ErrRoomDirectoryChanged) {
		t.Fatal("stale edit accepted")
	}
	note := call(writer, "RoomPost", g.ID, "  @Leader status?  ")
	expectChange(g.ID)
	if !strings.Contains(note, `"runId":""`) || !strings.Contains(note, "@Leader status?") || call(reader, "RoomMessages", g.ID, 0) != "["+note+"]" {
		t.Fatal(note)
	}
	if runs, err := o.TeamRuns(); err != nil || len(runs) > 0 || o.Config().Enabled {
		t.Fatalf("ordinary note started orchestration: %+v %v", runs, err)
	}
	db, err := store.Open()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	other := NewOrchService(&Core{Store: db})
	next, err := other.RoomDirectory()
	if err != nil || len(next.Profiles) != 1 || next.Profiles[0].AgentID != b || next.Profiles[0].Nickname != "Leader" {
		t.Fatalf("reopened %+v %v", next, err)
	}
	if m, err := other.RoomMessages(g.ID, 0); err != nil || len(m) != 1 || m[0].Text != "@Leader status?" {
		t.Fatalf("reopened notes: %v %v", m, err)
	}
	// A second device sees the same selections and can undo them. Events
	// carry identifiers only, independent of the selected sticker or emoji.
	var sticker store.RoomMessage
	if err := json.Unmarshal([]byte(call(writer, "RoomSticker", g.ID, "fox-16")), &sticker); err != nil || sticker.Sticker != "fox-16" {
		t.Fatalf("invalid sticker RPC response: %+v %v", sticker, err)
	}
	expectChange(g.ID)
	for _, selectIt := range []bool{true, false} {
		sender, viewer := writer, reader
		if !selectIt {
			sender, viewer = reader, writer
		}
		result := call(sender, "RoomReact", g.ID, sticker.ID, "", 0, "❤️", selectIt)
		expectChange(g.ID)
		expected, _ := json.Marshal(map[string]any{"roomId": g.ID, "messageId": sticker.ID})
		if !events.Scan() || events.Text() != `data: {"name":"rooms:reaction","data":`+string(expected)+"}" || !events.Scan() || events.Text() != "" {
			t.Fatalf("invalid reaction event: %q, %v", events.Text(), events.Err())
		}
		if call(viewer, "RoomMessage", g.ID, sticker.ID) != result || strings.Contains(result, "❤️") != selectIt {
			t.Fatalf("out-of-sync selection: %s", result)
		}
		persisted, err := other.RoomMessage(g.ID, sticker.ID)
		if err != nil || persisted.Sticker != "fox-16" || (len(persisted.Reactions) > 0) != selectIt {
			t.Fatalf("reopened message: %+v %v", persisted, err)
		}
	}
	next.Groups = nil
	if _, err := other.SaveRoomDirectory(next); err != nil {
		t.Fatal(err)
	}
	if _, err := o.RoomPost(g.ID, "old channel"); err == nil {
		t.Fatal("posted to deleted room")
	}
	if _, err := o.RoomMessages(g.ID, 0); err == nil {
		t.Fatal("read from deleted room")
	}
	if _, err := o.RoomReact(g.ID, sticker.ID, "", 0, "👍", true); err == nil {
		t.Fatal("reacted to deleted sticker")
	}
	if _, err := o.RoomMessages("all", -1); err == nil {
		t.Fatal("negative cursor accepted")
	}
	for _, bad := range []string{"  ", "bad\x1b", strings.Repeat("字", 4001)} {
		if _, err := o.RoomPost("all", bad); err == nil {
			t.Fatal("invalid message accepted")
		}
	}
}

func TestRoomRelationships(t *testing.T) {
	o, a, b := newRoomFixture(t)
	dep, child, room := uuid.NewString(), uuid.NewString(), uuid.NewString()
	newDir := func() RoomDirectory {
		return RoomDirectory{
			Departments: []RoomDepartment{{ID: dep, Name: "Engineering"}, {ID: child, Name: "Tools", ParentID: dep}},
			Groups:      []RoomGroup{{ID: room, Name: "Release", MemberIDs: []string{a, b}, LeaderID: a}},
			Profiles:    []RoomProfile{{AgentID: a, Nickname: "Chen", Title: "VP", DepartmentID: dep}, {AgentID: b, Nickname: "Lin", ManagerID: a, DepartmentID: child}},
		}
	}
	for _, bad := range []func(*RoomDirectory){
		func(d *RoomDirectory) { d.Departments[0].ParentID = child },
		func(d *RoomDirectory) { d.Departments[1].ParentID = uuid.NewString() },
		func(d *RoomDirectory) { d.Departments[0].ID = child },
		func(d *RoomDirectory) { d.Profiles[0].ManagerID = b },
		func(d *RoomDirectory) { d.Profiles[1].ManagerID = b },
		func(d *RoomDirectory) { d.Profiles[0].AgentID = b },
		func(d *RoomDirectory) { d.Profiles[0].ManagerID = uuid.NewString() },
		func(d *RoomDirectory) { d.Profiles[0].Nickname = " lin " },
		func(d *RoomDirectory) { d.Profiles[0].Nickname = "@everyone" },
		func(d *RoomDirectory) { d.Profiles[0].DepartmentID = uuid.NewString() },
		func(d *RoomDirectory) { d.Groups[0].MemberIDs = []string{b} },
		func(d *RoomDirectory) { d.Groups[0].MemberIDs = []string{a, a} },
		func(d *RoomDirectory) { d.Groups[0].MemberIDs = []string{a, uuid.NewString()} },
		func(d *RoomDirectory) { d.Groups[0].ID = "all" },
		func(d *RoomDirectory) { d.Groups = append(d.Groups, d.Groups[0]) },
	} {
		d := newDir()
		bad(&d)
		if _, err := o.SaveRoomDirectory(d); err == nil {
			t.Fatalf("accepted %+v", d)
		}
	}
	dir, err := o.SaveRoomDirectory(newDir())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := dir.member(room, uuid.NewString()); err == nil {
		t.Fatal("non-member admitted")
	}
	if err := o.core.Store.DeleteAgent(a); err != nil {
		t.Fatal(err)
	}
	clean, err := o.RoomDirectory()
	if err != nil || len(clean.Profiles) != 1 || clean.Profiles[0].ManagerID != "" || clean.Groups[0].LeaderID != "" || !slices.Equal(clean.Groups[0].MemberIDs, []string{b}) {
		t.Fatalf("stale references %+v %v", clean, err)
	}
	dir.Groups[0].Name = "Rename"
	if _, err := o.SaveRoomDirectory(dir); err != nil {
		t.Fatal(err)
	}
}

func TestRoomKnowledgeScopes(t *testing.T) {
	o, a, b := newRoomFixture(t)
	db := o.core.Store
	sk, err := db.InsertSkill(store.Skill{Name: "checklist", Status: store.SkillActive, Scope: store.SkillAgentType, AgentTypes: []string{"codex"}})
	if err != nil {
		t.Fatal(err)
	}
	m, err := db.InsertMemory(store.Memory{Body: "private", Scope: store.ScopeAgent, AgentID: a})
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range []RoomProfile{
		{AgentID: b, MemoryIDs: []string{m.ID}},
		{AgentID: b, SkillIDs: []string{sk.ID}},
		{AgentID: a, MemoryIDs: []string{m.ID, m.ID}},
		{AgentID: a, SkillIDs: []string{"missing"}},
	} {
		if _, err := o.SaveRoomDirectory(RoomDirectory{Profiles: []RoomProfile{p}}); err == nil {
			t.Fatalf("accepted %+v", p)
		}
	}
	p := RoomProfile{AgentID: a, MemoryIDs: []string{m.ID}, SkillIDs: []string{sk.ID}}
	before, err := o.SaveRoomDirectory(RoomDirectory{Profiles: []RoomProfile{p}})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.SetSkillStatus(sk.ID, store.SkillDisabled); err != nil {
		t.Fatal(err)
	}
	if err := db.DeleteMemory(m.ID); err != nil {
		t.Fatal(err)
	}
	if _, _, err := o.resolveRoomReferences(p, RoomProfile{}); err == nil {
		t.Fatal("inactive skill resolved")
	}
	current, err := o.RoomDirectory()
	if err != nil || len(current.Profiles[0].SkillIDs) != 0 || len(current.Profiles[0].MemoryIDs) != 0 {
		t.Fatalf("stale knowledge %+v %v", current, err)
	}
	before.Profiles[0].Title = "Leader"
	after, err := o.SaveRoomDirectory(before)
	if err != nil || len(after.Profiles[0].SkillIDs) != 0 || len(after.Profiles[0].MemoryIDs) != 0 {
		t.Fatalf("unrelated edit: %+v %v", after, err)
	}
}
