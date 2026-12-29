package app

import (
	"errors"
	"time"
)

// TeamIntake belongs to the encrypted run in the original room. One receipt
// covers the entire approved graph, even if an employee owns several steps.
// Times are server Unix milliseconds. Advice is display-only, never an input
// to the scheduler or a worker prompt.
type TeamIntake struct {
	Waited        bool   `json:"waited,omitempty"`
	Route         string `json:"route"`
	AtMS          int64  `json:"atMs"`
	PMID          string `json:"pmId,omitempty"`
	PMSkill       string `json:"pmSkill,omitempty"`
	PMName        string `json:"pmName,omitempty"`
	PMCLI         string `json:"pmCli,omitempty"`
	PMHost        string `json:"pmHost,omitempty"`
	PMPath        string `json:"pmPath,omitempty"`
	Advice        string `json:"advice,omitempty"`
	AdviceAtMS    int64  `json:"adviceAtMs,omitempty"`
	ScheduledAtMS int64  `json:"scheduledAtMs,omitempty"`
	DueAtMS       int64  `json:"dueAtMs,omitempty"`
	CancelledAtMS int64  `json:"cancelledAtMs,omitempty"`
	Problem       string `json:"problem,omitempty"`
	ProblemAtMS   int64  `json:"problemAtMs,omitempty"`
}

func (o *OrchService) checkIntakeLink(r teamRecord) error {
	if r.RoomID == "" || r.Chat || len(r.Tasks) == 0 || len(r.Targets) != len(r.Tasks) {
		return errors.New("expected a room assignment")
	}
	if ok, err := o.core.Store.HasRoomRun(r.RoomID, r.ID); err != nil || !ok {
		return errors.New("the original room assignment is unavailable")
	}
	return nil
}

func (o *OrchService) validateIntake(r teamRecord) error {
	if !o.Config().Enabled {
		return errTeamDisabled
	}
	if err := o.checkIntakeLink(r); err != nil {
		return err
	}
	for n, t := range r.Tasks {
		if t.Status != "pending" || t.Attempt != 0 {
			return errors.New("expected unstarted tasks")
		}
		if _, _, err := o.resolveTeamTask(t, r.Targets[n], r.RoomID); err != nil {
			return err
		}
	}
	return nil
}

// TeamSubmit never needs the active worker slot. Recording a todo, forwarding
// it to a PM or queuing approved work must still work while another room is busy.
func (o *OrchService) TeamSubmit(id string, revision int, assignments []TeamAssignment, route, pmID string) (TeamRun, error) {
	c := &o.core.teams
	c.intakeMu.Lock()
	defer c.intakeMu.Unlock()
	r, err := o.teamVersion(id, revision)
	if err != nil {
		return TeamRun{}, err
	}
	if err := r.applyAssignments(assignments); err != nil {
		return TeamRun{}, err
	}
	if err := o.validateIntake(r); err != nil {
		return TeamRun{}, err
	}
	if route != "pm" && pmID != "" {
		return TeamRun{}, errors.New("unexpected PM")
	}
	r.Intake = &TeamIntake{Route: route, AtMS: time.Now().UnixMilli()}
	switch route {
	case "queue":
		// Never publish the identity, room or goal of the active run.
		c.mu.Lock()
		r.Intake.Waited = c.cancel != nil
		c.mu.Unlock()
		r.Status = "queued"
	case "todo":
		r.Status = "todo"
	case "pm":
		if err := o.bindIntakePM(&r, pmID); err != nil {
			return TeamRun{}, err
		}
		r.Status = "scheduling"
	default:
		return TeamRun{}, errors.New("unknown intake route")
	}
	if err := o.saveTeam(&r); err != nil {
		return TeamRun{}, err
	}
	if route == "queue" {
		c.signalQueue()
	}
	return r.TeamRun, nil
}

func waitingIntake(r TeamRun) bool {
	if r.Intake == nil || r.Intake.CancelledAtMS != 0 {
		return false
	}
	switch r.Status {
	case "todo", "scheduling", "scheduled", "queued":
		return true
	}
	return false
}

// TeamInbox includes older assignments outside the current chat page.
// A room can never request another room's tasks via a member or PM ID.
func (o *OrchService) TeamInbox(roomID string) ([]TeamRun, error) {
	if roomID != "all" && !roomUUID(roomID) {
		return nil, errors.New("select a room")
	}
	ids, err := o.core.Store.IntakeIDs(roomID, false)
	if err != nil {
		return nil, err
	}
	out := []TeamRun{}
	for _, id := range ids {
		r, err := o.TeamGet(id)
		if err != nil {
			return nil, err
		}
		if r.RoomID == roomID && waitingIntake(r) {
			out = append(out, r)
		}
	}
	return out, nil
}

// WorkloadCount is an operator-only shortcut. No other room's goal, work
// content, or message is exposed to a worker or to the current room's feed.
type WorkloadCount struct {
	RoomID   string `json:"roomId"`
	Assigned int    `json:"assigned"`
	ForPM    int    `json:"forPM"`
}

