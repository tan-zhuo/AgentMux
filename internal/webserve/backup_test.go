package webserve

import (
	"crypto/tls"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type BackupService struct{}

func (BackupService) NewKey() string { return "secret-response" }
func (BackupService) Status() string { return "public-status" }

func TestBackupRequiresBearerAndPrivateTransport(t *testing.T) {
	t.Setenv("AGENTMUX_TRUST_PROXY_TLS", "")
	srv := New(NewRegistry(BackupService{}), NewHub(), nil, "admin-token")
	for _, tc := range []struct {
		name, addr, host, proto string
		tls, token, trust       bool
		want                    int
	}{
		{"remote HTTP", "192.0.2.1:52000", "example.test", "", false, true, false, 403},
		{"fake proxy", "192.0.2.1:52000", "example.test", "https", false, true, true, 403},
		{"remote HTTPS", "192.0.2.1:52000", "example.test", "", true, true, false, 200},
		{"query token only", "192.0.2.1:52000", "example.test", "", true, false, false, 401},
		{"localhost", "127.0.0.1:4200", "localhost:8642", "", false, true, false, 200},
		{"local v6", "[::1]:4200", "[::1]:8642", "", false, true, false, 200},
		{"untrusted proxy", "127.0.0.1:4200", "example.test", "https", false, true, false, 403},
		{"trusted proxy", "127.0.0.1:4200", "example.test", "https", false, true, true, 200},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if tc.trust {
				t.Setenv("AGENTMUX_TRUST_PROXY_TLS", "1")
			}
			req := httptest.NewRequest(http.MethodPost, "/api/call?token=admin-token", strings.NewReader(`{"name":"agentmux/internal/app.BackupService.NewKey","args":[]}`))
			req.Host = tc.host
			req.RemoteAddr = tc.addr
			if tc.token {
				req.Header.Set("Authorization", "Bearer admin-token")
			}
			if tc.proto != "" {
				req.Header.Set("X-Forwarded-Proto", tc.proto)
			}
			if tc.tls {
				req.TLS = &tls.ConnectionState{}
			}
			res := httptest.NewRecorder()
			srv.Handler().ServeHTTP(res, req)
			if res.Code != tc.want || res.Header().Get("Cache-Control") != "no-store" || strings.Contains(res.Body.String(), "secret-response") != (tc.want == 200) {
				t.Fatal(res.Code, res.Body.String(), res.Header())
			}
		})
	}
}
