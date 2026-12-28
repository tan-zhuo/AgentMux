//go:build linux && agentmux_loopback

package app

import "testing"

func TestRoomProjectAcrossSSH(t *testing.T) {
	const script = `#!/bin/sh
set -eu
msg=$(/bin/cat)
case "$msg" in
  *"old contract"*|*"hidden draft"*) exit 21 ;;
  *'"version":2'*'"scope":"project"'*"current contract"*) echo "verified" ;;
  *) exit 22 ;;
esac
`
	o, req := newSSHTeam(t, script)
	confirmRoomTargets(t, o, req.Members)
	doc := projectDocument(req.Members[0].ProjectID, "old contract")
	draft := projectDocument(doc.ProjectID, "hidden draft")
	draft.Enabled = false
	d, err := o.SaveRoomDirectory(RoomDirectory{ProjectKnowledge: []RoomProjectDocument{doc, draft}})
	if err != nil {
		t.Fatal(err)
	}
	d.ProjectKnowledge[0].Body = "current contract"
	d, err = o.SaveRoomDirectory(d)
	if err != nil {
		t.Fatal(err)
	}
	req.Mode, req.RoomID, req.DirectoryRevision = "parallel", "all", d.Revision
	for i := range req.Members {
		req.Members[i].ProjectDocs = map[string]int{doc.ID: 2}
		req.Assignments = append(req.Assignments, TeamAssignment{Instruction: "Use approved project version", ReadOnly: true})
	}
	run := runRepairWorkflow(t, o, req, "review")
	for _, task := range run.Tasks {
		if task.Result != "verified" {
			t.Fatal("wrong version delivered", task)
		}
	}
}
