//go:build !windows

package app

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"agentmux/internal/skill"
)

func TestRoleSkillCatalog(t *testing.T) {
	source := regexp.MustCompile(`^https://github.com/(github/awesome-copilot|phuryn/pm-skills)/blob/[a-f0-9]{40}/(pm-execution/)?skills/[a-z-]+/SKILL.md$`)
	roles, ids, urls := map[string]bool{}, map[string]bool{}, map[string]bool{}
	for _, p := range roleSkills() {
		if roles[p.Role] || ids[p.ID] || !validRoomRole(p.Role) || len(p.Sources) == 0 || p.ID == "" {
			t.Fatalf("invalid preset: %+v", p)
		}
		roles[p.Role], ids[p.ID] = true, true
		s, err := (RoomGroup{RoleSkills: map[string]string{p.Role: p.ID}}).preset(p.Role)
		if err != nil || skill.Validate(&s) != nil || len(s.Steps) != len(p.Steps) || len(s.Constraints) == 0 {
			t.Fatalf("invalid content for %s", p.Role)
		}
		for _, u := range p.Sources {
			if !source.MatchString(u) {
				t.Errorf("unversioned or unexpected source: %s", u)
			}
			urls[u] = true
		}
	}
	if len(roles) != 8 || len(urls) != 12 {
		t.Fatalf("got %d roles, %d sources", len(roles), len(urls))
	}
}

func TestRoleSkillContextAndApproval(t *testing.T) {
	o, req, pm, path := newPMTest(t)
	m := req.Members[0]
	d, err := o.RoomDirectory()
	if err != nil {
		t.Fatal(err)
	}
	g := &d.Groups[0]
	g.ProjectID = m.ProjectID
	g.Roles = map[string][]string{"backend": {m.AgentID}, "pm": {pm}}
	g.RoleSkills = map[string]string{"backend": "sprint-plan-v1"}
	if _, err = o.SaveRoomDirectory(d); err == nil {
		t.Fatal("accepted another role's skill")
	}
	g.RoleSkills = map[string]string{"backend": "api-contract-v1", "pm": "sprint-plan-v1"}
	d, err = o.SaveRoomDirectory(d)
	if err != nil {
		t.Fatal(err)
	}
	req.DirectoryRevision = d.Revision
	_, ref, err := o.roomTaskContext(d, req.RoomID, m.AgentID, m.ProjectID, "")
	if err != nil || !strings.Contains(ref.data, `"projectRole":"backend"`) || !strings.Contains(ref.data, "后端接口契约") || strings.Contains(ref.data, "资源平衡") {
		t.Fatalf("bad worker context: %s %v", ref.data, err)
	}
	if _, _, err = o.roomTaskContext(d, req.RoomID, m.AgentID, "another-project", ""); err == nil {
		t.Fatal("wrong project")
	}
	if _, ref, err = o.roomTaskContext(d, "all", m.AgentID, m.ProjectID, ""); err != nil || strings.Contains(ref.data, "后端接口契约") {
		t.Fatal("cross-room preset leaked")
	}
	plan, err := o.TeamPlan(req)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = o.TeamSubmit(plan.ID, plan.Revision, req.Assignments, "pm", m.AgentID); err == nil {
		t.Fatal("bypassed assigned PM")
	}
	r := submitPMTest(t, o, req, pm)
	if r.Intake.PMSkill != "sprint-plan-v1" {
		t.Fatal("missing PM binding")
	}
	if err = os.WriteFile(filepath.Join(path, "claude"), []byte("#!/bin/sh\n/bin/cat > pm.prompt\necho ok\n"), 0700); err != nil {
		t.Fatal(err)
	}
	if _, err = o.TeamPMAdvice(r.ID, r.Revision); err != nil {
		t.Fatal(err)
	}
	body, err := os.ReadFile(filepath.Join(path, "pm.prompt"))
	if err != nil || !strings.Contains(string(body), "planningChecklist") || !strings.Contains(string(body), "workerLoadCounts") || strings.Contains(string(body), "后端接口契约") || strings.Contains(string(body), pm) {
		t.Fatalf("PM projection failed: %s", body)
	}
	d.Groups[0].RoleSkills = map[string]string{}
	if _, err = o.SaveRoomDirectory(d); err != nil {
		t.Fatal(err)
	}
	if _, err = o.TeamSubmit(plan.ID, plan.Revision, req.Assignments, "todo", ""); err == nil {
		t.Fatal("changed worker preset kept old approval")
	}
	groups := []RoomGroup{{Roles: map[string][]string{"pm": {pm}}, RoleSkills: map[string]string{"pm": "sprint-plan-v1"}}}
	vacateRoomRoles(groups, pm)
	if len(groups[0].RoleSkills) > 0 {
		t.Fatal("retired PM kept a skill binding")
	}
}
