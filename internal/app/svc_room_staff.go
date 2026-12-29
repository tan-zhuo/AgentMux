package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"unicode"

	"agentmux/internal/store"
	"github.com/google/uuid"
	"golang.org/x/text/cases"
	"golang.org/x/text/unicode/norm"
)

// A hire only provisions a definition. Starting a CLI still requires a
// separate, explicit action with the normal host and permission checks.
type RoomHireRequest struct {
	Role         string `json:"role,omitempty"` // explicit project role; never infer privileges from the job title
	Revision     int    `json:"revision"`
	WorkspaceID  string `json:"workspaceId"`
	Command      string `json:"command"`
	Nickname     string `json:"nickname"`
	Avatar       string `json:"avatar"`
	DepartmentID string `json:"departmentId"`
	Title        string `json:"title"`
	Duty         string `json:"duty"`
	RoomID       string `json:"roomId"`
}

var errEmployeeTaken = errors.New("employee nickname already exists")
var errEmployeeInvalid = errors.New("invalid employee nickname")
var errEmployeeBusy = errors.New("employee has active work")

func employeeKey(value string) string {
	folded := cases.Fold().String(norm.NFKC.String(value))
	visible := strings.Map(func(r rune) rune {
		if unicode.Is(unicode.Cf, r) || unicode.Is(unicode.Variation_Selector, r) {
			return -1
		}
		return r
	}, folded)
	return strings.Join(strings.Fields(visible), " ")
}

// A typed @#number always addresses a server-issued employee number. Do
// not allow a new display name to impersonate that address, even full-width.
func reservedEmployeeName(key string) bool {
	digits, ok := strings.CutPrefix(key, "#")
	digits = strings.TrimSpace(digits)
	return key == "" || (ok && digits != "" && strings.IndexFunc(digits, func(r rune) bool { return !unicode.IsDigit(r) }) < 0)
}

// A profile can override the agent definition's name. Archived employees
// continue to reserve their name, so restoring them never steals a mention.
func employeeNames(records []store.Agent, d RoomDirectory) map[string]string {
	out := make(map[string]string, len(records))
	for _, a := range records {
		out[a.ID] = employeeKey(a.Name)
	}
	for _, p := range d.Profiles {
		if _, ok := out[p.AgentID]; ok && p.Nickname != "" {
			out[p.AgentID] = employeeKey(p.Nickname)
		}
	}
	return out
}

func (o *OrchService) validateEmployeeNames(previous, next RoomDirectory) error {
	records, err := o.core.Store.ListAgentRecords()
	if err != nil {
		return err
	}
	before := employeeNames(records, previous)
	owners := map[string]string{}
	for id, name := range employeeNames(records, next) {
		// Existing installations can contain duplicate legacy definitions.
		// They remain editable, but the set of conflicting names may not grow.
		if before[id] != name && reservedEmployeeName(name) {
			return errEmployeeInvalid
		}
		if prior, exists := owners[name]; exists && (before[id] != name || before[prior] != name) {
			return errEmployeeTaken
		}
		owners[name] = id
	}
	return nil
}

func (a *AgentService) checkEmployeeName(ag store.Agent) error {
	key := employeeKey(ag.Name)
	if ag.ID != "" {
		old, err := a.core.Store.GetAgent(ag.ID)
		if err != nil {
			return err
		}
		if key == employeeKey(old.Name) {
			return nil
		}
	}
	if reservedEmployeeName(key) {
		return errEmployeeInvalid
	}
	dir, err := NewOrchService(a.core).readRoomDirectory()
	if err != nil {
		return err
	}
	records, err := a.core.Store.ListAgentRecords()
	if err != nil {
		return err
	}
	for id, name := range employeeNames(records, dir) {
		if id != ag.ID && name == key {
			return errEmployeeTaken
		}
	}
	return nil
}

func nextEmployeeAvatar(counts map[string]int) string {
	// Prefer unused avatars and distribute evenly when the pool is exhausted.
	var best string
	// The bundled illustrations have 12 silhouettes and 12 palettes.
	// Explicit avatars (including legacy emoji) remain untouched.
	for i := 1; i <= 144; i++ {
		candidate := fmt.Sprintf("portrait:%d", i)
		if counts[candidate] == 0 {
			return candidate
		}
		if best == "" || counts[candidate] < counts[best] {
			best = candidate
		}
	}
	return best
}

