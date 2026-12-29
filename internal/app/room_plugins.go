package app

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"

	"agentmux/internal/memory"
	"agentmux/internal/plugin"
	"agentmux/internal/store"
	"github.com/google/uuid"
)

type PluginPreset struct {
	Kind     string   `json:"kind"`
	Name     string   `json:"name"`
	Protocol string   `json:"protocol"`
	Endpoint string   `json:"endpoint"`
	Model    string   `json:"model"`
	NeedsKey bool     `json:"needsKey"`
	Roles    []string `json:"roles"`
	Docs     string   `json:"docs"`
}

func pluginPresets() []PluginPreset {
	return []PluginPreset{
		{"github", "GitHub", "mcp", "https://api.githubcopilot.com/mcp/", "", true, []string{"tech", "backend", "frontend", "qa"}, "https://github.com/github/github-mcp-server"},
		{"context7", "Context7", "mcp", "https://mcp.context7.com/mcp", "", false, []string{"tech", "backend", "frontend"}, "https://github.com/upstash/context7"},
		{"deepwiki", "DeepWiki", "mcp", "https://mcp.deepwiki.com/mcp", "", false, []string{"tech", "product", "qa"}, "https://docs.devin.ai/work-with-devin/deepwiki-mcp"},
		{"learn", "Microsoft Learn", "mcp", "https://learn.microsoft.com/api/mcp", "", false, []string{"tech", "ops", "security"}, "https://learn.microsoft.com/training/support/mcp"},
		{"figma", "Figma", "rest", plugin.FigmaAPI, "", true, []string{"product", "frontend"}, "https://developers.figma.com/docs/rest-api/file-endpoints/"},
		{"v0", "v0", "rest", plugin.V0API, "", true, []string{"product", "frontend"}, "https://v0.dev/docs/api"},
		{"huggingface", "Hugging Face", "rest", plugin.HubAPI, "", true, []string{"tech", "backend"}, "https://huggingface.co/docs/hub/api"},
		{"replicate", "Replicate", "rest", plugin.ReplicateAPI, "", true, []string{"product", "backend"}, "https://replicate.com/docs/reference/http"},
		// These require a user's compatible public HTTPS gateway. Neither a
		// local plugin nor an OAuth redirect is a usable bearer endpoint.
		{"penpot", "Penpot", "mcp", "", "", true, []string{"product", "frontend"}, "https://help.penpot.app/mcp/"},
		{"framer", "Framer", "mcp", "", "", true, []string{"product", "frontend"}, "https://www.framer.com/developers/server-api-introduction"},
		{"mcp", "MCP", "mcp", "", "", false, []string{}, "https://modelcontextprotocol.io/specification/2025-11-25/basic/transports"},
		{"openai", "OpenAI", "ai", "https://api.openai.com/v1", "gpt-4.1-mini", true, []string{"product", "pm"}, "https://platform.openai.com/docs/api-reference/chat"},
		{"anthropic", "Anthropic Claude", "ai", "https://api.anthropic.com/v1", "claude-sonnet-4-6", true, []string{"tech", "qa"}, "https://platform.claude.com/docs/en/api/messages/create"},
		{"gemini", "Google Gemini", "ai", "https://generativelanguage.googleapis.com/v1beta/openai", "gemini-2.5-flash", true, []string{"product", "frontend"}, "https://ai.google.dev/gemini-api/docs/openai"},
		{"deepseek", "DeepSeek", "ai", "https://api.deepseek.com", "deepseek-v4-flash", true, []string{"backend", "tech"}, "https://api-docs.deepseek.com/"},
	}
}

type PluginConnection struct {
	ID       string   `json:"id"`
	Kind     string   `json:"kind"`
	Name     string   `json:"name"`
	Endpoint string   `json:"endpoint"`
	Model    string   `json:"model"`
	Roles    []string `json:"roles"`
	Tools    []string `json:"tools"`
	HasKey   bool     `json:"hasKey"`
	Enabled  bool     `json:"enabled"`
}
type PluginEvent struct {
	At      int64  `json:"at"`
	Name    string `json:"name"`
	Action  string `json:"action"`
	Tool    string `json:"tool"`
	AgentID string `json:"agentId"`
	OK      bool   `json:"ok"`
}
type PluginState struct {
	Revision    int64              `json:"revision"`
	Presets     []PluginPreset     `json:"presets"`
	Connections []PluginConnection `json:"connections"`
	History     []PluginEvent      `json:"history"`
}

