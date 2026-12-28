//go:build !windows

package app

import (
	"strings"
	"testing"
)

func TestRoomProjectDispatchApproval(t *testing.T) {
	o, ask, work := newChatTest(t)
	dir, err := o.RoomDirectory()
	if err != nil {
		t.Fatal(err)
	}
	doc := projectDocument(ask.Member.ProjectID, "private metric")
	dir.ProjectKnowledge = []RoomProjectDocument{doc}
	save := func() {
		t.Helper()
		dir, err = o.SaveRoomDirectory(dir)
		if err != nil {
			t.Fatal(err)
		}
		ask.DirectoryRevision, work.DirectoryRevision = dir.Revision, dir.Revision
	}
	save()
	for _, wrong := range []map[string]int{nil, {doc.ID: 0}, {doc.ID: 2}, {doc.ID: 1, "extra": 1}} {
		ask.Member.ProjectDocs = wrong
		work.Members[0].ProjectDocs = wrong
		if _, err = o.RoomChat(ask); err == nil || !strings.Contains(err.Error(), "project documents") {
			t.Fatal("unapproved chat", err)
		}
		if _, err = o.TeamPlan(work); err == nil || !strings.Contains(err.Error(), "project documents") {
			t.Fatal("unapproved plan", err)
		}
	}
	ask.Member.ProjectDocs = map[string]int{doc.ID: 1}
	for i := range work.Members {
		work.Members[i].ProjectDocs = ask.Member.ProjectDocs
	}
	draft, err := o.TeamPlan(work)
	if err != nil {
		t.Fatal(err)
	}
	chat := waitChat(t, o, ask)
	_, payload, err := o.core.Store.GetTeam(chat.ID)
	if err != nil || strings.Contains(payload, doc.Body) {
		t.Fatal("project contents leaked in run", err)
	}
	dir.ProjectKnowledge[0].Body = "changed metric"
	save()
	if _, err = o.TeamStart(draft.ID, draft.Revision, work.Assignments); err == nil {
		t.Fatal("outdated plan launched after document edit")
	}
	ask.Member.ProjectDocs = map[string]int{doc.ID: 2}
	ask.ReplyTo = &RoomChatRef{RunID: chat.ID, AgentID: ask.Member.AgentID, Attempt: 1}
	if _, err = o.RoomChat(ask); err == nil {
		t.Fatal("old reply chain continued with different documents")
	}
}
