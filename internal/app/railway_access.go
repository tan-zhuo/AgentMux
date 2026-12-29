package app

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"agentmux/internal/hosting"
	"agentmux/internal/store"
	"github.com/google/uuid"
)

type RailwayAccessState struct {
	Revision    int64  `json:"revision"`
	ID          string `json:"id"`
	RoomID      string `json:"roomId,omitempty"`
	ProjectID   string `json:"projectId,omitempty"`
	Unavailable bool   `json:"unavailable,omitempty"`
}

type RailwayAccessGrant struct {
	Global    bool   `json:"global,omitempty"`
	RoomID    string `json:"roomId,omitempty"`
	ProjectID string `json:"projectId,omitempty"`
	Revoke    bool   `json:"revoke,omitempty"`
}

// Only the dedicated encrypted record owns this token. Room snapshots retain
// the approval ID and their own generation, never a resolved credential.
type railwayAccess struct {
	ID, RoomID, ProjectID, ScopeStamp, BoundProject, Token string
	revision                                               int
	unavailable                                            bool
}

var errRailwayAccess = errors.New("Railway 授权已变更、已失效或超出范围，请到「账号与授权」核对，并重新绑定环境")

func (a railwayAccess) state(directory int) RailwayAccessState {
	return RailwayAccessState{
		Revision: bookVersion(store.RailwayAccessID, directory, a.revision, 0),
		ID:       a.ID, RoomID: a.RoomID, ProjectID: a.ProjectID, Unavailable: a.unavailable,
	}
}

func (a railwayAccess) contains(text string) bool {
	return a.Token != "" && strings.Contains(text, a.Token)
}

func (a railwayAccess) idFor(g RoomGroup) string {
	if a.unavailable || g.ID == "" ||
		a.RoomID != "" && (a.RoomID != g.ID || a.ScopeStamp != g.ScopeStamp || a.BoundProject != g.ProjectID) ||
		a.ProjectID != "" && a.ProjectID != g.ProjectID {
		return ""
	}
	return a.ID
}

func (o *OrchService) readRailwayAccess(d RoomDirectory) (railwayAccess, error) {
	var a railwayAccess
	rev, data, err := o.core.Store.RoomPlugins(store.RailwayAccessID)
	if err != nil {
		return a, err
	}
	if data != "" && json.Unmarshal([]byte(data), &a) != nil {
		return railwayAccess{}, errRailwayAccess
	}
	if a.ID != "" {
		if !roomUUID(a.ID) || len(a.Token) < 8 || !bossAPIKeyOK(a.Token) {
			return railwayAccess{}, errRailwayAccess
		}
		stamp, project, valid := o.autoScope(AutoSetup{RoomID: a.RoomID, ProjectID: a.ProjectID}, d)
		a.unavailable = !valid || a.ScopeStamp != stamp || a.BoundProject != project
	} else if a != (railwayAccess{}) {
		return railwayAccess{}, errRailwayAccess
	}
	a.revision = rev
	return a, nil
}

func (s *CloudService) RailwayAccess() (RailwayAccessState, error) {
	o := NewOrchService(s.core)
	d, err := o.readRoomDirectory()
	if err != nil {
		return RailwayAccessState{}, err
	}
	a, err := o.readRailwayAccess(d)
	if err != nil {
		return RailwayAccessState{}, err
	}
	return a.state(d.Revision), nil
}

