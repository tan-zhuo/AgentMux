package app

import (
	"cmp"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"

	"agentmux/internal/memory"
	"agentmux/internal/store"
)

// Staffing is an operator-only view. It must never be serialized wholesale
// into a manager prompt or attached to a public room message.
type Staffing struct {
	Revision int              `json:"revision"`
	TechID   string           `json:"techId"`
	PMID     string           `json:"pmId"`
	TechCLI  string           `json:"techCLI"`
	TechHost string           `json:"techHost"`
	TechPath string           `json:"techPath"`
	People   []StaffCandidate `json:"people"`
}
type StaffCandidate struct {
	ID       string       `json:"id"`
	AgentID  string       `json:"agentId"`
	Name     string       `json:"name"`
	Provider string       `json:"provider"`
	Role     string       `json:"role"`
	Title    string       `json:"title"`
	Skills   []StaffSkill `json:"skills"`
	Load     int          `json:"load"`
	Active   int          `json:"active"`
	Assigned int          `json:"assigned"`
	Waiting  int          `json:"waiting"`
	Blocked  int          `json:"blocked"`
	Eligible bool         `json:"eligible"`
	Stamp    string       `json:"stamp"`
}
type StaffSkill struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Kind   string `json:"kind"`
	Status string `json:"status"`
}

var errStaffChanged = errors.New("成员、岗位或 Skill 已变化，请刷新分工并重新核对")

func staffDigest(data ...any) string {
	raw, _ := json.Marshal(data)
	return fmt.Sprintf("%x", sha256.Sum256(raw))
}

func (o *OrchService) localCandidate(dir RoomDirectory, room string, a store.Agent, ws store.Workspace, target string) (StaffCandidate, error) {
	p, err := dir.member(room, a.ID)
	if err != nil {
		return StaffCandidate{}, err
	}
	g, _ := dir.group(room)
	c := StaffCandidate{ID: a.ID, AgentID: a.ID, Name: cmp.Or(p.Nickname, a.Name), Title: p.Title, Role: g.memberRole(a.ID), Skills: []StaffSkill{}, Eligible: target != ""}
	preset, err := g.preset(c.Role)
	if err != nil {
		return StaffCandidate{}, err
	}
	if preset.ID != "" {
		c.Skills = append(c.Skills, StaffSkill{ID: preset.ID, Name: preset.Name, Kind: "role", Status: "ready"})
	}
	// Usage metrics, embeddings and other people's edits have no bearing on
	// the approved instructions. Include versions as well as inline edits.
	bindings := []any{room, g.ProjectID, a.ID, ws.ProjectID, target, c.Name, c.Role, c.Title, preset}
	seen := map[string]bool{}
	for _, id := range p.SkillIDs {
		if id == "" || seen[id] {
			return StaffCandidate{}, errors.New("invalid personal Skill reference")
		}
		seen[id] = true
		item := StaffSkill{Kind: "personal", Status: "unavailable"}
		sk, err := o.core.Store.GetSkill(id)
		if err != nil && !errors.Is(err, store.ErrNotFound) {
			return StaffCandidate{}, err
		}
		if err == nil && skillInRoomScope(sk, ws.ProjectID, a.Command) {
			item.ID = sk.ID
			item.Name, _ = memory.Redact(sk.Name)
			item.Status = "inactive"
			if sk.Status == store.SkillActive {
				item.Status = "ready"
				bindings = append(bindings, []any{sk.ID, sk.Version, sk.Name, sk.Trigger, sk.Description, sk.Steps, sk.Constraints, sk.Scope, sk.ProjectIDs, sk.AgentTypes})
			}
		}
		c.Skills = append(c.Skills, item)
	}
	c.Stamp = staffDigest(bindings, c.Skills)
	return c, nil
}

