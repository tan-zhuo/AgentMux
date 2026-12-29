package app

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"math"
	"net/http"
	"slices"
	"strings"
	"time"

	"agentmux/internal/llm"
	"agentmux/internal/store"
)

// An index can only be used with the exact runtime and model that built it.
// Changing the Ollama address must never silently send queries to a new host.
type knowledgeEmbedder struct {
	client     *llm.Client
	model, key string
}

func (o *OrchService) knowledgeModel() knowledgeEmbedder {
	c := o.core.LLM()
	if c == nil {
		return knowledgeEmbedder{}
	}
	model := o.core.EmbedModel()
	if model == "" {
		return knowledgeEmbedder{}
	}
	return knowledgeEmbedder{c, model, fmt.Sprintf("%x", sha256.Sum256([]byte(c.BaseURL+"\x00"+model)))}
}

func (o *OrchService) visibleFiles(files []store.KnowledgeFile) []store.KnowledgeFile {
	if len(files) == 0 {
		return []store.KnowledgeFile{}
	}
	e := o.knowledgeModel()
	for i := range files {
		if files[i].Model != "" && files[i].Model == e.key {
			files[i].Model = e.model
		} else {
			files[i].Model = ""
		}
	}
	return files
}

func (e knowledgeEmbedder) vectors(ctx context.Context, texts []string) [][]float32 {
	if e.client == nil {
		return nil
	}
	// Never follow a redirect with a document body or a query.
	client := *e.client
	if client.HTTP == nil {
		return nil
	}
	httpClient := *client.HTTP
	httpClient.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	client.HTTP = &httpClient
	vs, err := client.Embed(ctx, e.model, texts)
	if err != nil || len(vs) != len(texts) {
		return nil
	}
	for _, v := range vs {
		if len(v) == 0 || len(v) > 8192 || len(v) != len(vs[0]) {
			return nil
		}
		var norm float64
		for _, x := range v {
			norm += float64(x) * float64(x)
		}
		if norm == 0 || math.IsNaN(norm) || math.IsInf(norm, 0) {
			return nil
		}
	}
	return vs
}

