package app

import "agentmux/internal/store"

// WorkboardRow extends the numeric-only capacity summary for the operator.
// Items cover only the requested room. A PM handling their own assignment
// is counted once in Load even though both queues show their respective duty.
type WorkboardRow struct {
	RoomCapacityRow
	Name     string          `json:"name"`
	Provider string          `json:"provider"`
	Load     int             `json:"load"`
	Waiting  int             `json:"waiting"`
	Blocked  int             `json:"blocked"`
	Overdue  int             `json:"overdue"`
	Items    []WorkboardItem `json:"items"`
}

type WorkboardItem struct {
	ForPM     bool   `json:"forPM"`
	RunID     string `json:"runId"`
	Goal      string `json:"goal"`
	Status    string `json:"status"`
	State     string `json:"state"`
	Reason    string `json:"reason"`
	Phase     string `json:"phase"`
	CI        string `json:"ci"`
	UpdatedAt int64  `json:"updatedAt"`
	DueAtMS   int64  `json:"dueAtMs"`
	Done      int    `json:"done"`
	Total     int    `json:"total"`
	Round     int    `json:"round"`
}

// A repeated owner has one item with multiple steps. During a handoff the
// speaker is active and the owner of the running step waits for the reply.
type workOwner struct {
	total, done                                         int
	forPM, active, handoff, reviewer, developer, repair bool
	failed, upstreamFailed, dependency                  bool
}

func (r capacityRun) owners(status string) map[string]*workOwner {
	owners := make(map[string]*workOwner, len(r.Tasks))
	get := func(id string) *workOwner {
		if owners[id] == nil {
			owners[id] = &workOwner{}
		}
		return owners[id]
	}
	if status == "scheduling" && r.Intake != nil && r.Intake.PMID != "" {
		get(r.Intake.PMID).forPM = true
	}
	// Workflow dependencies are one-based and refer only to earlier steps.
	stopped := make([]bool, len(r.Tasks))
	for i, t := range r.Tasks {
		owner := get(t.AgentID)
		owner.total++
		if i == 0 && r.Delivery != nil {
			owner.developer = true
		}
		switch t.Status {
		case "done":
			owner.done++
		case "failed", "cancelled":
			owner.failed = true
			stopped[i] = true
		case "pending", "blocked":
			stopped[i] = t.Status == "blocked"
			for _, step := range t.DependsOn {
				if step < 1 || step > i || stopped[step-1] {
					stopped[i] = true
					break
				}
				if r.Tasks[step-1].Status != "done" {
					owner.dependency = true
				}
			}
			if stopped[i] {
				owner.upstreamFailed = true
			}
		case "running":
			step := t.ActiveStep
			if step == 0 && t.Exchange != nil && t.Exchange.Answer == "" {
				step = t.Exchange.Step
			}
			if step > 0 && step <= len(r.Tasks) {
				speaker := get(r.Tasks[step-1].AgentID)
				speaker.active, speaker.handoff, owner.handoff = true, true, true
			} else {
				owner.active = true
				owner.reviewer = r.Delivery != nil && i > 0 || r.Workflow != nil && i < len(r.Workflow.Steps) && r.Workflow.Steps[i].Gate
				owner.repair = t.Attempt > 1 || owner.developer && r.Delivery.Round > 1
			}
		}
	}
	return owners
}

func (r capacityRun) item(info store.TeamInfo, owner *workOwner, now int64) WorkboardItem {
	item := WorkboardItem{RunID: info.ID, Goal: info.Goal, Status: info.Status, UpdatedAt: info.UpdatedAt, Done: owner.done, Total: owner.total, ForPM: owner.forPM}
	if d := r.Delivery; d != nil {
		item.Phase, item.CI, item.Round = d.Phase, d.CI, d.Round
	}
	if r.Intake != nil {
		item.DueAtMS = r.Intake.DueAtMS
	}
	item.State, item.Reason = r.classify(item, owner, now)
	return item
}

func (r capacityRun) classify(item WorkboardItem, owner *workOwner, now int64) (string, string) {
	if pendingAssignment(item.Status) {
		if r.Intake != nil && r.Intake.Problem != "" {
			return "blocked", "schedule_failed"
		}
		if item.Status == "scheduled" && item.DueAtMS > 0 && item.DueAtMS <= now {
			return "blocked", "overdue"
		}
		return "waiting", item.Status
	}
	if item.Status == "review" {
		return "review", "acceptance"
	}
	if item.Status == "running" && owner.active {
		switch {
		case owner.handoff:
			return "active", "handoff"
		case owner.reviewer:
			return "active", "review"
		case owner.repair:
			return "active", "repair"
		default:
			return "active", "running"
		}
	}
	if owner.failed {
		return "blocked", "failed"
	}
	if owner.upstreamFailed {
		return "blocked", "upstream_failed"
	}
	if d := r.Delivery; d != nil {
		if item.Phase == "ci" {
			switch item.CI {
			case "pending":
				if item.Status == "running" {
					return "waiting", "ci_pending"
				}
				return "blocked", "ci_pending"
			case "failed":
				return "blocked", "ci_failed"
			case "missing":
				return "blocked", "ci_missing"
			}
			if item.Status == "running" {
				return "waiting", "ci_pending"
			}
		}
		if item.Status == "failed" {
			if item.Phase == "review" {
				for _, event := range d.Events {
					if event.Kind == "changes" && event.Round == d.Round {
						return "blocked", "changes"
					}
				}
			}
			return "blocked", "failed"
		}
		if owner.developer && item.Phase == "review" {
			return "waiting", "review"
		}
	}
	if owner.handoff {
		return "waiting", "handoff"
	}
	// A failed peer does not turn finished independent work into a failure.
	if owner.done == owner.total {
		return "done", "finished"
	}
	if item.Status == "failed" {
		return "blocked", "failed"
	}
	if owner.dependency {
		return "waiting", "dependency"
	}
	return "waiting", "queued"
}

// A scheduled PM who also owns a stage has two duties but only one order.
// Include a running order in Waiting only if the worker has a step outstanding.
func (row *WorkboardRow) countLoad(item WorkboardItem, delta int) {
	counted := item.ForPM
	if item.ForPM {
		row.ForPM += delta
	}
	switch {
	case item.Status == "running" && item.State == "active":
		row.Active += delta
		counted = true
	case item.Status == "running" && item.State == "waiting" && item.Done < item.Total:
		row.Waiting += delta
		counted = true
	case pendingAssignment(item.Status) && item.Total > 0:
		row.Assigned += delta
		if item.Status == "scheduled" {
			row.Scheduled += delta
		}
		counted = true
	}
	if counted {
		row.Load += delta
	}
}
