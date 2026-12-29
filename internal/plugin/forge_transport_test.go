package plugin

import (
	"net/http"
	"strings"
	"testing"
)

func TestForgeURLPolicy(t *testing.T) {
	root := "https://gitlab.com/api/v4/projects/acme%2Fapp/repository/"
	sha := strings.Repeat("f", 40)
	file := root + "files/src%2Fview.ts?ref=" + sha
	tree := root + "tree?page=1&path=src%2Fapi&per_page=100&ref=" + sha
	for _, test := range []struct {
		method, url string
		accept      bool
	}{
		{"GET", file, true}, {"GET", tree, true}, {"GET", root + "tree?page=1&path=&per_page=100&ref=" + sha, true},
		{"POST", "https://api.github.com/graphql", true},
		{"POST", file, false}, {"GET", file + "&ref=" + sha, false}, {"GET", file + "#abc", false},
		{"GET", file + "&token=test", false}, {"GET", tree + "&private_token=abc", false},
		{"GET", root + "tree?ref=" + sha, false}, {"GET", root + "files/view?ref=main", false},
		{"GET", "https://api.github.com/repos/acme/app?ref=" + sha, false},
		{"GET", "https://gitlab.com.invalid/api/v4/projects/project", false},
		{"GET", "https://gitlab.com@127.0.0.1/file", false},
		{"GET", "http://gitlab.com/api/v4/projects/test", false},
	} {
		req, err := http.NewRequest(test.method, test.url, nil)
		if err != nil {
			t.Fatal(err)
		}
		if validForgeURL(req) != test.accept {
			t.Errorf("unexpected policy for %s %s", test.method, test.url)
		}
		req.Host = "another.example.org"
		if validForgeURL(req) {
			t.Error("host override")
		}
	}
	if ValidateURL(file) == nil || ValidateURL(tree) == nil {
		t.Fatal("ordinary plugin queries unexpectedly allowed")
	}
}