func (o *OrchService) embedChunks(chunks []store.KnowledgeChunk) ([][]float32, string) {
	e := o.knowledgeModel()
	if e.client == nil {
		return nil, ""
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	var all [][]float32
	for start := 0; start < len(chunks); start += 16 {
		if e.key != o.knowledgeModel().key {
			return nil, ""
		}
		var text []string
		for _, chunk := range chunks[start:min(start+16, len(chunks))] {
			text = append(text, safeKnowledgeText(chunk.Text))
		}
		batch := e.vectors(ctx, text)
		if len(batch) != len(text) || len(all) > 0 && len(batch[0]) != len(all[0]) {
			return nil, ""
		}
		all = append(all, batch...)
	}
	if len(all) == 0 {
		return nil, ""
	}
	return all, e.key
}

func employeeLibraries(p RoomProfile, projectID string) []store.KnowledgeScope {
	scopes := []store.KnowledgeScope{{Scope: "company"}}
	if p.DepartmentID != "" {
		scopes = append(scopes, store.KnowledgeScope{Scope: "department", ScopeID: p.DepartmentID})
	}
	if projectID != "" {
		scopes = append(scopes, store.KnowledgeScope{Scope: "project", ScopeID: projectID})
	}
	return scopes
}

// Determine permissions from the current directory and workspace, never the
// query, job title, group, an ID inside a model response or an old approval.
type knowledgeAccess struct {
	profile RoomProfile
	scopes  []store.KnowledgeScope
	files   []store.KnowledgeFile
}

func (o *OrchService) knowledgeAccess(p RoomProfile, projectID string) (knowledgeAccess, error) {
	a := knowledgeAccess{profile: p, scopes: employeeLibraries(p, projectID)}
	files, err := o.core.Store.ListKnowledgeFiles(a.scopes, true)
	if err != nil {
		return a, knowledgeError(err)
	}
	a.files = files // Preserve endpoint fingerprints until after search.
	slices.SortFunc(a.files, func(a, b store.KnowledgeFile) int { return strings.Compare(a.ID, b.ID) })
	return a, nil
}

func (o *OrchService) employeeAccess(id string) (knowledgeAccess, error) {
	var empty knowledgeAccess
	ag, err := o.core.Store.GetAgent(id)
	if err != nil {
		return empty, errKnowledgeChanged
	}
	w, err := o.core.Store.GetWorkspace(ag.WorkspaceID)
	if err != nil {
		return empty, errKnowledgeChanged
	}
	dir, err := o.readRoomDirectory()
	if err != nil {
		return empty, errKnowledgeUnavailable
	}
	p, err := dir.member("all", id)
	if err != nil {
		return empty, errKnowledgeChanged
	}
	return o.knowledgeAccess(p, w.ProjectID)
}

func (a knowledgeAccess) allows(hit store.KnowledgeHit) bool {
	return slices.ContainsFunc(a.files, func(f store.KnowledgeFile) bool {
		return f.Enabled && f.ID == hit.ID && f.Scope == hit.Scope && f.ScopeID == hit.ScopeID && f.Version == hit.Version
	})
}

func (o *OrchService) searchFiles(ctx context.Context, scopes []store.KnowledgeScope, semanticFiles []store.KnowledgeFile, enabledOnly bool, query, duty string, limit int) (KnowledgeResults, error) {
	result := KnowledgeResults{Hits: []store.KnowledgeHit{}}
	query = strings.TrimSpace(query)
	if query == "" || !roomText(query, 300, true) {
		return result, errors.New("knowledge: invalid")
	}
	if len(scopes) == 0 {
		return result, nil
	}
	var vector []float32
	var key string
	e := o.knowledgeModel()
	if e.key != "" && slices.ContainsFunc(semanticFiles, func(f store.KnowledgeFile) bool { return f.Model == e.key }) {
		// The job title and private duty influence local matching only.
		sub, cancel := context.WithTimeout(ctx, 5*time.Second)
		vectors := e.vectors(sub, []string{safeKnowledgeText(query)})
		cancel()
		if len(vectors) == 1 {
			vector = vectors[0]
			key = e.key
			result.Semantic = true
		}
	}
	if ctx.Err() != nil {
		return result, knowledgeError(ctx.Err())
	}
	duty = chatExcerpt(strings.Join(strings.Fields(duty), " "), 100)
	hits, err := o.core.Store.SearchKnowledge(scopes, enabledOnly, query, key, vector, limit, duty)
	if err != nil {
		return result, knowledgeError(err)
	}
	if hits != nil {
		result.Hits = hits
	}
	return result, nil
}

func (o *OrchService) KnowledgeSearch(r KnowledgeSearchRequest) (KnowledgeResults, error) {
	if err := o.validateLibrary(r.KnowledgeScope); err != nil {
		return KnowledgeResults{}, err
	}
	files, err := o.core.Store.ListKnowledgeFiles([]store.KnowledgeScope{r.KnowledgeScope}, false)
	if err != nil {
		return KnowledgeResults{}, knowledgeError(err)
	}
	return o.searchFiles(context.Background(), []store.KnowledgeScope{r.KnowledgeScope}, files, false, r.Query, "", 12)
}

// Authenticated operator preview. Recheck after embedding to handle a
// transfer, revocation or archival while a potentially slow model loads.
func (o *OrchService) KnowledgeForAgent(r KnowledgeAgentRequest) (KnowledgeResults, error) {
	a, err := o.employeeAccess(r.AgentID)
	if err != nil {
		return KnowledgeResults{}, err
	}
	result, err := o.searchFiles(context.Background(), a.scopes, a.files, true, r.Query, a.profile.Title+" "+a.profile.Duty, 12)
	if err != nil {
		return KnowledgeResults{}, err
	}
	live, err := o.employeeAccess(r.AgentID)
	if err != nil || !slices.Equal(live.scopes, a.scopes) || !slices.Equal(live.files, a.files) {
		return KnowledgeResults{}, errKnowledgeChanged
	}
	for _, h := range result.Hits {
		if !live.allows(h) {
			return KnowledgeResults{}, errKnowledgeChanged
		}
	}
	return result, nil
}
