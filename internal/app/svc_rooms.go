package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"path"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"agentmux/internal/store"
	"github.com/google/uuid"
)

// An agent without a profile keeps its existing identity. The built-in "all"
// room follows the agent list, so adding a host never requires a roster edit.
type RoomDirectory struct {
	Files       []store.KnowledgeFile `json:"files,omitempty"` // computed, never accepted from clients
	Revision    int                   `json:"revision"`
	Profiles    []RoomProfile         `json:"profiles"`
	Groups      []RoomGroup           `json:"groups"`
	Departments []RoomDepartment      `json:"departments"`
	Knowledge   []RoomKnowledge       `json:"knowledge,omitempty"`
	// An empty array advertises project scope support even in a fresh directory.
	ProjectKnowledge []RoomProjectDocument `json:"projectKnowledge"`
}

type RoomProfile struct {
	BossID       string   `json:"bossId,omitempty"` // server-owned chat employee binding
	AgentID      string   `json:"agentId"`
	Nickname     string   `json:"nickname"`
	Avatar       string   `json:"avatar"`
	DepartmentID string   `json:"departmentId"`
	ManagerID    string   `json:"managerId"`
	Title        string   `json:"title"`
	Duty         string   `json:"duty"`
	SkillIDs     []string `json:"skillIds"`
	MemoryIDs    []string `json:"memoryIds"`
}

type RoomGroup struct {
	ID           string              `json:"id"`
	ScopeStamp   string              `json:"scopeStamp,omitempty"` // server-owned room/project generation
	Name         string              `json:"name"`
	Topic        string              `json:"topic"`
	LeaderID     string              `json:"leaderId"`
	MemberIDs    []string            `json:"memberIds"`
	ProjectID    string              `json:"projectId,omitempty"`
	Roles        map[string][]string `json:"roles,omitempty"`
	RoleSkills   map[string]string   `json:"roleSkills,omitempty"`
	clearProject bool
}

type RoomDepartment struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	ParentID string `json:"parentId"`
}

func (d RoomDirectory) group(roomID string) (RoomGroup, bool) {
	for _, g := range d.Groups {
		if g.ID == roomID {
			return g, true
		}
	}
	return RoomGroup{}, false
}

// Callers resolve the actual agent in the store too. Group names, nicknames
// and job titles never identify a target or confer execution permissions.
func (d RoomDirectory) member(roomID, agentID string) (RoomProfile, error) {
	if roomID != "all" {
		g, ok := d.group(roomID)
		if !ok || !slices.Contains(g.MemberIDs, agentID) {
			return RoomProfile{}, errors.New("agent is not in this room")
		}
	}
	for _, p := range d.Profiles {
		if p.AgentID == agentID {
			return p, nil
		}
	}
	return RoomProfile{AgentID: agentID}, nil
}

func (o *OrchService) readRoomDirectory() (RoomDirectory, error) {
	d := RoomDirectory{ProjectKnowledge: []RoomProjectDocument{}, Profiles: []RoomProfile{}, Groups: []RoomGroup{}, Departments: []RoomDepartment{}}
	revision, body, err := o.core.Store.RoomDirectory()
	if err != nil {
		return RoomDirectory{}, err
	}
	if body != "" {
		if err = json.Unmarshal([]byte(body), &d); err != nil {
			return RoomDirectory{}, err
		}
	}
	d.Revision = revision
	return d, nil
}

func (o *OrchService) RoomDirectory() (RoomDirectory, error) {
	d, err := o.readRoomDirectory()
	if err == nil && d.Revision != 0 {
		d, err = o.validateRoomDirectory(d, d)
	}
	if err != nil {
		return RoomDirectory{}, err
	}
	return o.withKnowledgeFiles(d)
}

func (o *OrchService) SaveRoomDirectory(d RoomDirectory) (RoomDirectory, error) {
	o.core.staffMu.Lock()
	defer o.core.staffMu.Unlock()
	previous, err := o.readRoomDirectory()
	if err != nil {
		return RoomDirectory{}, err
	}
	if d.Revision != previous.Revision {
		return RoomDirectory{}, store.ErrRoomDirectoryChanged
	}
	// An older client cannot send this field. Preserve its documents and
	// refuse dangling department references. Only [] explicitly clears all.
	if d.Knowledge == nil {
		d.Knowledge = previous.Knowledge
	}
	if d.ProjectKnowledge == nil {
		d.ProjectKnowledge = previous.ProjectKnowledge
	}
	d.Files = nil
	if err := o.guardDepartmentFiles(previous, d); err != nil {
		return RoomDirectory{}, err
	}
	d, err = o.validateRoomDirectory(d, previous)
	if err != nil {
		return RoomDirectory{}, err
	}
	if err := o.validateEmployeeNames(previous, d); err != nil {
		return RoomDirectory{}, err
	}
	for _, doc := range d.Knowledge {
		if doc.Enabled {
			if err := doc.checkPrompt(); err != nil {
				return RoomDirectory{}, err
			}
		}
	}
	var removed []string
	kept := make(map[string]bool, len(d.Groups))
	for _, g := range d.Groups {
		kept[g.ID] = true
	}
	for _, g := range previous.Groups {
		if !kept[g.ID] {
			removed = append(removed, g.ID)
		}
	}
	d.Revision++
	body, err := json.Marshal(d)
	if err != nil {
		return RoomDirectory{}, err
	}
	if err := o.core.Store.SaveRoomDirectory(previous.Revision, string(body), removed); err != nil {
		return RoomDirectory{}, err
	}
	o.core.Emit("rooms:changed", "")
	return o.withKnowledgeFiles(d)
}

