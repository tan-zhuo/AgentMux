//go:build !windows

package app

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func TestRoomKnowledgeDispatchAndHandoff(t *testing.T) {
	o, ask, work := newChatTest(t)
	dir, err := o.RoomDirectory()
	if err != nil {
		t.Fatal(err)
	}
	writer, reviewer := work.Members[0].AgentID, work.Members[1].AgentID
	dept := uuid.NewString()
	dir.Departments = []RoomDepartment{{ID: dept, Name: "Design"}}
	dir.Profiles[0].DepartmentID = dept
	dir.Groups[0].MemberIDs = []string{writer, reviewer}
	dir.Knowledge = []RoomKnowledge{
		{ID: uuid.NewString(), Title: "Style guide", Body: "company-standard", Enabled: true},
		{ID: uuid.NewString(), Title: "Design guide", Body: "department-only-fact", DepartmentID: dept},
	}
	ask.RoomID, work.RoomID = dir.Groups[0].ID, dir.Groups[0].ID
	work.Assignments[1].DependsOn = []int{1}
	save := func() {
		t.Helper()
		dir, err = o.SaveRoomDirectory(dir)
		if err != nil {
			t.Fatal(err)
		}
		ask.DirectoryRevision, work.DirectoryRevision = dir.Revision, dir.Revision
	}
	save()
	stale, err := o.TeamPlan(work)
	if err != nil {
		t.Fatal(err)
	}
	dir.Knowledge[1].Enabled = true
	save()
	if _, err := o.TeamStart(stale.ID, stale.Revision, work.Assignments); err == nil {
		t.Fatal("enabled knowledge slipped into an earlier approval")
	}
	const cli = "#!/bin/sh\n/bin/cat > worker.prompt\necho 'handoff summary: department-only-fact'\n"
	if err := os.WriteFile(filepath.Join(ask.Path, "codex"), []byte(cli), 0700); err != nil {
		t.Fatal(err)
	}
	draft, err := o.TeamPlan(work)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := o.TeamStart(draft.ID, draft.Revision, work.Assignments); err != nil {
		t.Fatal(err)
	}
	result := waitTeam(t, o, draft.ID, "review")
	o.core.teams.wg.Wait()
	check := func(name string, department bool, marker string) {
		t.Helper()
		input, err := os.ReadFile(filepath.Join(ask.Path, name+".prompt"))
		prompt := string(input)
		if err != nil || !strings.Contains(prompt, marker) || !strings.Contains(prompt, "company-standard") ||
			strings.Contains(prompt, "department-only-fact") != department {
			t.Fatalf("wrong knowledge in %s input: %v", name, err)
		}
	}
	check("worker", true, "inspect only")
	check("reviewer", false, "handoff summary")
	chat := waitChat(t, o, ask)
	check("worker", true, "ROOM_CHAT")
	for _, run := range []TeamRun{result, chat} {
		_, payload, err := o.core.Store.GetTeam(run.ID)
		if err != nil || strings.Contains(payload, "department-only-fact") || strings.Contains(payload, "company-standard") {
			t.Fatalf("private knowledge copied into saved run: %v", err)
		}
	}
	dir.Knowledge[1].Body = "updated department information"
	save()
	if _, err := o.TeamRetry(result.ID, result.Revision, 1, "retry"); err == nil {
		t.Fatal("edit did not invalidate retry")
	}
	ask.ReplyTo = &RoomChatRef{RunID: chat.ID, AgentID: writer, Attempt: 1}
	if _, err := o.RoomChat(ask); !errors.Is(err, errChatReference) {
		t.Fatalf("continued chat under changed knowledge: %v", err)
	}
}
