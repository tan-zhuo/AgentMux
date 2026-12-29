package app

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"unicode"

	"agentmux/internal/memory"
	"agentmux/internal/store"
	"golang.org/x/text/unicode/norm"
)

type GlobalHit struct {
	Kind       string `json:"kind"`
	ID         string `json:"id"`
	Title      string `json:"title"`
	Detail     string `json:"detail"`
	RoomID     string `json:"roomId"`
	ScopeStamp string `json:"scopeStamp,omitempty"`
	Scope      string `json:"scope,omitempty"`
	ScopeID    string `json:"scopeId,omitempty"`
	Part       int    `json:"part,omitempty"`
	Version    int    `json:"version,omitempty"`
	At         int64  `json:"at,omitempty"`
	Status     string `json:"status,omitempty"`
}

type GlobalResults struct {
	Hits []GlobalHit `json:"hits"`
	Next string      `json:"next"`
}

// Cursors contain only seek positions and change detectors. No room, library,
// employee authority or content ever comes from the cursor.
type globalCursor struct {
	store.SearchPosition
	Note, Workflow, Directory, Catalog int
	Query                              string
}

var errGlobalSearch = errors.New("search unavailable or data changed, restart the search")

func (c *globalCursor) start(query, cursor string, revision int) error {
	hash := sha256.Sum256([]byte(query))
	tag := base64.RawURLEncoding.EncodeToString(hash[:12])
	if cursor == "" {
		c.Query, c.Directory = tag, revision
		return nil
	}
	if len(cursor) > 512 {
		return errGlobalSearch
	}
	raw, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil || json.Unmarshal(raw, c) != nil || c.Directory != revision || c.Query != tag ||
		c.Note < -1 || c.Workflow < -1 || c.Task < -1 || c.Message < -1 || c.Skill < -1 || c.Memory < -1 || c.Part < -1 || c.Part > 1000 ||
		c.File != "" && !roomUUID(c.File) {
		return errGlobalSearch
	}
	return nil
}

func (c globalCursor) next() string {
	if c.Note < 0 && c.Workflow < 0 && c.Message < 0 && c.Task < 0 && c.Part < 0 && c.Skill < 0 && c.Memory < 0 {
		return ""
	}
	raw, _ := json.Marshal(c)
	return base64.RawURLEncoding.EncodeToString(raw)
}

// GlobalSearch is for the authenticated operator with access to the room
// directory, library management and collaboration history. This endpoint is
// never used to construct employee prompts. It does no model or network I/O.
// An empty page can still have a next cursor: bodies are encrypted at rest.
func (o *OrchService) GlobalSearch(query, cursor string) (GlobalResults, error) {
	out := GlobalResults{Hits: []GlobalHit{}}
	query = strings.TrimSpace(query)
	if query == "" {
		return out, nil
	}
	if !roomText(query, 128, false) {
		return out, errors.New("invalid search query")
	}
	dir, err := o.readRoomDirectory()
	if err != nil {
		return out, errGlobalSearch
	}
	needle := foldSearch(query)
	var pos globalCursor
	if err := pos.start(needle, cursor, dir.Revision); err != nil {
		return out, err
	}
	scope := store.SearchScope{Directory: dir.Revision, Rooms: map[string]bool{"all": true}, Departments: map[string]bool{}}
	stamps := map[string]string{}
	for _, g := range dir.Groups {
		if !roomUUID(g.ID) || scope.Rooms[g.ID] {
			return out, errGlobalSearch
		}
		scope.Rooms[g.ID], stamps[g.ID] = true, g.ScopeStamp
	}
	for _, d := range dir.Departments {
		scope.Departments[d.ID] = true
	}
	var candidates []store.SearchItem
	counts := map[string]int{}
	match := func(item store.SearchItem) bool {
		if item.Part <= 1 && strings.Contains(foldSearch(item.Title), needle) || strings.Contains(foldSearch(item.Text), needle) {
			candidates = append(candidates, item)
			counts[item.Kind]++
		}
		return counts[item.Kind] < 8
	}
	if pos.Note >= 0 {
		projects := map[string]bool{}
		items := append([]RoomKnowledge(nil), dir.Knowledge...)
		for _, doc := range dir.ProjectKnowledge {
			items = append(items, doc.RoomKnowledge)
		}
		for n := 0; n < 96 && pos.Note < len(items); n++ {
			doc := items[pos.Note]
			pos.Note++
			if !roomUUID(doc.ID) || (pos.Note > len(dir.Knowledge)) != (doc.ProjectID != "") {
				continue // never demote an orphaned project document to company scope
			}
			item := store.SearchItem{Kind: "knowledge", ID: doc.ID, Title: doc.Title, Text: doc.Body, Version: doc.Version, At: doc.EditedAt * 1000}
			switch {
			case doc.ProjectID != "":
				if _, known := projects[doc.ProjectID]; !known {
					projects[doc.ProjectID] = o.core.Store.ProjectExists(doc.ProjectID)
				}
				if doc.DepartmentID != "" || !projects[doc.ProjectID] {
					continue
				}
				item.Scope, item.ScopeID = "project", doc.ProjectID
			case doc.DepartmentID != "":
				if !scope.Departments[doc.DepartmentID] {
					continue
				}
				item.Scope, item.ScopeID = "department", doc.DepartmentID
			default:
				item.Scope = "company"
			}
			if !match(item) {
				break
			}
		}
		if pos.Note >= len(items) {
			pos.Note = -1
		}
	}
	if pos.Workflow >= 0 {
		catalog, err := o.WorkflowCatalog()
		if err != nil || catalog.DirectoryRevision != dir.Revision || cursor != "" && catalog.Revision != pos.Catalog {
			return out, errGlobalSearch
		}
		pos.Catalog = catalog.Revision
		for n := 0; n < 48 && pos.Workflow < len(catalog.Templates); n++ {
			w := catalog.Templates[pos.Workflow]
			pos.Workflow++
			fields := []string{w.Rules}
			for _, step := range w.Steps {
				fields = append(fields, step.Name, step.Role, step.Instruction)
			}
			if !match(store.SearchItem{Kind: "workflow", ID: w.ID, RoomID: w.RoomID, Title: w.Name, Text: strings.Join(fields, "\n")}) {
				break
			}
		}
		if pos.Workflow >= len(catalog.Templates) {
			pos.Workflow = -1
		}
	}
	if err := o.core.Store.SearchPage(&pos.SearchPosition, scope, match); err != nil {
		return out, errGlobalSearch
	}
	if len(candidates) > 0 {
		if err := o.projectSearchHits(&out, candidates, needle, dir, stamps); err != nil {
			return GlobalResults{}, errGlobalSearch
		}
	}
	out.Next = pos.next()
	return out, nil
}

