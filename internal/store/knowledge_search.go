package store

import (
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/binary"
	"slices"
	"sort"
	"strings"
	"unicode"

	"golang.org/x/text/unicode/norm"
)

type KnowledgeHit struct {
	ID       string  `json:"id"`
	Name     string  `json:"name"`
	Scope    string  `json:"scope"`
	ScopeID  string  `json:"scopeId"`
	Location string  `json:"location"`
	Text     string  `json:"text"`
	Number   int     `json:"number"`
	Version  int     `json:"version"`
	Score    float64 `json:"score"`
}

// Western identifiers and numbers are matched as words. CJK text may lack
// spaces, so use overlapping bigrams plus single-character index entries
// for explicit one-character searches. Do not count each character in a
// longer query: shared individual characters are rarely relevant.
func knowledgeTerms(text string, query bool) []string {
	var terms []string
	seen := map[string]bool{}
	add := func(word string) {
		if !seen[word] && (!query || len(terms) < 128) {
			seen[word] = true
			terms = append(terms, word)
		}
	}
	isCJK := func(r rune) bool {
		return unicode.In(r, unicode.Han, unicode.Hiragana, unicode.Katakana, unicode.Hangul)
	}
	r := []rune(strings.ToLower(norm.NFKC.String(text)))
	for i := 0; i < len(r); {
		start := i
		switch {
		case isCJK(r[i]):
			for i < len(r) && isCJK(r[i]) {
				if !query {
					add(string(r[i]))
				}
				if i > start {
					add(string(r[i-1 : i+1]))
				}
				i++
			}
			if query && i == start+1 {
				add(string(r[start]))
			}
		case unicode.IsLetter(r[i]) || unicode.IsDigit(r[i]):
			i++
			for i < len(r) && (unicode.IsLetter(r[i]) || unicode.IsDigit(r[i])) && !isCJK(r[i]) {
				i++
			}
			add(string(r[start:i]))
		default:
			i++
		}
	}
	return terms
}

// A keyed hash picks a bucket without exposing vocabulary or joining a
// query across files. Both the random file key and all posting lists are
// sealed using the store cipher. These 64-bit lookup keys only rank hits;
// scope and version are always checked using the complete database IDs.
func knowledgeHash(key []byte) func(string) uint64 {
	h := hmac.New(sha256.New, key)
	var b [sha256.Size]byte
	return func(term string) uint64 {
		h.Reset()
		h.Write([]byte(term))
		return binary.LittleEndian.Uint64(h.Sum(b[:0]))
	}
}

func (s *Store) buildKnowledgeIndex(meta knowledgeMeta, chunks []KnowledgeChunk) (map[byte][]byte, error) {
	hash := knowledgeHash(meta.IndexKey)
	postings := make(map[uint64][]uint16)
	for i, c := range chunks {
		text := c.Location + "\n" + c.Text
		// Include a filename as a single match, not a match on every page.
		if i == 0 {
			text = meta.Name + "\n" + text
		}
		for _, term := range knowledgeTerms(text, false) {
			k := hash(term)
			postings[k] = append(postings[k], uint16(i+1))
		}
	}
	// Each record contains a term key, count and sorted one-based chunk
	// numbers. A file has at most 1000 chunks, so every number fits in 16 bits.
	index := map[byte][]byte{}
	for key, numbers := range postings {
		b := binary.LittleEndian.AppendUint64(index[byte(key)], key)
		b = binary.LittleEndian.AppendUint16(b, uint16(len(numbers)))
		for _, n := range numbers {
			b = binary.LittleEndian.AppendUint16(b, n)
		}
		index[byte(key)] = b
	}
	for bucket, data := range index {
		blob, err := s.cipher.Seal(string(data))
		if err != nil {
			return nil, err
		}
		index[bucket] = blob
	}
	return index, nil
}

