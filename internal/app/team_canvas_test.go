//go:build !windows

package app

import (
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func TestRoomWorkflowCanvasTemplate(t *testing.T) {
	o, req, _ := newTeamServiceTest(t)
	a, b := req.Members[0].AgentID, req.Members[1].AgentID
	dept := uuid.NewString()
	node := WorkflowStep{
		NodeID: uuid.NewString(), Position: &WorkflowPosition{X: -50000, Y: 50000},
		Name: "Department", DepartmentID: dept, MemberIDs: []string{a, b},
		TeamAssignment: TeamAssignment{Instruction: "Check both implementations", ReadOnly: true},
	}
	review := WorkflowStep{
		NodeID: uuid.NewString(), Position: &WorkflowPosition{},
		Name: "Review", AgentID: a, Gate: true, RepairTo: []int{1},
		TeamAssignment: TeamAssignment{Instruction: "Review", ReadOnly: true, DependsOn: []int{1}},
	}
	template := WorkflowTemplate{ID: uuid.NewString(), Name: "Canvas", Steps: []WorkflowStep{node, review}, MaxRepairs: 2}
	// Empty department selections can be completed later. A legacy template
	// must still round-trip without being assigned another node's metadata.
	unassigned := node
	unassigned.MemberIDs = nil
	plain := WorkflowStep{Name: "Legacy", AgentID: b, TeamAssignment: TeamAssignment{Instruction: "Check", ReadOnly: true}}
	if _, err := o.SaveRoomWorkflows(0, []WorkflowTemplate{template, {ID: uuid.NewString(), Name: "Other", Steps: []WorkflowStep{unassigned, plain}}}); err != nil {
		t.Fatal(err)
	}
	lib, err := o.RoomWorkflows()
	if err != nil || len(lib.Templates) != 2 || len(lib.Templates[0].Steps) != 2 {
		t.Fatal(lib, err)
	}
	stored := lib.Templates[0].Steps
	if got := stored[0]; got.NodeID != node.NodeID || got.Position == nil || *got.Position != *node.Position ||
		got.DepartmentID != dept || !slices.Equal(got.MemberIDs, []string{a, b}) || got.AgentID != "" {
		t.Fatalf("lost department module: %+v", got)
	}
	if got := stored[1]; got.AgentID != a || got.NodeID != review.NodeID || got.Position == nil || *got.Position != *review.Position ||
		!slices.Equal(got.DependsOn, []int{1}) || !slices.Equal(got.RepairTo, []int{1}) {
		t.Fatalf("lost review module: %+v", got)
	}
	if old := lib.Templates[1].Steps[1]; old.Position != nil || old.NodeID != "" || old.AgentID != b {
		t.Fatalf("legacy template changed: %+v", old)
	}
	for name, change := range map[string]func(*WorkflowStep){
		"bad node":         func(s *WorkflowStep) { s.NodeID = "not-an-id" },
		"duplicate node":   func(s *WorkflowStep) { s.NodeID = review.NodeID },
		"x overflow":       func(s *WorkflowStep) { s.Position = &WorkflowPosition{X: 50001} },
		"y overflow":       func(s *WorkflowStep) { s.Position = &WorkflowPosition{Y: -50001} },
		"bad department":   func(s *WorkflowStep) { s.DepartmentID = "unknown" },
		"mixed owners":     func(s *WorkflowStep) { s.AgentID = a },
		"no department":    func(s *WorkflowStep) { s.DepartmentID = "" },
		"bad member":       func(s *WorkflowStep) { s.MemberIDs = []string{"invalid"} },
		"duplicate member": func(s *WorkflowStep) { s.MemberIDs = []string{a, a} },
		"too many expanded assignments": func(s *WorkflowStep) {
			s.MemberIDs = make([]string, 12)
			for i := range s.MemberIDs {
				s.MemberIDs[i] = uuid.NewString()
			}
		},
	} {
		bad := template
		bad.Steps = []WorkflowStep{node, review}
		change(&bad.Steps[0])
		if _, err := o.SaveRoomWorkflows(lib.Revision, []WorkflowTemplate{bad}); err == nil {
			t.Fatalf("saved malformed canvas: %s", name)
		}
	}
}

func TestRoomWorkflowCanvasDepartmentApproval(t *testing.T) {
	o, req, ws := newTeamServiceTest(t)
	engineering, qa, group := uuid.NewString(), uuid.NewString(), uuid.NewString()
	dev, reviewer := req.Members[0].AgentID, req.Members[1].AgentID
	dir, err := o.SaveRoomDirectory(RoomDirectory{
		Departments: []RoomDepartment{{ID: engineering, Name: "Engineering"}, {ID: qa, Name: "QA", ParentID: engineering}},
		Profiles:    []RoomProfile{{AgentID: dev, DepartmentID: engineering}, {AgentID: reviewer, DepartmentID: qa}},
		Groups:      []RoomGroup{{ID: group, Name: "Engineering only", MemberIDs: []string{dev}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	req.Mode, req.Planner, req.RoomID, req.DirectoryRevision = "parallel", "manual", group, dir.Revision
	confirmRoomTargets(t, o, req.Members)
	req.Assignments = []TeamAssignment{{Instruction: "Build", ReadOnly: true}, {Instruction: "Check", ReadOnly: true, DependsOn: []int{1}}}
	req.Workflow = &WorkflowSpec{Name: "Delivery", Clarify: true, Steps: []WorkflowStage{
		{Name: "Build", DepartmentID: engineering}, {Name: "Check", DepartmentID: qa},
	}}
	if _, err := o.TeamPlan(req); err == nil || !strings.Contains(err.Error(), "not in this room") {
		t.Fatal("member from outside the room was not rejected", err)
	}
	req.RoomID = "all"
	req.Workflow.Steps[1].DepartmentID = engineering
	if _, err := o.TeamPlan(req); err == nil || !strings.Contains(err.Error(), "not in the selected department") {
		t.Fatal("parent department cannot claim a child department employee", err)
	}
	req.Workflow.Steps[1].DepartmentID = qa
	draft, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = o.TeamStart(draft.ID, draft.Revision, req.Assignments); err != nil {
		t.Fatal(err)
	}
	run := waitTeam(t, o, draft.ID, "review")
	o.core.teams.wg.Wait()
	if run.Workflow.Steps[0].DepartmentID != engineering || run.Workflow.Steps[1].DepartmentID != qa || len(run.Tasks) != 2 {
		t.Fatalf("department approval lost: %+v", run)
	}
	// Approve a second draft, then move the developer. No references,
	// permissions or workspace paths changed, only direct membership.
	pending, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	dir.Profiles[0].DepartmentID = qa
	if _, err = o.SaveRoomDirectory(dir); err != nil {
		t.Fatal(err)
	}
	if _, err = o.TeamStart(pending.ID, pending.Revision, req.Assignments); err == nil || !strings.Contains(err.Error(), "target changed") {
		t.Fatal("stale department at launch", err)
	}
	if _, err = o.TeamRetry(run.ID, run.Revision, 1, "fix"); err == nil || !strings.Contains(err.Error(), "target changed") {
		t.Fatal("stale department at retry", err)
	}
	previous, err := o.loadTeam(run.ID)
	if err != nil {
		t.Fatal(err)
	}
	in := previous.input(1)
	in.workflow.publish = func([]WorkflowExchange) error {
		t.Fatal("published a question to an employee who changed departments")
		return nil
	}
	if _, _, err := o.clarifyWorkflow(t.Context(), in, ws, roomContext{}, `HANDOFF_ASK {"step":1,"question":"Which interface?"}`); err == nil || !strings.Contains(err.Error(), "target changed") {
		t.Fatal("stale department during clarification", err)
	}
}