func foldSearch(value string) string {
	return strings.ToLower(norm.NFKC.String(value))
}

var searchCredential = regexp.MustCompile(`(?i)\b(?:bearer|basic|password|secret|api[_ -]?key|token)\s+\S+|-----BEGIN|-----END|(?:[?&](?:key|sig|signature|auth)=)\S+`)

// Review whole candidate fields before making any excerpt. Cutting first
// could expose the suffix of a token. Compare opaque room credentials too,
// without ever searching settings themselves or returning a matching key.
func (o *OrchService) projectSearchHits(out *GlobalResults, candidates []store.SearchItem, needle string, d RoomDirectory, stamps map[string]string) error {
	var shared pluginBook
	var err error
	if shared.defaultAI, err = o.readDefaultAssistant(d); err != nil {
		return err
	}
	if shared.account, err = o.readAutoAccount(); err != nil {
		return err
	}
	if shared.railway, err = o.readRailwayAccess(d); err != nil {
		return err
	}
	books := map[string]pluginBook{"": shared}
	for _, item := range candidates {
		b, ok := books[item.RoomID]
		if !ok {
			_, raw, err := o.core.Store.RoomPlugins(item.RoomID)
			if err != nil || raw != "" && json.Unmarshal([]byte(raw), &b) != nil {
				return errGlobalSearch
			}
			b.defaultAI, b.account, b.railway = shared.defaultAI, shared.account, shared.railway
			books[item.RoomID] = b
		}
		raw := strings.Join([]string{item.ID, item.Status, stamps[item.RoomID], item.ScopeID, item.Title, item.Text}, "\n")
		// The excerpt normalizes width variants. Apply the same transformation
		// before detecting keys so normalization cannot reconstruct a secret.
		normalized := norm.NFKC.String(raw)
		if _, secret := memory.Redact(normalized); secret || extraSecret.MatchString(normalized) ||
			b.bossSensitive(normalized) || searchCredential.MatchString(normalized) ||
			raw != normalized && b.bossSensitive(raw) {
			continue
		}
		hit := GlobalHit{Kind: item.Kind, ID: item.ID, RoomID: item.RoomID, ScopeStamp: stamps[item.RoomID],
			Scope: item.Scope, ScopeID: item.ScopeID, Part: item.Part, Version: item.Version, At: item.At, Status: item.Status,
			Title: searchExcerpt(item.Title, needle, 72), Detail: searchExcerpt(item.Text, needle, 130)}
		if hit.Title == "" {
			hit.Title, hit.Detail = hit.Detail, ""
		}
		out.Hits = append(out.Hits, hit)
	}
	return nil
}

func searchExcerpt(text, needle string, width int) string {
	text = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) {
			return ' '
		}
		return r
	}, norm.NFKC.String(text))
	text = strings.Join(strings.Fields(text), " ")
	runes := []rune(text)
	if len(runes) <= width {
		return text
	}
	start := 0
	lower := strings.ToLower(text)
	if i := strings.Index(lower, needle); i >= 0 {
		start = max(0, min(len(runes)-width, len([]rune(lower[:i]))-width/4))
	}
	result := string(runes[start : start+width])
	if start > 0 {
		result = "…" + result
	}
	if start+width < len(runes) {
		result += "…"
	}
	return result
}