func roomText(s string, limit int, multiline bool) bool {
	return utf8.RuneCountInString(s) <= limit && strings.IndexFunc(s, func(r rune) bool {
		return unicode.IsControl(r) && !(multiline && (r == '\n' || r == '\t' || r == '\r'))
	}) < 0
}

func roomUUID(id string) bool {
	u, err := uuid.Parse(id)
	return err == nil && u != uuid.Nil && u.String() == id
}

// Both department and reporting structures are forests. Iterative traversal
// avoids recursion on deep or cyclic, untrusted client input.
func roomCycle(parents map[string]string) bool {
	visited := make(map[string]string, len(parents))
	for start := range parents {
		for node := start; node != ""; node = parents[node] {
			from, seen := visited[node]
			if seen {
				if from == start {
					return true
				}
				break
			}
			visited[node] = start
		}
	}
	return false
}

func (o *OrchService) validateRoomDirectory(d, previous RoomDirectory) (RoomDirectory, error) {
	agents, err := o.core.Store.ListAgentRecords()
	if err != nil {
		return RoomDirectory{}, err
	}
	exists := make(map[string]bool, len(agents))
	for _, a := range agents {
		exists[a.ID] = true
	}
	d.Departments = append([]RoomDepartment{}, d.Departments...)
	depts, err := validateRoomDepartments(d.Departments)
	if err != nil {
		return RoomDirectory{}, err
	}
	d.Knowledge, err = validateRoomKnowledge(d.Knowledge, depts)
	if err != nil {
		return RoomDirectory{}, err
	}
	d.ProjectKnowledge, err = o.projectDocuments(d, previous)
	if err != nil {
		return RoomDirectory{}, err
	}
	d.Profiles, err = o.validateRoomProfiles(d.Profiles, previous.Profiles, exists, depts)
	if err != nil {
		return RoomDirectory{}, err
	}
	scope, err := o.roomRoleScope(agents, d.Groups, previous.Groups)
	if err != nil {
		return RoomDirectory{}, err
	}
	d.Groups, err = validateRoomGroups(append([]RoomGroup{}, d.Groups...), previous.Groups, exists, scope)
	if err != nil {
		return RoomDirectory{}, err
	}
	return d, nil
}

func validateRoomDepartments(departments []RoomDepartment) (map[string]string, error) {
	depts := map[string]string{}
	names := map[string]bool{}
	for i, dep := range departments {
		dep.Name = strings.TrimSpace(dep.Name)
		key := dep.ParentID + "\x00" + strings.ToLower(dep.Name)
		if _, ok := depts[dep.ID]; ok || !roomUUID(dep.ID) || names[key] || dep.Name == "" || !roomText(dep.Name, 60, false) {
			return nil, errors.New("invalid department ID or name, use distinct names up to 60 characters per level")
		}
		depts[dep.ID], names[key] = dep.ParentID, true
		departments[i] = dep
	}
	for _, parent := range depts {
		if _, ok := depts[parent]; parent != "" && !ok {
			return nil, errors.New("unknown parent department")
		}
	}
	if roomCycle(depts) {
		return nil, errors.New("department hierarchy contains a cycle")
	}
	return depts, nil
}

