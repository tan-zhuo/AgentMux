package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
)

// Zero starts a stream. Negative cursors mark streams already exhausted.
// Seek by primary key rather than offset so incoming posts do not move a page.
type SearchPosition struct {
	Message int64
	Task    int64
	Memory  int64
	Skill   int64
	File    string
	Part    int
}

type SearchItem struct {
	Kind, ID, RoomID, Title, Text, Status string
	At                                    int64
	Part, Version                         int
	KnowledgeScope
}

type SearchScope struct {
	Rooms, Departments map[string]bool
	Directory          int
}

// The global search RPC is an operator view, never an employee retrieval
// source. Keep pages bounded even on a miss. Do not read archived chats
// from team history once their originating messages have been removed.
func (s *Store) SearchPage(pos *SearchPosition, scope SearchScope, visit func(SearchItem) bool) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var revision int
	if err := tx.QueryRow("SELECT COALESCE((SELECT revision FROM room_directory WHERE id=1),0)").Scan(&revision); err != nil {
		return err
	}
	if revision != scope.Directory {
		return ErrRoomDirectoryChanged
	}
	if pos.Message >= 0 {
		if err := s.searchMessages(tx, pos, scope, visit); err != nil {
			return err
		}
	}
	if pos.Task >= 0 {
		if err := s.searchOrders(tx, pos, scope, visit); err != nil {
			return err
		}
	}
	if pos.Memory >= 0 {
		if err := searchTitles(tx, "memory", &pos.Memory, visit); err != nil {
			return err
		}
	}
	if pos.Skill >= 0 {
		if err := searchTitles(tx, "skill", &pos.Skill, visit); err != nil {
			return err
		}
	}
	if pos.Part >= 0 {
		return s.searchFiles(tx, pos, scope, visit)
	}
	return nil
}

// An operator can browse both libraries, including draft skills. Do not
// retrieve memory bodies, skill instructions, vectors or disabled targets.
func searchTitles(tx *sql.Tx, kind string, before *int64, visit func(SearchItem) bool) error {
	const limit = 128
	query := `SELECT rowid,id,title,created_at*1000,` + visibleMemory + ` FROM memories`
	if kind == "skill" {
		query = `SELECT s.rowid,s.id,s.name,s.updated_at*1000,
			CASE WHEN s.scope IN ('global','agent_type') THEN 1
				WHEN s.scope='project' AND json_valid(s.project_ids) THEN EXISTS (
					SELECT 1 FROM json_each(s.project_ids) listing JOIN projects p ON p.id=listing.value)
				ELSE 0 END
			FROM skills s`
	}
	rows, err := tx.Query(query+" WHERE rowid < COALESCE(NULLIF(?,0),9223372036854775807) ORDER BY rowid DESC LIMIT ?", *before, limit)
	if err != nil {
		return err
	}
	defer rows.Close()
	n := 0
	for rows.Next() {
		n++
		item := SearchItem{Kind: kind}
		var visible bool
		if err := rows.Scan(before, &item.ID, &item.Title, &item.At, &visible); err != nil {
			return err
		}
		if visible && !visit(item) {
			return nil
		}
	}
	if n < limit {
		*before = -1
	}
	return rows.Err()
}

// Only project public replies from short snapshots. In particular, never
// search serialized binding credentials, execution targets, patches, raw
// command lines, workflow authorization stamps or other private fields.
func (s *Store) searchReport(payload, reply []byte, id, room string) (string, error) {
	if len(payload) != 0 {
		text, err := s.cipher.Open(payload)
		if err != nil {
			return "", err
		}
		type report struct {
			Result    string
			Dialogue  []struct{ Text string }
			Exchanges []struct{ Question, Answer string }
		}
		var record struct {
			ID, RoomID string
			Tasks      []struct {
				report
				AgentName string
				Previous  []report
			}
			Delivery struct{ Events []struct{ Body string } }
			Intake   struct{ Advice string }
		}
		if json.Unmarshal([]byte(text), &record) == nil && record.ID == id && record.RoomID == room {
			var result strings.Builder
			add := func(r report) {
				result.WriteString("\n" + r.Result)
				for _, turn := range r.Dialogue {
					result.WriteString("\n" + turn.Text)
				}
				for _, exchange := range r.Exchanges {
					result.WriteString("\n" + exchange.Question + "\n" + exchange.Answer)
				}
			}
			result.WriteString(record.Intake.Advice)
			for _, event := range record.Delivery.Events {
				result.WriteString("\n" + event.Body)
			}
			for _, task := range record.Tasks {
				result.WriteString("\n" + task.AgentName)
				add(task.report)
				for _, previous := range task.Previous {
					add(previous)
				}
			}
			return result.String(), nil
		}
	}
	if len(reply) == 0 {
		return "", nil
	}
	text, err := s.cipher.Open(reply)
	if err != nil {
		return "", err
	}
	var r RoomReply
	if json.Unmarshal([]byte(text), &r) != nil {
		return "", errors.New("invalid room reply")
	}
	return r.Name + "\n" + r.Text, nil
}

