package bootstrap

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"

	"agentmux/internal/plugin"
)

const (
	dataTestToken  = "mock-private-data-token"
	dataTestMarker = "3340c771-33c3-41a5-aa91-93d26d0167de"
)

type dataRT func(*http.Request) (*http.Response, error)

func (f dataRT) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// Substitute an in-process HTTPS handler inside the real URL-guarded
// transport. This exercises the production allowlist without dialing.
func mockData(t *testing.T, root string, reply func(method, path, body string) (int, string)) *http.Client {
	t.Helper()
	c := plugin.DataClient()
	fake := dataRT(func(r *http.Request) (*http.Response, error) {
		t.Helper()
		path, ok := strings.CutPrefix(r.URL.String(), root)
		if !ok || r.Header.Get("Authorization") != "Bearer "+dataTestToken || strings.Contains(path, dataTestToken) || r.URL.User != nil {
			t.Fatal("unexpected endpoint or credential placement")
		}
		var body string
		if r.Body != nil {
			defer r.Body.Close()
			b, err := io.ReadAll(r.Body)
			if err != nil || r.Method != "POST" || r.GetBody != nil || r.Header.Get("Content-Type") != "application/json" || strings.Contains(string(b), dataTestToken) {
				t.Fatal("unsafe write")
			}
			body = string(b)
		}
		status, raw := reply(r.Method, path, body)
		if status == 0 {
			return nil, errors.New(raw)
		}
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(raw)), Header: http.Header{"Location": {"https://console.neon.tech/api/v2/projects"}}}, nil
	})
	protected := c.Transport.(interface {
		RegisterProtocol(string, http.RoundTripper)
	})
	protected.RegisterProtocol("https", fake)
	protected.RegisterProtocol("http", fake)
	return c
}

func TestDataNoReplayOrDisclosure(t *testing.T) {
	for _, status := range []int{0, 307, 403, 429, 503, 200} {
		calls := 0
		c := mockData(t, neonRoot, func(_, _, _ string) (int, string) { calls++; return status, dataTestToken })
		var reply struct{}
		err := sendData(t.Context(), dataClient(c), dataTestToken, neonRoot+"/projects", struct{}{}, &reply)
		if !errors.Is(err, ErrDataUnknown) || calls != 1 || strings.Contains(err.Error(), dataTestToken) {
			t.Fatalf("unexpected result %v, calls=%d", err, calls)
		}
		err = sendData(t.Context(), dataClient(c), dataTestToken, neonRoot+"/organizations/org-snow", nil, &reply)
		if err == nil || calls != 2 || strings.Contains(err.Error(), dataTestToken) {
			t.Fatal("unsafe read", err)
		}
		ctx, cancel := context.WithCancel(t.Context())
		cancel()
		if err = sendData(ctx, dataClient(c), dataTestToken, neonRoot+"/projects", struct{}{}, &reply); !errors.Is(err, context.Canceled) || calls != 2 {
			t.Fatal("request sent after cancellation")
		}
	}
}

func TestDataTransportDeniesUnrelatedRequests(t *testing.T) {
	c := mockData(t, "", func(_, _, _ string) (int, string) { t.Fatal("outside scope"); return 0, "" })
	for _, route := range []string{
		"POST https://console.neon.tech/api/v2/projects?org_id=org-other",
		"GET https://console.neon.tech/api/v2/organizations/org-snow?token=secret",
		"GET https://console.neon.tech/api/v2/projects/p/connection_uri?branch_id=br-1&endpoint_id=ep-two",
		"POST https://api.cloudflare.com/client/v4/zones/" + dnsZoneID,
		"DELETE https://api.cloudflare.com/client/v4/zones/" + dnsZoneID + "/dns_records",
		"POST https://api.cloudflare.com.example.com/client/v4/zones/" + dnsZoneID + "/dns_records",
		"POST http://console.neon.tech/api/v2/projects",
		"GET https://console.neon.tech/api/v2/projects/%2Fhi",
	} {
		method, endpoint, _ := strings.Cut(route, " ")
		req, err := http.NewRequest(method, endpoint, nil)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = c.Do(req); err == nil {
			t.Fatal(route)
		}
	}
}
