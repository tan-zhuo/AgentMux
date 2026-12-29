//go:build !windows

package app

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestRoomTechAdviceAndManagerContext(t *testing.T) {
	o, req, lead, path := newPMTest(t)
	worker := req.Members[0]
	d, err := o.RoomDirectory()
	if err != nil {
		t.Fatal(err)
	}
	sk := staffingSkill(t, o, worker.ProjectID)
	d.Profiles[0].SkillIDs = []string{sk.ID}
	g := &d.Groups[0]
	g.ProjectID = worker.ProjectID
	g.Roles = map[string][]string{"backend": {worker.AgentID}, "tech": {lead}}
	g.RoleSkills = map[string]string{"backend": "api-contract-v1", "tech": "architecture-decision-v1"}
	d, err = o.SaveRoomDirectory(d)
	if err != nil {
		t.Fatal(err)
	}
	req.DirectoryRevision, req.Goal = d.Revision, "private unfinished work"
	draft, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	job, err := o.TeamSubmit(draft.ID, draft.Revision, req.Assignments, "todo", "")
	if err != nil {
		t.Fatal(err)
	}
	s, err := o.RoomStaffing(req.RoomID)
	if err != nil {
		t.Fatal(err)
	}
	ref := func(id string) StaffRef {
		return StaffRef{id, staffingMember(t, s, id).Stamp}
	}
	ask := TechRequest{
		Revision: d.Revision, Manager: ref(lead), Mode: "workflow", Goal: "Check order validation",
		Steps: []TechStep{{"API", "backend", []StaffRef{ref(lead), ref(worker.AgentID)}}, {"UI", "frontend", nil}},
	}
	const cli = `#!/bin/sh
set -eu
[ "$*" = "-p --permission-mode plan" ] || exit 4
/bin/cat > lead.prompt
echo '{"picks":[{"step":2,"choice":0,"reason":"请补充前端人员"},{"step":1,"choice":2,"reason":"岗位匹配，先核实在手任务"}]}'
`
	if err := os.WriteFile(filepath.Join(path, "claude"), []byte(cli), 0700); err != nil {
		t.Fatal(err)
	}
	reject := func(bad TechRequest) {
		t.Helper()
		if _, err := o.RoomTechAdvice(req.RoomID, bad); !errors.Is(err, errStaffChanged) {
			t.Fatalf("accepted unauthorized selection: %v", err)
		}
		if _, err := os.Stat(filepath.Join(path, "lead.prompt")); !os.IsNotExist(err) {
			t.Fatal("invalid request reached CLI")
		}
	}
	bad := ask
	bad.Manager = ref(worker.AgentID)
	reject(bad)
	bad = ask
	bad.Mode = "cloud"
	reject(bad)
	bad = ask
	bad.Steps = []TechStep{{"API", "backend", []StaffRef{{worker.AgentID, "old stamp"}}}}
	reject(bad)
	picks, err := o.RoomTechAdvice(req.RoomID, ask)
	if err != nil || len(picks) != 2 || picks[0].ID != worker.AgentID || picks[1].ID != "" {
		t.Fatalf("bad picks %+v, %v", picks, err)
	}
	raw, err := os.ReadFile(filepath.Join(path, "lead.prompt"))
	if err != nil {
		t.Fatal(err)
	}
	check := func(body string, required ...string) {
		t.Helper()
		for _, word := range []string{req.Goal, req.RoomID, worker.AgentID, lead, "小周", sk.Name, sk.ID, "private-trigger", "private-instruction", "hide-me", "private PM duty"} {
			if strings.Contains(body, word) {
				t.Fatalf("disclosed %q to manager", word)
			}
		}
		for _, word := range required {
			if !strings.Contains(body, word) {
				t.Fatalf("missing %s in %s", word, body)
			}
		}
	}
	check(string(raw), "ROOM_TECH_STAFFING", ask.Goal, "后端接口契约与兼容性", `"load":1`, `"usableSkills":2`, "api-contract-v1")
	in := teamInput{roomID: req.RoomID, task: TeamTask{TeamMember: TeamMember{AgentID: lead}}, assignees: []string{lead, worker.AgentID, worker.AgentID}}
	brief, err := o.managementBrief(in, "tech")
	if err != nil {
		t.Fatal(err)
	}
	check(brief, `"steps":[2,3]`, `"load":1`, `"usableSkills":2`)
	if _, err := o.managementBrief(in, "pm"); !errors.Is(err, errStaffChanged) {
		t.Fatalf("role mismatch: %v", err)
	}
	g = &d.Groups[0]
	delete(g.Roles, "tech")
	delete(g.RoleSkills, "tech")
	g.Roles["pm"] = []string{lead}
	if _, err := o.SaveRoomDirectory(d); err != nil {
		t.Fatal(err)
	}
	in.runID = job.ID
	brief, err = o.managementBrief(in, "pm")
	if err != nil {
		t.Fatal(err)
	}
	check(brief, `"steps":[2,3]`, `"load":0`)
	if strings.Contains(brief, `"load":1`) || strings.Contains(brief, "usableSkills") {
		t.Fatal("PM should exclude current order and skills")
	}
	if _, err := o.RoomTechAdvice(req.RoomID, ask); !errors.Is(err, errStaffChanged) {
		t.Fatalf("stale roster: %v", err)
	}
}