func (o *OrchService) TeamWorkload(agentID string) ([]WorkloadCount, error) {
	if _, err := o.core.Store.GetAgent(agentID); err != nil {
		return nil, err
	}
	d, err := o.readRoomDirectory()
	if err != nil {
		return nil, err
	}
	ids, err := o.core.Store.IntakeIDs("", false)
	if err != nil {
		return nil, err
	}
	out := []WorkloadCount{}
	byRoom := map[string]int{}
	for _, id := range ids {
		r, err := o.TeamGet(id)
		if err != nil {
			return nil, err
		}
		if !waitingIntake(r) {
			continue
		}
		if _, err := d.member(r.RoomID, agentID); err != nil {
			continue
		}
		pm := r.Status == "scheduling" && r.Intake.PMID == agentID
		assigned := false
		for _, task := range r.Tasks {
			if task.AgentID == agentID {
				assigned = true
				break
			}
		}
		if !pm && !assigned {
			continue
		}
		n, ok := byRoom[r.RoomID]
		if !ok {
			n = len(out)
			byRoom[r.RoomID] = n
			out = append(out, WorkloadCount{RoomID: r.RoomID})
		}
		if pm {
			out[n].ForPM++
		}
		if assigned {
			out[n].Assigned++
		}
	}
	return out, nil
}

// TeamSchedule approves the stored assignments unchanged. The caller cannot
// swap the employee, permissions, Git mode or instructions when setting a date.
func (o *OrchService) TeamSchedule(id string, revision int, action string, dueAtMS int64) (TeamRun, error) {
	c := &o.core.teams
	c.intakeMu.Lock()
	defer c.intakeMu.Unlock()
	r, err := o.teamVersion(id, revision)
	if err != nil {
		return TeamRun{}, err
	}
	if !waitingIntake(r.TeamRun) {
		return TeamRun{}, errors.New("assignment is no longer waiting")
	}
	i := r.Intake
	now := time.Now().UnixMilli()
	if action == "cancel" {
		i.CancelledAtMS = now
		r.interrupt(false)
	} else {
		if err := o.validateIntake(r); err != nil {
			return TeamRun{}, err
		}
		switch action {
		case "queue":
			if dueAtMS != 0 || r.Status == "queued" {
				return TeamRun{}, errors.New("invalid request to start")
			}
			r.Status = "queued"
		case "schedule":
			if dueAtMS <= now || dueAtMS > now+int64(366*24*time.Hour/time.Millisecond) {
				return TeamRun{}, errors.New("intake: invalid time")
			}
			r.Status = "scheduled"
		default:
			return TeamRun{}, errors.New("unknown schedule action")
		}
		i.Problem, i.ProblemAtMS = "", 0
		i.ScheduledAtMS, i.DueAtMS = now, dueAtMS
	}
	if err := o.saveTeam(&r); err != nil {
		return TeamRun{}, err
	}
	c.signalQueue()
	return r.TeamRun, nil
}

func (c *teamControl) signalQueue() {
	select {
	case c.wake <- struct{}{}:
	default:
	}
}

func (o *OrchService) holdIntake(r *teamRecord, reason string) error {
	if r.Intake == nil {
		return errors.New("missing approved intake")
	}
	r.Status = "todo"
	r.Intake.Problem, r.Intake.ProblemAtMS = reason, time.Now().UnixMilli()
	return o.saveTeam(r)
}

// Also runs before service startup. Waiting work remains visible, but a
// reboot, backup restore or disable/enable cycle never replays approvals.
func (o *OrchService) holdQueue(reason string) error {
	ids, err := o.core.Store.IntakeIDs("", true)
	if err != nil {
		return err
	}
	for _, id := range ids {
		r, err := o.loadTeam(id)
		if err != nil {
			return err
		}
		if err := o.holdIntake(&r, reason); err != nil {
			return err
		}
	}
	return nil
}

func (o *OrchService) runIntakeQueue() {
	c := &o.core.teams
	defer close(c.queueDone)
	var alarm <-chan time.Time
	for {
		select {
		case <-o.core.stopCh:
			return
		case <-c.wake:
		case <-alarm:
		}
		c.intakeMu.Lock()
		next, err := o.dispatchIntake()
		c.intakeMu.Unlock()
		alarm = nil
		if err != nil {
			alarm = time.After(10 * time.Second)
		} else if !next.IsZero() {
			alarm = time.After(time.Until(next))
		}
	}
}

// Only one dispatcher per Core. The coordinator's release wakes us even
// when the slot was taken by a chat, a legacy CLI plan or a PM consultation.
func (o *OrchService) dispatchIntake() (time.Time, error) {
	c := &o.core.teams
	c.mu.Lock()
	busy := c.closed || c.cancel != nil
	c.mu.Unlock()
	if busy {
		return time.Time{}, nil
	}
	ids, err := o.core.Store.IntakeIDs("", true)
	if err != nil || len(ids) == 0 {
		return time.Time{}, err
	}
	if !o.Config().Enabled {
		return time.Time{}, o.holdQueue("disabled")
	}
	var candidate teamRecord
	var next time.Time
	for _, id := range ids {
		r, err := o.loadTeam(id)
		if err != nil {
			return time.Time{}, err
		}
		if !waitingIntake(r.TeamRun) {
			continue
		}
		i := r.Intake
		due := max(i.AtMS, i.ScheduledAtMS, i.DueAtMS)
		if next.IsZero() || due < next.UnixMilli() {
			candidate, next = r, time.UnixMilli(due)
		}
	}
	if next.IsZero() || next.After(time.Now()) {
		return next, nil
	}
	// launchTeam re-resolves every binding under the worker reservation
	// before the running revision is committed. Never retry a started write.
	_, err = o.launchTeam(candidate)
	if err == nil || errors.Is(err, errTeamBusy) {
		return time.Time{}, nil
	}
	if err := o.holdIntake(&candidate, "changed"); err != nil {
		return time.Time{}, err
	}
	c.signalQueue()
	return time.Time{}, nil
}
