//go:build !windows

package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"

	"agentmux/internal/store"
	"github.com/google/uuid"
)

func staffingMember(t *testing.T, staff Staffing, id string) StaffCandidate {
	t.Helper()
	for _, p := range staff.People {
		if p.ID == id {
			return p
		}
	}
	t.Fatalf("missing staff member %q", id)
	return StaffCandidate{}
}

func staffingSkill(t *testing.T, o *OrchService, project string) store.Skill {
	t.Helper()
	sk, err := o.core.Store.InsertSkill(store.Skill{
		Name:        "Private compatibility audit",
		Description: "Personal reference details",
		Trigger:     "private-trigger",
		Steps:       []store.SkillStep{{Order: 1, Description: "private-instruction"}},
		Status:      store.SkillActive, Scope: store.SkillProject, ProjectIDs: []string{project},
	})
	if err != nil {
		t.Fatal(err)
	}
	return sk
}

func TestRoomStaffingSkillsAndApproval(t *testing.T) {
	o, req, pm, _ := newPMTest(t)
	db := o.core.Store
	worker := &req.Members[0]
	d, err := o.RoomDirectory()
	if err != nil {
		t.Fatal(err)
	}
	g := &d.Groups[0]
	g.ProjectID = worker.ProjectID
	g.Roles = map[string][]string{"backend": {worker.AgentID}, "pm": {pm}}
	g.RoleSkills = map[string]string{"backend": "api-contract-v1", "pm": "sprint-plan-v1"}
	sk := staffingSkill(t, o, worker.ProjectID)
	d.Profiles[0].SkillIDs = []string{sk.ID}
	d, err = o.SaveRoomDirectory(d)
	if err != nil {
		t.Fatal(err)
	}
	req.DirectoryRevision = d.Revision
	read := func(want string) StaffCandidate {
		t.Helper()
		staff, err := o.RoomStaffing(req.RoomID)
		if err != nil {
			t.Fatal(err)
		}
		p := staffingMember(t, staff, worker.AgentID)
		if !p.Eligible || p.Stamp == "" || staff.PMID != pm || p.Role != "backend" || len(p.Skills) != 2 {
			t.Fatalf("unexpected staff %+v", p)
		}
		if r := p.Skills[0]; r.Kind != "role" || r.ID != "api-contract-v1" || r.Status != "ready" {
			t.Fatalf("unexpected preset %+v", r)
		}
		personal := p.Skills[1]
		if personal.Kind != "personal" || personal.Status != want {
			t.Fatalf("unexpected personal skill %+v", personal)
		}
		ready, invalid := p.counts()
		if want == "ready" {
			if ready != 2 || invalid != 0 || personal.Name != sk.Name || personal.ID != sk.ID {
				t.Fatal("active personal skill missing")
			}
		} else if ready != 1 || invalid != 1 {
			t.Fatal("unusable skill looked ready")
		}
		if want == "unavailable" && (personal.Name != "" || personal.ID != "") {
			t.Fatal("out of scope reference was disclosed")
		}
		raw, _ := json.Marshal(staff)
		if strings.Contains(string(raw), sk.Description) || strings.Contains(string(raw), sk.Trigger) || strings.Contains(string(raw), "private-instruction") {
			t.Fatal("operator summary includes private steps")
		}
		return p
	}
	active := read("ready")
	worker.SkillStamp = active.Stamp
	if err := db.TouchSkill(sk.ID); err != nil {
		t.Fatal(err)
	}
	if read("ready").Stamp != worker.SkillStamp {
		t.Fatal("usage statistics invalidated the approval")
	}
	plan, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	if plan.Tasks[0].SkillStamp != worker.SkillStamp {
		t.Fatal("lost operator approval")
	}
	sk.Steps[0].Description = "changed-private-instruction"
	sk, err = db.UpdateSkill(sk)
	if err != nil {
		t.Fatal(err)
	}
	if read("ready").Stamp == worker.SkillStamp {
		t.Fatal("content change retained stamp")
	}
	if _, err := o.TeamPlan(req); !errors.Is(err, errStaffChanged) {
		t.Fatalf("planned stale skill: %v", err)
	}
	if _, err := o.TeamSubmit(plan.ID, plan.Revision, req.Assignments, "todo", ""); !errors.Is(err, errStaffChanged) {
		t.Fatalf("submitted stale assignment: %v", err)
	}
	worker.SkillStamp = read("ready").Stamp
	plan, err = o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	if err = db.SetSkillStatus(sk.ID, store.SkillDisabled); err != nil {
		t.Fatal(err)
	}
	if read("inactive").Stamp == worker.SkillStamp {
		t.Fatal("inactive skill retained stamp")
	}
	if _, err = o.TeamSubmit(plan.ID, plan.Revision, req.Assignments, "todo", ""); !errors.Is(err, errStaffChanged) {
		t.Fatalf("disabled skill retained approval: %v", err)
	}
	if err = db.SetSkillStatus(sk.ID, store.SkillActive); err != nil {
		t.Fatal(err)
	}
	read("ready")
	sk.ProjectIDs = []string{uuid.NewString()}
	sk, err = db.UpdateSkill(sk)
	if err != nil {
		t.Fatal(err)
	}
	read("unavailable")
	sk.Scope, sk.ProjectIDs, sk.AgentTypes = store.SkillAgentType, nil, []string{"claude"}
	sk, err = db.UpdateSkill(sk)
	if err != nil {
		t.Fatal(err)
	}
	read("unavailable")
	sk.AgentTypes = []string{"codex"}
	if _, err = db.UpdateSkill(sk); err != nil {
		t.Fatal(err)
	}
	read("ready")
	if err = db.DeleteSkill(sk.ID); err != nil {
		t.Fatal(err)
	}
	read("unavailable")
}

