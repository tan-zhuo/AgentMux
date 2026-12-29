package plugin

import (
	"net/http"
	"testing"
)

func TestHostingURLPolicy(t *testing.T) {
	const inventory = "https://api.vercel.com/v7/deployments?projectId=prj_ABC&teamId=team_DEF"
	const v = "https://api.vercel.com/v13/deployments?teamId=team_ABC"
	for _, tc := range []struct {
		method, url string
		valid       bool
	}{
		{"POST", v, true},
		{"GET", inventory, true},
		{"POST", inventory, false},
		{"GET", inventory + "&projectId=prj_ABC", false},
		{"GET", inventory + "&other=value", false},
		{"GET", "https://api.vercel.com/v7/deployments?projectId=prj_ABC", false},
		{"GET", "https://api.vercel.com/v7/deployments?teamId=team_DEF", false},
		{"GET", "https://api.vercel.com/v7/deployments?projectId=prj_ABC%2Ffoo&teamId=team_DEF", false},
		{"GET", "https://api.vercel.com/v7/%64eployments?projectId=prj_ABC&teamId=team_DEF", false},
		{"GET", "https://api.vercel.com/v9/projects?projectId=prj_ABC&teamId=team_DEF", false},
		{"GET", "https://api.vercel.com/v9/projects/prj_ABC", true},
		{"GET", "https://api.render.com/v1/services/srv-ABC", true},
		{"POST", "https://backboard.railway.com/graphql/v2", true},
		{"GET", "https://backboard.railway.com/graphql/v2", false},
		{"POST", "https://backboard.railway.com/graphql/v2?key=test", false},
		{"GET", "https://api.render.com/v1/services/srv-ABC?teamId=team_ABC", false},
		{"POST", v + "&token=123", false},
		{"POST", v + "&teamId=team_ABC", false},
		{"POST", v + "#etc", false},
		{"DELETE", v, false},
		{"GET", "https://api.vercel.com.test/v9/projects", false},
		{"GET", "http://api.vercel.com/v9/projects", false},
		{"GET", "https://api.vercel.com@127.0.0.1/v9/projects", false},
	} {
		req, err := http.NewRequest(tc.method, tc.url, nil)
		if err != nil {
			t.Fatal(err)
		}
		if validHostingURL(req) != tc.valid || req.URL.String() != tc.url {
			t.Fatalf("unexpected hosting policy for %s %s", tc.method, tc.url)
		}
		req.Host = "other.example.com"
		if validHostingURL(req) {
			t.Fatal("unexpected host override")
		}
	}
	if ValidateURL(v) == nil {
		t.Fatal("ordinary plugin queries unexpectedly allowed")
	}
}
