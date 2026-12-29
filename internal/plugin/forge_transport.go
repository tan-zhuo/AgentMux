package plugin

import (
	"net/http"
	"net/url"
	"regexp"
	"strings"
)

// ForgeClient retains the public-address dialer and redirect ban. Only GitLab's
// immutable file / tree reads need query strings, never ordinary plugin calls.
func ForgeClient() *http.Client {
	c := HTTPClient()
	c.Transport = forgeTransport{c.Transport.(publicTransport).Transport}
	return c
}

type forgeTransport struct{ *http.Transport }

var gitlabRead = regexp.MustCompile("^/api/v4/projects/[^/]+/repository/(files/[^/]+|tree)$")
var immutableRef = regexp.MustCompile("^([a-f0-9]{40}|[a-f0-9]{64})$")
var pageNumber = regexp.MustCompile("^[1-9][0-9]{0,5}$")

func validForgeURL(r *http.Request) bool {
	u := *r.URL
	if r.Host != "" && !strings.EqualFold(r.Host, u.Host) || u.Host != "gitlab.com" && u.Host != "api.github.com" {
		return false
	}
	if u.RawQuery != "" {
		if r.Method != "GET" || u.Host != "gitlab.com" || !gitlabRead.MatchString(u.EscapedPath()) {
			return false
		}
		q, err := url.ParseQuery(u.RawQuery)
		if err != nil || !immutableRef.MatchString(q.Get("ref")) {
			return false
		}
		for _, v := range q {
			if len(v) != 1 {
				return false
			}
		}
		if strings.HasSuffix(u.EscapedPath(), "/repository/tree") {
			if !pageNumber.MatchString(q.Get("page")) || q.Get("per_page") != "100" || len(q) != 4 || !q.Has("path") || strings.ContainsAny(q.Get("path"), "\r\n\\") {
				return false
			}
		} else if len(q) != 1 {
			return false
		}
		u.RawQuery = ""
	}
	return ValidateURL(u.String()) == nil
}

func (t forgeTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	if !validForgeURL(req) {
		if req.Body != nil {
			_ = req.Body.Close()
		}
		return nil, errEndpoint
	}
	return t.Transport.RoundTrip(req)
}