func TestRoomStaffingCandidateScope(t *testing.T) {
	o, req, tech, _ := newPMTest(t)
	db := o.core.Store
	worker := req.Members[0]
	d, err := o.RoomDirectory()
	if err != nil {
		t.Fatal(err)
	}
	g := &d.Groups[0]
	g.ProjectID = worker.ProjectID
	g.Roles = map[string][]string{"backend": {worker.AgentID}, "tech": {tech}}
	project, err := db.SaveProject(store.Project{Name: "other"})
	if err != nil {
		t.Fatal(err)
	}
	other, err := db.SaveWorkspace(store.Workspace{ServerID: worker.ServerID, ProjectID: project.ID, Name: "other", RemotePath: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	add := func(name, workspace, command string) string {
		t.Helper()
		a, err := db.SaveAgent(store.Agent{Name: name, WorkspaceID: workspace, Command: command})
		if err != nil {
			t.Fatal(err)
		}
		return a.ID
	}
	absent := add("not in room", worker.WorkspaceID, "claude")
	moved := add("other project", other.ID, "codex")
	unsupported := add("bad CLI", worker.WorkspaceID, "custom-script")
	g.MemberIDs = append(g.MemberIDs, moved, unsupported)
	d, err = o.SaveRoomDirectory(d)
	if err != nil {
		t.Fatal(err)
	}
	staff, err := o.RoomStaffing(req.RoomID)
	if err != nil {
		t.Fatal(err)
	}
	if staff.TechID != tech || staff.TechCLI != "claude" || len(staff.People) != 3 || staff.Revision != d.Revision {
		t.Fatalf("unexpected tech roster %+v", staff)
	}
	if slices.ContainsFunc(staff.People, func(p StaffCandidate) bool { return p.ID == moved || p.ID == absent }) {
		t.Fatal("included unrelated employee")
	}
	if staffingMember(t, staff, unsupported).Eligible {
		t.Fatal("unsupported CLI considered available")
	}
	manager := StaffRef{ID: tech, Stamp: staffingMember(t, staff, tech).Stamp}
	task := TechRequest{Revision: staff.Revision, Manager: manager, Mode: "local", Goal: "Develop API", Steps: []TechStep{{Name: "Backend", Role: "backend"}}}
	for _, id := range []string{moved, absent, unsupported, worker.AgentID} {
		ref := StaffRef{ID: id, Stamp: "untrusted"}
		if id == unsupported || id == worker.AgentID {
			ref.Stamp = staffingMember(t, staff, id).Stamp
		}
		task.Steps[0].Candidates = []StaffRef{ref}
		_, err := o.techPlan(req.RoomID, task)
		if (err == nil) != (id == worker.AgentID) {
			t.Fatalf("unexpected staffing decision for %s: %v", id, err)
		}
	}
}

func staffDelivery(t *testing.T) (*deliveryFixture, RoomDirectory, store.Skill) {
	t.Helper()
	h := newDeliveryFixture(t)
	d, err := h.o.RoomDirectory()
	if err != nil {
		t.Fatal(err)
	}
	g := &d.Groups[0]
	sk := staffingSkill(t, h.o, g.ProjectID)
	d.Profiles = []RoomProfile{{AgentID: g.MemberIDs[0], Nickname: "Specialist", SkillIDs: []string{sk.ID}}}
	g.Roles = map[string][]string{"backend": {g.MemberIDs[0]}, "qa": {g.MemberIDs[1]}}
	g.RoleSkills = map[string]string{"backend": "api-contract-v1", "qa": "test-evidence-v1"}
	d, err = h.o.SaveRoomDirectory(d)
	if err != nil {
		t.Fatal(err)
	}
	options, err := h.s.DeliveryOptions(h.room)
	if err != nil {
		t.Fatal(err)
	}
	h.revision = options.Revision
	staff, err := h.o.RoomStaffing(h.room)
	if err != nil {
		t.Fatal(err)
	}
	for i, w := range []*DeliveryWorker{&h.input.Developer, &h.input.Reviewers[0], &h.input.Reviewers[1]} {
		member := staffingMember(t, staff, w.AccountID)
		w.SkillStamp = member.Stamp
		h.assertPublic(member)
		raw, _ := json.Marshal(member)
		if strings.Contains(string(raw), sk.ID) || strings.Contains(string(raw), sk.Name) || strings.Contains(string(raw), sk.Description) {
			t.Fatal("cloud candidate leaked personal skill")
		}
		if i == 0 && (len(member.Skills) != 2 || member.Skills[0].ID != "api-contract-v1" || member.Skills[1].Status != "private") {
			t.Fatalf("bad cloud candidate %+v", member)
		}
		if i == 2 && (len(member.Skills) != 0 || member.AgentID != "") {
			t.Fatal("standalone account inherited an employee's skills")
		}
	}
	return h, d, sk
}

func TestRoomStaffingCloudChecklistScope(t *testing.T) {
	h, d, sk := staffDelivery(t)
	g := d.Groups[0]
	dev, _ := g.preset("backend")
	qa, _ := g.preset("qa")
	h.s.turn = func(ctx context.Context, binding cloudBinding, model, branch, prompt string, session func(string) error) (string, error) {
		for _, private := range []string{sk.Name, sk.ID, sk.Trigger, sk.Description, sk.Steps[0].Description} {
			if strings.Contains(prompt, private) {
				return "", fmt.Errorf("private field sent to %s", binding.Account.Name)
			}
		}
		var input struct {
			Role *roomSkill `json:"projectRoleSkill"`
		}
		if err := json.Unmarshal([]byte(prompt[strings.LastIndexByte(prompt, '\n')+1:]), &input); err != nil {
			return "", err
		}
		name := binding.Account.Name
		expected := map[string]string{"Dev": dev.Name, "QA": qa.Name, "Ops": ""}[name]
		if expected == "" && input.Role != nil || expected != "" && (input.Role == nil || input.Role.Name != expected || len(input.Role.Steps) == 0 || len(input.Role.Constraints) == 0) {
			return "", fmt.Errorf("wrong role checklist for %s", name)
		}
		return h.turn(ctx, binding, model, branch, prompt, session)
	}
	h.start("accepted")
}

func TestRoomStaffingCloudRoleRevocation(t *testing.T) {
	h, d, _ := staffDelivery(t)
	h.s.turn = func(ctx context.Context, binding cloudBinding, model, branch, prompt string, session func(string) error) (string, error) {
		answer, err := h.turn(ctx, binding, model, branch, prompt, session)
		if err != nil {
			return "", err
		}
		d.Groups[0].RoleSkills = map[string]string{}
		_, err = h.o.SaveRoomDirectory(d)
		return answer, err
	}
	r := h.start("failed")
	if h.remote.commits != 0 || h.remote.opens != 0 || len(h.turns) != 1 || r.Delivery.Events[len(r.Delivery.Events)-1].Body != errStaffChanged.Error() {
		t.Fatalf("changed profile still dispatched: %+v", r.Delivery)
	}
}
