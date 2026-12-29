package app

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"agentmux/internal/store"
	"github.com/google/uuid"
)

const defaultSource = "default"

var errDefaultAssistant = errors.New("默认助理或授权范围已变化，请刷新后重新选择")

// RoomID "all" refers only to the all-hands room. Empty room and project
// identify a service-wide grant. Expanding an existing grant requires Global.
type DefaultAssistantGrant struct {
	Provider  string `json:"provider"`
	Model     string `json:"model"`
	Identity  string `json:"identity"`
	Auto      bool   `json:"auto"`
	RoomID    string `json:"roomId"`
	ProjectID string `json:"projectId"`
	Global    bool   `json:"global,omitempty"` // explicit scope expansion on writes only
}

// Never return DefaultAssistantGrant (which includes the CLI identity) or
// the stored record to a client. This projection does not run any CLI.
type DefaultAssistantState struct {
	Revision    int64        `json:"revision"`
	Desktop     bool         `json:"desktop"`
	ID          string       `json:"id"`
	Provider    string       `json:"provider"`
	Model       string       `json:"model"`
	Auto        bool         `json:"auto"`
	RoomID      string       `json:"roomId"`
	ProjectID   string       `json:"projectId"`
	Unavailable bool         `json:"unavailable"`
	Models      []BossSource `json:"models"`
}

type defaultAssistant struct {
	DefaultAssistantGrant
	ID, Key, ScopeStamp, BoundProject string
	revision                          int
	unavailable                       bool
}

func assistantModels() []BossSource {
	var models []BossSource
	for _, p := range pluginPresets() {
		if p.Protocol == "ai" {
			models = append(models, BossSource{Provider: p.Kind, Name: p.Name, Model: p.Model})
		}
	}
	return models
}

func (a defaultAssistant) valid() bool {
	if a.ID == "" {
		return a.DefaultAssistantGrant == (DefaultAssistantGrant{}) && a.Key == ""
	}
	if !roomUUID(a.ID) || a.RoomID != "" && a.ProjectID != "" ||
		a.ProjectID != "" && !roomUUID(a.ProjectID) || a.RoomID != "" && a.RoomID != "all" && !roomUUID(a.RoomID) {
		return false
	}
	if personal(a.Provider) {
		return a.Model == "" && a.Identity != "" && a.Key == ""
	}
	if a.Identity != "" || !bossAPIKeyOK(a.Key) || len(a.Key) < 8 || !validModel.MatchString(a.Model) || !deliveryText(a.Model, 120) || strings.Contains(a.Model, a.Key) {
		return false
	}
	for _, m := range assistantModels() {
		if m.Provider == a.Provider {
			return true
		}
	}
	return false
}

func (o *OrchService) readDefaultAssistant(d RoomDirectory) (defaultAssistant, error) {
	var a defaultAssistant
	rev, raw, err := o.core.Store.RoomPlugins(store.DefaultAssistantID)
	if err != nil {
		return a, err
	}
	if raw != "" && (json.Unmarshal([]byte(raw), &a) != nil || !a.valid()) {
		return defaultAssistant{}, errDefaultAssistant
	}
	a.revision = rev
	if a.RoomID != "" && a.RoomID != "all" {
		g, ok := d.group(a.RoomID)
		a.unavailable = !ok || g.ScopeStamp != a.ScopeStamp || g.ProjectID != a.BoundProject
	}
	if a.ProjectID != "" && !o.core.Store.ProjectExists(a.ProjectID) || a.BoundProject != "" && !o.core.Store.ProjectExists(a.BoundProject) {
		a.unavailable = true
	}
	return a, nil
}

func (a defaultAssistant) covers(g RoomGroup) bool {
	return a.ID != "" && !a.unavailable && (a.RoomID == "" || a.RoomID == g.ID && a.ScopeStamp == g.ScopeStamp && a.BoundProject == g.ProjectID) &&
		(a.ProjectID == "" || a.ProjectID == g.ProjectID)
}

func (a defaultAssistant) scopeProject() string {
	if a.RoomID != "" {
		return a.BoundProject
	}
	return a.ProjectID
}

func (a defaultAssistant) state(desktop bool, directory int) DefaultAssistantState {
	return DefaultAssistantState{
		Revision: bookVersion(store.DefaultAssistantID, directory, a.revision, 0),
		ID:       a.ID, Provider: a.Provider, Model: a.Model, Auto: a.Auto, Desktop: desktop,
		RoomID: a.RoomID, ProjectID: a.ProjectID, Unavailable: a.unavailable, Models: assistantModels(),
	}
}

func (s *CloudService) DefaultAssistant() (DefaultAssistantState, error) {
	o := NewOrchService(s.core)
	d, err := o.readRoomDirectory()
	if err != nil {
		return DefaultAssistantState{}, err
	}
	a, err := o.readDefaultAssistant(d)
	if err != nil {
		return DefaultAssistantState{}, err
	}
	return a.state(s.desktop, d.Revision), nil
}

func (s *CloudService) checkPersonalAssistant(provider, identity string) error {
	if !s.desktop || !personal(provider) || identity == "" {
		return errDesktopLogin
	}
	if !s.core.cloudAuth.TryLock() {
		return errors.New("正在登录或使用个人账号，请稍后重试")
	}
	defer s.core.cloudAuth.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 40*time.Second)
	defer cancel()
	info, err := s.inspect(ctx, provider)
	if err != nil || !info.Installed || !info.SignedIn || info.Identity != identity {
		return errBossSource
	}
	return nil
}

