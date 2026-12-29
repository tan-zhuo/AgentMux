package plugin

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"testing"
	"time"
)

func TestValidatePublicEndpoint(t *testing.T) {
	for _, endpoint := range []string{
		"https://api.githubcopilot.com/mcp/", "https://model.example.org:8443/v1/chat/completions",
		"https://1.1.1.1", "https://[2606:4700:4700::1111]:443/mcp",
	} {
		if err := ValidateURL(endpoint); err != nil {
			t.Errorf("%q: %v", endpoint, err)
		}
	}
	for _, endpoint := range []string{
		"", "/mcp", "http://api.example.org", "ssh://api.example.org", "https:///path",
		"https://token@api.example.org", "https://api.example.org?token=credential", "https://api.example.org/#private",
		"https://api.example.org:", "https://api.example.org:0/", "https://api.example.org:99999",
		"https://api.example.org\\@localhost", "https://[api.example.org]", "https://api.example.org\r\n",
		"https://api.example.org/%0d%0a", "https://api.example.org/%5c", "https://2606:4700:4700::1111:443/path",
		"https://api.example.org/" + strings.Repeat("a", 2048), "https://api..example.org", "https://host",
		"https://localhost", "https://db.localhost", "https://host.local", "https://server.lan",
		"https://metadata.google.internal/computeMetadata/v1", "https://metadata.azure.com",
		"https://127.1", "https://0177.0.0.1", "https://2130706433", "https://0x7f000001",
		"https://10.4.3.2", "https://192.168.1.1", "https://172.31.0.1", "https://169.254.169.254",
		"https://100.100.100.200", "https://168.63.129.16", "https://127.0.0.1", "https://0.10.0.10",
		"https://198.18.0.1", "https://192.0.2.1", "https://224.0.0.1", "https://255.255.255.255",
		"https://[::]", "https://[::1]", "https://[fc00::1]", "https://[fe80::1%25eth0]",
		"https://[::ffff:127.0.0.1]", "https://[64:ff9b::7f00:1]", "https://[2002:7f00:1::]",
		"https://[2001:db8::1]", "https://[3fff::1]", "https://[2001::1]", "https://[ff00::1]",
	} {
		if err := ValidateURL(endpoint); !errors.Is(err, errEndpoint) || strings.Contains(err.Error(), "token") {
			t.Errorf("unsafe endpoint %q produced %v", endpoint, err)
		}
	}
}

func TestPublicDialerPinsEachResolution(t *testing.T) {
	lookups, dials := 0, 0
	public := netip.MustParseAddr("1.1.1.1")
	answers := []netip.Addr{public}
	dialer := publicDialer{
		lookup: func(_ context.Context, network, host string) ([]netip.Addr, error) {
			lookups++
			if network != "ip" || host != "api.example.org." {
				t.Fatal("unexpected DNS lookup", network, host)
			}
			return answers, nil
		},
		dial: func(ctx context.Context, network, address string) (net.Conn, error) {
			dials++
			if _, ok := ctx.Deadline(); !ok || network != "tcp" || address != "1.1.1.1:8443" {
				t.Fatal("unvalidated dial", network, address)
			}
			conn, peer := net.Pipe()
			peer.Close()
			return conn, nil
		},
	}
	for _, host := range []string{"1.1.1.1", "api.example.org"} {
		conn, err := dialer.connect(t.Context(), "tcp", host+":8443")
		if err != nil {
			t.Fatal(err)
		}
		conn.Close()
	}
	// Rebinding on a later connection and a mixed answer on a single
	// connection must both be rejected before any address is tried.
	for _, bad := range []string{"::1", "10.9.8.7", "::ffff:192.168.0.2", "169.254.169.254", "fd00:ec2::254", "100.100.100.200"} {
		for _, ips := range [][]netip.Addr{{netip.MustParseAddr(bad)}, {public, netip.MustParseAddr(bad)}} {
			answers = ips
			if _, err := dialer.connect(t.Context(), "tcp", "api.example.org:8443"); !errors.Is(err, errEndpoint) {
				t.Fatalf("resolved %v: %v", ips, err)
			}
		}
	}
	if dials != 2 || lookups != 13 {
		t.Fatal("unexpected network calls", dials, lookups)
	}
}

func TestHTTPClientGuardsBeforeDial(t *testing.T) {
	client := HTTPClient()
	tr := client.Transport.(publicTransport)
	if tr.Proxy != nil || tr.TLSClientConfig.InsecureSkipVerify || tr.ResponseHeaderTimeout <= 0 || client.Timeout <= 0 || client.Timeout > 2*time.Minute {
		t.Fatal("missing secure HTTPS defaults")
	}
	tr.DialContext = func(context.Context, string, string) (net.Conn, error) {
		t.Fatal("unsafe request reached network")
		return nil, nil
	}
	for _, endpoint := range []string{"http://api.example.org", "https://[::1]/v1", "https://10.0.0.2", "https://api.example.org/"} {
		req, err := http.NewRequestWithContext(t.Context(), "GET", endpoint, nil)
		if err != nil {
			t.Fatal(err)
		}
		if endpoint == "https://api.example.org/" {
			req.Host = "unrelated.example.org"
		}
		if _, err = client.Do(req); !errors.Is(err, errEndpoint) {
			t.Fatal("unexpected client response", err)
		}
	}
}
