package app

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"

	"agentmux/internal/bootstrap"
	"github.com/google/uuid"
)

// Same proposed title and slug as the full plan. The endpoint must allocate
// separate groups and resources without a second authorization or name prompt.
const gitOnlyPlan = `{"reply":"先准备代码仓库。","hires":[{"name":"南星","role":"backend","duty":"开发离线工具"}],"project":{"title":"星图商城","slug":"storefront","hosting":false,"database":false,"domain":false,"preview":false,"reason":"离线导入工具只需要源代码仓库。"}}`

func projectTurnReceipt(t *testing.T, s *CloudService, state LaunchState, goal string) (*SetupState, BossState) {
	t.Helper()
	result, err := s.BossStartProject("all", state.Revision, state.AutoSetup.ID, goal)
	if err != nil || len(result.Messages) != 2 || result.Messages[1].Assistant == nil || result.State.Setup != nil || len(result.State.Employees) != 0 {
		t.Fatal("invalid launcher turn", err)
	}
	s.core.setups.wg.Wait()
	author := result.Messages[1].Assistant
	if !roomUUID(author.SetupID) || !roomUUID(author.SetupRoom) || len(author.JoinedIDs) != 0 {
		t.Fatal("missing isolated setup card")
	}
	receipt, err := s.AutoReceipt("all", author.SetupRoom, author.SetupID)
	if err != nil || receipt == nil || !receipt.Auto || receipt.Status != "ready" || receipt.RoomID != author.SetupRoom || receipt.Done != len(receipt.Steps) {
		t.Fatal("project setup did not finish", err, receipt)
	}
	child, err := s.BossOptions(author.SetupRoom)
	if err != nil || !child.Enabled || child.SourceID != parentSource || child.Setup == nil || child.Setup.ID != author.SetupID || len(child.Employees) != 1 || child.AutoSetup == nil || child.AutoSetup.ID != state.AutoSetup.ID {
		t.Fatal("invalid child assistant or setup", err)
	}
	_, keys := accountTestInputs()
	data, err := json.Marshal([]any{result, receipt, child})
	if err != nil || keys.contains(string(data)) || strings.Contains(string(data), bossTestKey) {
		t.Fatal("credential in public project response")
	}
	return receipt, result.State
}

