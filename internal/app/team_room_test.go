//go:build !windows

package app

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"agentmux/internal/store"
	"github.com/google/uuid"
)

func confirmRoomTargets(t *testing.T, o *OrchService, members []TeamMember) {
	t.Helper()
	for i, member := range members {
		agent, err := o.core.Store.GetAgent(member.AgentID)
		if err != nil {
			t.Fatal(err)
		}
		ws, err := o.core.Store.GetWorkspace(agent.WorkspaceID)
		if err != nil {
			t.Fatal(err)
		}
		members[i].ProjectID = ws.ProjectID
		members[i].WorkspaceID = ws.ID
		members[i].ServerID = ws.ServerID
	}
}

func TestRoomTeamSingleMemberApproval(t *testing.T) {
	o, req, ws := newTeamServiceTest(t)
	req.Mode, req.Planner = "parallel", "manual"
	req.Members = req.Members[:1]
	if _, err := o.TeamPlan(req); err == nil {
		t.Fatal("ordinary team planning accepted a single member")
	}
	req.RoomID = "all"
	req.Assignments = []TeamAssignment{{Instruction: "report progress", ReadOnly: true}}
	confirmRoomTargets(t, o, req.Members)
	for _, change := range []func(*TeamRequest){
		func(r *TeamRequest) { r.Members[0].ServerID = uuid.NewString() },
		func(r *TeamRequest) { r.Members[0].WorkspaceID = uuid.NewString() },
		func(r *TeamRequest) { r.Members[0].ProjectID = uuid.NewString() },
		func(r *TeamRequest) { r.Assignments = nil },
		func(r *TeamRequest) { r.Planner = r.Members[0].AgentID },
		func(r *TeamRequest) { r.Planner = "ollama" },
		func(r *TeamRequest) { r.RoomID = uuid.NewString() },
		func(r *TeamRequest) { r.DirectoryRevision++ },
		func(r *TeamRequest) { r.Assignments[0].Instruction = "  " },
		func(r *TeamRequest) { r.Assignments[0].DependsOn = []int{1} },
	} {
		bad := req
		bad.Members = slices.Clone(req.Members)
		bad.Assignments = slices.Clone(req.Assignments)
		change(&bad)
		if _, err := o.TeamPlan(bad); err == nil {
			t.Fatalf("accepted invalid group draft %+v", bad)
		}
	}
	draft, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	if draft.Status != "draft" || draft.RoomID != "all" || len(draft.Tasks) != 1 || !draft.Tasks[0].ReadOnly || draft.Tasks[0].Instruction != "report progress" {
		t.Fatalf("unexpected draft: %+v", draft)
	}
	if _, err := os.Stat(filepath.Join(ws.RemotePath, "worker.prompt")); !os.IsNotExist(err) {
		t.Fatal("a worker ran before approval")
	}
	if _, err := o.TeamStart(draft.ID, draft.Revision, req.Assignments); err != nil {
		t.Fatal(err)
	}
	r := waitTeam(t, o, draft.ID, "review")
	if r.Tasks[0].Result != "handoff: implementation complete" {
		t.Fatal("missing report", r)
	}
	messages, err := o.core.Store.RoomMessages("all", 0)
	if err != nil || len(messages) != 1 || messages[0].RunID != draft.ID || messages[0].Text != req.Goal {
		t.Fatalf("expected one room message through every state, got %+v, %v", messages, err)
	}
}

