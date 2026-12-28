package app

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"agentmux/internal/store"
)

// A public return links a specific rejected review to the assigned repair
// attempt, even after a later failure or a second return to the same worker.
type WorkflowRepair struct {
	Step    int `json:"step"`
	Round   int `json:"round"`
	Attempt int `json:"attempt"`
}

// Private scheduler input. Never expose a patch as text to the reviewer, or
// insert user-authored feedback on behalf of an agent.
type repairRequest struct {
	Step     int    `json:"step"`
	Round    int    `json:"round"`
	Report   string `json:"report"`
	Criteria string `json:"criteria,omitempty"`
	target   int
	patch    string
}

// Forward dependencies stay a DAG. A return is a bounded invalidation of
// previously approved work and can only go to an ancestor of this review.
// Check after every edit, including at final approval.
func (r *teamRecord) validateRepairRoutes() error {
	spec := r.Workflow
	if len(spec.Steps) != len(r.Tasks) {
		return errors.New("workflow step count changed")
	}
	ancestors := make([]map[int]bool, len(r.Tasks))
	hasRoutes := false
	for i, stage := range spec.Steps {
		reachable := map[int]bool{}
		for _, d := range r.Tasks[i].DependsOn {
			reachable[d] = true
			for n := range ancestors[d-1] {
				reachable[n] = true
			}
		}
		ancestors[i] = reachable
		seen := map[int]bool{}
		for _, n := range stage.RepairTo {
			if !stage.Gate || !reachable[n] || seen[n] {
				return fmt.Errorf("step %d: returns require a review and distinct upstream steps", i+1)
			}
			seen[n] = true
			hasRoutes = true
		}
	}
	if spec.MaxRepairs < 0 || spec.MaxRepairs > 10 || (spec.MaxRepairs > 0) != hasRoutes {
		return errors.New("approve 1–10 automatic repair rounds for the selected routes")
	}
	return nil
}

func (r *teamRecord) repairCount() int {
	count := 0
	for _, t := range r.Tasks {
		for _, prev := range t.Previous {
			if prev.Repair != nil {
				count++
			}
		}
	}
	return count
}

func (r *teamRecord) returnForRepair(source, target, round int) *repairRequest {
	t := &r.Tasks[source]
	t.Repair = &WorkflowRepair{Step: target, Round: round, Attempt: r.Tasks[target-1].Attempt + 1}
	req := &repairRequest{Step: source + 1, Round: round, Report: t.Result, target: target, patch: r.Patches[target-1]}
	for _, rule := range r.Workflow.Steps[source].ReturnRules {
		if rule.To == target {
			req.Criteria = rule.Criteria
		}
	}
	r.resetFrom(target)
	return req
}

// A single, unambiguous final directive must follow actual evidence. An
// unknown destination, missing details or contradictory verdict stops the run.
func reviewVerdict(answer string) string {
	text := strings.TrimSpace(answer)
	i := strings.LastIndexByte(text, '\n')
	if i < 0 {
		return ""
	}
	prefix, last := text[:i], text[i+1:]
	if strings.TrimSpace(prefix) == "" {
		return ""
	}
	for _, line := range strings.Split(prefix, "\n") {
		s := strings.TrimSpace(line)
		if strings.HasPrefix(s, "[REVISE") || strings.HasPrefix(s, "[PASS]") || strings.HasPrefix(s, "TEAM_BLOCKED") || strings.HasPrefix(s, askMarker) {
			return ""
		}
	}
	return strings.TrimSpace(last)
}

func repairTarget(answer string, approved []int) int {
	verdict := reviewVerdict(answer)
	if verdict == "[REVISE]" && len(approved) == 1 {
		return approved[0]
	}
	for _, n := range approved {
		if verdict == fmt.Sprintf("[REVISE #%d]", n) {
			return n
		}
	}
	return 0
}

func (c *Core) restoreRepairPatch(ctx context.Context, ws store.Workspace, patch string) error {
	if err := checkTeamPatch(patch); err != nil {
		return err
	}
	_, err := c.teamGit(ctx, ws, teamLinkedTree+"git -c core.hooksPath=/dev/null -c apply.ignoreWhitespace=no apply --whitespace=nowarn -", patch)
	if err != nil {
		return fmt.Errorf("cannot restore prior patch for repair: %w", err)
	}
	return nil
}
