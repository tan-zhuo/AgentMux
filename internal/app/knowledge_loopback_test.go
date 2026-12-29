//go:build linux && agentmux_loopback

package app

import (
	"encoding/base64"
	"errors"
	"strings"
	"testing"

	"agentmux/internal/store"
	"github.com/google/uuid"
)

// Three SSH endpoints, one Linux host. Check the real commands and prompts
// at each destination, including the separate query for a writable worker.
// Only that worker requests "dispatch", absent from the approved goal.
func TestRoomKnowledgeFilesAcrossSSH(t *testing.T) {
	const fixture = `#!/bin/sh
set -eu
msg=$(/bin/cat)
cli=${0##*/}
has() { case "$msg" in *"$1"*) ;; *) exit 21;; esac; }
lacks() { case "$msg" in *"$1"*) exit 22;; esac; }
[ "$PWD" = "$HOME/repo" ]
lacks "draft-marker"
lacks "unrelated-marker"
case "$msg" in
  KNOWLEDGE_LOOKUP*)
    [ "$cli" = claude ]
    [ "$*" = "-p --permission-mode plan" ]
    [ ! -e "$HOME/asked" ]
    has "incident coordinator"
    lacks "-marker"
    lacks ".md"
    echo requested > "$HOME/asked"
    echo '{"query":"dispatch"}'
    exit 0;;
  TEAM_TASK*) ;;
  *) exit 23;;
esac
has "company-marker"
has '"ref":"K1"'
case "$cli" in
  codex)
    [ "$*" = "exec -s read-only -" ]
    has "first-project-marker"
    has "engineering-marker"
    lacks "second-project-marker"
    lacks "quality-marker"
    echo 'written report [K1] pipeline engineering-marker engineering.md';;
  claude)
    [ "$*" = "-p --permission-mode acceptEdits" ]
    [ -e "$HOME/asked" ]
    has "first-project-marker"
    has "quality-marker"
    has "written report"
    lacks "second-project-marker"
    lacks "engineering-marker"
    lacks "engineering.md"
    echo 'checked report [K1] dispatch quality-marker quality.md';;
  gemini)
    case "$*" in *"--approval-mode plan"*) ;; *) exit 24;; esac
    has "second-project-marker"
    has "checked report"
    lacks "first-project-marker"
    lacks "engineering-marker"
    lacks "quality-marker"
    lacks "quality.md"
    echo "final report [K1]";;
  *) exit 25;;
esac
`
	o, req := newSSHTeam(t, fixture)
	confirmRoomTargets(t, o, req.Members)
	// Give the third host a project with the same display name and a
	// different identity. It has no department and no implicit access.
	second, err := o.core.Store.SaveProject(store.Project{Name: "team"})
	if err != nil {
		t.Fatal(err)
	}
	ws, err := o.core.Store.GetWorkspace(req.Members[2].WorkspaceID)
	if err != nil {
		t.Fatal(err)
	}
	ws.ProjectID = second.ID
	if _, err = o.core.Store.SaveWorkspace(ws); err != nil {
		t.Fatal(err)
	}
	confirmRoomTargets(t, o, req.Members)
	dev, qa := uuid.NewString(), uuid.NewString()
	d, err := o.SaveRoomDirectory(RoomDirectory{
		Departments: []RoomDepartment{{ID: dev, Name: "Engineering"}, {ID: qa, Name: "Quality", ParentID: dev}},
		Profiles: []RoomProfile{
			{AgentID: req.Members[0].AgentID, DepartmentID: dev},
			{AgentID: req.Members[1].AgentID, DepartmentID: qa, Duty: "incident coordinator"},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	upload := func(scope, id, name, text string, enabled bool) store.KnowledgeFile {
		t.Helper()
		k := store.KnowledgeScope{Scope: scope, ScopeID: id}
		f, err := o.KnowledgeImport(KnowledgeImportRequest{KnowledgeScope: k, Name: name + ".md", Data: base64.StdEncoding.EncodeToString([]byte(text))})
		if err != nil {
			t.Fatal(err)
		}
		if enabled {
			f, err = o.KnowledgeEnable(KnowledgeFileRequest{KnowledgeScope: k, ID: f.ID, Version: f.Version, Enabled: true})
			if err != nil {
				t.Fatal(err)
			}
		}
		return f
	}
	company := upload("company", "", "policy", "pipeline dispatch company-marker", true)
	other := upload("company", "", "manual", "unrelated-marker", true)
	upload("company", "", "draft", "pipeline dispatch draft-marker", false)
	first := upload("project", req.Members[0].ProjectID, "v1", "pipeline dispatch first-project-marker", true)
	next := upload("project", second.ID, "v2", "pipeline dispatch second-project-marker", true)
	eng := upload("department", dev, "engineering", "pipeline engineering-marker", true)
	quality := upload("department", qa, "quality", "dispatch quality-marker", true)

	req.RoomID, req.DirectoryRevision, req.Mode, req.Goal = "all", d.Revision, "parallel", "pipeline"
	req.Workflow = &WorkflowSpec{Name: "Review", Steps: []WorkflowStage{{Name: "Build"}, {Name: "Test"}, {Name: "Verify"}}}
	req.Assignments = []TeamAssignment{
		{Instruction: "prepare", ReadOnly: true},
		{Instruction: "inspect", DependsOn: []int{1}},
		{Instruction: "verify", DependsOn: []int{2}, ReadOnly: true},
	}
	expected := [][]store.KnowledgeFile{{company, first, eng}, {company, first, quality}, {company, next}}
	for i, files := range expected {
		req.Members[i].Files = map[string]int{other.ID: other.Version}
		for _, f := range files {
			req.Members[i].Files[f.ID] = f.Version
		}
	}
	req.Members[1].Lookup = true
	run := runRepairWorkflow(t, o, req, "review")
	var qualityRef KnowledgeCitationRequest
	for i, task := range run.Tasks {
		if len(task.Sources) != len(expected[i]) || !strings.Contains(task.Result, "[K1]") {
			t.Fatalf("unexpected task %d: %+v", i, task)
		}
		seen := map[string]bool{}
		for n, src := range task.Sources {
			r := KnowledgeCitationRequest{RoomChatRef: RoomChatRef{RunID: run.ID, Stage: task.Stage, AgentID: task.AgentID, Attempt: task.Attempt}, Index: n}
			hit, err := o.KnowledgeCitation(r)
			if err != nil || hit.ID != src.ID || hit.Version != src.Version || hit.Number != 1 || !strings.Contains(hit.Text, "-marker") {
				t.Fatalf("bad citation %+v: %+v %v", r, hit, err)
			}
			seen[src.ID] = true
			if src.ID == quality.ID {
				qualityRef = r
			}
		}
		for _, f := range expected[i] {
			if !seen[f.ID] {
				t.Fatal("missing scoped source", i, f.ID)
			}
		}
	}
	_, payload, err := o.core.Store.GetTeam(run.ID)
	if err != nil || strings.Contains(payload, "-marker") || strings.Contains(payload, ".md") || strings.Contains(payload, "dispatch") {
		t.Fatalf("private name, query or text in saved run: %v", err)
	}
	// Moving the employee after completion revokes the old citation.
	d.Profiles[1].DepartmentID = dev
	if _, err = o.SaveRoomDirectory(d); err != nil {
		t.Fatal(err)
	}
	if _, err = o.KnowledgeCitation(qualityRef); !errors.Is(err, errKnowledgeChanged) {
		t.Fatal("citation survived transfer", err)
	}
}