// Read only buckets relevant to this query and delay decrypting any
// document text until the top-ranked sources have been selected.
func (s *Store) keywordScores(tx *sql.Tx, f knowledgeRow, terms []string, scores []float64) error {
	if len(terms) == 0 {
		return nil
	}
	hash := knowledgeHash(f.meta.IndexKey)
	keys := map[uint64]bool{}
	buckets := map[byte]bool{}
	args := []any{f.ID}
	for _, term := range terms {
		key := hash(term)
		keys[key] = true
		if !buckets[byte(key)] {
			buckets[byte(key)] = true
			args = append(args, byte(key))
		}
	}
	q := `SELECT postings FROM knowledge_index WHERE file_id=? AND bucket IN (?` + strings.Repeat(",?", len(buckets)-1) + ")"
	rows, err := tx.Query(q, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var blob []byte
		if err := rows.Scan(&blob); err != nil {
			return err
		}
		plain, err := s.cipher.Open(blob)
		if err != nil {
			return err
		}
		for b := []byte(plain); len(b) > 0; {
			if len(b) < 10 {
				return errKnowledgeIndex
			}
			key := binary.LittleEndian.Uint64(b)
			n := int(binary.LittleEndian.Uint16(b[8:]))
			b = b[10:]
			if n == 0 || n > len(scores) || n*2 > len(b) {
				return errKnowledgeIndex
			}
			if keys[key] {
				for j := 0; j < n; j++ {
					num := int(binary.LittleEndian.Uint16(b[j*2:]))
					if num < 1 || num > len(scores) {
						return errKnowledgeIndex
					}
					scores[num-1] += 1 / float64(len(terms))
				}
			}
			b = b[n*2:]
		}
	}
	return rows.Err()
}

func (s *Store) semanticScores(tx *sql.Tx, f knowledgeRow, query []float32, queryLength float64, scores []float64) error {
	rows, err := tx.Query(`SELECT number, vector FROM knowledge_chunks WHERE file_id=?`, f.ID)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var number int
		var blob []byte
		if err = rows.Scan(&number, &blob); err != nil {
			return err
		}
		if number < 1 || number > len(scores) {
			return errKnowledgeIndex
		}
		raw, err := s.cipher.Open(blob)
		if err != nil {
			return err
		}
		if len(raw) != 4*len(query) {
			continue
		} // same model name with different dimensions
		v, err := DecodeVector([]byte(raw))
		if err != nil {
			return err
		}
		length := vectorLength(v)
		if length == 0 {
			return errKnowledgeVector
		}
		var dot float64
		for i, n := range v {
			dot += float64(n) * float64(query[i])
		}
		similarity := min(1, dot/(length*queryLength))
		// Exact keyword matches keep precedence. A close vector can still
		// surface a synonym with no shared characters.
		if similarity >= 0.45 {
			scores[number-1] += (1 - scores[number-1]) * 0.8 * similarity
		}
	}
	return rows.Err()
}

// SearchKnowledge ranks only authorized files in one SQLite read snapshot.
// Never fall back to global search if the caller has no allowed scopes.
func (s *Store) SearchKnowledge(scopes []KnowledgeScope, enabledOnly bool, q, model string, vector []float32, limit int, duty ...string) ([]KnowledgeHit, error) {
	best := []KnowledgeHit{}
	if len(scopes) == 0 || limit <= 0 {
		return best, nil
	}
	limit = min(limit, 100)
	terms := knowledgeTerms(q, true)
	role := knowledgeTerms(strings.Join(duty, " "), true)
	length := vectorLength(vector)
	if len(terms) == 0 && (length == 0 || model == "") {
		return best, nil
	}
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	files, err := s.knowledgeFiles(tx, scopes, enabledOnly, false)
	if err != nil {
		return nil, err
	}
	for _, f := range files {
		scores := make([]float64, f.Chunks)
		if err := s.keywordScores(tx, f, terms, scores); err != nil {
			return nil, err
		}
		if model != "" && length > 0 && f.Model == model {
			if err := s.semanticScores(tx, f, vector, length, scores); err != nil {
				return nil, err
			}
		}
		// A role is a local ranking hint, never an independent retrieval query.
		if len(role) > 0 && slices.ContainsFunc(scores, func(v float64) bool { return v > 0 }) {
			matches := make([]float64, f.Chunks)
			if err := s.keywordScores(tx, f, role, matches); err != nil {
				return nil, err
			}
			for i, count := range matches {
				scores[i] *= 0.9 + 0.1*count
			}
		}
		for i, score := range scores {
			score = min(1, score)
			if score <= 0 || len(best) == limit && score <= best[limit-1].Score {
				continue
			}
			hit := KnowledgeHit{ID: f.ID, Name: f.Name, Scope: f.Scope, ScopeID: f.ScopeID, Number: i + 1, Version: f.Version, Score: score}
			pos := sort.Search(len(best), func(i int) bool { return best[i].Score < score })
			best = slices.Insert(best, pos, hit)
			if len(best) > limit {
				best = best[:limit]
			}
		}
	}
	for i, h := range best {
		var blob []byte
		if err := tx.QueryRow("SELECT body FROM knowledge_chunks WHERE file_id=? AND number=?", h.ID, h.Number).Scan(&blob); err != nil {
			return nil, err
		}
		c, err := s.readKnowledgeChunk(blob, h.ID, h.Number)
		if err != nil {
			return nil, err
		}
		best[i].Location, best[i].Text = c.Location, c.Text
	}
	return best, nil
}
