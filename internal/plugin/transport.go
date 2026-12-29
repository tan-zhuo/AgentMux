// Package plugin connects to user-configured public HTTPS services.
package plugin

import (
	"context"
	"crypto/tls"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"time"
)

var errEndpoint = errors.New("use a public HTTPS endpoint without credentials, query or fragment")

// IsGlobalUnicast includes private, shared, reserved and documentation
// addresses. Also deny cloud control-plane addresses and tunnel/translation
// ranges which can encode a private IPv4 destination in a public-looking IP.
var excludedPrefixes = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("168.63.129.16/32"),
	netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("192.0.2.0/24"),
	netip.MustParsePrefix("192.88.99.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"),
	netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("2001::/23"),
	netip.MustParsePrefix("2001:db8::/32"),
	netip.MustParsePrefix("2002::/16"),
	netip.MustParsePrefix("3fff::/20"),
}

var publicIPv6 = netip.MustParsePrefix("2000::/3")

func publicIP(ip netip.Addr) bool {
	ip = ip.Unmap()
	if ip.Zone() != "" || !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.Is6() && !publicIPv6.Contains(ip) {
		return false
	}
	for _, prefix := range excludedPrefixes {
		if prefix.Contains(ip) {
			return false
		}
	}
	return true
}

func publicHost(host string) bool {
	if ip, err := netip.ParseAddr(host); err == nil {
		return ip.Zone() == "" && publicIP(ip)
	}
	// Require canonical ASCII DNS names. No bare names, search suffixes,
	// ambiguous numeric IPv4 shorthand, zone identifiers or special domains.
	host = strings.ToLower(host)
	if len(host) > 253 || !strings.Contains(host, ".") || strings.HasPrefix(host, "metadata.") {
		return false
	}
	for _, suffix := range []string{".localhost", ".local", ".localdomain", ".internal", ".lan", ".home", ".arpa", ".onion", ".test", ".invalid"} {
		if strings.HasSuffix(host, suffix) {
			return false
		}
	}
	for _, part := range strings.Split(host, ".") {
		if len(part) == 0 || len(part) > 63 || part[0] == '-' || part[len(part)-1] == '-' {
			return false
		}
		for _, r := range part {
			if !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '-') {
				return false
			}
		}
	}
	last := host[strings.LastIndexByte(host, '.')+1:]
	return last[0] >= 'a' && last[0] <= 'z'
}

// ValidateURL can run offline when saving settings. DNS answers are checked
// separately on every connection, including endpoints loaded from backups.
func ValidateURL(endpoint string) error {
	if len(endpoint) > 2048 || strings.ContainsAny(endpoint, "?#\\") || strings.TrimSpace(endpoint) != endpoint {
		return errEndpoint
	}
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Opaque != "" ||
		strings.HasSuffix(u.Host, ":") || !publicHost(u.Hostname()) {
		return errEndpoint
	}
	if strings.HasPrefix(u.Host, "[") != strings.Contains(u.Hostname(), ":") {
		return errEndpoint
	}
	for _, r := range u.Path {
		if r < ' ' || r == 0x7f || r == '\\' {
			return errEndpoint
		}
	}
	if p := u.Port(); p != "" {
		port, err := strconv.ParseUint(p, 10, 16)
		if err != nil || port == 0 {
			return errEndpoint
		}
	}
	return nil
}

type publicDialer struct {
	lookup func(context.Context, string, string) ([]netip.Addr, error)
	dial   func(context.Context, string, string) (net.Conn, error)
}

func (d publicDialer) connect(ctx context.Context, network, address string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil || !publicHost(host) {
		return nil, errEndpoint
	}
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	var ips []netip.Addr
	if literal, err := netip.ParseAddr(host); err == nil {
		ips = []netip.Addr{literal}
	} else {
		ips, err = d.lookup(ctx, "ip", host+".")
		if err != nil || len(ips) == 0 {
			return nil, errors.New("could not resolve the public endpoint")
		}
	}
	for _, ip := range ips {
		if !publicIP(ip) {
			return nil, errEndpoint
		}
	}
	// Dial only validated numeric addresses to avoid a second DNS lookup.
	// net/http still uses the original host for SNI and TLS verification.
	for _, ip := range ips {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		conn, err := d.dial(ctx, network, net.JoinHostPort(ip.Unmap().String(), port))
		if err == nil {
			return conn, nil
		}
	}
	return nil, errors.New("could not connect to the public endpoint")
}

type publicTransport struct{ *http.Transport }

func (t publicTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	if err := ValidateURL(req.URL.String()); err != nil || req.Host != "" && !strings.EqualFold(req.Host, req.URL.Host) {
		if req.Body != nil {
			_ = req.Body.Close()
		}
		return nil, errEndpoint
	}
	return t.Transport.RoundTrip(req)
}

// HTTPClient is shared by the MCP and model integrations. Connecting directly
// prevents an environment proxy from resolving a different destination.
func HTTPClient() *http.Client {
	dialer := publicDialer{lookup: net.DefaultResolver.LookupNetIP, dial: (&net.Dialer{Timeout: 5 * time.Second}).DialContext}
	return &http.Client{
		Timeout:       90 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return errEndpoint },
		Transport: publicTransport{&http.Transport{
			DialContext: dialer.connect, ForceAttemptHTTP2: true,
			TLSClientConfig:     &tls.Config{MinVersion: tls.VersionTLS12},
			TLSHandshakeTimeout: 10 * time.Second, ResponseHeaderTimeout: 45 * time.Second,
			MaxResponseHeaderBytes: 64 << 10, IdleConnTimeout: 30 * time.Second,
		}},
	}
}
