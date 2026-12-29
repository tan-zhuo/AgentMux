package plugin

import (
	"net/http"
	"regexp"
)

// HostingClient keeps the public-address dialer and redirect ban. The only
// permitted queries scope requests to a Vercel team and, on read-only
// deployment inventory, a project. Never accept a hook, token or arbitrary URL.
func HostingClient() *http.Client {
	c := HTTPClient()
	c.Transport = hostingTransport{c.Transport.(publicTransport).Transport}
	return c
}

type hostingTransport struct{ *http.Transport }

var hostingTeam = regexp.MustCompile("^teamId=team_[a-zA-Z0-9]{1,96}$")

var hostingInventory = regexp.MustCompile("^projectId=prj_[a-zA-Z0-9]{1,96}&teamId=team_[a-zA-Z0-9]{1,96}$")

func validHostingURL(req *http.Request) bool {
	u := *req.URL
	switch u.Host {
	case "api.vercel.com":
		if u.Path == "/v7/deployments" {
			if req.Method != "GET" || u.RawPath != "" || !hostingInventory.MatchString(u.RawQuery) {
				return false
			}
			u.RawQuery = ""
		} else if hostingTeam.MatchString(u.RawQuery) {
			u.RawQuery = ""
		}
	case "backboard.railway.com":
		if u.Path != "/graphql/v2" || req.Method != "POST" {
			return false
		}
	case "api.render.com":
	default:
		return false
	}
	return (req.Method == "GET" || req.Method == "POST") && (req.Host == "" || req.Host == u.Host) && ValidateURL(u.String()) == nil
}

func (t hostingTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	if !validHostingURL(req) {
		if req.Body != nil {
			_ = req.Body.Close()
		}
		return nil, errEndpoint
	}
	return t.Transport.RoundTrip(req)
}
