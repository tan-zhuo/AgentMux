package store

import (
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"math"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
)

// Metadata for scoping and version checks is queryable. Names, original
// locations, text, postings and vectors never enter SQLite in the clear.
// A department ID belongs to the encrypted room directory, not projects.
const knowledgeSchema = `
CREATE TABLE IF NOT EXISTS knowledge_files (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('company','department','project')),
  scope_id TEXT NOT NULL CHECK ((scope='company')=(scope_id='')),
  metadata BLOB NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  chunks INTEGER NOT NULL,
  chars INTEGER NOT NULL,
  model TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS knowledge_scope ON knowledge_files(scope,scope_id,enabled);
CREATE TABLE IF NOT EXISTS knowledge_chunks (
  file_id TEXT NOT NULL REFERENCES knowledge_files(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  body BLOB NOT NULL,
  vector BLOB,
  PRIMARY KEY(file_id,number)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS knowledge_index (
  file_id TEXT NOT NULL REFERENCES knowledge_files(id) ON DELETE CASCADE,
  bucket INTEGER NOT NULL,
  postings BLOB NOT NULL,
  PRIMARY KEY(file_id,bucket)
) WITHOUT ROWID;
CREATE TRIGGER IF NOT EXISTS remove_project_files AFTER DELETE ON projects
BEGIN
  DELETE FROM knowledge_files WHERE scope='project' AND scope_id=OLD.id;
END;
`

var (
	ErrKnowledgeDuplicate = errors.New("file already indexed in this library")
	ErrKnowledgeChanged   = errors.New("knowledge file missing or changed, refresh the library")
	ErrKnowledgeLimit     = errors.New("knowledge file or library capacity exceeded")
	errKnowledgeVector    = errors.New("invalid knowledge vectors")
	errKnowledgeIndex     = errors.New("invalid knowledge index")
)

type KnowledgeScope struct {
	Scope   string `json:"scope"`
	ScopeID string `json:"scopeId"`
}

func (k KnowledgeScope) valid() bool {
	if !utf8.ValidString(k.ScopeID) {
		return false
	}
	return k.Scope == "company" && k.ScopeID == "" ||
		(k.Scope == "department" || k.Scope == "project") && strings.TrimSpace(k.ScopeID) != ""
}

type KnowledgeFile struct {
	ID        string `json:"id"`
	Scope     string `json:"scope"`
	ScopeID   string `json:"scopeId"`
	Name      string `json:"name"`
	Model     string `json:"model"`
	Enabled   bool   `json:"enabled"`
	Version   int    `json:"version"`
	Chunks    int    `json:"chunks"`
	Chars     int    `json:"chars"`
	CreatedAt int64  `json:"createdAt"`
}

type KnowledgeChunk struct {
	Location string    `json:"location"`
	Text     string    `json:"text"`
	Vector   []float32 `json:"-"`
}

// Bind each sealed source excerpt to its file and position so a misrouted
// row cannot expose another department's excerpt.
type storedKnowledgeChunk struct {
	ID     string
	Number int
	KnowledgeChunk
}

// Keep the content digest and per-file index key out of API responses.
type knowledgeMeta struct {
	KnowledgeScope
	ID, Name, Digest string
	IndexKey         []byte
}

type knowledgeRow struct {
	KnowledgeFile
	meta knowledgeMeta
}

const fileCols = `id,scope,scope_id,metadata,model,enabled,version,chunks,chars,created_at`

func (s *Store) scanKnowledge(row interface{ Scan(...any) error }) (knowledgeRow, error) {
	var f knowledgeRow
	var blob []byte
	err := row.Scan(&f.ID, &f.Scope, &f.ScopeID, &blob, &f.Model, &f.Enabled, &f.Version, &f.Chunks, &f.Chars, &f.CreatedAt)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			err = ErrKnowledgeChanged
		}
		return knowledgeRow{}, err
	}
	data, err := s.cipher.Open(blob)
	if err != nil {
		return knowledgeRow{}, err
	}
	if json.Unmarshal([]byte(data), &f.meta) != nil || f.meta.ID != f.ID || f.meta.Scope != f.Scope ||
		f.meta.ScopeID != f.ScopeID || len(f.meta.IndexKey) != 32 || f.Chunks < 1 || f.Chunks > 1000 {
		return knowledgeRow{}, errKnowledgeIndex
	}
	f.Name = f.meta.Name
	return f, nil
}

