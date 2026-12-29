package app

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"agentmux/internal/plugin"
	"agentmux/internal/store"
	"github.com/google/uuid"
)

func newPluginTest(t *testing.T) (*OrchService, RoomDirectory, string, string, PluginState) {
	t.Helper()
	o, a, b := newRoomFixture(t)
	agent, err := o.core.Store.GetAgent(a)
	if err != nil {
		t.Fatal(err)
	}
	ws, err := o.core.Store.GetWorkspace(agent.WorkspaceID)
	if err != nil {
		t.Fatal(err)
	}
	g := RoomGroup{ID: uuid.NewString(), Name: "test", ProjectID: ws.ProjectID, MemberIDs: []string{a, b}, Roles: map[string][]string{"tech": {a}, "pm": {b}}}
	d, err := o.SaveRoomDirectory(RoomDirectory{Groups: []RoomGroup{g, {ID: uuid.NewString(), Name: "other", MemberIDs: g.MemberIDs, Roles: g.Roles}}})
	if err != nil {
		t.Fatal(err)
	}
	s, err := o.RoomPlugins(g.ID)
	if err != nil || s.Revision <= 0 || len(s.Connections) != 0 {
		t.Fatal(err)
	}
	return o, d, a, b, s
}
func TestPluginCatalogAndSecretBinding(t *testing.T) {
	o, d, _, _, s := newPluginTest(t)
	group := d.Groups[0].ID
	if _, err := o.RoomPlugins("all"); err == nil {
		t.Fatal("global scope")
	}
	if len(s.Presets) != 15 {
		t.Fatal(s.Presets)
	}
	seen := map[string]bool{}
	for _, p := range s.Presets {
		custom := p.Kind == "mcp" || p.Kind == "penpot" || p.Kind == "framer"
		if seen[p.Kind] || custom && p.Endpoint != "" || !custom && plugin.ValidateURL(p.Endpoint) != nil || !strings.HasPrefix(p.Docs, "https://") {
			t.Fatalf("bad preset: %+v", p)
		}
		seen[p.Kind] = true
		if p.Protocol == "ai" && (!p.NeedsKey || !validModel.MatchString(p.Model)) {
			t.Fatal("invalid AI provider")
		}
	}
	c := PluginConnection{Kind: "mcp", Name: "Documents", Enabled: true, Roles: []string{"tech"}, Tools: []string{"docs.search"}}
	const token = "opaque-token-not-in-public-snapshot"
	for _, url := range []string{"http://example.org", "https://localhost", "https://169.254.169.254", "https://example.com?key=secret"} {
		c.Endpoint = url
		if _, err := o.PluginSave(group, s.Revision, c, token); err == nil {
			t.Errorf("unsafe URL %s", url)
		}
	}
	c.Endpoint = "https://docs.example.org/mcp"
	initial := s.Revision
	s, err := o.PluginSave(group, s.Revision, c, token)
	if err != nil {
		t.Fatal(err)
	}
	c = s.Connections[0]
	if !c.HasKey || c.ID == "" {
		t.Fatal("key not stored")
	}
	if _, err = o.PluginDelete(group, initial, c.ID); !errors.Is(err, store.ErrRoomPluginsChanged) {
		t.Fatal("accepted stale revision")
	}
	data, _ := json.Marshal(s)
	_, roster, _ := o.core.Store.RoomDirectory()
	if strings.Contains(string(data)+roster, token) {
		t.Fatal("key leaked")
	}
	other, err := o.RoomPlugins(d.Groups[1].ID)
	if err != nil || len(other.Connections) != 0 {
		t.Fatal("cross-room config")
	}
	if _, err = o.PluginSave(d.Groups[1].ID, other.Revision, c, ""); err == nil {
		t.Fatal("stole a connection from another group")
	}
	c.Endpoint = "https://other.example.org/"
	if _, err = o.PluginSave(group, s.Revision, c, ""); err == nil {
		t.Fatal("credential redirected on save")
	}
	if _, err = o.PluginProbe(group, s.Revision, c, ""); err == nil || !strings.Contains(err.Error(), "reused") {
		t.Fatalf("credential redirected on probe: %v", err)
	}
	c.Kind = "openai"
	if _, err = o.PluginSave(group, s.Revision, c, "another-key"); err == nil {
		t.Fatal("AI base redirected")
	}
	c = s.Connections[0]
	c.Enabled = false
	s, err = o.PluginSave(group, s.Revision, c, "")
	if err != nil || !s.Connections[0].HasKey {
		t.Fatal("should have kept existing token")
	}
	s, err = o.PluginDelete(group, s.Revision, c.ID)
	_, dataOnDisk, _ := o.core.Store.RoomPlugins(group)
	if err != nil || len(s.Connections) != 0 || strings.Contains(dataOnDisk, token) {
		t.Fatal("did not erase credential")
	}
}
func TestPluginRunConsentAndHistory(t *testing.T) {
	o, d, tech, pm, s := newPluginTest(t)
	id := d.Groups[0].ID
	const secret = "private-real-token"
	c := PluginConnection{Kind: "context7", Name: "Docs", Endpoint: "https://mcp.context7.com/mcp", Enabled: true, Roles: []string{"tech"}, Tools: []string{"lookup"}}
	s, err := o.PluginSave(id, s.Revision, c, secret)
	if err != nil {
		t.Fatal(err)
	}
	c = s.Connections[0]
	calls := 0
	fn := func(ctx context.Context, e pluginEntry, tool string, data json.RawMessage) (string, error) {
		calls++
		if string(data) != `{"q":"my-private-query"}` || e.Key != secret || tool != "lookup" {
			t.Fatal("unexpected input")
		}
		if _, err := o.PluginDelete(id, s.Revision, c.ID); err == nil {
			t.Fatal("concurrent mutation")
		}
		return "my-private-response " + secret + " DB_PASSWORD=do-not-echo", nil
	}
	run := func(who, tool, args string) (string, error) {
		return o.pluginRun(id, s.Revision, c.ID, who, tool, args, fn)
	}
	for _, tc := range [][3]string{{tech, "edit", "{}"}, {tech, "lookup", "null"}, {tech, "lookup", "[]"}, {tech, "lookup", `{"q":"DB_PASSWORD=abc"}`}, {pm, "lookup", "{}"}, {uuid.NewString(), "lookup", "{}"}} {
		if _, err := run(tc[0], tc[1], tc[2]); err == nil {
			t.Fatal("unauthorized request")
		}
	}
	if calls != 0 {
		t.Fatal("provider called before validation")
	}
	out, err := run(tech, "lookup", `{"q":"my-private-query"}`)
	if err != nil || !strings.Contains(out, "my-private-response") || strings.Contains(out, secret) || strings.Contains(out, "do-not-echo") {
		t.Fatalf("unsafe output: %q %v", out, err)
	}
	if _, err = run(tech, "lookup", "{}"); !errors.Is(err, store.ErrRoomPluginsChanged) {
		t.Fatal("approval replay")
	}
	s, err = o.RoomPlugins(id)
	if err != nil || len(s.History) != 2 || s.History[0].Tool != "lookup" || !s.History[0].OK {
		t.Fatal("missing history")
	}
	_, body, _ := o.core.Store.RoomPlugins(id)
	if strings.Contains(body, "my-private") {
		t.Fatal("persisted raw I/O")
	}
	fn = func(context.Context, pluginEntry, string, json.RawMessage) (string, error) {
		calls++
		return "", errors.New("provider offline")
	}
	if _, err = run(tech, "lookup", "{}"); err == nil {
		t.Fatal("hid failure")
	}
	s, _ = o.RoomPlugins(id)
	if s.History[0].OK || len(s.History) != 3 {
		t.Fatal("missing failure")
	}
	c.Enabled = false
	s, err = o.PluginSave(id, s.Revision, c, "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = run(tech, "lookup", "{}"); err == nil || calls != 2 {
		t.Fatal("disabled plugin ran")
	}
	c.Enabled = true
	s, err = o.PluginSave(id, s.Revision, c, "")
	if err != nil {
		t.Fatal(err)
	}
	d.Groups[0].Roles = map[string][]string{"tech": {pm}}
	d, err = o.SaveRoomDirectory(d)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = run(pm, "lookup", "{}"); !errors.Is(err, store.ErrRoomPluginsChanged) {
		t.Fatal("old roster approval")
	}
	s, _ = o.RoomPlugins(id)
	if _, err = run(tech, "lookup", "{}"); err == nil || calls != 2 {
		t.Fatal("former lead retained access")
	}
	d.Groups[0].ProjectID = ""
	d.Groups[0].clearProject = true
	if _, err = o.SaveRoomDirectory(d); err != nil {
		t.Fatal(err)
	}
	s, _ = o.RoomPlugins(id)
	if _, err = run(pm, "lookup", "{}"); err == nil || calls != 2 || s.Connections[0].Enabled {
		t.Fatal("credential followed a changed project")
	}
}
