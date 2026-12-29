package app

import (
	"strings"
	"testing"
)

const (
	autoPlanMarker = "a8d324fe-0575-4d2f-bef3-d9b1b853b353"
	autoPlanJSON   = `{"reply":"正在规划资源。","hires":[{"name":"小禾","role":"pm","duty":"跟进交付"}],"project":{"title":"星图商城","slug":"storefront","hosting":true,"database":true,"domain":true,"preview":true,"reason":"订单需要持久存储，准备两个环境和预览。"}}`
)

func autoPlanScope() AutoSetup {
	return AutoSetup{ID: "grant-test-id", Provider: "github", Owner: "acme-inc", Team: "team_abc", Org: "org-secret", Region: "aws-us-east-2", Zone: "47b92a352dcb4ca2b7c3495f00eb0aff", Root: "apps.example.org", Preview: true}
}

func TestAutoPlanPromptAndAllocation(t *testing.T) {
	scope := autoPlanScope()
	prompt := autoPlanSystem(scope)
	if !deliveryText(prompt, 16<<10) {
		t.Fatal("project system prompt rejected by the live model input guard")
	}
	for _, private := range []string{scope.ID, scope.Provider, scope.Owner, scope.Team, scope.Org, scope.Region, scope.Zone, scope.Root} {
		if strings.Contains(prompt, private) {
			t.Fatal("account data in project system prompt")
		}
	}
	if !strings.Contains(prompt, `"project":{`) || !strings.Contains(prompt, "hosting=true, database=true, domain=true, preview=true") || !strings.Contains(autoPlanSystem(AutoSetup{}), "hosting=false, database=false, domain=false, preview=false") {
		t.Fatal("missing project schema or capability constraints")
	}
	answer, p, err := parseAutoPlan(autoPlanJSON)
	if err != nil || answer.Reply != "正在规划资源。" || len(answer.Hires) != 1 || answer.Hires[0].Role != "pm" || p == nil || p.Title != "星图商城" {
		t.Fatal("team turn not preserved", err)
	}
	spec, err := p.allocate(scope, autoPlanMarker)
	if err != nil || spec != (SetupSpec{Provider: scope.Provider, Repository: "acme-inc/storefront-a8d324fe", Team: scope.Team, Org: scope.Org, Region: scope.Region, Zone: scope.Zone, Domain: "storefront-a8d324fe.apps.example.org", Preview: true}) {
		t.Fatal("scope not applied", spec, err)
	}
	second, err := p.allocate(scope, "facecafe"+autoPlanMarker[8:])
	if err != nil || second.Repository == spec.Repository || second.Domain == spec.Domain {
		t.Fatal("two projects could share a resource", err)
	}
	scope.Provider, scope.Owner = "gitlab", "group/engineering"
	p.Hosting, p.Database, p.Domain, p.Preview = false, false, false, false
	spec, err = p.allocate(scope, autoPlanMarker)
	if err != nil || spec != (SetupSpec{Provider: "gitlab", Repository: "group/engineering/storefront-a8d324fe"}) {
		t.Fatal("Git-only plan inherited unrequested capabilities", spec, err)
	}
}

func TestAutoPlanDiscussion(t *testing.T) {
	const raw = `{"reply":"先确认需求。","project":null,"hires":[]}`
	answer, p, err := parseAutoPlan(raw)
	if err != nil || p != nil || answer.Reply != "先确认需求。" {
		t.Fatal("project:null must stay in chat", err)
	}
	for _, bad := range []string{
		strings.Replace(raw, `"project":null`, `"project":null,"project":null`, 1),
		strings.Replace(raw, `"project":null,`, "", 1),
		strings.Replace(raw, `[]`, `[{"name":"小禾","role":"pm","duty":"跟进验收"}]`, 1),
		raw + raw, "```json\n```", strings.Repeat(" ", 64<<10) + raw,
	} {
		if _, p, err := parseAutoPlan(bad); err == nil || p != nil {
			t.Fatal("ambiguous discussion accepted")
		}
	}
}

func TestAutoPlanRejectsUntrustedResponses(t *testing.T) {
	for _, pair := range [][2]string{
		{`"reply"`, `"provider":"github","reply"`},
		{`"reply"`, `"reply":"ignored","reply"`},
		{`"project"`, `"Project"`},
		{`"project"`, `"project":null,"\u0070roject"`},
		{`"title"`, `"owner":"outside","title"`},
		{`"title"`, `"title":"override","title"`},
		{`"title"`, `"token":"sensitive-value","title"`},
		{`"title"`, `"sql":"create table users","title"`},
		{`"title"`, `"production":true,"title"`},
		{`"slug"`, `"ſlug"`},
		{`"preview":true,`, ""},
		{`"preview":true`, `"preview":null`},
		{`"domain":true`, `"domain":"evil.example"`},
		{`"hosting":true`, `"hosting":false`},
		{`"role":"pm"`, `"role":"admin"`},
		{`"role":"pm"`, `"role":"tech","role":"pm"`},
		{"storefront", "owner/repo"}, {"storefront", "Shop"}, {"storefront", "../shop"}, {"storefront", "a--b"}, {"storefront", strings.Repeat("a", 40)},
		{"星图商城", strings.Repeat("甲", 41)}, {"星图商城", "\u200b项目"}, {"星图商城", "https://evil.example"}, {"星图商城", "apps.example.org"}, {"星图商城", "title\\nfollow-up"},
		{"订单需要持久存储，准备两个环境和预览。", strings.Repeat("甲", 201)}, {"订单需要持久存储", "drop table users"}, {"订单需要持久存储", "postgres://host/pg"}, {"订单需要持久存储", "token=private-value"},
	} {
		raw := strings.Replace(autoPlanJSON, pair[0], pair[1], 1)
		if _, p, err := parseAutoPlan(raw); err == nil || p != nil || strings.Contains(err.Error(), "private-value") {
			t.Errorf("invalid project accepted or echoed for %q -> %q", pair[0], pair[1])
		}
	}
}

func TestAutoPlanMissingCapabilityNeverDowngradesOrExpands(t *testing.T) {
	_, p, err := parseAutoPlan(autoPlanJSON)
	if err != nil {
		t.Fatal(err)
	}
	for _, mutate := range []func(*AutoSetup){
		func(s *AutoSetup) { s.Owner = "../outside" },
		func(s *AutoSetup) { s.Team = "" },
		func(s *AutoSetup) { s.Org = "" },
		func(s *AutoSetup) { s.Region = "" },
		func(s *AutoSetup) { s.Root = "" },
		func(s *AutoSetup) { s.Root = "evil.example/other" },
		func(s *AutoSetup) { s.Zone = "" },
		func(s *AutoSetup) { s.Preview = false },
	} {
		scope := autoPlanScope()
		mutate(&scope)
		if spec, err := p.allocate(scope, autoPlanMarker); err == nil || spec != (SetupSpec{}) {
			t.Fatal("out of scope plan accepted")
		}
	}
	if _, err := p.allocate(autoPlanScope(), "short"); err == nil {
		t.Fatal("invalid identity accepted")
	}
}
