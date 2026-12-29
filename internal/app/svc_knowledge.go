package app

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"agentmux/internal/kbparse"
	"agentmux/internal/memory"
	"agentmux/internal/store"
)

// These RPCs are for the authenticated operator, like SaveRoomDirectory.
// Workers receive neither RPC credentials nor a library selection API.
type KnowledgeImportRequest struct {
	store.KnowledgeScope
	Name     string `json:"name"`
	Data     string `json:"data"`
	Semantic bool   `json:"semantic"`
}
type KnowledgeFileRequest struct {
	store.KnowledgeScope
	ID      string `json:"id"`
	Version int    `json:"version"`
	Offset  int    `json:"offset"`
	Enabled bool   `json:"enabled"`
}
type KnowledgeSearchRequest struct {
	store.KnowledgeScope
	Query string `json:"query"`
}
type KnowledgeAgentRequest struct {
	AgentID string `json:"agentId"`
	Query   string `json:"query"`
}
type KnowledgeResults struct {
	Hits     []store.KnowledgeHit `json:"hits"`
	Semantic bool                 `json:"semantic"`
}

var (
	errKnowledgeScope       = errors.New("knowledge: invalid_scope")
	errKnowledgeChanged     = errors.New("knowledge: changed")
	errKnowledgeUnavailable = errors.New("knowledge: unavailable")
	// Parsing and embedding have large working sets. Batch clients submit
	// sequentially, and a second client cannot spawn unbounded readers.
	knowledgeReaders = make(chan struct{}, 2)
)

func knowledgeError(err error) error {
	switch {
	case err == nil:
		return nil
	case errors.Is(err, errKnowledgeScope):
		return errKnowledgeScope
	case errors.Is(err, store.ErrKnowledgeDuplicate):
		return errors.New("knowledge: duplicate")
	case errors.Is(err, store.ErrKnowledgeLimit):
		return errors.New("knowledge: limit")
	case errors.Is(err, store.ErrKnowledgeChanged):
		return errKnowledgeChanged
	case errors.Is(err, context.DeadlineExceeded), errors.Is(err, context.Canceled):
		return errors.New("knowledge: timeout")
	}
	switch err.Error() {
	case "unsupported", "invalid", "too_large", "no_text", "encrypted", "ocr_unavailable", "ocr_failed":
		return errors.New("knowledge: " + err.Error())
	}
	return errKnowledgeUnavailable
}

func (o *OrchService) validateLibrary(scope store.KnowledgeScope) error {
	switch scope.Scope {
	case "company":
		if scope.ScopeID == "" {
			return nil
		}
	case "department":
		d, err := o.readRoomDirectory()
		if err != nil {
			return errKnowledgeUnavailable
		}
		if scope.ScopeID != "" && slices.ContainsFunc(d.Departments, func(dep RoomDepartment) bool { return dep.ID == scope.ScopeID }) {
			return nil
		}
	case "project":
		projects, err := o.core.Store.ListProjects()
		if err != nil {
			return errKnowledgeUnavailable
		}
		if scope.ScopeID != "" && slices.ContainsFunc(projects, func(p store.Project) bool { return p.ID == scope.ScopeID }) {
			return nil
		}
	}
	return errKnowledgeScope
}

func (o *OrchService) KnowledgeList(scope store.KnowledgeScope) ([]store.KnowledgeFile, error) {
	if err := o.validateLibrary(scope); err != nil {
		return nil, err
	}
	files, err := o.core.Store.ListKnowledgeFiles([]store.KnowledgeScope{scope}, false)
	return o.visibleFiles(files), knowledgeError(err)
}

// Keep file names and text out of the roster payload. Enabled metadata is
// expanded only on reads. It cannot be replaced by a directory write.
func (o *OrchService) withKnowledgeFiles(d RoomDirectory) (RoomDirectory, error) {
	files, err := o.core.Store.ListKnowledgeFiles(nil, true)
	if err != nil {
		return RoomDirectory{}, knowledgeError(err)
	}
	d.Files = o.visibleFiles(files)
	return d, nil
}

func (o *OrchService) guardDepartmentFiles(old, next RoomDirectory) error {
	var removed []store.KnowledgeScope
	for _, p := range old.Departments {
		if !slices.ContainsFunc(next.Departments, func(k RoomDepartment) bool { return k.ID == p.ID }) {
			removed = append(removed, store.KnowledgeScope{Scope: "department", ScopeID: p.ID})
		}
	}
	if len(removed) == 0 {
		return nil
	}
	files, err := o.core.Store.ListKnowledgeFiles(removed, false)
	if err != nil {
		return knowledgeError(err)
	}
	if len(files) > 0 {
		return errors.New("knowledge: department_in_use")
	}
	return nil
}

