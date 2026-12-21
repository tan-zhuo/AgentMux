package app

import (
	"slices"
	"strings"
	"testing"
)

func TestTeamPlanChecksModelOutput(t *testing.T) {
	valid := "{\"instructions\":[\"Build\",\"Review\"]}"
	for _, v := range []string{valid, "\x60\x60\x60json\n" + valid + "\n\x60\x60\x60"} {
		lines, err := parseTeamPlan(v, 2)
		if err != nil || !slices.Equal(lines, []string{"Build", "Review"}) {
			t.Fatalf("unexpected %v %v", lines, err)
		}
	}
	for _, v := range []string{"", valid + "extra", `{"instructions":["missing"]}`, `{"instructions":["  ","x"]}`, `{"instructions":[null,"x"]}`} {
		if _, err := parseTeamPlan(v, 2); err == nil {
			t.Fatalf("accepted %q", v)
		}
	}
}

func TestTeamDiamondHandoff(t *testing.T) {
	r := teamRecord{Targets: make([]string, 5), Patches: []string{"common", "unused", "branchA", "branchB", ""}}
	for i, deps := range [][]int{{}, {}, {1}, {1}, {3, 4}} {
		r.Tasks = append(r.Tasks, TeamTask{TeamAssignment: TeamAssignment{DependsOn: deps}, Result: "report-" + r.Patches[i]})
	}
	in := r.input(4)
	if !slices.Equal(in.patches, []string{"common", "branchA", "branchB"}) {
		t.Fatalf("wrong patch order %v", in.patches)
	}
	if !strings.Contains(in.prompt, "report-branchA") || !strings.Contains(in.prompt, "report-branchB") || strings.Contains(in.prompt, "report-common") || strings.Contains(in.prompt, "report-unused") {
		t.Fatal("expected only immediate reports")
	}
}