func (o *OrchService) validateRoomProfiles(items, previous []RoomProfile, exists map[string]bool, depts map[string]string) ([]RoomProfile, error) {
	// References can disappear in another tool after the directory was
	// saved. Prune only previously valid bindings, reject new invalid ones.
	old := make(map[string]RoomProfile, len(previous))
	for _, p := range previous {
		old[p.AgentID] = p
	}
	managers := map[string]string{}
	names := map[string]bool{}
	profiles := make([]RoomProfile, 0, len(items))
	for _, p := range items {
		prior, known := old[p.AgentID]
		p.BossID = prior.BossID
		if !exists[p.AgentID] {
			if known {
				continue
			}
			return nil, errors.New("unknown profile agent")
		}
		if _, ok := managers[p.AgentID]; ok {
			return nil, errors.New("duplicate agent profile")
		}
		if p.ManagerID != "" && !exists[p.ManagerID] {
			if prior.ManagerID != p.ManagerID {
				return nil, errors.New("unknown manager")
			}
			p.ManagerID = ""
		}
		if _, ok := depts[p.DepartmentID]; p.DepartmentID != "" && !ok {
			return nil, errors.New("unknown profile department")
		}
		p.Nickname, p.Title, p.Duty, p.Avatar = strings.TrimSpace(p.Nickname), strings.TrimSpace(p.Title), strings.TrimSpace(p.Duty), strings.TrimSpace(p.Avatar)
		key := strings.ToLower(p.Nickname)
		if !roomText(p.Nickname, 40, false) || strings.ContainsAny(p.Nickname, "@＠") || (key != "" && names[key]) {
			return nil, errors.New("use distinct nicknames up to 40 characters without @")
		}
		if !roomText(p.Avatar, 24, false) || !roomText(p.Title, 60, false) || !roomText(p.Duty, 2000, true) {
			return nil, errors.New("invalid avatar, title or duty")
		}
		if len(p.SkillIDs) > 8 || len(p.MemoryIDs) > 8 {
			return nil, errors.New("choose up to 8 skills and 8 memories per agent")
		}
		skills, memories, err := o.resolveRoomReferences(p, prior)
		if err != nil {
			return nil, err
		}
		p.SkillIDs, p.MemoryIDs = []string{}, []string{}
		for _, sk := range skills {
			p.SkillIDs = append(p.SkillIDs, sk.ID)
		}
		for _, m := range memories {
			p.MemoryIDs = append(p.MemoryIDs, m.ID)
		}
		profiles = append(profiles, p)
		managers[p.AgentID], names[key] = p.ManagerID, true
	}
	// Clearing all editable fields or using an older client must not
	// make an existing employee appear eligible for conversion again.
	for _, p := range previous {
		if _, present := managers[p.AgentID]; !present && p.BossID != "" && exists[p.AgentID] {
			profiles = append(profiles, RoomProfile{AgentID: p.AgentID, BossID: p.BossID, SkillIDs: []string{}, MemoryIDs: []string{}})
		}
	}
	if roomCycle(managers) {
		return nil, errors.New("reporting hierarchy contains a cycle")
	}
	return profiles, nil
}

func validateRoomGroups(items, previous []RoomGroup, exists map[string]bool, scope roomRoleScope) ([]RoomGroup, error) {
	names := map[string]bool{}
	oldGroups := make(map[string]RoomGroup, len(previous))
	for _, g := range previous {
		oldGroups[g.ID] = g
	}
	groups := map[string]bool{}
	for i, g := range items {
		g.Name, g.Topic = strings.TrimSpace(g.Name), strings.TrimSpace(g.Topic)
		key := strings.ToLower(g.Name)
		if !roomUUID(g.ID) || groups[g.ID] || names[key] || g.Name == "" || !roomText(g.Name, 60, false) || !roomText(g.Topic, 500, true) {
			return nil, errors.New("invalid group ID, name or topic, use distinct group names up to 60 characters")
		}
		prior, known := oldGroups[g.ID]
		seen := map[string]bool{}
		ids := []string{}
		for _, id := range g.MemberIDs {
			if seen[id] {
				return nil, errors.New("duplicate room member")
			}
			if !exists[id] {
				if slices.Contains(prior.MemberIDs, id) {
					continue
				}
				return nil, errors.New("unknown room member")
			}
			seen[id] = true
			ids = append(ids, id)
		}
		if len(ids) == 0 && (!known || slices.ContainsFunc(prior.MemberIDs, func(id string) bool { return exists[id] })) {
			return nil, errors.New("choose at least one room member")
		}
		if g.LeaderID != "" && !seen[g.LeaderID] {
			if g.LeaderID != prior.LeaderID || exists[g.LeaderID] {
				return nil, errors.New("room leader must be a member")
			}
			g.LeaderID = ""
		}
		g.MemberIDs = ids
		if err := scope.validateRoles(&g, prior, seen); err != nil {
			return nil, err
		}
		// The client chooses IDs and may reuse one after deleting a group.
		// A prior group grant must not follow a new group or a project change.
		// Existing groups without a stamp keep their legacy empty generation.
		g.ScopeStamp = prior.ScopeStamp
		if !known || g.ProjectID != prior.ProjectID {
			g.ScopeStamp = uuid.NewString()
		}
		if err := validateRoleSkills(&g, prior); err != nil {
			return nil, err
		}
		items[i] = g
		groups[g.ID], names[key] = true, true
	}
	return items, nil
}