// Only this encrypted snapshot has credentials. Never embed it in an RPC
// response, the shared roster, a prompt, or the portable settings bundle.
type pluginEntry struct {
	Config  PluginConnection
	Key     string
	Project string
}
type pluginBook struct {
	railway             railwayAccess       // read-through only, never serialized into a room
	defaultAI           defaultAssistant    // resolved here, never serialized into a room
	parent              *pluginBook         // unexported, resolved on demand
	account             autoAccount         // service credential is never serialized in a room snapshot
	Factory             *setupGrant         `json:"setup,omitempty"`
	Launch              *launchConfig       `json:"launch,omitempty"`
	Boss                *bossConfig         `json:"boss,omitempty"`
	Repo                *deliveryRepoSecret `json:"repo,omitempty"`
	Cloud               []cloudBinding      `json:"cloud,omitempty"`
	Entries             []pluginEntry
	History             []PluginEvent
	room                RoomGroup
	revision, directory int
}

func (b pluginBook) version() int64 {
	var shared int
	if b.defaultAI.covers(b.room) {
		shared = b.defaultAI.revision
	}
	return bookVersion(b.room.ID, b.directory, b.revision, shared)
}

// Bind the caller's view of the roster, local settings and available default
// in a single JS-safe version. Unrelated rooms keep their previous version.
func bookVersion(room string, directory, revision, shared int) int64 {
	raw := fmt.Sprintf("%s/%d/%d", room, directory, revision)
	if shared > 0 {
		raw += fmt.Sprintf("/default/%d", shared)
	}
	value := sha256.Sum256([]byte(raw))
	return int64(binary.BigEndian.Uint64(value[:])>>12) + 1
}
func (b pluginBook) public() PluginState {
	s := PluginState{Revision: b.version(), Presets: pluginPresets(), Connections: []PluginConnection{}, History: append([]PluginEvent{}, b.History...)}
	for _, e := range b.Entries {
		c := e.Config
		c.HasKey = e.Key != ""
		c.Enabled = c.Enabled && b.room.ProjectID == e.Project
		s.Connections = append(s.Connections, c)
	}
	return s
}
func (o *OrchService) pluginBook(room string) (pluginBook, error) {
	return o.readBook(room, false)
}

func (o *OrchService) readBook(room string, includeEveryone bool) (pluginBook, error) {
	b, err := o.readBookOnly(room, includeEveryone)
	if err != nil {
		return b, err
	}
	// Resolve at most one hop. A project inherits text chat only. Replacing or
	// revoking the original assistant breaks the link without copying a key.
	if c := b.Boss; c != nil && c.SourceID == parentSource && c.Parent != "" && c.Parent != room && c.Project == b.room.ProjectID && roomUUID(c.ParentGrant) {
		p, e := o.readBookOnly(c.Parent, true)
		if e == nil && p.directory == b.directory && p.Boss != nil && p.Boss.GrantID == c.ParentGrant && p.Boss.SourceID != parentSource && p.Boss.SourceID != defaultSource && p.Boss.Project == p.room.ProjectID && p.Boss.Provider == c.Provider && p.Boss.Model == c.Model {
			b.parent = &p
		}
	}
	return b, nil
}

