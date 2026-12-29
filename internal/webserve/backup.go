package webserve

import (
	"crypto/subtle"
	"net"
	"net/http"
	"os"
	"strings"
)

// Use the same last-two-components lookup as Registry.Call. A one-time
// stream ticket or query parameter must not authorize key enrollment.
func (s *Server) allowBackupRPC(w http.ResponseWriter, r *http.Request, name string) bool {
	parts := strings.Split(name, ".")
	if len(parts) < 2 || parts[len(parts)-2] != "BackupService" {
		return true
	}
	w.Header().Set("Cache-Control", "no-store")
	if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+s.token)) != 1 {
		writeError(w, http.StatusUnauthorized, "invalid or missing token")
		return false
	}
	if parts[len(parts)-1] != "Status" && !secureBackupRequest(r) {
		writeError(w, http.StatusForbidden, "backup: insecure")
		return false
	}
	return true
}

func secureBackupRequest(r *http.Request) bool {
	if r.TLS != nil {
		return true
	}
	peer, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil || !net.ParseIP(peer).IsLoopback() {
		return false
	}
	// A proxy must explicitly opt in, listen locally, terminate HTTPS and
	// overwrite the forwarded-proto header. Never trust one from the network.
	if os.Getenv("AGENTMUX_TRUST_PROXY_TLS") == "1" && r.Header.Get("X-Forwarded-Proto") == "https" {
		return true
	}
	if r.Header.Get("Forwarded") != "" || r.Header.Get("X-Forwarded-For") != "" || r.Header.Get("X-Forwarded-Proto") != "" {
		return false
	}
	host := r.URL.Hostname()
	if host == "" {
		host = r.Host
		if h, _, err := net.SplitHostPort(host); err == nil {
			host = h
		}
	}
	return strings.EqualFold(host, "localhost") || net.ParseIP(strings.Trim(host, "[]")).IsLoopback()
}