// Keep paragraphs, page numbers and line ranges whenever possible. Split
// long passages at a sentence/word boundary, never in the middle of UTF-8.
func knowledgeChunks(sections []kbparse.Section) ([]store.KnowledgeChunk, error) {
	const maxChunk = 900
	var chunks []store.KnowledgeChunk
	total := 0
	for _, s := range sections {
		loc := strings.Join(strings.Fields(s.Location), " ")
		if utf8.RuneCountInString(loc) > 160 {
			loc = string([]rune(loc)[:160])
		}
		text := strings.TrimSpace(strings.ReplaceAll(s.Text, "\r\n", "\n"))
		if text == "" {
			continue
		}
		total += utf8.RuneCountInString(text)
		if total > 500000 {
			return nil, errors.New("too_large")
		}
		if !roomText(text, 500000, true) || !roomText(loc, 160, false) {
			return nil, errors.New("invalid")
		}
		part := []rune(text)
		for len(part) > 0 {
			n := min(maxChunk, len(part))
			if len(part) > maxChunk {
				for i := n - 1; i > maxChunk*2/3; i-- {
					if strings.ContainsRune("\n。！？.!?；; ", part[i]) {
						n = i + 1
						break
					}
				}
			}
			block := strings.TrimSpace(string(part[:n]))
			if block != "" {
				chunks = append(chunks, store.KnowledgeChunk{Location: loc, Text: block})
				if len(chunks) > 1000 {
					return nil, errors.New("too_large")
				}
			}
			part = part[n:]
		}
	}
	if len(chunks) == 0 {
		return nil, errors.New("no_text")
	}
	return chunks, nil
}