// Scope selection happens in SQL, before decryption or scoring. An empty
// allowlist is never a wildcard. Only the directory listing opts into all.
func (s *Store) knowledgeFiles(db interface {
	Query(string, ...any) (*sql.Rows, error)
}, scopes []KnowledgeScope, enabledOnly, all bool) ([]knowledgeRow, error) {
	if !all && len(scopes) == 0 {
		return nil, nil
	}
	q := `SELECT ` + fileCols + ` FROM knowledge_files WHERE 1=1`
	var args []any
	if !all {
		clauses := make([]string, 0, len(scopes))
		for _, k := range scopes {
			if !k.valid() {
				return nil, ErrKnowledgeChanged
			}
			clauses = append(clauses, `(scope=? AND scope_id=?)`)
			args = append(args, k.Scope, k.ScopeID)
		}
		q += " AND (" + strings.Join(clauses, " OR ") + ")"
	}
	if enabledOnly {
		q += " AND enabled=1"
	}
	rows, err := db.Query(q+" ORDER BY created_at DESC,rowid DESC", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var files []knowledgeRow
	for rows.Next() {
		f, err := s.scanKnowledge(rows)
		if err != nil {
			return nil, err
		}
		files = append(files, f)
	}
	return files, rows.Err()
}

// ListKnowledgeFiles accepts nil only for a global administration listing.
// A non-nil empty slice lists nothing.
func (s *Store) ListKnowledgeFiles(scopes []KnowledgeScope, enabledOnly bool) ([]KnowledgeFile, error) {
	rows, err := s.knowledgeFiles(s.db, scopes, enabledOnly, scopes == nil)
	if err != nil {
		return nil, err
	}
	out := make([]KnowledgeFile, len(rows))
	for i, f := range rows {
		out[i] = f.KnowledgeFile
	}
	return out, nil
}

func (s *Store) knowledgeFile(tx *sql.Tx, k KnowledgeScope, id string, version int) (KnowledgeFile, error) {
	if !k.valid() {
		return KnowledgeFile{}, ErrKnowledgeChanged
	}
	row, err := s.scanKnowledge(tx.QueryRow(`SELECT `+fileCols+` FROM knowledge_files WHERE id=? AND scope=? AND scope_id=? AND version=?`, id, k.Scope, k.ScopeID, version))
	return row.KnowledgeFile, err
}

func vectorLength(v []float32) float64 {
	var sum float64
	for _, n := range v {
		sum += float64(n) * float64(n)
	}
	if math.IsInf(sum, 0) || math.IsNaN(sum) {
		return 0
	}
	return math.Sqrt(sum)
}

func (s *Store) sealVectors(model string, vectors [][]float32) ([][]byte, error) {
	if len(vectors) == 0 || len(vectors) > 1000 {
		return nil, errKnowledgeVector
	}
	dim := len(vectors[0])
	if dim > 8192 || (dim == 0) != (model == "") || model != strings.TrimSpace(model) {
		return nil, errKnowledgeVector
	}
	out := make([][]byte, len(vectors))
	for i, v := range vectors {
		if len(v) != dim || (dim > 0 && vectorLength(v) == 0) {
			return nil, errKnowledgeVector
		}
		enc, err := s.cipher.Seal(string(EncodeVector(v)))
		if err != nil {
			return nil, err
		}
		out[i] = enc
	}
	return out, nil
}

// Build and encrypt the index before taking the single-writer lock. The
// metadata, complete set of chunks and index are committed together.
func (s *Store) AddKnowledgeFile(k KnowledgeScope, name, digest string, chunks []KnowledgeChunk, model string) (KnowledgeFile, error) {
	if !k.valid() {
		return KnowledgeFile{}, ErrKnowledgeChanged
	}
	if strings.TrimSpace(name) == "" || strings.TrimSpace(digest) == "" || !utf8.ValidString(name) || !utf8.ValidString(digest) {
		return KnowledgeFile{}, errors.New("knowledge file needs a name and digest")
	}
	if len(chunks) < 1 || len(chunks) > 1000 {
		return KnowledgeFile{}, ErrKnowledgeLimit
	}
	f := KnowledgeFile{ID: uuid.NewString(), Scope: k.Scope, ScopeID: k.ScopeID, Name: name, Model: model, Version: 1, Chunks: len(chunks), CreatedAt: time.Now().Unix()}
	meta := knowledgeMeta{KnowledgeScope: k, ID: f.ID, Name: name, Digest: digest, IndexKey: make([]byte, 32)}
	if _, err := rand.Read(meta.IndexKey); err != nil {
		return KnowledgeFile{}, err
	}
	metadata, err := s.cipher.Seal(jsonEncode(meta))
	if err != nil {
		return KnowledgeFile{}, err
	}
	bodies := make([][]byte, len(chunks))
	vectors := make([][]float32, len(chunks))
	for i, c := range chunks {
		if strings.TrimSpace(c.Text) == "" || !utf8.ValidString(c.Text) || !utf8.ValidString(c.Location) {
			return KnowledgeFile{}, errors.New("invalid knowledge chunk")
		}
		f.Chars += utf8.RuneCountInString(c.Text)
		if f.Chars > 500000 {
			return KnowledgeFile{}, ErrKnowledgeLimit
		}
		bodies[i], err = s.cipher.Seal(jsonEncode(storedKnowledgeChunk{f.ID, i + 1, c}))
		if err != nil {
			return KnowledgeFile{}, err
		}
		vectors[i] = c.Vector
	}
	embeddings, err := s.sealVectors(model, vectors)
	if err != nil {
		return KnowledgeFile{}, err
	}
	index, err := s.buildKnowledgeIndex(meta, chunks)
	if err != nil {
		return KnowledgeFile{}, err
	}

	s.wmu.Lock()
	defer s.wmu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return KnowledgeFile{}, err
	}
	defer tx.Rollback()
	if k.Scope == "project" {
		var exists bool
		if err = tx.QueryRow("SELECT EXISTS(SELECT 1 FROM projects WHERE id=?)", k.ScopeID).Scan(&exists); err != nil {
			return KnowledgeFile{}, err
		}
		if !exists {
			return KnowledgeFile{}, ErrKnowledgeChanged
		}
	}
	working, err := s.knowledgeFiles(tx, []KnowledgeScope{k}, false, false)
	if err != nil {
		return KnowledgeFile{}, err
	}
	for _, old := range working {
		if old.meta.Digest == digest {
			return KnowledgeFile{}, ErrKnowledgeDuplicate
		}
	}
	if len(working) >= 100 {
		return KnowledgeFile{}, ErrKnowledgeLimit
	}
	_, err = tx.Exec(`INSERT INTO knowledge_files(id,scope,scope_id,metadata,model,chunks,chars,created_at) VALUES(?,?,?,?,?,?,?,?)`, f.ID, k.Scope, k.ScopeID, metadata, model, f.Chunks, f.Chars, f.CreatedAt)
	if err != nil {
		return KnowledgeFile{}, err
	}
	stmt, err := tx.Prepare(`INSERT INTO knowledge_chunks(file_id,number,body,vector) VALUES(?,?,?,?)`)
	if err != nil {
		return KnowledgeFile{}, err
	}
	defer stmt.Close()
	for i, body := range bodies {
		if _, err = stmt.Exec(f.ID, i+1, body, embeddings[i]); err != nil {
			return KnowledgeFile{}, err
		}
	}
	write, err := tx.Prepare(`INSERT INTO knowledge_index(file_id,bucket,postings) VALUES(?,?,?)`)
	if err != nil {
		return KnowledgeFile{}, err
	}
	defer write.Close()
	for bucket, data := range index {
		if _, err = write.Exec(f.ID, bucket, data); err != nil {
			return KnowledgeFile{}, err
		}
	}
	if err = tx.Commit(); err != nil {
		return KnowledgeFile{}, err
	}
	return f, nil
}

