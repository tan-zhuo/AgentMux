package app

import (
	"errors"
	"fmt"
	"strings"
	"unicode"

	"agentmux/internal/store"
)

// BossHire is the only part of a workspace hire a model can propose. The
// target and CLI come separately from the operator's explicit selection.
type BossHire struct {
	Name string `json:"name"`
	Role string `json:"role"`
	Duty string `json:"duty"`
}

var bossTitles = map[string]string{
	"pm": "项目经理", "tech": "技术经理", "product": "产品经理",
	"frontend": "前端工程师", "backend": "后端工程师", "qa": "测试工程师",
	"ops": "运维工程师", "security": "安全工程师",
}

func (o *OrchService) bossHire(room string, revision int, workspaceID, command string, hires []BossHire) ([]store.Agent, error) {
	return o.hireProposal(room, revision, workspaceID, command, hires, nil, nil)
}

// bossConvert is called only after resolving the virtual IDs on the server
// against this room. Never let model output or an editable profile supply IDs.
func (o *OrchService) bossConvert(room string, revision int, workspaceID, command string, hires []BossHire, ids []string, avatars map[string]string) ([]store.Agent, error) {
	if len(ids) != len(hires) {
		return nil, errors.New("missing chat employee")
	}
	return o.hireProposal(room, revision, workspaceID, command, hires, ids, avatars)
}

func (o *OrchService) hireProposal(room string, revision int, workspaceID, command string, hires []BossHire, ids []string, avatars map[string]string) ([]store.Agent, error) {
	if room == "" || workspaceID == "" || len(hires) < 1 || len(hires) > 8 {
		return nil, errors.New("choose a room, workspace and 1–8 employees")
	}
	requests := make([]RoomHireRequest, len(hires))
	roles := make([]string, len(hires))
	for i, h := range hires {
		title, ok := bossTitles[h.Role]
		if !ok || !deliveryText(h.Name, 40) || !roomText(h.Name, 40, false) || strings.IndexFunc(h.Name, func(r rune) bool { return unicode.Is(unicode.Cf, r) }) >= 0 || !deliveryText(h.Duty, 2000) {
			return nil, fmt.Errorf("employee %d: check name, role, duty and sensitive information", i+1)
		}
		requests[i] = RoomHireRequest{RoomID: room, Revision: revision, WorkspaceID: workspaceID, Command: command, Nickname: h.Name, Title: title, Duty: h.Duty}
		if len(ids) > 0 {
			requests[i].Avatar = avatars[ids[i]]
		}
		roles[i] = h.Role
	}
	return o.hireRoomBatch(requests, roles, ids)
}

// Run while holding staffMu, before the roster and all definitions are
// written in one transaction. No network probe, session or CLI is started.
func (o *OrchService) assignBossRoles(group *RoomGroup, ws store.Workspace, agents []store.Agent, roles []string) error {
	server, err := o.core.Store.GetServer(ws.ServerID)
	if err != nil {
		return err
	}
	if server.Kind != store.KindLocal && server.Kind != store.KindSSH {
		return errors.New("team members need POSIX workspaces")
	}
	if _, err := teamCommand(ws, agents[0].Command, true); err != nil {
		return err
	}
	if group == nil {
		// All-hands follows the global list. Project roles and skills are
		// intentionally scoped to a particular user-created room.
		return nil
	}
	if group.ProjectID != "" && group.ProjectID != ws.ProjectID {
		return errors.New("room: project_mismatch")
	}
	if group.Roles == nil {
		group.Roles = map[string][]string{}
	}
	if group.RoleSkills == nil {
		group.RoleSkills = map[string]string{}
	}
	presets := map[string]string{}
	for _, sk := range roleSkills() {
		presets[sk.Role] = sk.ID
	}
	for i, role := range roles {
		if role == "" {
			continue
		}
		if len(group.Roles[role]) != 0 && (role == "pm" || role == "tech") {
			return errors.New("choose at most one PM and one technical lead")
		}
		// A populated role without a preset means someone turned it off.
		// Only newly occupied roles receive their built-in checklist.
		if len(group.Roles[role]) == 0 && group.RoleSkills[role] == "" {
			group.RoleSkills[role] = presets[role]
		}
		group.Roles[role] = append(group.Roles[role], agents[i].ID)
	}
	return validateRoleSkills(group, RoomGroup{})
}
