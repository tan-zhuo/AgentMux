package plugin

import (
	"net/http"
	"regexp"
)

// DataClient retains the existing public-IP dialer, TLS policy and redirect
// ban. Permit only the specific Neon v2 and Cloudflare v4 requests used to
// initialize a project. No API URL or pagination link comes from an account.
func DataClient() *http.Client {
	c := HTTPClient()
	c.Transport = dataTransport{c.Transport.(publicTransport).Transport}
	return c
}

type dataTransport struct{ *http.Transport }

var (
	dataOrg             = regexp.MustCompile("^/api/v2/organizations/[a-z0-9-]{1,60}$")
	dataOrgQuery        = regexp.MustCompile("^org_id=[a-z0-9-]{1,60}$")
	dataSearch          = regexp.MustCompile("^limit=100&org_id=[a-z0-9-]{1,60}&search=[a-z0-9-]{1,128}$")
	dataProject         = regexp.MustCompile("^/api/v2/projects/[a-z0-9-]{1,60}(/branches|/endpoints|/operations|/branches/br-[a-z0-9-]{1,57}/databases/app)?$")
	dataConnection      = regexp.MustCompile("^/api/v2/projects/[a-z0-9-]{1,60}/connection_uri$")
	dataConnectionQuery = regexp.MustCompile("^branch_id=br-[a-z0-9-]{1,57}&database_name=app&endpoint_id=ep-[a-z0-9-]{1,57}&pooled=true&role_name=app_owner$")
	dataZone            = regexp.MustCompile("^/client/v4/zones/[a-f0-9]{32}$")
	dataRecords         = regexp.MustCompile("^/client/v4/zones/[a-f0-9]{32}/dns_records$")
	dataRecordQuery     = regexp.MustCompile("^name[.]exact=(%2A[.])?[a-z0-9.-]{1,253}$")
)

func validDataURL(r *http.Request) bool {
	u := *r.URL
	path, query := u.EscapedPath(), u.RawQuery
	u.RawQuery = ""
	if r.Host != "" && r.Host != u.Host || u.ForceQuery || ValidateURL(u.String()) != nil {
		return false
	}
	get := r.Method == http.MethodGet
	post := r.Method == http.MethodPost
	switch u.Host {
	case "console.neon.tech":
		switch {
		case path == "/api/v2/projects":
			return get && dataSearch.MatchString(query) || post && query == ""
		case path == "/api/v2/regions":
			return get && dataOrgQuery.MatchString(query)
		case dataConnection.MatchString(path):
			return get && dataConnectionQuery.MatchString(query)
		default:
			return get && query == "" && (dataOrg.MatchString(path) || dataProject.MatchString(path))
		}
	case "api.cloudflare.com":
		if dataZone.MatchString(path) {
			return get && query == ""
		}
		return dataRecords.MatchString(path) && (get && dataRecordQuery.MatchString(query) || post && query == "")
	}
	return false
}
func (t dataTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	if !validDataURL(r) {
		if r.Body != nil {
			_ = r.Body.Close()
		}
		return nil, errEndpoint
	}
	return t.Transport.RoundTrip(r)
}