func TestRoomTechRejectInvalidAdvice(t *testing.T) {
	p := techPlan{identities: map[string]string{"a": "x", "b": "x"}}
	req := TechRequest{Mode: "cloud", Steps: []TechStep{{Candidates: []StaffRef{{ID: "a"}}}, {Candidates: []StaffRef{{ID: "b"}}}}}
	valid := `{"picks":[{"step":1,"choice":1,"reason":"ok"},{"step":2,"choice":0,"reason":"gap"}]}`
	for _, s := range []string{valid + " {}", `{"picks":[]}`, strings.Replace(valid, `"step":2`, `"step":1`, 1),
		strings.Replace(valid, `"choice":1`, `"choice":2`, 1), strings.Replace(valid, `"choice":0`, `"choice":1`, 1),
		strings.Replace(valid, `"choice":0`, `"choice":1,"choice":0`, 1), strings.Replace(valid, `"choice":0`, `"id":"a"`, 1)} {
		if _, err := p.parse(s, req); err == nil {
			t.Errorf("accepted %s", s)
		}
	}
	if _, err := p.parse(valid, req); err != nil {
		t.Fatal(err)
	}
}

func TestRoomTechRevokeWhileReporting(t *testing.T) {
	o, req, next, path := newPMTest(t)
	d, err := o.RoomDirectory()
	if err != nil {
		t.Fatal(err)
	}
	lead := req.Members[0].AgentID
	g := &d.Groups[0]
	g.ProjectID = req.Members[0].ProjectID
	g.Roles = map[string][]string{"tech": {lead}, "backend": {next}}
	g.RoleSkills = map[string]string{"tech": "architecture-decision-v1", "backend": "api-contract-v1"}
	d, err = o.SaveRoomDirectory(d)
	if err != nil {
		t.Fatal(err)
	}
	staff, err := o.RoomStaffing(req.RoomID)
	if err != nil {
		t.Fatal(err)
	}
	req.DirectoryRevision = d.Revision
	req.Members = append(req.Members, TeamMember{AgentID: next})
	confirmRoomTargets(t, o, req.Members)
	for i, member := range req.Members {
		req.Members[i].SkillStamp = staffingMember(t, staff, member.AgentID).Stamp
	}
	req.Assignments = append(req.Assignments, TeamAssignment{Instruction: "inspect API", ReadOnly: true, DependsOn: []int{1}})
	const cli = `#!/bin/sh
set -eu
/bin/cat > lead.started
n=0
until test -f proceed; do
   n=$((n+1))
   if [ "$n" -gt 300 ]; then exit 1; fi
   /bin/sleep 0.03
done
echo "This decision must not reach a downstream worker."
`
	if err := os.WriteFile(filepath.Join(path, "codex"), []byte(cli), 0700); err != nil {
		t.Fatal(err)
	}
	draft, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := o.TeamStart(draft.ID, draft.Revision, req.Assignments); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = os.WriteFile(filepath.Join(path, "proceed"), nil, 0600) }()
	deadline := time.Now().Add(5 * time.Second)
	for {
		body, _ := os.ReadFile(filepath.Join(path, "lead.started"))
		if strings.Contains(string(body), "api-contract-v1") {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("lead did not receive staffing summary")
		}
		time.Sleep(10 * time.Millisecond)
	}
	delete(d.Groups[0].RoleSkills, "tech")
	if _, err := o.SaveRoomDirectory(d); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(path, "proceed"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	stopped := waitTeam(t, o, draft.ID, "failed")
	if stopped.Tasks[0].Result != "" || stopped.Tasks[0].Status != "failed" || stopped.Tasks[1].Attempt > 0 {
		t.Fatal("revoked report was persisted or sent downstream")
	}
}