func (o *OrchService) readBookOnly(room string, includeEveryone bool) (pluginBook, error) {
	var b pluginBook
	d, err := o.readRoomDirectory()
	if err != nil {
		return b, err
	}
	g, ok := d.group(room)
	if includeEveryone && room == "all" {
		g, ok = RoomGroup{ID: "all"}, true
	}
	if !ok {
		return b, errors.New("select a project group")
	}
	rev, payload, err := o.core.Store.RoomPlugins(room)
	if err != nil {
		return b, err
	}
	if payload != "" && json.Unmarshal([]byte(payload), &b) != nil {
		return b, errors.New("invalid plugin settings")
	}
	b.room, b.directory, b.revision = g, d.Revision, rev
	b.railway, err = o.readRailwayAccess(d)
	if err != nil {
		return b, err
	}
	if b.railway.idFor(g) != "" && b.railway.BoundProject == "" && g.ProjectID != "" && !o.core.Store.ProjectExists(g.ProjectID) {
		// A global grant stays valid elsewhere when this group's project is gone.
		b.railway.unavailable = true
	}
	b.account, err = o.autoAccountFor(d)
	if err != nil {
		return b, err
	}
	b.defaultAI, err = o.readDefaultAssistant(d)
	if err == nil {
		b.inheritAssistant()
	}
	return b, err
}
func (o *OrchService) RoomPlugins(room string) (PluginState, error) {
	b, err := o.pluginBook(room)
	if err != nil {
		return PluginState{}, err
	}
	return o.pluginState(b), nil
}
func (o *OrchService) pluginState(b pluginBook) PluginState {
	state := b.public()
	// Deleting a project leaves its room history accessible. Keep the
	// connections visible for revocation but never authorize a new use.
	if b.room.ProjectID != "" && !o.core.Store.ProjectExists(b.room.ProjectID) {
		for i := range state.Connections {
			state.Connections[i].Enabled = false
		}
	}
	return state
}
func (o *OrchService) editPlugins(room string, version int64) (pluginBook, func(), error) {
	return o.editBook(room, version, false)
}
func (o *OrchService) editBook(room string, version int64, includeEveryone bool) (pluginBook, func(), error) {
	if _, busy := o.core.pluginBusy.LoadOrStore(room, true); busy {
		return pluginBook{}, nil, errors.New("plugin operation already in progress")
	}
	release := func() { o.core.pluginBusy.Delete(room) }
	b, err := o.readBook(room, includeEveryone)
	if err == nil && version != b.version() {
		err = store.ErrRoomPluginsChanged
	}
	if err != nil {
		release()
		return pluginBook{}, nil, err
	}
	return b, release, nil
}
func (b *pluginBook) record(o *OrchService, event PluginEvent) (PluginState, error) {
	event.At = time.Now().Unix()
	b.History = append([]PluginEvent{event}, b.History[:min(99, len(b.History))]...)
	guard := store.RoomPluginGuard{}
	if event.Action != "delete" {
		guard.ProjectID = b.room.ProjectID
	}
	if err := b.persistGuarded(o.core, guard); err != nil {
		return PluginState{}, err
	}
	return o.pluginState(*b), nil
}
func (b *pluginBook) persist(core *Core) error {
	return b.persistGuarded(core, store.RoomPluginGuard{})
}
func (b *pluginBook) persistGuarded(core *Core, guard store.RoomPluginGuard) error {
	// A child may be finishing its parent's approved setup even though
	// the parent's default assistant is not available for chat in the child.
	if b.Boss != nil && b.Boss.SourceID == defaultSource && (b.defaultAI.covers(b.room) || guard.AccountRevision > 0) {
		guard.AssistantRevision = b.defaultAI.revision
		if guard.ProjectID == "" {
			guard.ProjectID = b.defaultAI.scopeProject()
		}
	}
	body, err := json.Marshal(b)
	if err != nil {
		return err
	}
	if err = core.Store.SaveGuardedRoomPlugins(b.room.ID, b.revision, b.directory, string(body), guard); err != nil {
		return err
	}
	b.revision++
	return nil
}
func (b pluginBook) index(id string) int {
	return slices.IndexFunc(b.Entries, func(e pluginEntry) bool { return e.Config.ID == id })
}