func TestAutoProjectFromChatTwice(t *testing.T) {
	s := newSetupTest(t).s
	grantBossTest(t, s, "all", true)
	state := enableTestAccount(t, s)
	scope, keys := accountTestInputs()
	const firstGoal = "我要做一个离线导入工具"
	const secondGoal = "我想做一个带订单记录的商城"
	var calls []string
	s.provision = func(_ context.Context, f *setupGrant, step string, inspect bool) error {
		calls = append(calls, step)
		expected := keys
		if f.State.Spec.Team == "" {
			expected = SetupKeys{Git: keys.Git}
		}
		if f.Keys != expected || inspect || f.Origin != "all" || f.State.RoomID == "all" || f.AccountID != state.AutoSetup.ID {
			return errors.New("worker exceeded the requested scope")
		}
		if step == "check" {
			// Even the first external read must follow both encrypted chat writes.
			for _, room := range []string{"all", f.State.RoomID} {
				messages, err := s.core.Store.RoomMessages(room, 0)
				if err != nil || len(messages) < 2 {
					return errors.New("worker ran before message commit")
				}
				last := messages[len(messages)-1].Assistant
				if last == nil || last.SetupID != f.State.ID || room == "all" && last.SetupRoom != f.State.RoomID || room != "all" && (last.SetupRoom != "" || len(last.JoinedIDs) != 1) {
					return errors.New("worker ran before receipt and team commit")
				}
				data, _ := json.Marshal(messages)
				if keys.contains(string(data)) || strings.Contains(string(data), bossTestKey) {
					return errors.New("credential in saved chat")
				}
			}
		}
		_, raw, err := s.core.Store.RoomPlugins(f.State.RoomID)
		if err != nil || keys.contains(raw) || strings.Contains(raw, bossTestKey) {
			return errors.New("pending child copied a credential")
		}
		switch step {
		case "repository":
			f.Repo = bootstrap.GitRepo{ID: "123", Base: "main", Head: setupInitial, RequestID: f.Marker}
			f.State.Base = "main"
		case "staging":
			f.Repo.Staging = setupInitial
		case "scaffold":
			f.Repo.Staging = releaseSHA
		case "hosting":
			f.State.ProjectID = "prj_shop"
		case "test-db":
			f.State.TestDB = "test-db"
		case "production-db":
			f.State.ProductionDB = "prod-db"
		case "dns":
			f.State.Record = "record"
		case "check", "production-env", "test-env", "domain":
		default:
			return errors.New("unexpected resource or deployment")
		}
		return nil
	}
	s.bossTurn = func(_ context.Context, _ pluginBook, _, _, system, input string) (string, error) {
		for _, private := range append(keys.list(), bossTestKey, state.AutoSetup.ID, scope.Owner, scope.Zone, scope.Org, scope.Team, scope.Root) {
			if strings.Contains(input+system, private) {
				t.Fatal("private scope or token in planning prompt")
			}
		}
		if !strings.Contains(system, `"project":{`) {
			t.Fatal("missing structured plan instructions")
		}
		if strings.Contains(input, secondGoal) {
			if strings.Contains(input, firstGoal) || strings.Contains(input, "南星") {
				t.Fatal("sibling project context reached planner")
			}
			return strings.Replace(autoPlanJSON, `"preview":true`, `"preview":false`, 1), nil
		}
		if !strings.Contains(input, firstGoal) {
			t.Fatal("missing project goal")
		}
		return gitOnlyPlan, nil
	}
	first, afterFirst := projectTurnReceipt(t, s, state, firstGoal)
	if !slices.Equal(calls, []string{"check", "repository", "staging"}) || first.Test != nil || first.Production != nil {
		t.Fatal("unrequested hosting", calls)
	}
	calls = nil
	next, err := s.LaunchOptions("all")
	if err != nil || next.Revision != afterFirst.Revision || next.AutoSetup == nil || next.AutoSetup.ID != state.AutoSetup.ID || next.Repo != nil || next.Setup != nil {
		t.Fatal("account cannot be reused", err)
	}
	second, _ := projectTurnReceipt(t, s, next, secondGoal)
	if !slices.Equal(calls, []string{"check", "repository", "staging", "scaffold", "hosting", "test-db", "test-env", "production-db", "production-env", "domain", "dns"}) {
		t.Fatal("wrong resources", calls)
	}
	if first.Title == second.Title || first.RoomID == second.RoomID || first.Spec.Repository == second.Spec.Repository || !strings.HasPrefix(second.Spec.Repository, scope.Owner+"/storefront-") || second.Spec.Domain != strings.TrimPrefix(second.Spec.Repository, scope.Owner+"/")+"."+scope.Root || second.Production == nil || second.Production.Status != "unverified" {
		t.Fatal("resource isolation or deployment boundary lost")
	}
	if _, err := s.AutoReceipt(first.RoomID, second.RoomID, second.ID); !errors.Is(err, errSetupScope) {
		t.Fatal("unrelated room read a project receipt")
	}
	if _, err := s.AutoReceipt("all", first.RoomID, second.ID); !errors.Is(err, errSetupScope) {
		t.Fatal("mismatched project ID accepted")
	}
	for _, item := range []struct {
		receipt     *SetupState
		goal, other string
	}{{first, firstGoal, secondGoal}, {second, secondGoal, firstGoal}} {
		room := item.receipt.RoomID
		child, err := NewOrchService(s.core).readBook(room, false)
		if err != nil || child.Repo == nil || child.Repo.Repository != item.receipt.Spec.Repository || child.Boss == nil || child.Boss.Key != "" || child.Launch.Goal != item.goal || child.Launch.Share || len(child.Boss.Context) != 1 || child.Boss.Context[0].Question != item.goal {
			t.Fatal("wrong goal, assistant binding, context or repository after sibling launch", err)
		}
		if _, _, err := s.bossTarget(child, parentSource, child.Boss.Model); err != nil {
			t.Fatal("inherited model unavailable", err)
		}
		s.bossTurn = func(_ context.Context, _ pluginBook, source, _, system, input string) (string, error) {
			if source != parentSource || strings.Contains(input, item.other) || !strings.Contains(input, item.goal) || keys.contains(input+system) || strings.Contains(input+system, bossTestKey) {
				t.Fatal("child chat received wrong context or credential")
			}
			return `{"reply":"继续跟进。","hires":[]}`, nil
		}
		if _, err = s.BossSpeak(room, child.version(), "", "请汇报需求"); err != nil {
			t.Fatal("child chat", err)
		}
	}
	parent, err := s.BossOptions("all")
	if err != nil {
		t.Fatal(err)
	}
	revoked, err := s.AutoRevoke("all", parent.Revision, state.AutoSetup.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.BossStartProject("all", revoked.Revision, state.AutoSetup.ID, firstGoal); err == nil {
		t.Fatal("revoked authorization reused")
	}
	existing, err := s.LaunchOptions(first.RoomID)
	if err != nil || existing.AutoSetup != nil || existing.Repo == nil || existing.Repo.Repository != first.Spec.Repository {
		t.Fatal("revocation removed a completed binding or kept permission", err)
	}
	if _, err = s.BossSet("all", revoked.Revision, BossGrant{}, ""); err != nil {
		t.Fatal(err)
	}
	grantBossTest(t, s, "all", true)
	for _, room := range []string{first.RoomID, second.RoomID} {
		child, err := s.BossOptions(room)
		if err != nil || child.Enabled || !child.Unavailable {
			t.Fatal("old child silently inherited a replacement AI grant", err)
		}
	}
}

func TestAutoProjectInvalidOrUnclearDoesNotCreate(t *testing.T) {
	s := newSetupTest(t).s
	grantBossTest(t, s, "all", true)
	scope, keys := accountTestInputs()
	git := AutoSetup{Provider: scope.Provider, Owner: scope.Owner}
	options, err := s.LaunchOptions("all")
	if err != nil {
		t.Fatal(err)
	}
	s.provision = func(context.Context, *setupGrant, string, bool) error { return nil }
	state, err := s.AutoAuthorize("all", options.Revision, "", git, SetupKeys{Git: keys.Git}, scope.Owner)
	if err != nil || state.AutoSetup == nil {
		t.Fatal("git only account", err)
	}
	s.provision = func(context.Context, *setupGrant, string, bool) error {
		t.Error("unexpected cloud operation")
		return errAutoAccount
	}
	var reply string
	s.bossTurn = func(_ context.Context, _ pluginBook, _, _, system, input string) (string, error) {
		if !strings.Contains(system, "hosting=false") || keys.contains(input+system) {
			t.Fatal("incorrect capabilities")
		}
		return reply, nil
	}
	for _, invalid := range []string{autoPlanJSON, strings.Replace(gitOnlyPlan, "storefront", "../repo", 1), strings.Replace(gitOnlyPlan, "星图商城", keys.Git, 1), strings.Replace(gitOnlyPlan, "星图商城", strings.Replace(keys.Git, "a", `\u0061`, 1), 1), bossTestTeam} {
		reply = invalid
		if _, err = s.BossStartProject("all", state.Revision, state.AutoSetup.ID, setupTestGoal); err == nil || keys.contains(err.Error()) {
			t.Fatal("invalid or unauthorized plan accepted or credential disclosed")
		}
	}
	reply = `{"reply":"请补充目标。","hires":[],"project":null}`
	chat, err := s.BossStartProject("all", state.Revision, state.AutoSetup.ID, setupTestGoal)
	if err != nil || len(chat.Messages) != 2 || chat.Messages[1].Assistant == nil || chat.Messages[1].Assistant.SetupID != "" || chat.State.Setup != nil {
		t.Fatal("clarification should be chat only", err)
	}
	s.bossTurn = func(context.Context, pluginBook, string, string, string, string) (string, error) {
		if _, err := s.AutoRevoke("all", chat.State.Revision, state.AutoSetup.ID); err != nil {
			t.Fatal("revoke during planning", err)
		}
		return gitOnlyPlan, nil
	}
	if _, err = s.BossStartProject("all", chat.State.Revision, state.AutoSetup.ID, setupTestGoal); err == nil {
		t.Fatal("accepted stale model response")
	}
	s.core.setups.wg.Wait()
	messages, err := s.core.Store.RoomMessages("all", 0)
	if err != nil || len(messages) != 2 {
		t.Fatal("invalid model response persisted", err)
	}
	directory, err := NewOrchService(s.core).readRoomDirectory()
	if err != nil || len(directory.Groups) != 0 {
		t.Fatal("unexpected project groups", err)
	}
}

// A named team can use a service grant even when the group's own AI account
// was connected later. Its second project must preserve the original binding.
func TestAutoProjectInExistingGroup(t *testing.T) {
	o, _, hire := employeeFixture(t)
	lead, err := o.RoomHire(hire)
	if err != nil {
		t.Fatal(err)
	}
	d, err := o.RoomDirectory()
	if err != nil {
		t.Fatal(err)
	}
	room := uuid.NewString()
	d.Groups = append(d.Groups, RoomGroup{ID: room, Name: "华东业务组", MemberIDs: []string{lead.ID}})
	if _, err = o.SaveRoomDirectory(d); err != nil {
		t.Fatal(err)
	}
	s := NewCloudService(o.core, false)
	t.Cleanup(s.core.setups.shutdown)
	account := enableTestAccount(t, s)
	bot := grantBossTest(t, s, room, false)
	s.bossTurn = func(_ context.Context, _ pluginBook, _, _, _, input string) (string, error) {
		if strings.Contains(input, "离线导入") && strings.Contains(input, "库存导出") {
			t.Fatal("existing project shared with new project")
		}
		return strings.Replace(gitOnlyPlan, `[{"name":"南星","role":"backend","duty":"开发离线工具"}]`, `[]`, 1), nil
	}
	s.provision = func(_ context.Context, f *setupGrant, step string, _ bool) error {
		switch step {
		case "check":
		case "repository":
			f.Repo = bootstrap.GitRepo{ID: "321", Base: "main", Head: setupInitial, RequestID: f.Marker}
			f.State.Base = "main"
		case "staging":
			f.Repo.Staging = f.Repo.Head
		default:
			return errSetupScope
		}
		return nil
	}
	first, err := s.BossStartProject(room, bot.Revision, account.AutoSetup.ID, "我要做一个离线导入工具")
	if err != nil || first.State.Setup == nil || first.State.Setup.RoomID != room || len(first.Messages) != 2 || first.Messages[1].Assistant == nil || first.Messages[1].Assistant.SetupRoom != "" {
		t.Fatal("first project did not use its own group", err)
	}
	s.core.setups.wg.Wait()
	before, err := s.LaunchOptions(room)
	if err != nil || before.Repo == nil || before.Setup == nil || before.Setup.Status != "ready" {
		t.Fatal("missing initial repository", err)
	}
	next, err := s.BossStartProject(room, before.Revision, account.AutoSetup.ID, "我要做一个新的库存导出工具")
	if err != nil || len(next.Messages) != 2 || next.Messages[1].Assistant == nil {
		t.Fatal("second request failed", err)
	}
	s.core.setups.wg.Wait()
	author := next.Messages[1].Assistant
	child, err := s.AutoReceipt(room, author.SetupRoom, author.SetupID)
	if err != nil || child == nil || child.Status != "ready" || child.Spec.Repository == before.Repo.Repository {
		t.Fatal("second project not isolated", err)
	}
	after, err := s.LaunchOptions(room)
	if err != nil || after.Repo == nil || *after.Repo != *before.Repo || after.Setup == nil || after.Setup.ID != before.Setup.ID || after.Goal != before.Goal {
		t.Fatal("launch modified original group", err)
	}
}