func (o *OrchService) RoomHire(req RoomHireRequest) (store.Agent, error) {
	agents, err := o.RoomHireBatch([]RoomHireRequest{req})
	if err != nil {
		return store.Agent{}, err
	}
	return agents[0], nil
}

// A batch always targets the same workspace and room. Reserve names against
// both the current roster (including archived employees) and earlier rows.
func (o *OrchService) RoomHireBatch(requests []RoomHireRequest) ([]store.Agent, error) {
	return o.hireRoomBatch(requests, nil, nil)
}

func (o *OrchService) hireRoomBatch(requests []RoomHireRequest, roles, bossIDs []string) ([]store.Agent, error) {
	if roles != nil && len(roles) != len(requests) || bossIDs != nil && len(bossIDs) != len(requests) {
		return nil, errors.New("incomplete staffing proposal")
	}
	if len(requests) < 1 || len(requests) > 50 {
		return nil, errors.New("expected 1–50 employees")
	}
	if roles == nil {
		for i, req := range requests {
			if req.Role == "" {
				continue
			}
			if !validRoomRole(req.Role) || req.RoomID == "" || req.RoomID == "all" {
				return nil, errors.New("choose a valid role in a project group")
			}
			if roles == nil {
				roles = make([]string, len(requests))
			}
			roles[i] = req.Role
		}
	}
	o.core.staffMu.Lock()
	defer o.core.staffMu.Unlock()
	dir, err := o.RoomDirectory()
	if err != nil {
		return nil, err
	}
	first := requests[0]
	if first.Revision != dir.Revision {
		return nil, store.ErrRoomDirectoryChanged
	}
	ws, err := o.core.Store.GetWorkspace(first.WorkspaceID)
	if err != nil {
		return nil, err
	}
	var group *RoomGroup
	if first.RoomID != "all" && first.RoomID != "" {
		i := slices.IndexFunc(dir.Groups, func(g RoomGroup) bool { return g.ID == first.RoomID })
		if i < 0 {
			return nil, errors.New("unknown room")
		}
		group = &dir.Groups[i]
		if group.ProjectID != "" && group.ProjectID != ws.ProjectID {
			return nil, errors.New("room: project_mismatch")
		}
	}
	depts, err := validateRoomDepartments(dir.Departments)
	if err != nil {
		return nil, err
	}
	records, err := o.core.Store.ListAgentRecords()
	if err != nil {
		return nil, err
	}
	taken := map[string]bool{}
	for _, k := range employeeNames(records, dir) {
		taken[k] = true
	}
	bound := map[string]bool{}
	avatars := map[string]int{}
	for _, p := range dir.Profiles {
		avatars[p.Avatar]++
		bound[p.BossID] = true
	}
	for _, req := range requests {
		avatars[strings.TrimSpace(req.Avatar)]++
	}

	agents := make([]store.Agent, len(requests))
	for i, req := range requests {
		if req.Revision != dir.Revision {
			return nil, store.ErrRoomDirectoryChanged
		}
		if req.RoomID != first.RoomID || req.WorkspaceID != first.WorkspaceID {
			return nil, errors.New("choose one workspace and room per batch")
		}
		switch req.Command {
		case "codex", "claude", "gemini":
		default:
			return nil, fmt.Errorf("employee %d: invalid employee command", i+1)
		}
		name := strings.TrimSpace(req.Nickname)
		key := employeeKey(name)
		if reservedEmployeeName(key) || !roomText(name, 40, false) || strings.ContainsAny(name, "@＠") {
			return nil, fmt.Errorf("employee %d: %w", i+1, errEmployeeInvalid)
		}
		if taken[key] {
			return nil, fmt.Errorf("employee %d: %w", i+1, errEmployeeTaken)
		}
		taken[key] = true
		id := uuid.NewString()
		// Slugs can collapse non-Latin names to "untitled". Give every
		// employee a unique tmux session without starting it.
		agents[i] = store.Agent{ID: id, Name: name, WorkspaceID: req.WorkspaceID, Command: req.Command, TmuxSession: "agentmux/staff/" + id}
		avatar := strings.TrimSpace(req.Avatar)
		if avatar == "" {
			avatar = nextEmployeeAvatar(avatars)
			avatars[avatar]++
		}
		profile := RoomProfile{AgentID: id, Nickname: name, Avatar: avatar, Title: req.Title, DepartmentID: req.DepartmentID, Duty: req.Duty}
		rows, err := o.validateRoomProfiles([]RoomProfile{profile}, nil, map[string]bool{id: true}, depts)
		if err != nil {
			return nil, fmt.Errorf("employee %d: %w", i+1, err)
		}
		if bossIDs != nil {
			id := bossIDs[i]
			if !roomUUID(id) || bound[id] {
				return nil, errors.New("unknown or already bound chat employee")
			}
			bound[id] = true
			rows[0].BossID = id
		}
		dir.Profiles = append(dir.Profiles, rows[0])
		if group != nil {
			group.MemberIDs = append(group.MemberIDs, id)
		}
	}
	if roles != nil {
		if err := o.assignBossRoles(group, ws, agents, roles); err != nil {
			return nil, err
		}
	}
	return o.saveEmployees(dir, agents, &ws)
}