func (s *Store) searchMessages(tx *sql.Tx, pos *SearchPosition, scope SearchScope, visit func(SearchItem) bool) error {
	const limit = 96
	rows, err := tx.Query(`SELECT m.id,m.room_id,m.run_id,m.created_at,m.body,COALESCE(t.is_chat,0),
		CASE WHEN t.is_chat=1 AND length(t.payload)<=65536 THEN t.payload END,t.room_reply
		FROM room_messages m LEFT JOIN team_runs t ON t.id=m.run_id AND t.room_id=m.room_id
		WHERE m.id < COALESCE(NULLIF(?,0),9223372036854775807) ORDER BY m.id DESC LIMIT ?`, pos.Message, limit)
	if err != nil {
		return err
	}
	defer rows.Close()
	n := 0
	for rows.Next() {
		n++
		item := SearchItem{Kind: "message"}
		var run string
		var body, payload, reply []byte
		var chat bool
		if err := rows.Scan(&pos.Message, &item.RoomID, &run, &item.At, &body, &chat, &payload, &reply); err != nil {
			return err
		}
		if !scope.Rooms[item.RoomID] || run != "" && !chat {
			continue // group orders appear in the task stream
		}
		item.ID = strconv.FormatInt(pos.Message, 10)
		item.Text, err = s.cipher.Open(body)
		if err != nil {
			return err
		}
		if run == "" {
			text, author, files, err := decodeRoomPost(item.RoomID, item.Text)
			if err != nil {
				return err
			}
			item.Text = text
			for _, f := range files {
				item.Text += "\n" + f.Name
			}
			if author != nil {
				item.Title = author.Name
			}
		} else {
			report, err := s.searchReport(payload, reply, run, item.RoomID)
			if err != nil {
				return err
			}
			item.Text += "\n" + report
		}
		if !visit(item) {
			return nil
		}
	}
	if n < limit {
		pos.Message = -1
	}
	return rows.Err()
}

func (s *Store) searchOrders(tx *sql.Tx, pos *SearchPosition, scope SearchScope, visit func(SearchItem) bool) error {
	const limit = 64
	rows, err := tx.Query(`SELECT t.rowid,t.id,t.room_id,t.status,t.updated_at,t.is_chat,t.goal,
		CASE WHEN t.is_chat=0 AND length(t.payload)<=65536 THEN t.payload END,t.room_reply,
		t.room_id='' OR EXISTS (SELECT 1 FROM room_messages m
			WHERE m.run_id<>'' AND m.run_id=t.id AND m.room_id=t.room_id)
		FROM team_runs t WHERE t.rowid < COALESCE(NULLIF(?,0),9223372036854775807)
		ORDER BY t.rowid DESC LIMIT ?`, pos.Task, limit)
	if err != nil {
		return err
	}
	defer rows.Close()
	n := 0
	for rows.Next() {
		n++
		item := SearchItem{Kind: "task"}
		var goal, payload, reply []byte
		var chat, linked bool
		if err := rows.Scan(&pos.Task, &item.ID, &item.RoomID, &item.Status, &item.At, &chat, &goal, &payload, &reply, &linked); err != nil {
			return err
		}
		if chat || !linked || item.RoomID != "" && !scope.Rooms[item.RoomID] {
			continue
		}
		item.Title, err = s.cipher.Open(goal)
		if err != nil {
			return err
		}
		item.Text, err = s.searchReport(payload, reply, item.ID, item.RoomID)
		if err != nil {
			return err
		}
		if !visit(item) {
			return nil
		}
	}
	if n < limit {
		pos.Task = -1
	}
	return rows.Err()
}

// Scan an ordered, bounded slice of source chunks for exact substrings.
// KnowledgeSearch's ranked terms and vectors would omit partial identifiers
// and can involve a model. Bind each excerpt to its sealed file metadata.
func (s *Store) searchFiles(tx *sql.Tx, pos *SearchPosition, scope SearchScope, visit func(SearchItem) bool) error {
	const limit = 96
	rows, err := tx.Query(`SELECT c.file_id,c.number,c.body,f.scope,f.scope_id,f.metadata,f.created_at*1000,f.version,f.chunks,
		f.scope<>'project' OR EXISTS (SELECT 1 FROM projects WHERE id=f.scope_id)
		FROM knowledge_chunks c JOIN knowledge_files f ON f.id=c.file_id
		WHERE (c.file_id,c.number)>(?,?) ORDER BY c.file_id,c.number LIMIT ?`, pos.File, pos.Part, limit)
	if err != nil {
		return err
	}
	defer rows.Close()
	var meta knowledgeMeta
	n := 0
	for rows.Next() {
		n++
		item := SearchItem{Kind: "file"}
		var blob, encrypted []byte
		var chunks int
		var exists bool
		if err := rows.Scan(&item.ID, &item.Part, &blob, &item.Scope, &item.ScopeID, &encrypted, &item.At, &item.Version, &chunks, &exists); err != nil {
			return err
		}
		pos.File, pos.Part = item.ID, item.Part
		if !exists || !item.KnowledgeScope.valid() || item.Scope == "department" && !scope.Departments[item.ScopeID] {
			continue
		}
		if meta.ID != item.ID {
			text, err := s.cipher.Open(encrypted)
			if err != nil {
				return err
			}
			meta = knowledgeMeta{}
			if json.Unmarshal([]byte(text), &meta) != nil || meta.ID != item.ID || meta.KnowledgeScope != item.KnowledgeScope || len(meta.IndexKey) != 32 {
				return errKnowledgeIndex
			}
		}
		if item.Part < 1 || item.Part > chunks || chunks > 1000 {
			return errKnowledgeIndex
		}
		c, err := s.readKnowledgeChunk(blob, item.ID, item.Part)
		if err != nil {
			return err
		}
		item.Title, item.Text = meta.Name, c.Location+"\n"+c.Text
		if !visit(item) {
			return nil
		}
	}
	if n < limit {
		pos.Part = -1
	}
	return rows.Err()
}
