package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

// Coordinates are canvas units. They never participate in execution order.
type WorkflowPosition struct {
	X int `json:"x"`
	Y int `json:"y"`
}

// Templates suggest people and defaults. Execution always resolves the actual
// member IDs, rooms and permissions in TeamPlan, then requires TeamStart.
type WorkflowStep struct {
	TeamAssignment
	Handoffs     []HandoffRule     `json:"handoffs,omitempty"`
	ReturnRules  []ReturnRule      `json:"returnRules,omitempty"`
	NodeID       string            `json:"nodeId,omitempty"`
	Position     *WorkflowPosition `json:"position,omitempty"`
	DepartmentID string            `json:"departmentId,omitempty"`
	MemberIDs    []string          `json:"memberIds,omitempty"`
	Name         string            `json:"name"`
	Role         string            `json:"role"`
	Gate         bool              `json:"gate"`
	RepairTo     []int             `json:"repairTo,omitempty"`
	AgentID      string            `json:"agentId"`
}

type WorkflowTemplate struct {
	MaxQuestions int            `json:"maxQuestions,omitempty"`
	MaxRepairs   int            `json:"maxRepairs,omitempty"`
	ID           string         `json:"id"`
	Name         string         `json:"name"`
	Rules        string         `json:"rules"`
	Clarify      bool           `json:"clarify"`
	Steps        []WorkflowStep `json:"steps"`
}

type WorkflowLibrary struct {
	Revision  int                `json:"revision"`
	Templates []WorkflowTemplate `json:"templates"`
}

type WorkflowStage struct {
	Handoffs     []HandoffRule `json:"handoffs,omitempty"`
	ReturnRules  []ReturnRule  `json:"returnRules,omitempty"`
	DepartmentID string        `json:"departmentId,omitempty"`
	Name         string        `json:"name"`
	Gate         bool          `json:"gate"`
	RepairTo     []int         `json:"repairTo,omitempty"`
}

// Store a snapshot on the run. Never look up the template again on a retry.
type WorkflowSpec struct {
	MaxQuestions int             `json:"maxQuestions,omitempty"`
	MaxRepairs   int             `json:"maxRepairs,omitempty"`
	Name         string          `json:"name"`
	Rules        string          `json:"rules"`
	Clarify      bool            `json:"clarify"`
	Steps        []WorkflowStage `json:"steps"`
}

func (w *WorkflowSpec) validate(n int) error {
	w.Name, w.Rules = strings.TrimSpace(w.Name), strings.TrimSpace(w.Rules)
	if w.Name == "" || !roomText(w.Name, 64, false) || !roomText(w.Rules, 2000, true) {
		return errors.New("provide a workflow name (1–64 characters) and standards up to 2000 characters")
	}
	if n < 1 || n > 12 || n != len(w.Steps) {
		return errors.New("provide 1–12 workflow steps with matching assignments")
	}
	if w.MaxQuestions < 0 || w.MaxQuestions > 10 || (!w.Clarify && w.MaxQuestions != 0) {
		return errors.New("approve up to 10 questions per step or disable questions")
	}
	for i := range w.Steps {
		step := &w.Steps[i]
		step.Name = strings.TrimSpace(step.Name)
		if step.Name == "" || !roomText(step.Name, 64, false) {
			return fmt.Errorf("step %d needs a name (1–64 characters)", i+1)
		}
		if step.DepartmentID != "" && !roomUUID(step.DepartmentID) {
			return fmt.Errorf("invalid department for step %d", i+1)
		}
	}
	return nil
}