// Cloud sessions are not authorized to use a linked worker's personal
// references. Only an explicitly previewed group role checklist is sent.
func cloudCandidate(g RoomGroup, a CloudAccount, local StaffCandidate) (StaffCandidate, store.Skill, error) {
	c := StaffCandidate{ID: a.ID, AgentID: a.AgentID, Name: a.Name, Provider: a.Provider, Skills: []StaffSkill{}, Eligible: true}
	if a.AgentID != "" {
		c.Role = g.memberRole(a.AgentID)
		c.Title = local.Title
	}
	preset, err := g.preset(c.Role)
	if err != nil {
		return c, preset, err
	}
	if preset.ID != "" {
		c.Skills = append(c.Skills, StaffSkill{ID: preset.ID, Name: preset.Name, Kind: "role", Status: "ready"})
	}
	for _, sk := range local.Skills {
		if sk.Kind == "personal" {
			c.Skills = append(c.Skills, StaffSkill{Kind: "personal", Status: "private"})
		}
	}
	c.Stamp = staffDigest(g.ID, g.ProjectID, a.ID, a.AgentID, a.Name, a.Provider, a.EnvironmentID, c.Role, preset)
	return c, preset, nil
}

func (o *OrchService) checkStaffStamp(dir RoomDirectory, room string, t TeamTask, ws store.Workspace, target string) error {
	if t.SkillStamp == "" {
		return nil
	} // Existing approved jobs already bind their full room context.
	a, err := o.core.Store.GetAgent(t.AgentID)
	if err != nil {
		return err
	}
	c, err := o.localCandidate(dir, room, a, ws, target)
	if err != nil {
		return err
	}
	if c.Stamp != t.SkillStamp {
		return errStaffChanged
	}
	return nil
}

func (o *OrchService) RoomStaffing(room string) (Staffing, error) {
	dir, err := o.readRoomDirectory()
	if err != nil {
		return Staffing{}, err
	}
	book, err := o.readBook(room, true)
	if err != nil {
		return Staffing{}, err
	}
	if dir.Revision != book.directory {
		return Staffing{}, store.ErrRoomDirectoryChanged
	}
	g := book.room
	result := Staffing{Revision: dir.Revision, People: []StaffCandidate{}}
	if ids := g.Roles["tech"]; len(ids) == 1 {
		result.TechID = ids[0]
	}
	if ids := g.Roles["pm"]; len(ids) == 1 {
		result.PMID = ids[0]
	}
	work, err := o.workboard(room, false)
	if err != nil {
		return Staffing{}, err
	}
	load := map[string]WorkboardRow{}
	for _, row := range work {
		load[row.AgentID] = row
	}
	appendCandidate := func(c StaffCandidate) {
		row := load[cmp.Or(c.AgentID, c.ID)]
		c.Load = row.Load
		c.Active, c.Assigned, c.Waiting, c.Blocked = row.Active, row.Assigned, row.Waiting, row.Blocked
		result.People = append(result.People, c)
	}
	agents, err := o.core.Store.ListAgents()
	if err != nil {
		return Staffing{}, err
	}
	locals := map[string]StaffCandidate{}
	for _, a := range agents {
		if room != "all" && !slices.Contains(g.MemberIDs, a.ID) {
			continue
		}
		t, ws, target, e := o.teamTarget(TeamMember{AgentID: a.ID})
		if ws.ID == "" || g.ProjectID != "" && ws.ProjectID != g.ProjectID {
			continue
		}
		if e != nil {
			target = ""
		}
		c, err := o.localCandidate(dir, room, a, ws, target)
		if err != nil {
			return Staffing{}, err
		}
		if c.ID == result.TechID && c.Eligible {
			result.TechCLI, result.TechHost, result.TechPath = t.CLI, t.HostName, t.Path
		}
		locals[c.ID] = c
		appendCandidate(c)
	}
	for _, binding := range book.Cloud {
		a := binding.Account
		local, exists := locals[a.AgentID]
		if binding.Project != g.ProjectID || a.AgentID != "" && !exists {
			continue
		}
		c, _, err := cloudCandidate(g, a, local)
		if err != nil {
			return Staffing{}, err
		}
		c.Eligible = deliveryAvailable(a)
		appendCandidate(c)
	}
	return result, nil
}

func deliveryAvailable(a CloudAccount) bool {
	return slices.Contains([]string{"linked", "ready", "configured", "connected", "task-ready", "task-applied"}, a.Status)
}

func (c StaffCandidate) counts() (ready, invalid int) {
	for _, s := range c.Skills {
		switch s.Status {
		case "ready":
			ready++
		case "inactive", "unavailable":
			invalid++
		}
	}
	return
}

func cleanStaffText(s string) string {
	out, _ := memory.Redact(strings.TrimSpace(s))
	return out
}