var validModel = regexp.MustCompile(`^[A-Za-z0-9_.:-]{1,120}$`)
var validTool = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,128}$`)
var validToken = regexp.MustCompile(`^[!-~]*$`)

func (b pluginBook) prepare(c PluginConnection, key string, probing bool) (pluginEntry, error) {
	var empty pluginEntry
	var preset PluginPreset
	for _, p := range pluginPresets() {
		if p.Kind == c.Kind {
			preset = p
			break
		}
	}
	if preset.Kind == "" || preset.Endpoint != "" && c.Endpoint != preset.Endpoint {
		return empty, errors.New("invalid provider or unexpected endpoint")
	}
	if err := plugin.ValidateURL(c.Endpoint); err != nil {
		return empty, err
	}
	if c.ID != "" {
		n := b.index(c.ID)
		if n < 0 {
			return empty, errors.New("unknown connection")
		}
		old := b.Entries[n]
		if old.Project != b.room.ProjectID {
			return empty, errors.New("project changed, remove this connection and create a new one")
		}
		if key == "" && old.Key != "" {
			if old.Config.Kind != c.Kind || old.Config.Endpoint != c.Endpoint {
				return empty, errors.New("credentials cannot be reused at another endpoint")
			}
			key = old.Key
		}
	}
	if len(key) > 4096 || !validToken.MatchString(key) || key == "" && preset.NeedsKey || b.railway.contains(key) {
		return empty, errors.New("enter a valid API key or token")
	}
	publicFields := strings.Join([]string{c.Name, c.Endpoint, c.Model}, "\n")
	if key != "" && strings.Contains(publicFields, key) || b.bossSensitive(publicFields) {
		return empty, errors.New("keep credentials out of public connection fields")
	}
	c.Name = strings.TrimSpace(c.Name)
	if c.Name == "" || !roomText(c.Name, 64, false) {
		return empty, errors.New("enter a connection name of 1–64 characters")
	}
	if preset.Protocol == "ai" {
		if !validModel.MatchString(c.Model) {
			return empty, errors.New("enter a valid model ID")
		}
	} else {
		c.Model = ""
	}
	c.HasKey = key != ""
	if !probing {
		if len(c.Tools) > 64 || len(c.Roles) > 8 || c.Enabled && (len(c.Tools) == 0 || len(c.Roles) == 0) {
			return empty, errors.New("select authorized roles and up to 64 tools")
		}
		for n, role := range c.Roles {
			if !validRoomRole(role) || slices.Contains(c.Roles[:n], role) {
				return empty, errors.New("invalid plugin role")
			}
		}
		for n, name := range c.Tools {
			if !validTool.MatchString(name) || slices.Contains(c.Tools[:n], name) {
				return empty, errors.New("invalid plugin tool name")
			}
			if preset.Protocol == "ai" && !slices.ContainsFunc(plugin.AITools(), func(t plugin.Tool) bool { return name == t.Name }) {
				return empty, errors.New("unsupported model action")
			}
			if preset.Protocol == "rest" && !slices.ContainsFunc(plugin.CreativeTools(c.Endpoint), func(t plugin.Tool) bool { return name == t.Name }) {
				return empty, errors.New("unsupported integration action")
			}
		}
	}
	if c.Tools == nil {
		c.Tools = []string{}
	}
	if c.Roles == nil {
		c.Roles = []string{}
	}
	return pluginEntry{c, key, b.room.ProjectID}, nil
}

func (o *OrchService) PluginSave(room string, rev int64, c PluginConnection, key string) (PluginState, error) {
	b, release, err := o.editPlugins(room, rev)
	if err != nil {
		return PluginState{}, err
	}
	defer release()
	e, err := b.prepare(c, key, false)
	if err != nil {
		return PluginState{}, err
	}
	if c.ID == "" {
		if len(b.Entries) >= 24 {
			return PluginState{}, errors.New("up to 24 connections per room")
		}
		e.Config.ID = uuid.NewString()
		b.Entries = append(b.Entries, e)
	} else {
		b.Entries[b.index(c.ID)] = e
	}
	return b.record(o, PluginEvent{Name: e.Config.Name, Action: "save", OK: true})
}
func (o *OrchService) PluginDelete(room string, rev int64, id string) (PluginState, error) {
	b, release, err := o.editPlugins(room, rev)
	if err != nil {
		return PluginState{}, err
	}
	defer release()
	n := b.index(id)
	if n < 0 {
		return PluginState{}, errors.New("unknown connection")
	}
	name := b.Entries[n].Config.Name
	b.Entries = slices.Delete(b.Entries, n, n+1)
	return b.record(o, PluginEvent{Name: name, Action: "delete", OK: true})
}

func (e pluginEntry) ai() plugin.AI {
	return plugin.AI{Base: e.Config.Endpoint, Token: e.Key, Model: e.Config.Model}
}

func (e pluginEntry) creative() (plugin.Creative, bool) {
	for _, p := range pluginPresets() {
		if p.Kind == e.Config.Kind && p.Protocol == "rest" && e.Config.Endpoint == p.Endpoint {
			return plugin.Creative{Base: p.Endpoint, Token: e.Key}, true
		}
	}
	return plugin.Creative{}, false
}

// Discovery has no side effect on the allowlist. Only the user's explicit
// selection at save time can add a tool, never a future server advertisement.
func (o *OrchService) PluginProbe(room string, rev int64, c PluginConnection, key string) ([]plugin.Tool, error) {
	b, release, err := o.editPlugins(room, rev)
	if err != nil {
		return nil, err
	}
	defer release()
	if b.room.ProjectID != "" && !o.core.Store.ProjectExists(b.room.ProjectID) {
		return nil, store.ErrRoomPluginsChanged
	}
	e, err := b.prepare(c, key, true)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	if e.Config.Model != "" {
		return e.ai().Probe(ctx)
	}
	if client, ok := e.creative(); ok {
		return client.Probe(ctx)
	}
	tools, err := plugin.List(ctx, e.Config.Endpoint, e.Key)
	if err != nil {
		return nil, err
	}
	data, err := json.Marshal(tools)
	if err != nil || e.Key != "" && strings.Contains(string(data), e.Key) {
		return nil, errors.New("unsafe MCP catalog")
	}
	return tools, nil
}

func (o *OrchService) PluginRun(room string, rev int64, id, agent, tool, args string) (string, error) {
	return o.pluginRun(room, rev, id, agent, tool, args, func(ctx context.Context, e pluginEntry, tool string, data json.RawMessage) (string, error) {
		if e.Config.Model != "" {
			return e.ai().Run(ctx, tool, data)
		}
		if client, ok := e.creative(); ok {
			return client.Run(ctx, tool, data, false)
		}
		return plugin.Call(ctx, e.Config.Endpoint, e.Key, tool, data)
	})
}

// PluginGenerate is deliberately separate from PluginRun. Legacy clients
// cannot start a billable job by invoking a newly advertised action. Approval
// applies once to this exact tool, employee, group revision and input.
func (o *OrchService) PluginGenerate(room string, rev int64, id, agent, tool, args, approvedTool string) (string, error) {
	if tool != approvedTool || tool != "generate_prediction" && tool != "generate_prototype" {
		return "", errors.New("confirm the generation action")
	}
	return o.pluginRun(room, rev, id, agent, tool, args, func(ctx context.Context, e pluginEntry, tool string, data json.RawMessage) (string, error) {
		client, ok := e.creative()
		if !ok {
			return "", errors.New("unsupported generation provider")
		}
		return client.Run(ctx, tool, data, true)
	})
}

type pluginInvoker func(context.Context, pluginEntry, string, json.RawMessage) (string, error)

func (o *OrchService) pluginRun(room string, rev int64, id, agent, tool, args string, call pluginInvoker) (string, error) {
	b, release, err := o.editPlugins(room, rev)
	if err != nil {
		return "", err
	}
	defer release()
	n := b.index(id)
	if n < 0 {
		return "", errors.New("unknown connection")
	}
	// Revalidate authority at the point of use, including restored settings.
	e, err := b.prepare(b.Entries[n].Config, "", false)
	if err != nil {
		return "", err
	}
	c := e.Config
	if !c.Enabled || !slices.Contains(c.Tools, tool) || !slices.Contains(b.room.MemberIDs, agent) || !slices.Contains(c.Roles, b.room.memberRole(agent)) {
		return "", errors.New("connection, role or tool is not authorized")
	}
	a, err := o.core.Store.GetAgent(agent)
	if err != nil || a.Archived {
		return "", errors.New("employee unavailable")
	}
	ws, err := o.core.Store.GetWorkspace(a.WorkspaceID)
	if err != nil || e.Project != "" && e.Project != ws.ProjectID {
		return "", errors.New("room: project_mismatch")
	}
	var obj map[string]json.RawMessage
	if len(args) > 32768 || json.Unmarshal([]byte(args), &obj) != nil || obj == nil {
		return "", errors.New("enter a JSON object up to 32 KiB")
	}
	if _, sensitive := memory.Redact(args); sensitive || b.bossSensitive(args) {
		return "", errors.New("remove credentials from plugin input")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	out, callErr := call(ctx, e, tool, json.RawMessage(args))
	event := PluginEvent{Name: c.Name, Action: "run", AgentID: agent, Tool: tool, OK: callErr == nil}
	// Do not retry external actions, including after a roster edit or
	// cancellation. Results never enter the room transcript automatically.
	if _, err = b.record(o, event); err != nil {
		return "", errors.New("external call may have completed but history could not be saved, verify before retrying")
	}
	if callErr != nil {
		return "", callErr
	}
	if e.Key != "" {
		out = strings.ReplaceAll(out, e.Key, "[redacted]")
	}
	out, _ = memory.Redact(out)
	if r := []rune(out); len(r) > 12000 {
		out = string(r[:11999]) + "…"
	}
	return out, nil
}
