package app

import (
	"fmt"
	"slices"
)

// Rules attach to existing edges. A rule cannot add participants, dependencies,
// file transfers or permissions. Missing rules keep the legacy workflow policy.
type HandoffRule struct {
	From       int    `json:"from"`
	Mode       string `json:"mode"`
	Rounds     int    `json:"rounds,omitempty"`
	Criteria   string `json:"criteria,omitempty"`
	ReviewerID string `json:"reviewerId,omitempty"`
}

type ReturnRule struct {
	To       int    `json:"to"`
	Limit    int    `json:"limit"`
	Criteria string `json:"criteria,omitempty"`
}

func (s *WorkflowSpec) serial() bool {
	if s == nil {
		return false
	}
	if s.Clarify || s.MaxRepairs > 0 {
		return true
	}
	for _, step := range s.Steps {
		for _, h := range step.Handoffs {
			if h.Mode != "direct" {
				return true
			}
		}
	}
	return false
}

func (s WorkflowStage) rule(n int) HandoffRule {
	for _, rule := range s.Handoffs {
		if rule.From == n {
			return rule
		}
	}
	return HandoffRule{}
}

// A template uses module numbers and may contain unassigned modules. Execution
// uses concrete tasks. Check membership and separation on BOTH representations.
func (r *teamRecord) validateHandoffs(template []WorkflowStep) error {
	if len(r.Workflow.Steps) != len(r.Tasks) {
		return fmt.Errorf("workflow step count changed")
	}
	roster := func(i int) []string {
		if template != nil && template[i].DepartmentID != "" {
			return template[i].MemberIDs
		}
		if id := r.Tasks[i].AgentID; id != "" {
			return []string{id}
		}
		return nil
	}
	for i, s := range r.Workflow.Steps {
		seen := map[int]bool{}
		for _, h := range s.Handoffs {
			if h.From < 1 || h.From > i || seen[h.From] || !slices.Contains(r.Tasks[i].DependsOn, h.From) {
				return fmt.Errorf("step %d: handoff rules must reference distinct direct dependencies", i+1)
			}
			seen[h.From] = true
			if !roomText(h.Criteria, 1000, true) || h.Mode != "review" && h.ReviewerID != "" {
				return fmt.Errorf("step %d: invalid handoff criteria or reviewer", i+1)
			}
			switch h.Mode {
			case "direct":
				if h.Rounds != 0 {
					return fmt.Errorf("direct handoffs take no rounds")
				}
				continue
			case "clarify", "confirm", "review":
				if h.Rounds < 1 || h.Rounds > 10 {
					return fmt.Errorf("approve 1–10 handoff rounds for step %d", i+1)
				}
			default:
				return fmt.Errorf("unknown handoff mode for step %d", i+1)
			}
			if h.Mode == "clarify" {
				continue
			}
			source, destination := roster(h.From-1), roster(i)
			for _, id := range source {
				if slices.Contains(destination, id) {
					return fmt.Errorf("step %d: employees cannot confirm their own handoff", i+1)
				}
			}
			if h.Mode == "review" {
				inRun := false
				for j := range r.Tasks {
					if slices.Contains(roster(j), h.ReviewerID) {
						inRun = true
						break
					}
				}
				if !roomUUID(h.ReviewerID) || !inRun || slices.Contains(source, h.ReviewerID) || slices.Contains(destination, h.ReviewerID) {
					return fmt.Errorf("step %d: select an independent reviewer already in the workflow", i+1)
				}
			}
		}
		seen = map[int]bool{}
		for _, rule := range s.ReturnRules {
			if seen[rule.To] || !slices.Contains(s.RepairTo, rule.To) || rule.Limit < 1 || rule.Limit > 10 || !roomText(rule.Criteria, 1000, true) {
				return fmt.Errorf("step %d: invalid or duplicate return rule", i+1)
			}
			seen[rule.To] = true
		}
	}
	return nil
}

// Count a return only after it actually triggered a new attempt. Retrying
// a worker manually must never reset an exhausted automatic return budget.
func (r *teamRecord) returnExhausted(index, target int) bool {
	for _, rule := range r.Workflow.Steps[index].ReturnRules {
		if rule.To != target {
			continue
		}
		used := 0
		for _, prev := range r.Tasks[index].Previous {
			if prev.Repair != nil && prev.Repair.Step == target {
				used++
			}
		}
		return used >= rule.Limit
	}
	return false
}