// Each grant requires a freshly supplied token, an explicit scope, and a
// read-only provider check. Even reauthorizing the same scope rotates the ID.
func (s *CloudService) SetRailwayAccess(revision int64, in RailwayAccessGrant, token string) (RailwayAccessState, error) {
	o := NewOrchService(s.core)
	d, err := o.readRoomDirectory()
	if err != nil {
		return RailwayAccessState{}, err
	}
	old, err := o.readRailwayAccess(d)
	if err != nil {
		return RailwayAccessState{}, err
	}
	if old.state(d.Revision).Revision != revision {
		return RailwayAccessState{}, errRailwayAccess
	}
	var next railwayAccess
	if in.Revoke {
		if old.ID == "" || token != "" || in != (RailwayAccessGrant{Revoke: true}) {
			return RailwayAccessState{}, errRailwayAccess
		}
	} else {
		stamp, project, valid := o.autoScope(AutoSetup{RoomID: in.RoomID, ProjectID: in.ProjectID}, d)
		if !valid || in.Global != (in.RoomID == "" && in.ProjectID == "") {
			return RailwayAccessState{}, errRailwayAccess
		}
		if len(token) < 8 || !bossAPIKeyOK(token) || strings.Contains(strings.Join([]string{in.RoomID, in.ProjectID, project, stamp, old.ID}, "\n"), token) {
			return RailwayAccessState{}, errors.New("请重新输入有效的 Railway 账号或工作区令牌")
		}
		// Do not submit a repository, AI or other group's private credential
		// to Railway, even when this installation does not have a grant yet.
		if err = s.core.Store.CheckRailwayCredential(token); err != nil {
			return RailwayAccessState{}, err
		}
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		client := hosting.Client{Target: hosting.Target{Provider: "railway"}, Token: token}
		check := s.railwayCheck
		if check == nil {
			check = func(ctx context.Context, c hosting.Client) error { return c.CheckRailwayAccess(ctx) }
		}
		if check(ctx, client) != nil {
			return RailwayAccessState{}, errors.New("Railway 只读验证失败，请检查网络、令牌类型与工作区访问权限")
		}
		next = railwayAccess{ID: uuid.NewString(), RoomID: in.RoomID, ProjectID: in.ProjectID, ScopeStamp: stamp, BoundProject: project, Token: token}
	}
	payload, err := json.Marshal(next)
	if err != nil {
		return RailwayAccessState{}, err
	}
	guard := store.RoomPluginGuard{ProjectID: next.BoundProject}
	if err = s.core.Store.SaveGuardedRoomPlugins(store.RailwayAccessID, old.revision, d.Revision, string(payload), guard); err != nil {
		return RailwayAccessState{}, err
	}
	next.revision = old.revision + 1
	s.core.Emit("rooms:changed", "")
	return next.state(d.Revision), nil
}

// Read-only discovery resolves the current grant independently of any saved
// deployment target. An ID alone is not sufficient authority.
func (s *CloudService) railwayTokenForBook(b pluginBook, id string) (string, error) {
	if id == "" || id != b.railway.idFor(b.room) || !s.railwayCurrent(b) {
		return "", errRailwayAccess
	}
	return b.railway.Token, nil
}

func (s *CloudService) railwayCurrent(b pluginBook) bool {
	return s.core.Store.RailwayBindingCurrent(b.room.ID, b.revision, b.directory, b.railway.revision, b.room.ProjectID)
}

func (b pluginBook) validRailwayBinding(e launchBinding) bool {
	if e.View.RailwayAccessID == "" {
		return e.RailwayRoom == "" && e.RailwayStamp == ""
	}
	return e.View.Provider == "railway" && e.Prepared == nil && e.Token == "" &&
		e.RailwayRoom == b.room.ID && e.RailwayStamp == b.room.ScopeStamp &&
		e.View.RailwayAccessID == b.railway.idFor(b.room)
}

// An invalid binding can still be forgotten or manually reconciled after an
// unknown result. Only operations that contact the provider need a live grant.
func (b pluginBook) authorizedStage(stage string) (*launchBinding, error) {
	e, err := b.stage(stage)
	if err == nil && !b.validRailwayBinding(*e) {
		return nil, errRailwayAccess
	}
	return e, err
}

func (b pluginBook) launchGuard(e launchBinding) store.RoomPluginGuard {
	if e.View.RailwayAccessID == "" {
		return store.RoomPluginGuard{}
	}
	return store.RoomPluginGuard{RailwayRevision: b.railway.revision, ProjectID: b.room.ProjectID}
}

func (b pluginBook) launchError(err error) error {
	if err != nil && b.bossSensitive(err.Error()) {
		return errors.New("部署平台请求失败，请核对服务配置与账号权限")
	}
	return err
}
