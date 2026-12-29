package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"agentmux/internal/store"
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
	RoomID       string         `json:"roomId,omitempty"`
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

// The administrator sees the entire catalog. Empty RoomID denotes a shared
// template, whereas "all" is the single built-in all-hands room.
type WorkflowCatalog struct {
	Revision          int                `json:"revision"`
	DirectoryRevision int                `json:"directoryRevision"`
	Templates         []WorkflowTemplate `json:"templates"`
	Defaults          map[string]string  `json:"defaults"`
}

// Only the server writes room generations. Neither the legacy array nor the
// catalog RPC can supply a generation for a deleted or rebound room.
type workflowSnapshot struct {
	Templates  []WorkflowTemplate `json:"templates"`
	Defaults   map[string]string  `json:"defaults"`
	RoomStamps map[string]string  `json:"roomStamps"`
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

func validateWorkflowTemplates(templates []WorkflowTemplate) error {
	seen := map[string]bool{}
	for i := range templates {
		t := &templates[i]
		if !roomUUID(t.ID) || seen[t.ID] {
			return errors.New("workflow templates need distinct UUIDs")
		}
		seen[t.ID] = true
		n := len(t.Steps)
		if n < 1 || n > 12 {
			return errors.New("expected 1–12 workflow steps")
		}
		if err := t.validateCanvas(); err != nil {
			return err
		}
		spec := WorkflowSpec{Name: t.Name, Rules: t.Rules, Clarify: t.Clarify, MaxQuestions: t.MaxQuestions, MaxRepairs: t.MaxRepairs}
		assignments := make([]TeamAssignment, n)
		for j, s := range t.Steps {
			if s.AgentID != "" && !roomUUID(s.AgentID) || !roomText(s.Role, 120, false) || !roomText(s.Instruction, 4000, true) {
				return fmt.Errorf("invalid employee, role or instruction for step %d", j+1)
			}
			spec.Steps = append(spec.Steps, WorkflowStage{Name: s.Name, Gate: s.Gate, RepairTo: s.RepairTo, DepartmentID: s.DepartmentID, Handoffs: s.Handoffs, ReturnRules: s.ReturnRules})
			assignments[j] = s.TeamAssignment
		}
		if err := spec.validate(n); err != nil {
			return err
		}
		r := teamRecord{TeamRun: TeamRun{Workflow: &spec, Tasks: make([]TeamTask, n)}}
		r.Status = "draft"
		for j, step := range t.Steps {
			r.Tasks[j].AgentID = step.AgentID
			r.Tasks[j].TeamAssignment = step.TeamAssignment
		}
		if err := r.validateHandoffs(t.Steps); err != nil {
			return err
		}
		if err := r.applyAssignments(assignments); err != nil {
			return err
		}
		t.Name, t.Rules = spec.Name, spec.Rules
		for j := range t.Steps {
			t.Steps[j].Name = spec.Steps[j].Name
			t.Steps[j].TeamAssignment = r.Tasks[j].TeamAssignment
		}
	}
	return nil
}

func validWorkflowDefault(templates []WorkflowTemplate, room, id string) bool {
	switch id {
	case "delivery", "confirmation", "regression", "compact", "enterprise":
		return true
	}
	for _, t := range templates {
		if t.ID == id && (t.RoomID == "" || t.RoomID == room) {
			return true
		}
	}
	return false
}

func (o *OrchService) readWorkflowCatalog() (WorkflowCatalog, map[string]string, error) {
	rev, raw, err := o.core.Store.RoomWorkflows()
	if err != nil {
		return WorkflowCatalog{}, nil, err
	}
	var saved workflowSnapshot
	if strings.HasPrefix(strings.TrimSpace(raw), "[") {
		// Pre-catalog databases stored a bare list of shared templates.
		err = json.Unmarshal([]byte(raw), &saved.Templates)
	} else {
		err = json.Unmarshal([]byte(raw), &saved)
	}
	if err != nil {
		return WorkflowCatalog{}, nil, err
	}
	if saved.Templates == nil {
		return WorkflowCatalog{}, nil, errors.New("invalid stored workflow catalog")
	}
	d, err := o.readRoomDirectory()
	if err != nil {
		return WorkflowCatalog{}, nil, err
	}
	stamps := map[string]string{"all": ""}
	for _, g := range d.Groups {
		stamps[g.ID] = g.ScopeStamp
	}
	current := func(room string) bool {
		// Empty stamps are valid for pre-existing groups and the all-hands
		// room. Check key presence on both sides before comparing values.
		stamp, exists := stamps[room]
		previous, bound := saved.RoomStamps[room]
		return exists && bound && previous == stamp
	}
	c := WorkflowCatalog{Revision: rev, DirectoryRevision: d.Revision,
		Templates: []WorkflowTemplate{}, Defaults: map[string]string{}}
	for _, t := range saved.Templates {
		if t.RoomID == "" || current(t.RoomID) {
			c.Templates = append(c.Templates, t)
		}
	}
	for room, id := range saved.Defaults {
		if current(room) && validWorkflowDefault(c.Templates, room, id) {
			c.Defaults[room] = id
		}
	}
	return c, stamps, nil
}

func (o *OrchService) WorkflowCatalog() (WorkflowCatalog, error) {
	c, _, err := o.readWorkflowCatalog()
	return c, err
}

// Legacy clients can safely edit only the shared subset. They never receive
// local templates whose roomId they would drop on the next save.
func (c WorkflowCatalog) shared() WorkflowLibrary {
	lib := WorkflowLibrary{Revision: c.Revision, Templates: []WorkflowTemplate{}}
	for _, t := range c.Templates {
		if t.RoomID == "" {
			lib.Templates = append(lib.Templates, t)
		}
	}
	return lib
}

func (o *OrchService) RoomWorkflows() (WorkflowLibrary, error) {
	c, err := o.WorkflowCatalog()
	return c.shared(), err
}

func (o *OrchService) SaveRoomWorkflows(revision int, templates []WorkflowTemplate) (WorkflowLibrary, error) {
	c, err := o.saveWorkflowCatalog(revision, 0, "", templates, "")
	return c.shared(), err
}

func (o *OrchService) SaveWorkflowCatalog(revision, directoryRevision int, roomID string, templates []WorkflowTemplate, defaultID string) (WorkflowCatalog, error) {
	if roomID == "" {
		return WorkflowCatalog{}, errors.New("choose a room to save workflow templates")
	}
	return o.saveWorkflowCatalog(revision, directoryRevision, roomID, templates, defaultID)
}

const workflowsPerScope = 32
const workflowCatalogLimit = 256

// A full replacement is limited to shared templates and one room. Scope
// changes require saving a copy with a fresh ID. This also protects an
// existing private template from a legacy shared-only replacement.
func (c *WorkflowCatalog) replace(room string, templates []WorkflowTemplate, defaultID string) error {
	if templates == nil || len(templates) > 2*workflowsPerScope {
		return errors.New("expected a list of up to 32 workflow templates per scope")
	}
	owners := make(map[string]string, len(c.Templates))
	merged := make([]WorkflowTemplate, 0, len(templates))
	for _, t := range c.Templates {
		owners[t.ID] = t.RoomID
	}
	counts := map[string]int{}
	for _, t := range templates {
		if t.RoomID != "" && t.RoomID != room {
			return errors.New("workflow template belongs to another room")
		}
		if owner, exists := owners[t.ID]; exists && owner != t.RoomID {
			return errors.New("workflow template scope cannot be changed, save a copy instead")
		}
		counts[t.RoomID]++
		if counts[t.RoomID] > workflowsPerScope {
			return errors.New("expected up to 32 workflow templates per scope")
		}
	}
	if err := validateWorkflowTemplates(templates); err != nil {
		return err
	}
	merged = append(merged, templates...)
	for _, t := range c.Templates {
		if t.RoomID != "" && t.RoomID != room {
			merged = append(merged, t)
		}
	}
	if len(merged) > workflowCatalogLimit {
		return errors.New("expected up to 256 workflow templates in the catalog")
	}
	// Names only need to be unique among templates visible together.
	// A shared name must therefore be free in every room, including those
	// omitted by the caller.
	names := map[string]map[string]bool{}
	for _, t := range merged {
		key := strings.ToLower(t.Name)
		scopes := names[key]
		if scopes == nil {
			scopes = map[string]bool{}
			names[key] = scopes
		} else if t.RoomID == "" || scopes[""] || scopes[t.RoomID] {
			return errors.New("workflow template names must be distinct within each room")
		}
		scopes[t.RoomID] = true
	}

	if room != "" {
		if defaultID == "" {
			delete(c.Defaults, room)
		} else if validWorkflowDefault(merged, room, defaultID) {
			c.Defaults[room] = defaultID
		} else {
			return errors.New("invalid default workflow for this room")
		}
	}
	// Removing a shared template must not leave any dangling defaults.
	for id, selected := range c.Defaults {
		if !validWorkflowDefault(merged, id, selected) {
			delete(c.Defaults, id)
		}
	}
	c.Templates = merged
	return nil
}

func (o *OrchService) saveWorkflowCatalog(revision, directoryRevision int, room string, templates []WorkflowTemplate, defaultID string) (WorkflowCatalog, error) {
	c, stamps, err := o.readWorkflowCatalog()
	if err != nil {
		return WorkflowCatalog{}, err
	}
	if revision != c.Revision {
		return WorkflowCatalog{}, store.ErrRoomWorkflowsChanged
	}
	if room != "" {
		if directoryRevision != c.DirectoryRevision {
			return WorkflowCatalog{}, store.ErrRoomDirectoryChanged
		}
		if _, exists := stamps[room]; !exists {
			return WorkflowCatalog{}, errors.New("room no longer exists")
		}
	}
	if err := c.replace(room, templates, defaultID); err != nil {
		return WorkflowCatalog{}, err
	}
	saved := workflowSnapshot{Templates: c.Templates, Defaults: c.Defaults, RoomStamps: map[string]string{}}
	for _, t := range c.Templates {
		if t.RoomID != "" {
			saved.RoomStamps[t.RoomID] = stamps[t.RoomID]
		}
	}
	for room := range c.Defaults {
		saved.RoomStamps[room] = stamps[room]
	}
	raw, err := json.Marshal(saved)
	if err != nil {
		return WorkflowCatalog{}, err
	}
	if err := o.core.Store.SaveWorkflowCatalog(c.Revision, c.DirectoryRevision, string(raw)); err != nil {
		return WorkflowCatalog{}, err
	}
	c.Revision++
	o.core.Emit("rooms:workflows", c.Revision)
	return c, nil
}
