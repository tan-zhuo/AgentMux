package app

import (
	"encoding/json"
	"slices"
	"testing"

	"agentmux/internal/store"
	"github.com/google/uuid"
)

func TestRoomRolesProjectAndLegacyEdits(t *testing.T) {
	o, a, b := newRoomFixture(t)
	db := o.core.Store
	projects, err := db.ListProjects()
	if err != nil {
		t.Fatal(err)
	}
	project := projects[0]
	other, err := db.SaveProject(store.Project{Name: project.Name})
	if err != nil {
		t.Fatal(err)
	}
	host, err := db.SaveServer(store.ServerInput{Kind: store.KindSSH, Name: "remote", Host: "example.invalid", Username: "dev", AuthType: store.AuthAgent})
	if err != nil {
		t.Fatal(err)
	}
	add := func(project, name string) string {
		t.Helper()
		ws, err := db.SaveWorkspace(store.Workspace{ProjectID: project, Name: name, ServerID: host.ID, RemotePath: "/srv/work"})
		if err != nil {
			t.Fatal(err)
		}
		employee, err := db.SaveAgent(store.Agent{WorkspaceID: ws.ID, Name: name, Command: "claude"})
		if err != nil {
			t.Fatal(err)
		}
		return employee.ID
	}
	remote, unrelated := add(project.ID, "remote"), add(other.ID, "other")
	g := RoomGroup{ID: uuid.NewString(), Name: "Release", MemberIDs: []string{a, b, remote, unrelated}, ProjectID: project.ID}
	for _, bad := range []map[string][]string{
		{"other": {a}}, {"pm": {a, b}}, {"tech": {a, b}}, {"backend": {a, a}},
		{"product": {a}, "qa": {a}}, {"ops": {unrelated}}, {"frontend": {uuid.NewString()}},
	} {
		g.Roles = bad
		if _, err := o.SaveRoomDirectory(RoomDirectory{Groups: []RoomGroup{g}}); err == nil {
			t.Fatalf("accepted invalid project roles: %v", bad)
		}
	}
	g.ProjectID, g.Roles = uuid.NewString(), nil
	if _, err := o.SaveRoomDirectory(RoomDirectory{Groups: []RoomGroup{g}}); err == nil {
		t.Fatal("accepted an unknown project")
	}
	g.ProjectID = project.ID
	g.Roles = map[string][]string{"pm": {a}, "backend": {b, remote}}
	d, err := o.SaveRoomDirectory(RoomDirectory{Groups: []RoomGroup{g}})
	if err != nil {
		t.Fatal(err)
	}
	// Rebuilding the group in an older client omits both new keys.
	d.Groups[0] = RoomGroup{ID: g.ID, Name: "Renamed", MemberIDs: []string{a, b, unrelated}}
	if _, err := o.SaveRoomDirectory(d); err == nil {
		t.Fatal("a legacy edit silently removed an assigned member")
	}
	d.Groups[0].MemberIDs = g.MemberIDs
	d, err = o.SaveRoomDirectory(d)
	if err != nil || d.Groups[0].ProjectID != project.ID || !slices.Equal(d.Groups[0].Roles["backend"], []string{b, remote}) {
		t.Fatalf("legacy edit lost authority checks: %+v %v", d, err)
	}
	if err := json.Unmarshal([]byte(`{"id":"`+g.ID+`","name":"Release","memberIds":["`+a+`"],"roles":{}}`), &d.Groups[0]); err != nil {
		t.Fatal(err)
	}
	d, err = o.SaveRoomDirectory(d)
	if err != nil || len(d.Groups[0].Roles) != 0 || d.Groups[0].ProjectID != project.ID {
		t.Fatalf("role clear should keep project: %+v %v", d, err)
	}
	if err := json.Unmarshal([]byte(`{"id":"`+g.ID+`","name":"Release","memberIds":["`+a+`"],"projectId":""}`), &d.Groups[0]); err != nil {
		t.Fatal(err)
	}
	d, err = o.SaveRoomDirectory(d)
	if err != nil || d.Groups[0].ProjectID != "" {
		t.Fatalf("explicit project clear failed: %+v %v", d, err)
	}
}

func TestRoomRolesArchiveDeletionAndRestore(t *testing.T) {
	o, a, b := newRoomFixture(t)
	projects, err := o.core.Store.ListProjects()
	if err != nil {
		t.Fatal(err)
	}
	g := RoomGroup{ID: uuid.NewString(), Name: "Development", MemberIDs: []string{a, b}, ProjectID: projects[0].ID,
		Roles: map[string][]string{"qa": {a, b}}}
	if _, err := o.SaveRoomDirectory(RoomDirectory{Groups: []RoomGroup{g}}); err != nil {
		t.Fatal(err)
	}
	if _, err := o.RoomSetArchived(a, true); err != nil {
		t.Fatal(err)
	}
	d, err := o.readRoomDirectory()
	if err != nil || !slices.Equal(d.Groups[0].Roles["qa"], []string{b}) {
		t.Fatalf("archive retained role in storage: %+v %v", d, err)
	}
	d.Groups[0].Roles["tech"] = []string{a}
	if _, err := o.SaveRoomDirectory(d); err == nil {
		t.Fatal("retired employee accepted")
	}
	if _, err := o.RoomSetArchived(a, false); err != nil {
		t.Fatal(err)
	}
	if err := o.core.Store.DeleteAgent(b); err != nil {
		t.Fatal(err)
	}
	d, err = o.RoomDirectory()
	if err != nil || len(d.Groups[0].Roles) != 0 || !slices.Equal(d.Groups[0].MemberIDs, []string{a}) {
		t.Fatalf("unexpected role after restoration or deletion: %+v %v", d, err)
	}
	if err := o.core.Store.DeleteProject(g.ProjectID); err != nil {
		t.Fatal(err)
	}
	d, err = o.RoomDirectory()
	if err != nil || d.Groups[0].ProjectID != g.ProjectID || len(d.Groups[0].MemberIDs) != 0 {
		t.Fatalf("deleted project broke or widened scope: %+v %v", d, err)
	}
	if _, err := o.SaveRoomDirectory(d); err != nil {
		t.Fatal(err)
	}
}
