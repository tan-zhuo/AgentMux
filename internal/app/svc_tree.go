package app

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
	"unicode"

	"agentmux/internal/store"
)

// TreeService owns the folder / project / workspace hierarchy.
type TreeService struct{ core *Core }

// NewTreeService binds a tree service to the core.
func NewTreeService(c *Core) *TreeService { return &TreeService{core: c} }

// ServiceName identifies the service in Wails logs.
func (t *TreeService) ServiceName() string { return "TreeService" }

// Snapshot is the whole tree in one round trip. With hundreds of projects the
// frontend renders from this single payload instead of chatty per-node calls.
type Snapshot struct {
	Folders    []store.Folder    `json:"folders"`
	Projects   []store.Project   `json:"projects"`
	Servers    []store.Server    `json:"servers"`
	Workspaces []store.Workspace `json:"workspaces"`
	Agents     []store.Agent     `json:"agents"`
}

// Snapshot returns folders, projects, servers, workspaces and agents together.
func (t *TreeService) Snapshot() (Snapshot, error) {
	var (
		s   Snapshot
		err error
	)
	if s.Folders, err = t.core.Store.ListFolders(); err != nil {
		return s, err
	}
	if s.Projects, err = t.core.Store.ListProjects(); err != nil {
		return s, err
	}
	if s.Servers, err = t.core.Store.ListServers(); err != nil {
		return s, err
	}
	if s.Workspaces, err = t.core.Store.ListWorkspaces(); err != nil {
		return s, err
	}
	if s.Agents, err = t.core.Store.ListAgents(); err != nil {
		return s, err
	}
	return s, nil
}

// SaveFolder creates or updates a folder.
func (t *TreeService) SaveFolder(f store.Folder) (store.Folder, error) {
	return t.core.Store.SaveFolder(f)
}

// DeleteFolder removes a folder and its descendants.
func (t *TreeService) DeleteFolder(id string) error { return t.core.Store.DeleteFolder(id) }

// SaveProject creates or updates a project.
func (t *TreeService) SaveProject(p store.Project) (store.Project, error) {
	return t.core.Store.SaveProject(p)
}

// DeleteProject removes a project, its workspaces and its agent definitions.
// Remote tmux sessions are deliberately left running.
func (t *TreeService) DeleteProject(id string) error {
	return t.core.afterWorkspaceChange(t.core.Store.DeleteProject(id))
}

func (t *TreeService) ProjectDeletePreview(id string) (store.ProjectDeletePreview, error) {
	return t.core.Store.ProjectDeletePreview(id)
}

func (t *TreeService) DeleteProjectChecked(id, revision string) error {
	return t.core.afterWorkspaceChange(t.core.Store.DeleteProjectChecked(id, revision))
}

// Moving an existing workspace or removing a subtree can revoke access
// without changing the room directory. Drop open excerpts on other clients
// and refresh the workspace-to-project mapping.
func (c *Core) afterWorkspaceChange(err error) error {
	if err == nil {
		c.Emit("rooms:changed", "")
		c.Emit("tree:changed", "")
	}
	return err
}

var workspaceEnvKey = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

// An interactive launch is typed into a pane. A control byte would be a
// keystroke even inside a shell-quoted argument. Check saved entries again
// when launching, since a workspace may predate this validation.
func validateWorkspaceShell(ws store.Workspace) error {
	if strings.IndexFunc(ws.RemotePath, unicode.IsControl) >= 0 {
		return errors.New("workspace directory cannot contain control characters")
	}
	for k, v := range ws.Env {
		if !workspaceEnvKey.MatchString(k) || strings.IndexFunc(v, unicode.IsControl) >= 0 {
			return fmt.Errorf("invalid workspace environment variable %q: use a shell variable name and a single-line value without control characters", k)
		}
	}
	return nil
}

// SaveWorkspace creates or updates a workspace.
func (t *TreeService) SaveWorkspace(w store.Workspace) (store.Workspace, error) {
	if err := validateWorkspaceShell(w); err != nil {
		return store.Workspace{}, err
	}
	saved, err := t.core.Store.SaveWorkspace(w)
	if w.ID != "" {
		err = t.core.afterWorkspaceChange(err)
	}
	return saved, err
}

// DeleteWorkspace removes a workspace and its agent definitions.
func (t *TreeService) DeleteWorkspace(id string) error {
	return t.core.afterWorkspaceChange(t.core.Store.DeleteWorkspace(id))
}

// GetSetting reads a UI preference.
func (t *TreeService) GetSetting(key, def string) string { return t.core.Store.GetSetting(key, def) }

// SetSetting writes a UI preference.
func (t *TreeService) SetSetting(key, value string) error { return t.core.Store.SetSetting(key, value) }