func (s *Store) SetKnowledgeEnabled(k KnowledgeScope, id string, version int, enabled bool) (KnowledgeFile, error) {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return KnowledgeFile{}, err
	}
	defer tx.Rollback()
	f, err := s.knowledgeFile(tx, k, id, version)
	if err != nil {
		return KnowledgeFile{}, err
	}
	if f.Enabled != enabled {
		if _, err = tx.Exec(`UPDATE knowledge_files SET enabled=?,version=version+1 WHERE id=?`, enabled, id); err != nil {
			return KnowledgeFile{}, err
		}
		f.Enabled = enabled
		f.Version++
	}
	return f, tx.Commit()
}

func (s *Store) DeleteKnowledgeFile(k KnowledgeScope, id string, version int) error {
	if !k.valid() {
		return ErrKnowledgeChanged
	}
	s.wmu.Lock()
	defer s.wmu.Unlock()
	result, err := s.db.Exec(`DELETE FROM knowledge_files WHERE id=? AND scope=? AND scope_id=? AND version=?`, id, k.Scope, k.ScopeID, version)
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if n != 1 {
		return ErrKnowledgeChanged
	}
	return nil
}

// Changing the embedding model may change where a future query is sent.
// Invalidate earlier approvals without changing content or enabled state.
func (s *Store) SetKnowledgeVectors(k KnowledgeScope, id string, version int, model string, vectors [][]float32) error {
	blobs, err := s.sealVectors(model, vectors)
	if err != nil {
		return err
	}
	s.wmu.Lock()
	defer s.wmu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	f, err := s.knowledgeFile(tx, k, id, version)
	if err != nil {
		return err
	}
	if f.Chunks != len(blobs) {
		return errKnowledgeVector
	}
	for i, blob := range blobs {
		result, err := tx.Exec(`UPDATE knowledge_chunks SET vector=? WHERE file_id=? AND number=?`, blob, id, i+1)
		if err != nil {
			return err
		}
		if n, err := result.RowsAffected(); err != nil || n != 1 {
			return errKnowledgeIndex
		}
	}
	if _, err = tx.Exec(`UPDATE knowledge_files SET model=?,version=version+1 WHERE id=?`, model, id); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) KnowledgeChunks(k KnowledgeScope, id string, version int) ([]KnowledgeChunk, error) {
	return s.KnowledgePage(k, id, version, 0, 1000)
}

