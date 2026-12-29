package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

// The author and body are one encrypted value. NUL is forbidden in posts
// and task goals. No schema change is needed to restore earlier backups.
const assistantPrefix = "\x00agentmux.assistant.1\n"

type RoomAssistant struct {
	SetupRoom string   `json:"setupRoom,omitempty"`
	SetupID   string   `json:"setupId,omitempty"`
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	Role      string   `json:"role"`
	Avatar    string   `json:"avatar,omitempty"`
	JoinedIDs []string `json:"joinedIds,omitempty"`
	Joined    []string `json:"joined,omitempty"`
}

type assistantBody struct {
	Sender RoomAssistant
	Text   string
}

func decodeAssistant(text string) (string, *RoomAssistant, error) {
	if !strings.HasPrefix(text, assistantPrefix) {
		return text, nil, nil
	}
	var data assistantBody
	if json.Unmarshal([]byte(strings.TrimPrefix(text, assistantPrefix)), &data) != nil || data.Sender.ID == "" || data.Text == "" {
		return "", nil, errors.New("invalid assistant message")
	}
	return data.Text, &data.Sender, nil
}

// SetupAccountID is reserved for an encrypted installation-wide authorization.
// It can never be a user room ID (UUID or "all").
const SetupAccountID = "@setup-account"
const DefaultAssistantID = "@default-assistant"

type ProjectTurn struct {
	Room                         string
	Directory, Revision          int
	Snapshot, Question, Answer   string
	Author                       RoomAssistant
	Child, Roster, ChildSnapshot string
	ChildAuthor                  RoomAssistant
	AccountRevision              int
	AccountProject               string
	AssistantRevision            int
	AssistantProject             string
}

// SaveAssistantTurn commits a user/assistant message pair and the updated
// encrypted roster and conversation context together. A concurrent grant
// change or deleted group invalidates the entire response.
func (s *Store) SaveAssistantTurn(room string, directory, revision int, snapshot, question, answer string, author RoomAssistant) ([]RoomMessage, error) {
	return s.saveAssistantTurn(ProjectTurn{
		Room: room, Directory: directory, Revision: revision, Snapshot: snapshot,
		Question: question, Answer: answer, Author: author,
	})
}

// A default assistant may answer before this room has any local settings.
// The first room snapshot and both messages must still commit together.
func (s *Store) SaveDefaultTurn(in ProjectTurn) ([]RoomMessage, error) {
	if in.AssistantRevision < 1 || in.Child != "" || in.AccountRevision != 0 || in.AccountProject != "" {
		return nil, ErrRoomPluginsChanged
	}
	return s.saveAssistantTurn(in)
}

// SaveProjectTurn additionally checks the account revision in the same write
// transaction. A new group, if requested, gets its own assistant and context.
// Only the source messages are returned to the active chat.
func (s *Store) SaveProjectTurn(in ProjectTurn) ([]RoomMessage, error) {
	if in.AccountRevision < 1 {
		return nil, ErrRoomPluginsChanged
	}
	return s.saveAssistantTurn(in)
}

type sealedTurn struct {
	snapshot, asked, replied []byte
}

func (s *Store) sealTurn(snapshot, question, answer string, author RoomAssistant) (sealedTurn, error) {
	record, err := json.Marshal(assistantBody{author, answer})
	if err != nil {
		return sealedTurn{}, err
	}
	var data sealedTurn
	if data.snapshot, err = s.cipher.Seal(snapshot); err != nil {
		return sealedTurn{}, err
	}
	if data.asked, err = s.cipher.Seal(question); err != nil {
		return sealedTurn{}, err
	}
	if data.replied, err = s.cipher.Seal(assistantPrefix + string(record)); err != nil {
		return sealedTurn{}, err
	}
	return data, nil
}

func (d sealedTurn) insert(tx *sql.Tx, directory int, room string, now int64) (int64, int64, error) {
	questionID, err := insertRoomMessage(tx, directory, room, "", d.asked, nil, now)
	if err != nil {
		return 0, 0, err
	}
	answerID, err := insertRoomMessage(tx, directory, room, "", d.replied, nil, now)
	return questionID, answerID, err
}

