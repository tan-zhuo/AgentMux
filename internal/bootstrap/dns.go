package bootstrap

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"

	"agentmux/internal/plugin"
)

// Cloudflare API v4. This adapter can only create a DNS-only CNAME for
// an unused subdomain of the selected active zone. It cannot replace,
// proxy, patch or delete any record, even during recovery.
const cfZones = "https://api.cloudflare.com/client/v4/zones/"

var (
	cfHexID        = regexp.MustCompile("^[a-f0-9]{32}$")
	vercelDNS      = regexp.MustCompile(`^[a-z0-9-]{1,63}\.vercel-dns(-[0-9]{1,4})?\.com$`)
	errDNSOccupied = errors.New("域名已有记录、通配符解析或子区委派，已停止绑定。请选择未使用的子域名")
	errDNSMismatch = errors.New("域名、区域、目标或记录与绑定不符，请在 Cloudflare 核对")
)

func (c Cloudflare) Validate() error {
	if !validDataToken(c.Token) || !validDataMarker(c.Marker) || !cfHexID.MatchString(c.ZoneID) ||
		strings.Contains(c.ZoneID+c.Domain+c.Target+c.Marker, c.Token) ||
		!dnsHost(c.Domain) || strings.Count(c.Domain, ".") < 2 ||
		c.Target != "" && (!vercelDNS.MatchString(c.Target) || !dnsHost(c.Target) || c.Domain == c.Target) {
		return errDataTarget
	}
	return nil
}
func dnsHost(domain string) bool {
	return domain == strings.ToLower(domain) && !strings.ContainsAny(domain, "/%@:#?") && net.ParseIP(domain) == nil && plugin.ValidateURL("https://"+domain) == nil
}

type dnsRecord struct {
	ID      string `json:"id,omitempty"`
	Type    string `json:"type"`
	Name    string `json:"name"`
	Content string `json:"content"`
	Proxied *bool  `json:"proxied"`
	Comment string `json:"comment"`
	TTL     int    `json:"ttl"`
}
type cfResponse[T any] struct {
	Success bool              `json:"success"`
	Errors  []json.RawMessage `json:"errors"`
	Result  T                 `json:"result"`
	Info    struct {
		Count *int `json:"count"`
		Total *int `json:"total_count"`
	} `json:"result_info"`
}

func (c Cloudflare) records(ctx context.Context, client *http.Client) ([]dnsRecord, error) {
	var zone cfResponse[struct {
		ID, Name, Status string
		Paused           bool
	}]
	root := cfZones + c.ZoneID
	if err := sendData(ctx, client, c.Token, root, nil, &zone); err != nil {
		return nil, err
	}
	z := zone.Result
	if !zone.Success || len(zone.Errors) != 0 || z.ID != c.ZoneID || z.Status != "active" || z.Paused || !dnsHost(z.Name) || !strings.HasSuffix(c.Domain, "."+z.Name) {
		return nil, errDNSMismatch
	}
	// An unused exact name may still receive traffic from a wildcard.
	// Do not shadow one or configure records below a delegated child zone.
	for parent := c.Domain; parent != z.Name; {
		_, parent, _ = strings.Cut(parent, ".")
		records, err := c.byName(ctx, client, "*."+parent)
		if err != nil {
			return nil, err
		}
		if len(records) > 0 {
			return nil, errDNSOccupied
		}
		if parent != z.Name {
			records, err = c.byName(ctx, client, parent)
			if err != nil {
				return nil, err
			}
			for _, record := range records {
				if record.Type == "NS" {
					return nil, errDNSOccupied
				}
			}
		}
	}
	return c.byName(ctx, client, c.Domain)
}

func (c Cloudflare) byName(ctx context.Context, client *http.Client, name string) ([]dnsRecord, error) {
	var response cfResponse[[]dnsRecord]
	path := cfZones + c.ZoneID + "/dns_records?name.exact=" + url.QueryEscape(name)
	if err := sendData(ctx, client, c.Token, path, nil, &response); err != nil {
		return nil, err
	}
	size := len(response.Result)
	if !response.Success || len(response.Errors) != 0 || response.Result == nil ||
		response.Info.Count != nil && *response.Info.Count != size || response.Info.Total != nil && *response.Info.Total != size {
		return nil, errDataResponse
	}
	for _, record := range response.Result {
		if record.Name != name || record.Type == "" {
			return nil, errDataResponse
		}
	}
	return response.Result, nil
}

// Check can be used before Vercel has returned its assigned target.
func (c Cloudflare) Check(ctx context.Context) error {
	if err := c.Validate(); err != nil {
		return err
	}
	client := dataClient(c.client)
	defer client.CloseIdleConnections()
	rs, err := c.records(ctx, client)
	if err != nil {
		return err
	}
	if len(rs) != 0 {
		return errDNSOccupied
	}
	return nil
}

func (c Cloudflare) comment() string { return "AgentMux managed CNAME " + c.Marker }

func (c Cloudflare) matches(r dnsRecord) bool {
	return cfHexID.MatchString(r.ID) && !strings.Contains(r.ID, c.Token) && r.Type == "CNAME" && r.Name == c.Domain &&
		strings.TrimSuffix(r.Content, ".") == c.Target && r.Proxied != nil && !*r.Proxied && r.Comment == c.comment()
}

func (c Cloudflare) Bind(ctx context.Context) (string, error) {
	if c.Target == "" {
		return "", errDataTarget
	}
	if err := c.Check(ctx); err != nil {
		return "", err
	}
	client := dataClient(c.client)
	defer client.CloseIdleConnections()
	proxied := false
	body := dnsRecord{Type: "CNAME", Content: c.Target, Name: c.Domain, TTL: 1, Comment: c.comment(), Proxied: &proxied}
	var reply cfResponse[dnsRecord]
	if err := sendData(ctx, client, c.Token, cfZones+c.ZoneID+"/dns_records", body, &reply); err != nil {
		return "", err
	}
	if !reply.Success || len(reply.Errors) > 0 || !c.matches(reply.Result) {
		return "", ErrDataUnknown
	}
	return reply.Result.ID, nil
}

// Inspect reconciles an ambiguous write by verifying a single exact
// AgentMux-managed record. It can never send a second creation request.
func (c Cloudflare) Inspect(ctx context.Context) (string, error) {
	if err := c.Validate(); err != nil || c.Target == "" {
		return "", errDataTarget
	}
	client := dataClient(c.client)
	defer client.CloseIdleConnections()
	records, err := c.records(ctx, client)
	if err != nil {
		return "", err
	}
	if len(records) != 1 || !c.matches(records[0]) {
		return "", errDNSMismatch
	}
	return records[0].ID, nil
}