// SetDefaultAssistant grants text replies only. The empty grant revokes it.
// Re-using a key requires a live grant for the same provider. Every replacement
// rotates the ID so drafts, past turns and single-use setup approvals cannot
// cross accounts, even if both accounts use the same model name.
func (s *CloudService) SetDefaultAssistant(revision int64, in DefaultAssistantGrant, key string) (DefaultAssistantState, error) {
	o := NewOrchService(s.core)
	room := in.RoomID
	if room == "" {
		room = "all"
	}
	b, err := o.readBook(room, true)
	if err != nil {
		return DefaultAssistantState{}, err
	}
	old := b.defaultAI
	if revision != old.state(s.desktop, b.directory).Revision {
		return DefaultAssistantState{}, errDefaultAssistant
	}
	return s.replaceDefaultAssistant(b, in, key)
}

func (s *CloudService) replaceDefaultAssistant(b pluginBook, in DefaultAssistantGrant, key string) (DefaultAssistantState, error) {
	old := b.defaultAI
	var a defaultAssistant
	var guard store.RoomPluginGuard
	if in.Provider == "" {
		if old.ID == "" || in != (DefaultAssistantGrant{}) || key != "" {
			return DefaultAssistantState{}, errDefaultAssistant
		}
	} else {
		// An older client omitting the scope must not silently expand one
		// group's authorization to the entire service.
		limited := in.RoomID != "" || in.ProjectID != ""
		if in.Global && limited || !in.Global && !limited && (old.RoomID != "" || old.ProjectID != "") {
			return DefaultAssistantState{}, errDefaultAssistant
		}
		in.Global = false
		in.Model = strings.TrimSpace(in.Model)
		a = defaultAssistant{ID: uuid.NewString(), DefaultAssistantGrant: in, Key: key}
		if in.RoomID != "" {
			a.ScopeStamp, a.BoundProject = b.room.ScopeStamp, b.room.ProjectID
		}
		if !personal(in.Provider) && key == "" && old.Provider == in.Provider {
			if old.unavailable {
				return DefaultAssistantState{}, errors.New("原授权范围已失效，请重新输入 API Key")
			}
			// Directory CAS protects the previous room incarnation. Project
			// deletion is independent, even when moving to another scope.
			guard.PreviousProjectID = old.scopeProject()
			a.Key = old.Key
		}
		if !a.valid() || in.ProjectID != "" && !s.core.Store.ProjectExists(in.ProjectID) ||
			a.BoundProject != "" && !s.core.Store.ProjectExists(a.BoundProject) {
			return DefaultAssistantState{}, errors.New("请检查默认助理的账号、模型和授权范围")
		}
		if personal(in.Provider) {
			if err := s.checkPersonalAssistant(in.Provider, in.Identity); err != nil {
				return DefaultAssistantState{}, err
			}
		} else if b.bossSensitive(in.Model) || b.hasLaunchCredential(a.Key) || old.Key == a.Key && old.Provider != in.Provider {
			return DefaultAssistantState{}, errors.New("请使用对应平台的专用 API Key")
		}
	}
	data, err := json.Marshal(a)
	if err != nil {
		return DefaultAssistantState{}, err
	}
	guard.ProjectID = a.scopeProject()
	if err = s.core.Store.SaveGuardedRoomPlugins(store.DefaultAssistantID, old.revision, b.directory, string(data), guard); err != nil {
		return DefaultAssistantState{}, err
	}
	a.revision = old.revision + 1
	if old.ID != "" {
		s.core.bossBusy.Range(func(room, value any) bool {
			call := value.(*bossInFlight)
			if call.defaultID == old.ID {
				s.stopBossTurn(room.(string), call.revision, errBossChanged)
			}
			return true
		})
	}
	s.core.Emit("rooms:changed", "")
	return a.state(s.desktop, b.directory), nil
}

// Keep only a reference plus this room's isolated chat history. An explicit
// per-room selection (including an empty, disabled selection) always wins.
func (b *pluginBook) inheritAssistant() {
	old := b.Boss
	if old != nil && old.SourceID != defaultSource {
		return
	}
	a := b.defaultAI
	if !a.covers(b.room) {
		if old != nil {
			old.Context, old.Briefs, old.ContextStamp = nil, nil, ""
			if b.factoryLocked() && b.Factory.State.Status == "armed" {
				b.Factory = nil
			}
		}
		return
	}
	if old != nil && old.GrantID == a.ID && old.Project == b.room.ProjectID && old.Provider == a.Provider && old.Model == a.Model {
		return
	}
	b.Boss = a.reference(b.room)
	if old != nil && old.Project == b.room.ProjectID {
		b.Boss.Employees = old.Employees
	}
	if b.factoryLocked() && b.Factory.State.Status == "armed" {
		b.Factory = nil
	}
}

func (a defaultAssistant) reference(g RoomGroup) *bossConfig {
	return &bossConfig{SourceID: defaultSource, GrantID: a.ID, Provider: a.Provider, Model: a.Model, Auto: a.Auto, Project: g.ProjectID}
}

// Recheck authority in the same transaction as the messages and any new
// project group. Revocation remains possible while a model is responding.
func (b pluginBook) guardAssistant(in *store.ProjectTurn) {
	if b.Boss.SourceID == defaultSource {
		in.AssistantRevision = b.defaultAI.revision
		in.AssistantProject = b.defaultAI.scopeProject()
	}
}

func (a defaultAssistant) contains(text string) bool {
	if a.ID == "" {
		return false
	}
	secrets := protectedCredentials{}
	secrets.add(a.Key)
	secrets.add(a.Identity)
	return secrets.contains(text)
}
