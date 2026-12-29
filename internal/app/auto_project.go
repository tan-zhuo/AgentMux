package app

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"

	"agentmux/internal/store"
	"github.com/google/uuid"
)

const parentSource = "project-chat"

// All hands is a project inbox. A new goal must not replace an existing
// project's repository, conversations, members or deployment receipts.
func (b pluginBook) needsProjectRoom() bool {
	return b.room.ID == "all" || b.Factory != nil || b.Repo != nil || b.Launch != nil && (b.Launch.Goal != "" || len(b.Launch.Targets) > 0)
}
func (s *CloudService) projectGroup(b *pluginBook, f *setupGrant) (pluginBook, string, error) {
	d, err := NewOrchService(s.core).readRoomDirectory()
	if err != nil || d.Revision != b.directory {
		return pluginBook{}, "", errBossChanged
	}
	name := f.State.Title
	if slices.ContainsFunc(d.Groups, func(g RoomGroup) bool { return strings.EqualFold(g.Name, name) }) {
		name += " · " + f.Marker[:8]
	}
	if !roomText(name, 60, false) || slices.ContainsFunc(d.Groups, func(g RoomGroup) bool { return strings.EqualFold(g.Name, name) }) {
		return pluginBook{}, "", errAutoPlan
	}
	// Membership starts with the assistant and new text employees only. No
	// workspace, knowledge, cloud account or execution rights are inherited.
	g := RoomGroup{ID: uuid.NewString(), ScopeStamp: uuid.NewString(), Name: name, MemberIDs: []string{}}
	d.Groups = append(d.Groups, g)
	d.Revision++
	d.Files = nil
	roster, err := json.Marshal(d)
	if err != nil {
		return pluginBook{}, "", err
	}
	src := b
	if b.Boss.SourceID == parentSource {
		if b.parent == nil {
			return pluginBook{}, "", errBossSource
		}
		src = b.parent
	}
	if src.Boss.GrantID == "" {
		src.Boss.GrantID = uuid.NewString()
	}
	bot := &bossConfig{SourceID: parentSource, Parent: src.room.ID, ParentGrant: src.Boss.GrantID, Provider: src.Boss.Provider, Model: src.Boss.Model, Auto: b.Boss.Auto}
	if src.Boss.SourceID == defaultSource {
		// The new room must qualify for the shared grant in its own right.
		// An ordinary parent link would bypass a room or project restriction.
		bot = src.defaultAI.reference(g)
		src = nil
	}
	f.Origin = b.room.ID
	f.OriginProject = b.room.ProjectID
	f.OriginStamp = b.room.ScopeStamp
	f.State.Title = name
	return pluginBook{Boss: bot, room: g, parent: src, defaultAI: b.defaultAI, account: b.account, directory: b.directory}, string(roster), nil
}

// Used by a group message that points to its own isolated child project.
// Never expose a card from a different room or a subsequently rebound group.
func (s *CloudService) AutoReceipt(room, project, id string) (*SetupState, error) {
	o := NewOrchService(s.core)
	source, err := o.readBookOnly(room, true)
	if err != nil {
		return nil, errSetupScope
	}
	b, err := o.readBook(project, false)
	if err != nil || b.directory != source.directory || b.Factory == nil || b.Factory.Origin != room || b.Factory.OriginProject != source.room.ProjectID || b.Factory.OriginStamp != source.room.ScopeStamp || id == "" || b.Factory.State.ID != id || !b.Factory.State.Auto || b.Factory.Project != b.room.ProjectID {
		return nil, errSetupScope
	}
	return s.setupState(b), nil
}

// Called after model validation and the final room revision check. The
// account revision, directory, both chats, roster and setup cursor commit
// atomically before the first remote request can be made.
func (s *CloudService) acceptAutoProject(ctx context.Context, call *bossInFlight, b pluginBook, st BossState, plan *autoPlan, text string, answer bossAnswer, sender store.RoomAssistant) (BossResult, error) {
	if st.AutoSetup == nil || b.autoForRoom() == nil || b.account.Scope.ID != st.AutoSetup.ID || b.bossSensitive(plan.Title+"\n"+plan.Reason+"\n"+plan.Slug) {
		return BossResult{}, errAutoAccount
	}
	marker := uuid.NewString()
	spec, err := plan.allocate(b.account.Scope, marker)
	if err != nil {
		return BossResult{}, err
	}
	keys, err := b.account.resolve(spec)
	if err != nil {
		return BossResult{}, err
	}
	f := &setupGrant{AccountID: b.account.Scope.ID, Marker: marker, Keys: keys, State: SetupState{Auto: true, Title: plan.Title, Reason: plan.Reason, ID: uuid.NewString(), Spec: spec, Status: "running", Updated: time.Now().UnixMilli()}}
	if err = f.validateAccount(b); err != nil {
		return BossResult{}, err
	}
	f.Keys = SetupKeys{}
	f.State.Steps = append([]string{"check"}, f.State.Steps...)
	sender.SetupID = f.State.ID
	in := store.ProjectTurn{
		Room: b.room.ID, Revision: b.revision, Directory: b.directory,
		AccountRevision: b.account.revision, AccountProject: b.account.project,
		Question: text, Answer: answer.Reply, Author: sender,
	}
	b.guardAssistant(&in)
	dest := &b
	members := st
	if b.needsProjectRoom() {
		child, roster, e := s.projectGroup(&b, f)
		if e != nil {
			return BossResult{}, e
		}
		dest = &child
		in.Roster = roster
		in.Child = child.room.ID
		in.Author.SetupRoom = in.Child
		members.Employees = nil
		// Do not add a sibling project's members or chat history to this room.
	} else {
		dest.Boss.Employees = members.Employees
	}
	f.Project = dest.room.ProjectID
	f.State.RoomID = dest.room.ID
	dest.Factory = f
	launch := dest.projectLaunch()
	if launch.Goal == "" && !launch.Share {
		launch.Goal = chatExcerpt(text, 480)
	}
	if err = s.acceptBossHires(dest, members, answer.Hires, text, &sender); err != nil {
		return BossResult{}, err
	}
	recordBossExchange(*dest, "", text, answer.Reply)
	if in.Child != "" {
		raw, e := json.Marshal(dest)
		if e != nil {
			return BossResult{}, e
		}
		in.ChildSnapshot = string(raw)
		in.ChildAuthor = sender
	} else {
		in.Author = sender
		st.Employees = dest.Boss.Employees
	}
	snapshot, err := json.Marshal(b)
	if err != nil {
		return BossResult{}, err
	}
	in.Snapshot = string(snapshot)
	call.mu.Lock()
	call.committing = true
	call.mu.Unlock()
	if ctx.Err() != nil {
		return BossResult{}, context.Cause(ctx)
	}
	messages, err := s.core.Store.SaveProjectTurn(in)
	if err != nil {
		if errors.Is(err, store.ErrRoomPluginsChanged) {
			return BossResult{}, errAutoAccount
		}
		return BossResult{}, err
	}
	b.revision++
	if in.Child != "" {
		b.directory++
	}
	s.startSetup(dest.room.ID, f.State.ID)
	st.Revision = b.version()
	st.Setup = s.setupState(b)
	s.core.Emit("rooms:changed", b.room.ID)
	if in.Child != "" {
		s.core.Emit("rooms:changed", "")
	}
	return BossResult{State: st, Messages: messages}, nil
}