func (o *OrchService) KnowledgeImport(r KnowledgeImportRequest) (store.KnowledgeFile, error) {
	var empty store.KnowledgeFile
	if err := o.validateLibrary(r.KnowledgeScope); err != nil {
		return empty, err
	}
	name := strings.TrimSpace(r.Name)
	if name == "" || name == "." || name == ".." || strings.ContainsAny(name, "/\\") || !roomText(name, 240, false) || strings.ContainsFunc(name, func(c rune) bool { return unicode.Is(unicode.Bidi_Control, c) }) {
		return empty, errors.New("knowledge: invalid")
	}
	if len(r.Data) > base64.StdEncoding.EncodedLen(kbparse.MaxBytes) {
		return empty, errors.New("knowledge: too_large")
	}
	select {
	case knowledgeReaders <- struct{}{}:
		defer func() { <-knowledgeReaders }()
	default:
		return empty, errKnowledgeUnavailable
	}
	data, err := base64.StdEncoding.Strict().DecodeString(r.Data)
	if err != nil || len(data) == 0 {
		return empty, errors.New("knowledge: invalid")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	sections, err := kbparse.Parse(ctx, name, data)
	if err != nil {
		return empty, knowledgeError(err)
	}
	// Look for credentials before splitting. A private key can span many
	// pages or passages, so filtering individual model inputs is insufficient.
	var body strings.Builder
	body.WriteString(name)
	for _, section := range sections {
		body.WriteByte('\n')
		body.WriteString(section.Text)
	}
	for _, section := range sections {
		body.WriteByte('\n')
		body.WriteString(section.Location)
	}
	if _, sensitive := memory.Redact(body.String()); sensitive {
		return empty, errors.New("knowledge: unsafe")
	}
	chunks, err := knowledgeChunks(sections)
	if err != nil {
		return empty, knowledgeError(err)
	}
	var key string
	if r.Semantic {
		vectors, k := o.embedChunks(chunks)
		if len(vectors) == len(chunks) {
			for i, v := range vectors {
				chunks[i].Vector = v
			}
			key = k
		}
	}
	// Do not keep the source binary, its client path, or any unencrypted copy.
	digest := fmt.Sprintf("%x", sha256.Sum256(data))
	o.core.staffMu.Lock()
	var saved store.KnowledgeFile
	if err = o.validateLibrary(r.KnowledgeScope); err == nil {
		saved, err = o.core.Store.AddKnowledgeFile(r.KnowledgeScope, name, digest, chunks, key)
	}
	o.core.staffMu.Unlock()
	if err != nil {
		return store.KnowledgeFile{}, knowledgeError(err)
	}
	o.core.Emit("rooms:changed", "")
	return o.visibleFiles([]store.KnowledgeFile{saved})[0], nil
}

func (o *OrchService) knowledgeFile(r KnowledgeFileRequest) (store.KnowledgeFile, error) {
	files, err := o.KnowledgeList(r.KnowledgeScope)
	if err != nil {
		return store.KnowledgeFile{}, err
	}
	for _, f := range files {
		if f.ID == r.ID && f.Version == r.Version {
			return f, nil
		}
	}
	return store.KnowledgeFile{}, errKnowledgeChanged
}

func (o *OrchService) KnowledgeEnable(r KnowledgeFileRequest) (store.KnowledgeFile, error) {
	f, err := o.knowledgeFile(r)
	if err != nil {
		return store.KnowledgeFile{}, err
	}
	if r.Enabled {
		parts, e := o.core.Store.KnowledgeChunks(r.KnowledgeScope, r.ID, r.Version)
		if e != nil {
			return store.KnowledgeFile{}, knowledgeError(e)
		}
		// Scan across page and chunk boundaries too. Splitting a sentence
		// at a word boundary must not bypass the prompt check.
		var body, locations strings.Builder
		for _, part := range parts {
			body.WriteString(part.Text)
			body.WriteByte(' ')
			locations.WriteString(part.Location)
			locations.WriteByte(' ')
		}
		doc := RoomKnowledge{Title: f.Name + " " + locations.String(), Body: body.String()}
		if doc.checkPrompt() != nil {
			return store.KnowledgeFile{}, errors.New("knowledge: unsafe")
		}
	}
	f, err = o.core.Store.SetKnowledgeEnabled(r.KnowledgeScope, r.ID, r.Version, r.Enabled)
	if err != nil {
		return store.KnowledgeFile{}, knowledgeError(err)
	}
	o.core.Emit("rooms:changed", "")
	return o.visibleFiles([]store.KnowledgeFile{f})[0], nil
}

func (o *OrchService) KnowledgeDelete(r KnowledgeFileRequest) error {
	if err := o.validateLibrary(r.KnowledgeScope); err != nil {
		return err
	}
	if err := o.core.Store.DeleteKnowledgeFile(r.KnowledgeScope, r.ID, r.Version); err != nil {
		return knowledgeError(err)
	}
	o.core.Emit("rooms:changed", "")
	return nil
}

func (o *OrchService) KnowledgePreview(r KnowledgeFileRequest) ([]store.KnowledgeHit, error) {
	f, err := o.knowledgeFile(r)
	if err != nil {
		return nil, err
	}
	if r.Offset < 0 || r.Offset > 1000 {
		return nil, errors.New("knowledge: invalid")
	}
	parts, err := o.core.Store.KnowledgePage(r.KnowledgeScope, r.ID, r.Version, r.Offset, 20)
	if err != nil {
		return nil, knowledgeError(err)
	}
	result := make([]store.KnowledgeHit, 0, len(parts))
	for i, p := range parts {
		result = append(result, store.KnowledgeHit{ID: f.ID, Name: f.Name, Scope: f.Scope, ScopeID: f.ScopeID, Version: f.Version, Number: r.Offset + i + 1, Location: p.Location, Text: p.Text})
	}
	return result, nil
}

func (o *OrchService) KnowledgeReindex(r KnowledgeFileRequest) (store.KnowledgeFile, error) {
	var empty store.KnowledgeFile
	if err := o.validateLibrary(r.KnowledgeScope); err != nil {
		return empty, err
	}
	select {
	case knowledgeReaders <- struct{}{}:
		defer func() { <-knowledgeReaders }()
	default:
		return empty, errKnowledgeUnavailable
	}
	parts, err := o.core.Store.KnowledgeChunks(r.KnowledgeScope, r.ID, r.Version)
	if err != nil {
		return empty, knowledgeError(err)
	}
	vectors, key := o.embedChunks(parts)
	if key == "" {
		return empty, errors.New("knowledge: embedding")
	}
	if err = o.core.Store.SetKnowledgeVectors(r.KnowledgeScope, r.ID, r.Version, key, vectors); err != nil {
		return empty, knowledgeError(err)
	}
	o.core.Emit("rooms:changed", "")
	r.Version++
	return o.knowledgeFile(r)
}

func safeKnowledgeText(text string) string {
	text, _ = memory.Redact(strings.TrimSpace(text))
	return text
}
