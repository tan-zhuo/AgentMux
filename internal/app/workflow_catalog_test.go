//go:build !windows

package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"testing"

	"agentmux/internal/store"
	"github.com/google/uuid"
)

func catalogTemplate(room, name string) WorkflowTemplate {
	return WorkflowTemplate{
		ID: uuid.NewString(), RoomID: room, Name: name,
		Steps: []WorkflowStep{{Name: "Review", TeamAssignment: TeamAssignment{ReadOnly: true, Instruction: "Review coverage"}}},
	}
}

func TestWorkflowCatalogMigrationAndIsolation(t *testing.T) {
	o, req, _ := newTeamServiceTest(t)
	room := uuid.NewString()
	d, err := o.SaveRoomDirectory(RoomDirectory{Groups: []RoomGroup{{
		ID: room, Name: "Engineering", MemberIDs: []string{req.Members[0].AgentID},
	}}})
	if err != nil {
		t.Fatal(err)
	}
	shared := catalogTemplate("", "Shared")
	legacy, err := json.Marshal([]WorkflowTemplate{shared})
	if err != nil {
		t.Fatal(err)
	}
	if err := o.core.Store.SaveRoomWorkflows(0, string(legacy)); err != nil {
		t.Fatal(err)
	}
	c, err := o.WorkflowCatalog()
	if err != nil || c.Revision != 1 || c.DirectoryRevision != d.Revision || len(c.Templates) != 1 ||
		c.Templates[0].ID != shared.ID || c.Defaults == nil || len(c.Defaults) != 0 {
		t.Fatalf("read legacy catalog: %+v %v", c, err)
	}
	local := catalogTemplate(room, "Review")
	all := catalogTemplate("all", "Review") // distinct scopes can reuse the name
	c, err = o.SaveWorkflowCatalog(c.Revision, d.Revision, room, []WorkflowTemplate{local, shared}, local.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := o.SaveWorkflowCatalog(c.Revision-1, d.Revision, "all", []WorkflowTemplate{}, ""); !errors.Is(err, store.ErrRoomWorkflowsChanged) {
		t.Fatalf("accepted stale catalog: %v", err)
	}
	// A different room sees shared templates in the editor, but cannot
	// update, republish or select this room's private template.
	impersonation := local
	impersonation.RoomID = "all"
	republish := local
	republish.RoomID = ""
	for name, list := range map[string][]WorkflowTemplate{
		"foreign": {local}, "overwrite": {impersonation}, "republish": {republish},
		"duplicate ID": {shared, shared}, "duplicate name": {shared, catalogTemplate("all", " shared ")},
		"hidden collision": {catalogTemplate("", " REVIEW ")}, "missing list": nil,
	} {
		if _, err := o.SaveWorkflowCatalog(c.Revision, d.Revision, "all", list, ""); err == nil {
			t.Errorf("accepted %s", name)
		}
	}
	for _, id := range []string{local.ID, "blank", "unsupported", uuid.NewString()} {
		if _, err := o.SaveWorkflowCatalog(c.Revision, d.Revision, "all", []WorkflowTemplate{shared}, id); err == nil {
			t.Errorf("accepted invalid default %s", id)
		}
	}
	for _, id := range []string{"", uuid.NewString()} {
		if _, err := o.SaveWorkflowCatalog(c.Revision, d.Revision, id, []WorkflowTemplate{shared}, ""); err == nil {
			t.Errorf("accepted missing room %q", id)
		}
	}
	c, err = o.SaveWorkflowCatalog(c.Revision, d.Revision, "all", []WorkflowTemplate{all, shared}, shared.ID)
	if err != nil || len(c.Templates) != 3 || !maps.Equal(c.Defaults, map[string]string{"all": shared.ID, room: local.ID}) {
		t.Fatalf("lost another room's template or default: %+v %v", c, err)
	}
	lib, err := o.RoomWorkflows()
	if err != nil || len(lib.Templates) != 1 || lib.Templates[0].ID != shared.ID {
		t.Fatalf("legacy read leaked a scoped template: %+v %v", lib, err)
	}
	for _, template := range []WorkflowTemplate{local, republish} {
		if _, err := o.SaveRoomWorkflows(lib.Revision, []WorkflowTemplate{template}); err == nil {
			t.Fatal("legacy writer modified a scoped template")
		}
	}
	lib.Templates[0].Name = "New shared name"
	lib, err = o.SaveRoomWorkflows(lib.Revision, lib.Templates)
	if err != nil || len(lib.Templates) != 1 {
		t.Fatalf("legacy writer: %+v %v", lib, err)
	}
	got, err := o.WorkflowCatalog()
	if err != nil || len(got.Templates) != 3 || !maps.Equal(got.Defaults, c.Defaults) {
		t.Fatalf("legacy save discarded scoped data: %+v %v", got, err)
	}
	// Both rooms now select the same shared template. Removing it cleans
	// every reference in one write, including rooms omitted from the save.
	c, err = o.SaveWorkflowCatalog(got.Revision, d.Revision, room, []WorkflowTemplate{shared, local}, shared.ID)
	if err != nil || len(c.Defaults) != 2 {
		t.Fatal(c, err)
	}
	c, err = o.SaveWorkflowCatalog(c.Revision, d.Revision, room, []WorkflowTemplate{local}, "")
	if err != nil || len(c.Defaults) != 0 || len(c.Templates) != 2 {
		t.Fatalf("orphan default: %+v %v", c, err)
	}
	if _, err := o.SaveRoomWorkflows(c.Revision, []WorkflowTemplate{}); err != nil {
		t.Fatal(err)
	}
	got, err = o.WorkflowCatalog()
	if err != nil || len(got.Templates) != 2 || len(got.Defaults) != 0 {
		t.Fatalf("legacy empty list deleted room data: %+v %v", got, err)
	}
}

func TestWorkflowCatalogScopeStampAndDefaults(t *testing.T) {
	o, req, ws := newTeamServiceTest(t)
	c, err := o.WorkflowCatalog()
	if err != nil || c.Templates == nil || c.Defaults == nil || c.DirectoryRevision != 0 {
		t.Fatalf("empty catalog: %+v %v", c, err)
	}
	for _, id := range []string{"delivery", "confirmation", "regression", "compact", "enterprise", ""} {
		c, err = o.SaveWorkflowCatalog(c.Revision, 0, "all", []WorkflowTemplate{}, id)
		if err != nil || c.Defaults["all"] != id || id == "" && len(c.Defaults) != 0 {
			t.Fatalf("preset %q: %+v %v", id, c, err)
		}
	}
	room := uuid.NewString()
	group := RoomGroup{ID: room, Name: "First", MemberIDs: []string{req.Members[0].AgentID}}
	d := RoomDirectory{Groups: []RoomGroup{group}}
	saveDirectory := func() {
		t.Helper()
		d, err = o.SaveRoomDirectory(d)
		if err != nil {
			t.Fatal(err)
		}
	}
	saveDirectory()
	shared := catalogTemplate("", "Shared")
	local := catalogTemplate(room, "Local")
	if _, err := o.SaveWorkflowCatalog(c.Revision, 0, room, []WorkflowTemplate{local}, local.ID); !errors.Is(err, store.ErrRoomDirectoryChanged) {
		t.Fatalf("stale roster: %v", err)
	}
	c, err = o.SaveWorkflowCatalog(c.Revision, d.Revision, room, []WorkflowTemplate{local, shared}, "delivery")
	if err != nil {
		t.Fatal(err)
	}
	d.Groups[0].Name = "Renamed"
	saveDirectory()
	c, err = o.WorkflowCatalog()
	if err != nil || len(c.Templates) != 2 || c.Defaults[room] != "delivery" {
		t.Fatalf("rename changed room scope: %+v %v", c, err)
	}
	verifyIsolated := func() {
		t.Helper()
		got, err := o.WorkflowCatalog()
		if err != nil || len(got.Templates) != 1 || got.Templates[0].ID != shared.ID || len(got.Defaults) != 0 || got.DirectoryRevision != d.Revision {
			t.Fatalf("retired room data leaked: %+v %v", got, err)
		}
		if _, err := o.SaveWorkflowCatalog(c.Revision, c.DirectoryRevision, room, []WorkflowTemplate{local}, local.ID); !errors.Is(err, store.ErrRoomDirectoryChanged) {
			t.Fatalf("stale save reintroduced a retired binding: %v", err)
		}
	}
	d.Groups[0].ProjectID = ws.ProjectID
	saveDirectory()
	verifyIsolated()
	c, err = o.SaveWorkflowCatalog(c.Revision, d.Revision, room, []WorkflowTemplate{local, shared}, shared.ID)
	if err != nil {
		t.Fatal(err)
	}
	group = d.Groups[0]
	d.Groups = []RoomGroup{}
	saveDirectory()
	verifyIsolated()
	d.Groups = []RoomGroup{group} // even a supplied old stamp cannot resurrect a binding
	saveDirectory()
	verifyIsolated()
}

func TestWorkflowCatalogTemplateLimits(t *testing.T) {
	c := WorkflowCatalog{Defaults: map[string]string{}}
	templates := []WorkflowTemplate{}
	for i := range 32 {
		templates = append(templates, catalogTemplate("", fmt.Sprintf("Shared %d", i)))
	}
	if err := c.replace("", append(templates, catalogTemplate("", "Overflow")), ""); err == nil {
		t.Fatal("accepted more than 32 shared templates")
	}
	for n := range 7 {
		room := uuid.NewString()
		batch := append([]WorkflowTemplate{}, templates...)
		for i := range 32 {
			batch = append(batch, catalogTemplate(room, fmt.Sprintf("Local %d", i)))
		}
		if err := c.replace(room, batch, ""); err != nil {
			t.Fatalf("batch %d: %v", n, err)
		}
	}
	if len(c.Templates) != 256 {
		t.Fatalf("lost templates: %d", len(c.Templates))
	}
	room := uuid.NewString()
	if err := c.replace(room, append(templates, catalogTemplate(room, "Overflow")), ""); err == nil {
		t.Fatal("accepted more than 256 templates")
	}
}
