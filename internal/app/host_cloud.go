package app

import (
	"cmp"
	"encoding/json"
	"errors"
	"slices"
	"strings"

	"agentmux/internal/forge"
	"agentmux/internal/memory"
	"agentmux/internal/store"
)

type HostCloudGroup struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	ProjectID   string `json:"projectId,omitempty"`
	ProjectName string `json:"projectName,omitempty"`
}

// Deliberate allowlist. Never return the CLI account label or fingerprint,
// secrets, run payloads, provider session/task IDs, or unfiltered responses.
type HostCloudEnvironment struct {
	ID             string        `json:"id"`
	RoomID         string        `json:"roomId"`
	Name           string        `json:"name"`
	Provider       string        `json:"provider"`
	EnvironmentID  string        `json:"environmentId"`
	Member         string        `json:"member,omitempty"`
	Status         string        `json:"status"`
	CheckedAt      int64         `json:"checkedAt"`
	SetupStatus    string        `json:"setupStatus,omitempty"`
	RepositoryNote string        `json:"repositoryNote,omitempty"`
	BranchNote     string        `json:"branchNote,omitempty"`
	Repo           *DeliveryRepo `json:"repo,omitempty"`
}

type HostCloudSnapshot struct {
	Desktop      bool                   `json:"desktop"`
	Count        int                    `json:"count"`
	Groups       []HostCloudGroup       `json:"groups"`
	Environments []HostCloudEnvironment `json:"environments"`
}

var errHostCloud = errors.New("cannot read saved cloud environment links")

// HostCloud reads saved group-to-environment links, not live capacity. No
// provider, local CLI, SSH host or task is contacted by this projection.
func (s *CloudService) HostCloud() (HostCloudSnapshot, error) {
	dir, err := NewOrchService(s.core).readRoomDirectory()
	if err != nil {
		return HostCloudSnapshot{}, errHostCloud
	}
	names := make(map[string]string, len(dir.Profiles))
	for _, p := range dir.Profiles {
		names[p.AgentID] = p.Nickname
	}
	rooms := map[string]RoomGroup{"all": {ID: "all"}}
	scopes := []store.CloudRoomScope{{RoomID: "all"}}
	for _, g := range dir.Groups {
		if _, exists := rooms[g.ID]; exists || !roomUUID(g.ID) {
			return HostCloudSnapshot{}, errHostCloud
		}
		rooms[g.ID] = g
		scopes = append(scopes, store.CloudRoomScope{RoomID: g.ID, ProjectID: g.ProjectID})
	}
	result := HostCloudSnapshot{Desktop: s.desktop, Environments: []HostCloudEnvironment{}}
	err = s.core.Store.VisitHostCloud(dir.Revision, scopes, func(id, project, raw string, active map[string]store.CloudMember) error {
		g := rooms[id]
		var book pluginBook
		if raw != "" && json.Unmarshal([]byte(raw), &book) != nil {
			return errHostCloud
		}
		if !cloudSummarySafe(book, g.Name, project) {
			return nil
		}
		result.Groups = append(result.Groups, HostCloudGroup{ID: id, Name: g.Name, ProjectID: g.ProjectID, ProjectName: project})
		ids := map[string]int{}
		for _, binding := range book.Cloud {
			ids[binding.Account.ID]++
		}
		for _, binding := range book.Cloud {
			a := binding.Account
			if ids[a.ID] != 1 || !roomUUID(a.ID) || !binding.matches(g) || a.ProjectMismatch ||
				!envIDPattern.MatchString(a.EnvironmentID) || !roomText(a.Name, 64, false) || a.Name == "" {
				continue
			}
			var member string
			if a.AgentID != "" {
				m, ok := active[a.AgentID]
				if !ok || id != "all" && !slices.Contains(g.MemberIDs, a.AgentID) || g.ProjectID != "" && g.ProjectID != m.ProjectID {
					continue
				}
				member = cmp.Or(names[a.AgentID], m.Name)
			}
			if !cloudSummarySafe(book, member, a.Name, a.EnvironmentID, a.Repository, a.Branch) {
				continue
			}
			row := HostCloudEnvironment{ID: a.ID, RoomID: id, Name: a.Name, Provider: a.Provider, Member: member,
				EnvironmentID: a.EnvironmentID, CheckedAt: a.CheckedAt, RepositoryNote: a.Repository, BranchNote: a.Branch}
			if !row.readStatus(binding) {
				continue
			}
			if r := book.Repo; r != nil && r.Project == g.ProjectID && r.Token != "" &&
				forge.Validate(r.Provider, r.Repository, r.Base) == nil && cloudSummarySafe(book, r.Repository, r.Base) {
				row.Repo = &r.DeliveryRepo
			}
			result.Environments = append(result.Environments, row)
		}
		return nil
	})
	if err != nil {
		return HostCloudSnapshot{}, errHostCloud
	}
	result.Count = len(result.Environments)
	return result, nil
}

func cloudSummarySafe(book pluginBook, parts ...string) bool {
	meta := strings.Join(parts, "\n")
	_, secret := memory.Redact(meta)
	return !secret && !extraSecret.MatchString(meta) && !book.bossSensitive(meta)
}

// A personal Claude session runs the local CLI. Its environment text is
// a note only. Codex Cloud's setup task is a toolchain check, not a delivery.
func (row *HostCloudEnvironment) readStatus(e cloudBinding) bool {
	a := e.Account
	if hostedProvider(a.Provider) && bossAPIKeyOK(e.Key) && e.Identity == "" {
		switch a.Status {
		case "pending", "ready", "connected", "disconnected", "suspended", "expired", "failed", "configured", "archived":
			row.Status = a.Status
			return true
		}
	}
	if a.Provider != "codex" || a.Mode != "codex-env" || e.Identity == "" || e.Key != "" {
		return false
	}
	switch a.Status {
	case "linked", "unavailable", "switched", "signed-out":
		row.Status = a.Status
	case "submitted", "task-pending", "task-ready", "task-error", "task-applied":
		if !e.BootAttempted || !envIDPattern.MatchString(a.TaskID) {
			return false
		}
		row.Status, row.SetupStatus = "linked", a.Status
	case "unknown":
		if !e.BootAttempted {
			return false
		}
		row.Status, row.SetupStatus = "linked", "unknown"
	default:
		return false
	}
	return true
}
