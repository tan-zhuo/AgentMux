package bootstrap

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

const (
	dnsZoneID     = "760db99345094edca4b893124ab13a33"
	dnsRecordID   = "4d029cf6d11d431fa3448c3be156d379"
	dnsRoot       = cfZones + dnsZoneID
	dnsActiveZone = `{"success":true,"result":{"id":"` + dnsZoneID + `","name":"example.com","status":"active","paused":false}}`
	dnsExact      = "/dns_records?name.exact=shop.example.com"
	dnsWildcard   = "/dns_records?name.exact=%2A.example.com"
	dnsEmpty      = `{"success":true,"result":[],"result_info":{"count":0,"total_count":0}}`
)

func dnsFixture() Cloudflare {
	return Cloudflare{Marker: dataTestMarker, ZoneID: dnsZoneID, Token: dataTestToken, Domain: "shop.example.com", Target: "cname.vercel-dns.com"}
}

func TestDNSNonDestructiveBindAndRecovery(t *testing.T) {
	for _, lost := range []bool{false, true} {
		c := dnsFixture()
		writes := 0
		record := ""
		c.client = mockData(t, dnsRoot, func(method, path, body string) (int, string) {
			switch method + " " + path {
			case "GET ":
				return 200, dnsActiveZone
			case "GET " + dnsWildcard:
				return 200, dnsEmpty
			case "GET " + dnsExact:
				if record == "" {
					return 200, dnsEmpty
				}
				return 200, `{"success":true,"result":[` + record + `]}`
			case "POST /dns_records":
				writes++
				var r dnsRecord
				if json.Unmarshal([]byte(body), &r) != nil || r.ID != "" || r.Type != "CNAME" || r.Name != c.Domain || r.Content != c.Target || r.TTL != 1 || r.Proxied == nil || *r.Proxied || !strings.Contains(r.Comment, c.Marker) {
					t.Fatal("unsafe DNS write")
				}
				r.ID = dnsRecordID
				b, _ := json.Marshal(r)
				record = string(b)
				if lost {
					return 0, dataTestToken
				}
				return 200, `{"success":true,"result":` + record + `}`
			}
			t.Fatal("unexpected request", method, path)
			return 0, ""
		})
		c.Target = ""
		if err := c.Check(t.Context()); err != nil || writes != 0 {
			t.Fatal("preflight", err)
		}
		if _, err := c.Bind(t.Context()); err == nil || writes != 0 {
			t.Fatal("accepted blank target")
		}
		c.Target = "123.vercel-dns-014.com"
		id, err := c.Bind(t.Context())
		if lost && (!errors.Is(err, ErrDataUnknown) || id != "") || !lost && (err != nil || id != dnsRecordID) || writes != 1 {
			t.Fatal("bad write result", err)
		}
		id, err = c.Inspect(t.Context())
		if err != nil || id != dnsRecordID || writes != 1 {
			t.Fatal("failed read-only recovery", err)
		}
		if _, err = c.Bind(t.Context()); !errors.Is(err, errDNSOccupied) || writes != 1 {
			t.Fatal("duplicate binding", err)
		}
		c.Marker = "adc0a79c-575c-409f-b4e9-3d7972669223"
		if _, err = c.Inspect(t.Context()); !errors.Is(err, errDNSMismatch) || writes != 1 {
			t.Fatal("adopted another request")
		}
	}
}

func TestDNSRejectsConflictsAndZoneErrors(t *testing.T) {
	for _, tc := range []struct{ name, path, reply string }{
		{"paused", "", strings.Replace(dnsActiveZone, "false", "true", 1)},
		{"wrong zone", "", strings.Replace(dnsActiveZone, "example.com", "ample.com", 1)},
		{"id mismatch", "", strings.Replace(dnsActiveZone, dnsZoneID, dnsRecordID, 1)},
		{"pending", "", strings.Replace(dnsActiveZone, "active", "pending", 1)},
		{"apex", "", strings.Replace(dnsActiveZone, "example.com", "shop.example.com", 1)},
		{"wildcard", dnsWildcard, `{"success":true,"result":[{"type":"A","name":"*.example.com"}]}`},
		{"occupied", dnsExact, `{"success":true,"result":[{"type":"TXT","name":"shop.example.com"}]}`},
		{"incomplete", dnsExact, `{"success":true,"result":[],"result_info":{"count":0,"total_count":2}}`},
		{"provider error", dnsExact, `{"success":false,"result":[],"errors":[{"message":"` + dataTestToken + `"}]}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := dnsFixture()
			c.client = mockData(t, dnsRoot, func(method, path, _ string) (int, string) {
				if method != "GET" {
					t.Fatal("unsafe write")
				}
				if path == tc.path {
					return 200, tc.reply
				}
				if path == "" {
					return 200, dnsActiveZone
				}
				return 200, dnsEmpty
			})
			if id, err := c.Bind(t.Context()); id != "" || err == nil || strings.Contains(err.Error(), dataTestToken) {
				t.Fatal("scope or conflict check failed")
			}
		})
	}
	c := dnsFixture()
	for _, target := range []string{"cname.vercel-dns.com.evil.com", "localhost", "cname.vercel-dns.com.", "x.vercel-dns-456789.com", "-abc.vercel-dns.com", "shop.example.com"} {
		c.Target = target
		if c.Validate() == nil {
			t.Fatal("accepted target", target)
		}
	}
}

func TestDNSRejectsDelegatedSubzone(t *testing.T) {
	c := dnsFixture()
	c.Domain = "shop.branch.example.com"
	c.client = mockData(t, dnsRoot, func(method, path, _ string) (int, string) {
		if method != "GET" {
			t.Fatal("wrote below delegation")
		}
		switch path {
		case "":
			return 200, dnsActiveZone
		case "/dns_records?name.exact=branch.example.com":
			return 200, `{"success":true,"result":[{"type":"NS","name":"branch.example.com"}]}`
		default:
			return 200, dnsEmpty
		}
	})
	if _, err := c.Bind(t.Context()); !errors.Is(err, errDNSOccupied) {
		t.Fatal("missed delegation", err)
	}
}