func (o *OrchService) RoomArchived() ([]store.Agent, error) {
	records, err := o.core.Store.ListAgentRecords()
	if err != nil {
		return nil, err
	}
	return slices.DeleteFunc(records, func(a store.Agent) bool { return !a.Archived }), nil
}

// Caller holds teams.mu. The coordinator reserves itself before resolving
// any target. Reject even the gap before the first durable team record.
func (o *OrchService) checkEmployeeWork(id string) error {
	teams := &o.core.teams
	if teams.cancel == nil {
		return nil
	}
	if teams.id == "planning" {
		return errEmployeeBusy
	}
	run, err := o.TeamGet(teams.id)
	if err != nil || slices.ContainsFunc(run.Tasks, func(t TeamTask) bool { return t.AgentID == id }) {
		return errEmployeeBusy
	}
	return nil
}

func (o *OrchService) RoomSetArchived(id string, archived bool) (store.Agent, error) {
	o.core.staffMu.Lock()
	defer o.core.staffMu.Unlock()
	a, err := o.core.Store.AgentRecord(id)
	if err != nil {
		return store.Agent{}, err
	}
	if a.Archived == archived {
		return store.Agent{}, errors.New("employee status changed, refresh before continuing")
	}
	dir, err := o.RoomDirectory()
	if err != nil {
		return store.Agent{}, err
	}
	if archived {
		ws, err := o.core.Store.GetWorkspace(a.WorkspaceID)
		if err != nil {
			return store.Agent{}, err
		}
		if a.TmuxSession != "" {
			if o.core.Tmux == nil || !o.core.IsReachable(ws.ServerID) {
				return store.Agent{}, errors.New("unable to verify employee session")
			}
			found, err := o.core.Tmux.HasSession(ws.ServerID, a.TmuxSession)
			if err != nil {
				return store.Agent{}, errors.New("unable to verify employee session")
			}
			if found {
				return store.Agent{}, errors.New("employee session is still open")
			}
		}
	}
	a.Archived = archived
	saved, err := o.saveEmployees(dir, []store.Agent{a}, nil)
	if err != nil {
		return store.Agent{}, err
	}
	return saved[0], nil
}

func (o *OrchService) saveEmployees(dir RoomDirectory, agents []store.Agent, hireAt *store.Workspace) ([]store.Agent, error) {
	revision := dir.Revision
	dir.Revision++
	dir.Files = nil
	archive := hireAt == nil && agents[0].Archived
	if archive {
		vacateRoomRoles(dir.Groups, agents[0].ID)
	}
	body, err := json.Marshal(dir)
	if err != nil {
		return nil, err
	}
	if archive {
		// Don't hold the coordinator lock for network I/O or event delivery.
		o.core.teams.mu.Lock()
		if err := o.checkEmployeeWork(agents[0].ID); err != nil {
			o.core.teams.mu.Unlock()
			return nil, err
		}
	}
	var saved []store.Agent
	if hireAt != nil {
		saved, err = o.core.Store.HireRoomEmployees(*hireAt, agents, revision, string(body))
	} else {
		saved, err = o.core.Store.SaveRoomEmployees(agents, false, revision, string(body))
	}
	if archive {
		o.core.teams.mu.Unlock()
	}
	if err != nil {
		return nil, err
	}
	NewAgentService(o.core).publish()
	o.core.Emit("rooms:changed", "")
	return saved, nil
}