// A shared template may have empty assignments or refer to staff who have
// since left a room. Validate its shape here. Only an explicit, expanded
// plan with current room and department membership may start work.
func (t WorkflowTemplate) validateCanvas() error {
	nodes := map[string]bool{}
	total := 0
	for i, s := range t.Steps {
		if s.NodeID != "" {
			if !roomUUID(s.NodeID) || nodes[s.NodeID] {
				return fmt.Errorf("invalid or duplicate workflow node for step %d", i+1)
			}
			nodes[s.NodeID] = true
		}
		if p := s.Position; p != nil && (p.X < -50000 || p.X > 50000 || p.Y < -50000 || p.Y > 50000) {
			return fmt.Errorf("invalid canvas position for step %d", i+1)
		}
		if s.DepartmentID == "" && len(s.MemberIDs) != 0 || s.DepartmentID != "" && s.AgentID != "" {
			return fmt.Errorf("choose one employee or a department for step %d", i+1)
		}
		// Each unassigned node needs at least one slot at approval.
		total += max(1, len(s.MemberIDs))
		if total > 12 {
			return errors.New("department assignments exceed the 12-step workflow limit")
		}
		members := map[string]bool{}
		for _, id := range s.MemberIDs {
			if !roomUUID(id) || members[id] {
				return fmt.Errorf("invalid or duplicate department member for step %d", i+1)
			}
			members[id] = true
		}
	}
	return nil
}

func (o *OrchService) RoomWorkflows() (WorkflowLibrary, error) {
	rev, raw, err := o.core.Store.RoomWorkflows()
	if err != nil {
		return WorkflowLibrary{}, err
	}
	lib := WorkflowLibrary{Revision: rev}
	err = json.Unmarshal([]byte(raw), &lib.Templates)
	return lib, err
}

func (o *OrchService) SaveRoomWorkflows(revision int, templates []WorkflowTemplate) (WorkflowLibrary, error) {
	if templates == nil || len(templates) > 32 || revision < 0 {
		return WorkflowLibrary{}, errors.New("expected a list of up to 32 workflow templates")
	}
	seen := map[string]bool{}
	for i := range templates {
		t := &templates[i]
		if !roomUUID(t.ID) || seen[t.ID] {
			return WorkflowLibrary{}, errors.New("workflow templates need distinct UUIDs")
		}
		seen[t.ID] = true
		n := len(t.Steps)
		if n < 1 || n > 12 {
			return WorkflowLibrary{}, errors.New("expected 1–12 workflow steps")
		}
		if err := t.validateCanvas(); err != nil {
			return WorkflowLibrary{}, err
		}
		spec := WorkflowSpec{Name: t.Name, Rules: t.Rules, Clarify: t.Clarify, MaxQuestions: t.MaxQuestions, MaxRepairs: t.MaxRepairs}
		assignments := make([]TeamAssignment, n)
		for j, s := range t.Steps {
			if s.AgentID != "" && !roomUUID(s.AgentID) || !roomText(s.Role, 120, false) || !roomText(s.Instruction, 4000, true) {
				return WorkflowLibrary{}, fmt.Errorf("invalid employee, role or instruction for step %d", j+1)
			}
			spec.Steps = append(spec.Steps, WorkflowStage{Name: s.Name, Gate: s.Gate, RepairTo: s.RepairTo, DepartmentID: s.DepartmentID, Handoffs: s.Handoffs, ReturnRules: s.ReturnRules})
			assignments[j] = s.TeamAssignment
		}
		if err := spec.validate(n); err != nil {
			return WorkflowLibrary{}, err
		}
		r := teamRecord{TeamRun: TeamRun{Workflow: &spec, Tasks: make([]TeamTask, n)}}
		r.Status = "draft"
		for j, step := range t.Steps {
			r.Tasks[j].AgentID = step.AgentID
			r.Tasks[j].TeamAssignment = step.TeamAssignment
		}
		if err := r.validateHandoffs(t.Steps); err != nil {
			return WorkflowLibrary{}, err
		}
		if err := r.applyAssignments(assignments); err != nil {
			return WorkflowLibrary{}, err
		}
		t.Name, t.Rules = spec.Name, spec.Rules
		for j := range t.Steps {
			t.Steps[j].Name = spec.Steps[j].Name
			t.Steps[j].TeamAssignment = r.Tasks[j].TeamAssignment
		}
	}
	raw, err := json.Marshal(templates)
	if err != nil {
		return WorkflowLibrary{}, err
	}
	if err = o.core.Store.SaveRoomWorkflows(revision, string(raw)); err != nil {
		return WorkflowLibrary{}, err
	}
	o.core.Emit("rooms:workflows", revision+1)
	return WorkflowLibrary{Revision: revision + 1, Templates: templates}, nil
}