// KnowledgePage is zero-based. Its returned chunks never contain embeddings.
func (s *Store) KnowledgePage(k KnowledgeScope, id string, version, offset, limit int) ([]KnowledgeChunk, error) {
	if offset < 0 || limit < 1 || limit > 1000 {
		return nil, ErrKnowledgeLimit
	}
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	f, err := s.knowledgeFile(tx, k, id, version)
	if err != nil {
		return nil, err
	}
	rows, err := tx.Query(`SELECT body FROM knowledge_chunks WHERE file_id=? AND number>? ORDER BY number LIMIT ?`, id, offset, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []KnowledgeChunk{}
	for rows.Next() {
		var blob []byte
		if err := rows.Scan(&blob); err != nil {
			return nil, err
		}
		c, err := s.readKnowledgeChunk(blob, id, offset+len(out)+1)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	if len(out) != max(0, min(limit, f.Chunks-offset)) {
		return nil, errKnowledgeIndex
	}
	return out, nil
}

func (s *Store) readKnowledgeChunk(blob []byte, id string, number int) (KnowledgeChunk, error) {
	data, err := s.cipher.Open(blob)
	if err != nil {
		return KnowledgeChunk{}, err
	}
	var chunk storedKnowledgeChunk
	if json.Unmarshal([]byte(data), &chunk) != nil || chunk.Text == "" || chunk.ID != id || chunk.Number != number {
		return KnowledgeChunk{}, errKnowledgeIndex
	}
	return chunk.KnowledgeChunk, nil
}
