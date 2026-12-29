package app

import (
	"cmp"
	"encoding/json"
	"errors"
	"strings"

	"agentmux/internal/store"
)

// Check raw text and JSON-escaped values. For example, an ampersand in
// a provider token becomes a Unicode escape in a JSON prompt.
type protectedCredentials map[string]struct{}

func (c protectedCredentials) add(value string) {
	if value == "" {
		return
	}
	c[value] = struct{}{}
	if strings.ContainsAny(value, `<>&"\`) {
		raw, _ := json.Marshal(value)
		c[string(raw[1:len(raw)-1])] = struct{}{}
	}
}

func (c protectedCredentials) addLaunch(b pluginBook) {
	c.add(b.defaultAI.Key)
	c.add(b.defaultAI.Identity)
	for _, v := range b.account.Keys.list() {
		c.add(v)
	}
	if b.Factory != nil {
		for _, v := range b.Factory.Keys.list() {
			c.add(v)
		}
	}
	if b.Launch != nil {
		for _, target := range b.Launch.Targets {
			c.add(target.Token)
		}
	}
}

func (c protectedCredentials) contains(text string) bool {
	for key := range c {
		if strings.Contains(text, key) {
			return true
		}
	}
	return false
}

// OnboardingBrief is a local projection, never a model prompt. Resolve it
// against the current roster rather than copying project data into each
// global agent profile. The same person may have a different job in each room.
type OnboardingBrief struct {
	ID         string             `json:"id"`
	Kind       string             `json:"kind"`
	Avatar     string             `json:"avatar,omitempty"`
	Name       string             `json:"name"`
	Room       string             `json:"room"`
	Role       string             `json:"role"`
	Duty       string             `json:"duty"`
	Department string             `json:"department"`
	Skills     []string           `json:"skills"`
	Project    string             `json:"project"`
	Goal       string             `json:"goal"`
	Progress   store.RoomProgress `json:"progress"`
}

// The shared subset has no account, employee identifiers, project paths,
// work descriptions, previous conversations or private employee references.
type sharedOnboarding struct {
	Room     string             `json:"room"`
	Project  string             `json:"project"`
	Progress store.RoomProgress `json:"roomWorkOrders"`
}

func (b pluginBook) onboardingText(s string, maxChars int) string {
	s = strings.TrimSpace(s)
	if !deliveryText(s, maxChars) || b.bossSensitive(s) {
		return ""
	}
	return s
}

func (b pluginBook) onboardingRoom() string {
	if b.room.ID == "all" {
		return "全员工作群"
	}
	return cmp.Or(b.onboardingText(b.room.Name, 100), "当前工作群")
}

func (b pluginBook) onboardingProject() string {
	// A non-empty brief is the operator's opt-in for this exact room and
	// project. Recheck imported settings and credentials before dispatch.
	return b.onboardingText(b.launchBrief(), 4096)
}

func (o *OrchService) sharedOnboarding(b pluginBook) (*sharedOnboarding, error) {
	project := b.onboardingProject()
	if project == "" {
		return nil, nil
	}
	progress, err := o.core.Store.RoomProgress(b.room.ID)
	if err != nil {
		return nil, err
	}
	return &sharedOnboarding{Room: b.onboardingRoom(), Project: project, Progress: progress}, nil
}

// Delivery actions can outlive the original confirmation. Bind the stable
// fields to that confirmation, leaving only counters free to advance.
func (b pluginBook) onboardingStamp() string {
	project := b.onboardingProject()
	if project == "" {
		return ""
	}
	return staffDigest(b.room.ID, b.room.ProjectID, b.onboardingRoom(), project)
}

var errOnboardingChanged = errors.New("本群入职资料已更改或停用，请重新确认发送范围")

func (o *OrchService) RoomOnboarding(room string) ([]OnboardingBrief, error) {
	b, err := o.readBook(room, true)
	if err != nil {
		return nil, err
	}
	dir, err := o.readRoomDirectory()
	if err != nil {
		return nil, err
	}
	if dir.Revision != b.directory {
		return nil, store.ErrRoomDirectoryChanged
	}
	progress, err := o.core.Store.RoomProgress(room)
	if err != nil {
		return nil, err
	}
	base := OnboardingBrief{Room: b.onboardingRoom(), Project: b.onboardingProject(), Progress: progress, Skills: []string{}}
	out := []OnboardingBrief{}
	profiles := map[string]RoomProfile{}
	depts := map[string]string{}
	converted := map[string]bool{}
	for _, p := range dir.Profiles {
		profiles[p.AgentID] = p
		if p.BossID != "" {
			converted[p.BossID] = true
		}
	}
	for _, dep := range dir.Departments {
		depts[dep.ID] = b.onboardingText(dep.Name, 60)
	}
	if cfg := b.Boss; cfg != nil && cfg.Project == b.room.ProjectID {
		for _, person := range cfg.Employees {
			if converted[person.ID] {
				continue
			}
			v := base
			v.Kind, v.ID, v.Name = "chat", person.ID, b.onboardingText(person.Name, 40)
			v.Avatar = b.onboardingText(person.Avatar, 24)
			v.Role = bossTitles[person.Role]
			v.Duty = b.onboardingText(person.Duty, 2000)
			v.Goal = b.onboardingText(cfg.Briefs[person.ID], 600)
			for _, sk := range roleSkills() {
				if sk.Role == person.Role {
					v.Skills = append(v.Skills, sk.Name)
				}
			}
			out = append(out, v)
		}
	}
	agents, err := o.core.Store.ListAgents()
	if err != nil {
		return nil, err
	}
	spaces, err := o.core.Store.ListWorkspaces()
	if err != nil {
		return nil, err
	}
	projectOf := map[string]string{}
	for _, ws := range spaces {
		projectOf[ws.ID] = ws.ProjectID
	}
	members := map[string]bool{}
	for _, id := range b.room.MemberIDs {
		members[id] = true
	}
	active := map[string]bool{}
	for _, a := range agents {
		if room != "all" && !members[a.ID] {
			continue
		}
		project, ok := projectOf[a.WorkspaceID]
		if !ok || b.room.ProjectID != "" && project != b.room.ProjectID {
			continue
		}
		active[a.ID] = true
		p := profiles[a.ID]
		role := b.room.memberRole(a.ID)
		v := base
		v.Kind, v.ID, v.Name = "workspace", a.ID, b.onboardingText(cmp.Or(p.Nickname, a.Name), 100)
		v.Avatar = b.onboardingText(p.Avatar, 24)
		v.Department = depts[p.DepartmentID]
		v.Duty = b.onboardingText(p.Duty, 2000)
		v.Role = cmp.Or(bossTitles[role], b.onboardingText(p.Title, 60))
		preset, err := b.room.preset(role)
		if err != nil {
			return nil, err
		}
		if preset.ID != "" {
			v.Skills = append(v.Skills, preset.Name)
		}
		// Names only. Do not open memories, terminal state or document text.
		p.MemoryIDs = nil
		skills, _, err := o.resolveRoomReferences(p, p)
		if err != nil {
			return nil, err
		}
		for _, sk := range skills {
			if name := b.onboardingText(sk.Name, 200); name != "" {
				v.Skills = append(v.Skills, name)
			}
		}
		out = append(out, v)
	}
	for _, binding := range b.Cloud {
		a := binding.Account
		if !binding.matches(b.room) || !deliveryAvailable(a) || a.ProjectMismatch || a.AgentID != "" && !active[a.AgentID] {
			continue
		}
		v := base
		v.Kind, v.ID, v.Name = "cloud", a.ID, b.onboardingText(a.Name, 64)
		candidate, preset, err := cloudCandidate(b.room, a, StaffCandidate{})
		if err != nil {
			return nil, err
		}
		v.Avatar = b.onboardingText(profiles[a.AgentID].Avatar, 24)
		v.Role = bossTitles[candidate.Role]
		if preset.ID != "" {
			v.Skills = append(v.Skills, preset.Name)
		}
		out = append(out, v)
	}
	return out, nil
}