func roomCLI(command string) string {
	command = strings.TrimSpace(command)
	if command == "" {
		return ""
	}
	if command[0] == '"' || command[0] == '\'' {
		end := strings.IndexByte(command[1:], command[0])
		if end < 0 {
			return ""
		}
		command = command[1 : end+1]
	} else {
		command = strings.Fields(command)[0]
	}
	name := strings.ToLower(path.Base(strings.ReplaceAll(command, `\`, "/")))
	switch path.Ext(name) {
	case ".exe", ".cmd", ".bat":
		name = strings.TrimSuffix(name, path.Ext(name))
	}
	return name
}

func roomSkillAllowed(sk store.Skill, projectID, command string) bool {
	return sk.Status == store.SkillActive && skillInRoomScope(sk, projectID, command)
}

func skillInRoomScope(sk store.Skill, projectID, command string) bool {
	switch sk.Scope {
	case store.SkillGlobal:
		return true
	case store.SkillProject:
		return slices.Contains(sk.ProjectIDs, projectID)
	case store.SkillAgentType:
		cli := roomCLI(command)
		return cli != "" && slices.ContainsFunc(sk.AgentTypes, func(t string) bool { return strings.EqualFold(t, cli) })
	}
	return false
}

func roomMemoryAllowed(m store.Memory, projectID, agentID string) bool {
	return m.Scope == store.ScopeGlobal || (m.Scope == store.ScopeProject && m.ProjectID == projectID) || (m.Scope == store.ScopeAgent && m.AgentID == agentID)
}

// Resolve only the agent's explicitly selected knowledge. In particular,
// neither the planner nor peers can request another member's private memory.
func (o *OrchService) resolveRoomReferences(p, prior RoomProfile) ([]store.Skill, []store.Memory, error) {
	if len(p.SkillIDs)+len(p.MemoryIDs) == 0 {
		return nil, nil, nil
	}
	db := o.core.Store
	a, err := db.AgentRecord(p.AgentID)
	if err != nil {
		return nil, nil, err
	}
	ws, err := db.GetWorkspace(a.WorkspaceID)
	if err != nil {
		return nil, nil, err
	}
	var skills []store.Skill
	var memories []store.Memory
	for i, id := range p.SkillIDs {
		if id == "" || slices.Contains(p.SkillIDs[:i], id) {
			return nil, nil, errors.New("invalid or repeated skill")
		}
		sk, err := db.GetSkill(id)
		if err != nil && !errors.Is(err, store.ErrNotFound) {
			return nil, nil, err
		}
		if err != nil || !roomSkillAllowed(sk, ws.ProjectID, a.Command) {
			if slices.Contains(prior.SkillIDs, id) {
				continue
			}
			return nil, nil, errors.New("selected skill is inactive, missing or out of scope")
		}
		skills = append(skills, sk)
	}
	for i, id := range p.MemoryIDs {
		if id == "" || slices.Contains(p.MemoryIDs[:i], id) {
			return nil, nil, errors.New("invalid or repeated memory")
		}
		m, err := db.GetMemory(id)
		if err != nil && !errors.Is(err, store.ErrNotFound) {
			return nil, nil, err
		}
		if err != nil || !roomMemoryAllowed(m, ws.ProjectID, a.ID) {
			if slices.Contains(prior.MemoryIDs, id) {
				continue
			}
			return nil, nil, errors.New("selected memory is missing or out of scope")
		}
		memories = append(memories, m)
	}
	return skills, memories, nil
}

func (o *OrchService) roomRevision(id string) (int, error) {
	d, err := o.readRoomDirectory()
	if err != nil {
		return 0, err
	}
	if _, ok := d.group(id); id != "all" && !ok {
		return 0, errors.New("room no longer exists")
	}
	return d.Revision, nil
}

func (o *OrchService) RoomMessages(roomID string, before int64) ([]store.RoomMessage, error) {
	if before < 0 {
		return nil, fmt.Errorf("invalid message cursor %d", before)
	}
	if roomID != "all" {
		if _, err := o.roomRevision(roomID); err != nil {
			return nil, err
		}
	}
	return o.core.Store.RoomMessages(roomID, before)
}

// Posting a note never executes a command, even when the text contains @.
// Approved CLI work goes through TeamPlan and TeamStart.
func (o *OrchService) RoomPost(roomID, text string) (store.RoomMessage, error) {
	text = strings.TrimSpace(text)
	if text == "" || !roomText(text, 4000, true) {
		return store.RoomMessage{}, errors.New("enter a message of 1–4000 characters")
	}
	revision, err := o.roomRevision(roomID)
	if err != nil {
		return store.RoomMessage{}, err
	}
	m, err := o.core.Store.PostRoomMessage(revision, roomID, text)
	if err == nil {
		o.core.Emit("rooms:changed", roomID)
	}
	return m, err
}