func TestRoomTeamCustomOrderAndMemberContext(t *testing.T) {
	o, req, ws := newTeamServiceTest(t)
	db := o.core.Store
	final, err := db.SaveAgent(store.Agent{WorkspaceID: ws.ID, Name: "lead", Command: "gemini"})
	if err != nil {
		t.Fatal(err)
	}
	// Put the second member first. The reviewer depends on the second row
	// only; a pipeline or a preset joint review would both be incorrect.
	writer, inspector := req.Members[0], req.Members[1]
	req.Members = []TeamMember{inspector, writer, {AgentID: final.ID}}
	req.Assignments = []TeamAssignment{
		{Instruction: "independent inspection", ReadOnly: true},
		{Instruction: "write the change"},
		{Instruction: "review the change", DependsOn: []int{2}, ReadOnly: true},
	}
	for _, cli := range []string{"codex", "claude", "gemini"} {
		if err := os.WriteFile(filepath.Join(ws.Env["PATH"], cli), []byte(`#!/bin/sh
set -eu
/bin/cat > "${0##*/}.prompt"
case "${0##*/}" in
  claude) echo "independent-result" ;;
  codex) echo "writer-result writer-only-fact writer-only-step private-checklist" ;;
  gemini) echo "review-complete" ;;
esac
`), 0700); err != nil {
			t.Fatal(err)
		}
	}
	skill, err := db.InsertSkill(store.Skill{
		Name: "private-checklist", Scope: store.SkillProject, ProjectIDs: []string{ws.ProjectID}, Status: store.SkillActive,
		Steps: []store.SkillStep{{Order: 1, Description: "writer-only-step"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	mem, err := db.InsertMemory(store.Memory{Scope: store.ScopeAgent, AgentID: writer.AgentID, Body: "writer-only-fact"})
	if err != nil {
		t.Fatal(err)
	}
	group := RoomGroup{ID: uuid.NewString(), Name: "delivery", LeaderID: final.ID, MemberIDs: []string{writer.AgentID, inspector.AgentID, final.ID}}
	dir, err := o.SaveRoomDirectory(RoomDirectory{
		Groups: []RoomGroup{group},
		Profiles: []RoomProfile{
			{AgentID: writer.AgentID, Title: "engineer", Duty: "writer-only-duty", ManagerID: final.ID, SkillIDs: []string{skill.ID}, MemoryIDs: []string{mem.ID}},
			{AgentID: final.ID, Title: "Leader", Duty: "leader-only-duty"},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	req.Mode, req.Planner, req.RoomID, req.DirectoryRevision = "parallel", "manual", group.ID, dir.Revision
	confirmRoomTargets(t, o, req.Members)
	draft, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	if draft.Tasks[0].AgentID != inspector.AgentID || len(draft.Tasks[1].DependsOn) != 0 || !slices.Equal(draft.Tasks[2].DependsOn, []int{2}) {
		t.Fatalf("lost the custom dependency graph: %+v", draft.Tasks)
	}
	if _, err := o.TeamStart(draft.ID, draft.Revision, req.Assignments); err != nil {
		t.Fatal(err)
	}
	r := waitTeam(t, o, draft.ID, "review")
	o.core.teams.wg.Wait()
	if r.RoomID != group.ID || r.Tasks[2].Result != "review-complete" {
		t.Fatalf("wrong report: %+v", r)
	}
	for _, cli := range []string{"codex", "claude", "gemini"} {
		raw, err := os.ReadFile(filepath.Join(ws.RemotePath, cli+".prompt"))
		if err != nil {
			t.Fatal(err)
		}
		prompt := string(raw)
		for _, marker := range []string{"writer-only-step", "writer-only-fact", "writer-only-duty", "private-checklist"} {
			if strings.Contains(prompt, marker) != (cli == "codex") {
				t.Fatalf("%s received the wrong context for %s", cli, marker)
			}
		}
		for _, marker := range []string{"writer-result", "leader-only-duty"} {
			if strings.Contains(prompt, marker) != (cli == "gemini") {
				t.Fatalf("%s received the wrong handoff for %s", cli, marker)
			}
		}
		if strings.Contains(prompt, "independent-result") {
			t.Fatalf("%s received an unrelated report", cli)
		}
	}
	_, stored, err := db.GetTeam(draft.ID)
	if err != nil {
		t.Fatal(err)
	}
	public, err := json.Marshal(r)
	if err != nil {
		t.Fatal(err)
	}
	for _, marker := range []string{"writer-only", "leader-only", "private-checklist"} {
		if strings.Contains(string(public), marker) || strings.Contains(stored, marker) {
			t.Fatalf("member context %q copied to a report or team record", marker)
		}
	}
	skill.Steps[0].Description = "new instructions"
	if _, err := db.UpdateSkill(skill); err != nil {
		t.Fatal(err)
	}
	if _, err := o.TeamRetry(r.ID, r.Revision, 2, "retry"); err == nil {
		t.Fatal("old approval reused after an in-place skill edit")
	}
}

func TestRoomTeamPrivateSkillFragments(t *testing.T) {
	o, req, ws := newTeamServiceTest(t)
	worker := req.Members[0].AgentID
	sk, err := o.core.Store.InsertSkill(store.Skill{
		Name: "internal playbook", Description: "private description", Trigger: "private trigger",
		Scope: store.SkillProject, ProjectIDs: []string{ws.ProjectID}, Status: store.SkillActive,
		Steps: []store.SkillStep{{Order: 1, Description: "internal validation step",
			Notes:            "first internal line\nsecond \"internal\" line",
			RecommendedTools: []string{"git", "测试", "internal audit tool", "API_KEY=fixture-credential"}}},
		Constraints: []string{"private constraint"},
	})
	if err != nil {
		t.Fatal(err)
	}
	g := RoomGroup{ID: uuid.NewString(), Name: "Release", MemberIDs: []string{worker}, ProjectID: ws.ProjectID,
		Roles: map[string][]string{"qa": {worker}}, RoleSkills: map[string]string{"qa": "test-evidence-v1"}}
	d, err := o.SaveRoomDirectory(RoomDirectory{
		Groups:   []RoomGroup{g},
		Profiles: []RoomProfile{{AgentID: worker, SkillIDs: []string{sk.ID}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	_, ref, err := o.roomTaskContext(d, g.ID, worker, ws.ProjectID, "fixture")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(ref.prompt(), "fixture-credential") || !strings.Contains(ref.prompt(), "API_KEY=[REDACTED:secret]") {
		t.Fatal("tool credential not redacted before dispatch")
	}
	for _, line := range []string{sk.Name, sk.Trigger, sk.Description, sk.Constraints[0], sk.Steps[0].Description,
		"first internal line", "second \"internal\" line", `second \"internal\" line`, "internal audit tool"} {
		if got := ref.scrubEcho("Result: " + line); got != "Result: [private member context]" {
			t.Fatalf("unfiltered skill fragment: %q", got)
		}
	}
	preset, err := g.preset("qa")
	if err != nil {
		t.Fatal(err)
	}
	for _, public := range []string{preset.Name, preset.Steps[0].Description, "git", "测试"} {
		if !strings.Contains(ref.prompt(), public) || ref.scrubEcho(public) != public {
			t.Fatalf("public checklist or common term suppressed: %q", public)
		}
	}
}

func TestRoomTeamMembershipAndContextChanges(t *testing.T) {
	o, req, ws := newTeamServiceTest(t)
	id := req.Members[0].AgentID
	group := RoomGroup{ID: uuid.NewString(), Name: "studio", MemberIDs: []string{id}}
	dir, err := o.SaveRoomDirectory(RoomDirectory{
		Groups: []RoomGroup{group}, Profiles: []RoomProfile{{AgentID: id, Duty: "initial duty"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	req.Mode, req.Planner, req.RoomID, req.DirectoryRevision = "parallel", "manual", group.ID, dir.Revision
	confirmRoomTargets(t, o, req.Members)
	req.Assignments = []TeamAssignment{{Instruction: "first"}, {Instruction: "second"}}
	if _, err := o.TeamPlan(req); err == nil {
		t.Fatal("a nonmember was added to the room plan")
	}
	req.Members, req.Assignments = req.Members[:1], req.Assignments[:1]
	draft, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	dir.Profiles[0].Duty = "different duty"
	dir, err = o.SaveRoomDirectory(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := o.TeamStart(draft.ID, draft.Revision, req.Assignments); err == nil {
		t.Fatal("changed duty did not invalidate the draft")
	}
	if _, err := o.TeamPlan(req); err == nil {
		t.Fatal("stale directory accepted")
	}
	req.DirectoryRevision = dir.Revision
	draft, err = o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	dir.Groups = nil
	if _, err := o.SaveRoomDirectory(dir); err != nil {
		t.Fatal(err)
	}
	if _, err := o.TeamStart(draft.ID, draft.Revision, req.Assignments); err == nil {
		t.Fatal("a deleted room launched a worker")
	}
	if _, err := os.Stat(filepath.Join(ws.RemotePath, "worker.prompt")); !os.IsNotExist(err) {
		t.Fatal("an invalidated assignment reached a CLI")
	}
}

func TestRoomTeamReferenceChanges(t *testing.T) {
	o, req, _ := newTeamServiceTest(t)
	db := o.core.Store
	req.Mode, req.Planner, req.RoomID = "parallel", "manual", "all"
	req.Members = req.Members[:1]
	req.Assignments = []TeamAssignment{{Instruction: "use the selected notes", ReadOnly: true}}
	confirmRoomTargets(t, o, req.Members)
	mem, err := db.InsertMemory(store.Memory{Body: "a note for this assignment"})
	if err != nil {
		t.Fatal(err)
	}
	dir, err := o.SaveRoomDirectory(RoomDirectory{Profiles: []RoomProfile{
		{AgentID: req.Members[0].AgentID, MemoryIDs: []string{mem.ID}},
	}})
	if err != nil {
		t.Fatal(err)
	}
	req.DirectoryRevision = dir.Revision
	draft, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.DeleteMemory(mem.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := o.TeamStart(draft.ID, draft.Revision, req.Assignments); err == nil {
		t.Fatal("removed memory did not invalidate the draft")
	}
	// The next draft can use the still valid part of the saved profile.
	if _, err := o.TeamPlan(req); err != nil {
		t.Fatal(err)
	}
	large, err := db.InsertMemory(store.Memory{Body: strings.Repeat("x", roomContextLimit+1)})
	if err != nil {
		t.Fatal(err)
	}
	dir.Profiles[0].MemoryIDs = []string{large.ID}
	dir, err = o.SaveRoomDirectory(dir)
	if err != nil {
		t.Fatal(err)
	}
	req.DirectoryRevision = dir.Revision
	if _, err := o.TeamPlan(req); err == nil || !strings.Contains(err.Error(), "64 KiB") {
		t.Fatalf("oversize context should fail before dispatch, got %v", err)
	}
}

func TestRoomTeamReassignedBeforeApproval(t *testing.T) {
	o, req, ws := newTeamServiceTest(t)
	req.Mode, req.Planner, req.RoomID = "parallel", "manual", "all"
	req.Members = req.Members[:1]
	req.Assignments = []TeamAssignment{{Instruction: "check the assigned project", ReadOnly: true}}
	confirmRoomTargets(t, o, req.Members)
	draft, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	// Replace the host with a same-named one at the same path. No network
	// operation should be attempted at either planning or approval.
	other, err := o.core.Store.SaveServer(store.ServerInput{
		Kind: store.KindSSH, Name: "local", Host: "different.invalid", Username: "fixture",
	})
	if err != nil {
		t.Fatal(err)
	}
	ws.ServerID = other.ID
	if _, err := o.core.Store.SaveWorkspace(ws); err != nil {
		t.Fatal(err)
	}
	if _, err := o.TeamPlan(req); err == nil {
		t.Fatal("same-named host changed between opening and confirming a room plan")
	}
	if _, err := o.TeamStart(draft.ID, draft.Revision, req.Assignments); err == nil {
		t.Fatal("same-named host changed between creating and approving a room plan")
	}
}