func (s *Store) saveAssistantTurn(in ProjectTurn) ([]RoomMessage, error) {
	if in.Room == "" || in.Room == SetupAccountID || in.Room == DefaultAssistantID || in.Room == RailwayAccessID ||
		in.Revision < 0 || in.Revision == 0 && in.AssistantRevision < 1 || in.Snapshot == "" ||
		strings.HasPrefix(in.Question, assistantPrefix) || strings.HasPrefix(in.Question, roomFilePrefix) ||
		in.Question == "" || in.Answer == "" || in.Author.ID == "" {
		return nil, errors.New("invalid assistant turn")
	}
	source, err := s.sealTurn(in.Snapshot, in.Question, in.Answer, in.Author)
	if err != nil {
		return nil, err
	}
	var child sealedTurn
	var roster []byte
	if in.Child != "" {
		if in.Child == "all" || in.Child == SetupAccountID || in.Child == DefaultAssistantID || in.Child == RailwayAccessID || in.Child == in.Room || in.ChildSnapshot == "" || in.Roster == "" || in.ChildAuthor.ID == "" {
			return nil, errors.New("invalid project group")
		}
		if roster, err = s.cipher.Seal(in.Roster); err != nil {
			return nil, err
		}
		if child, err = s.sealTurn(in.ChildSnapshot, in.Question, in.Answer, in.ChildAuthor); err != nil {
			return nil, err
		}
	}
	s.wmu.Lock()
	defer s.wmu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	// Deleting a project does not change the directory or either grant.
	// Check each grant's scope independently: the assistant can be global
	// or configured directly in the room while setup is project-specific.
	if in.AssistantRevision != 0 || in.AccountRevision != 0 {
		var current bool
		err = tx.QueryRow(`SELECT (?=0 OR EXISTS (SELECT 1 FROM room_plugins WHERE room_id=? AND revision=?))
			AND (?='' OR EXISTS (SELECT 1 FROM projects WHERE id=?))
			AND (?=0 OR EXISTS (SELECT 1 FROM room_plugins WHERE room_id=? AND revision=?))
			AND (?='' OR EXISTS (SELECT 1 FROM projects WHERE id=?))`,
			in.AssistantRevision, DefaultAssistantID, in.AssistantRevision, in.AssistantProject, in.AssistantProject,
			in.AccountRevision, SetupAccountID, in.AccountRevision, in.AccountProject, in.AccountProject).Scan(&current)
		if err != nil {
			return nil, err
		}
		if !current {
			return nil, ErrRoomPluginsChanged
		}
	}
	var res sql.Result
	if in.Revision == 0 {
		res, err = tx.Exec(`INSERT INTO room_plugins(room_id,revision,payload)
			VALUES (?,1,?) ON CONFLICT(room_id) DO NOTHING`, in.Room, source.snapshot)
	} else {
		res, err = tx.Exec(`UPDATE room_plugins SET revision=revision+1,payload=?
			WHERE room_id=? AND revision=?`, source.snapshot, in.Room, in.Revision)
	}
	if err != nil {
		return nil, err
	}
	if n, err := res.RowsAffected(); err != nil || n != 1 {
		return nil, ErrRoomPluginsChanged
	}
	if in.Child != "" {
		if err := saveRoomRoster(tx, in.Directory, roster, nil); err != nil {
			return nil, err
		}
		in.Directory++
		res, err = tx.Exec(`INSERT INTO room_plugins(room_id,revision,payload)
			SELECT ?,1,? WHERE NOT EXISTS(SELECT 1 FROM room_messages WHERE room_id=?)
			ON CONFLICT(room_id) DO NOTHING`, in.Child, child.snapshot, in.Child)
		if err != nil {
			return nil, err
		}
		if n, err := res.RowsAffected(); err != nil || n != 1 {
			return nil, ErrRoomPluginsChanged
		}
	}
	now := time.Now().UnixMilli()
	q, a, err := source.insert(tx, in.Directory, in.Room, now)
	if err != nil {
		return nil, err
	}
	if in.Child != "" {
		if _, _, err := child.insert(tx, in.Directory, in.Child, now); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return []RoomMessage{
		{ID: q, RoomID: in.Room, Text: in.Question, CreatedAt: now},
		{ID: a, RoomID: in.Room, Text: in.Answer, CreatedAt: now, Assistant: &in.Author},
	}, nil
}
