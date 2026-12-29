package app

import (
	"encoding/json"
	"strings"
	"testing"

	"agentmux/internal/plugin"
)

func TestCreativeRoomScopeAndConsent(t *testing.T) {
	o, d, authorized, other, s := newPluginTest(t)
	room := d.Groups[0].ID
	const key = "local-test-plugin-key"
	c := PluginConnection{Kind: "v0", Endpoint: plugin.V0API, Name: "prototype", Tools: []string{"generate_prototype"}, Roles: []string{"tech"}, Enabled: true}
	for _, bad := range []PluginConnection{
		func() PluginConnection { v := c; v.Endpoint = plugin.ReplicateAPI; return v }(),
		func() PluginConnection { v := c; v.Tools = []string{"generate_prediction"}; return v }(),
		func() PluginConnection { v := c; v.Name = key; return v }(),
	} {
		if _, err := o.PluginSave(room, s.Revision, bad, key); err == nil {
			t.Fatal("unsafe config accepted")
		}
	}
	s, err := o.PluginSave(room, s.Revision, c, key)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(s)
	if strings.Contains(string(raw), key) {
		t.Fatal("key in response")
	}
	c = s.Connections[0]
	const input = `{"prompt":"sample"}`
	tool := c.Tools[0]
	if _, err = o.PluginGenerate(room, s.Revision, c.ID, authorized, tool, input, ""); err == nil {
		t.Fatal("missing confirmation accepted")
	}
	if _, err = o.PluginGenerate(room, s.Revision, c.ID, other, tool, input, tool); err == nil || !strings.Contains(err.Error(), "authorized") {
		t.Fatal("unauthorized role", err)
	}
	otherRoom := d.Groups[1].ID
	s2, err := o.RoomPlugins(otherRoom)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = o.PluginGenerate(otherRoom, s2.Revision, c.ID, authorized, tool, input, tool); err == nil || !strings.Contains(err.Error(), "unknown connection") {
		t.Fatal("cross-room reuse", err)
	}
	if _, err = o.PluginRun(room, s.Revision, c.ID, authorized, tool, input); err == nil || !strings.Contains(err.Error(), "approval") {
		t.Fatal("legacy RPC allowed paid job", err)
	}
	if _, err = o.PluginGenerate(room, s.Revision, c.ID, authorized, tool, input, tool); err == nil {
		t.Fatal("replayed stale approval")
	}
}

func TestCreativeDeletedProjectRevocation(t *testing.T) {
	o, d, _, _, s := newPluginTest(t)
	g := d.Groups[0]
	const key = "local-fake-api-token"
	c := PluginConnection{Kind: "figma", Name: "Design", Endpoint: plugin.FigmaAPI, Enabled: true, Roles: []string{"tech"}, Tools: []string{"file_outline"}}
	s, err := o.PluginSave(g.ID, s.Revision, c, key)
	if err != nil {
		t.Fatal(err)
	}
	c = s.Connections[0]
	if err = o.core.Store.DeleteProject(g.ProjectID); err != nil {
		t.Fatal(err)
	}
	s, err = o.RoomPlugins(g.ID)
	if err != nil || len(s.Connections) != 1 || s.Connections[0].Enabled {
		t.Fatal("deleted project authorization active", err)
	}
	if _, err = o.PluginSave(g.ID, s.Revision, c, ""); err == nil {
		t.Fatal("re-enabled stale authorization")
	}
	if _, err = o.PluginProbe(g.ID, s.Revision, PluginConnection{}, ""); err == nil || !strings.Contains(err.Error(), "changed") {
		t.Fatal("probe not blocked before preparing authorization", err)
	}
	s, err = o.PluginDelete(g.ID, s.Revision, c.ID)
	if err != nil || len(s.Connections) != 0 {
		t.Fatal("failed to revoke stale credential", err)
	}
}
