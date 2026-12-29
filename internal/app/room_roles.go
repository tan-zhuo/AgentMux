package app

import (
	"encoding/json"
	"errors"
	"slices"

	"agentmux/internal/store"
)

// Omitting a field when changing a room topic on an older client must not
// detach the project. Only a literal empty string requests that operation.
func (g *RoomGroup) UnmarshalJSON(data []byte) error {
	type group RoomGroup
	var input struct {
		group
		ProjectID *string `json:"projectId"`
	}
	if err := json.Unmarshal(data, &input); err != nil {
		return err
	}
	*g = RoomGroup(input.group)
	if input.ProjectID != nil {
		g.ProjectID = *input.ProjectID
		g.clearProject = g.ProjectID == ""
	}
	return nil
}

func validRoomRole(name string) bool {
	switch name {
	case "pm", "tech", "product", "frontend", "backend", "qa", "ops", "security":
		return true
	}
	return false
}

type roomRoleScope struct {
	projects map[string]bool
	active   map[string]string // agent ID -> project ID, across hosts
}

func (o *OrchService) roomRoleScope(agents []store.Agent, current, prior []RoomGroup) (roomRoleScope, error) {
	var scope roomRoleScope
	configured := func(g RoomGroup) bool { return g.ProjectID != "" || len(g.Roles) > 0 }
	if !slices.ContainsFunc(current, configured) && !slices.ContainsFunc(prior, configured) {
		return scope, nil
	}
	projects, err := o.core.Store.ListProjects()
	if err != nil {
		return scope, err
	}
	workspaces, err := o.core.Store.ListWorkspaces()
	if err != nil {
		return scope, err
	}
	scope.projects = make(map[string]bool, len(projects))
	for _, p := range projects {
		scope.projects[p.ID] = true
	}
	workspaceProject := make(map[string]string, len(workspaces))
	for _, ws := range workspaces {
		if scope.projects[ws.ProjectID] {
			workspaceProject[ws.ID] = ws.ProjectID
		}
	}
	scope.active = make(map[string]string, len(agents))
	for _, a := range agents {
		if project := workspaceProject[a.WorkspaceID]; !a.Archived && project != "" {
			scope.active[a.ID] = project
		}
	}
	return scope, nil
}

func (s roomRoleScope) validateRoles(g *RoomGroup, prior RoomGroup, members map[string]bool) error {
	if g.ProjectID == "" && !g.clearProject {
		g.ProjectID = prior.ProjectID
	}
	g.clearProject = false
	// Preserve the old ID if a project was deleted. The group is still
	// readable, but its scope cannot silently expand to all projects.
	if g.ProjectID != "" && !s.projects[g.ProjectID] && g.ProjectID != prior.ProjectID {
		return errors.New("unknown room project")
	}
	if g.Roles == nil {
		g.Roles = prior.Roles
	}
	if len(g.Roles) == 0 {
		return nil
	}
	roles := make(map[string][]string, len(g.Roles))
	assigned := map[string]bool{}
	for role, ids := range g.Roles {
		if !validRoomRole(role) {
			return errors.New("unknown project role")
		}
		for _, id := range ids {
			project, active := s.active[id]
			if !active || g.ProjectID != "" && g.ProjectID != project {
				// A retired, moved or deleted employee must not prevent
				// reading the roster or editing another group.
				if (!active || g.ProjectID == prior.ProjectID) && slices.Contains(prior.Roles[role], id) {
					continue
				}
				return errors.New("project roles require active employees in the selected project")
			}
			if !members[id] {
				return errors.New("remove the employee's project role before removing them from the room")
			}
			if assigned[id] {
				return errors.New("an employee can hold only one project role in this room")
			}
			if (role == "pm" || role == "tech") && len(roles[role]) != 0 {
				return errors.New("choose at most one PM and one technical lead")
			}
			assigned[id] = true
			roles[role] = append(roles[role], id)
		}
	}
	g.Roles = roles
	return nil
}

// Keep ordinary group membership and identity for restoration, but do not
// implicitly reassign a former project's responsibilities on reactivation.
func vacateRoomRoles(groups []RoomGroup, id string) {
	for _, g := range groups {
		for role, ids := range g.Roles {
			if index := slices.Index(ids, id); index >= 0 {
				if len(ids) == 1 {
					delete(g.Roles, role)
					delete(g.RoleSkills, role)
				} else {
					g.Roles[role] = slices.Delete(ids, index, index+1)
				}
			}
		}
	}
}
