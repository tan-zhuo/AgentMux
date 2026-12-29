package store

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"golang.org/x/text/unicode/norm"
)

// The encrypted note holds the caption and display metadata only. Keeping
// chunks separate bounds memory when checking keys and re-keying backups.
// The same FK removes every part when the room's messages are deleted.
const roomFileSchema = `
CREATE TABLE IF NOT EXISTS room_file_chunks (
  message_id INTEGER NOT NULL REFERENCES room_messages(id) ON DELETE CASCADE,
  file_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY(file_id,number)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_room_file_message ON room_file_chunks(message_id);
`

const (
	MaxRoomFiles     = 6
	MaxRoomFileBytes = 12 << 20
	roomFileChunk    = 256 << 10
	roomFilePrefix   = "\x00agentmux.files.1\n"
)

var (
	ErrRoomFilesLimit = errors.New("attach 1–6 non-empty files totaling at most 12 MiB")
	ErrRoomFileName   = errors.New("invalid attachment filename")
	errRoomFileData   = errors.New("invalid room attachment")
)

type RoomAttachment struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Size int    `json:"size"`
	Mime string `json:"mime"`
}

type RoomUpload struct {
	Name, Mime string
	Data       []byte
}

type roomFilePost struct {
	RoomID, Text string
	Files        []RoomAttachment
}

// Names become download suggestions on other platforms. Check compatibility
// forms too, e.g. fullwidth slashes and superscript Windows device numbers.
func SafeRoomFilename(name string) bool {
	if name == "" || len(name) > 240 || !utf8.ValidString(name) {
		return false
	}
	name = norm.NFKC.String(name)
	if strings.TrimSpace(name) != name || strings.HasSuffix(name, ".") ||
		strings.ContainsAny(name, `/\:*?"<>|`) || strings.IndexFunc(name, func(r rune) bool {
		return unicode.IsControl(r) || unicode.In(r, unicode.Cf, unicode.Zl, unicode.Zp)
	}) >= 0 {
		return false
	}
	base, _, _ := strings.Cut(name, ".")
	base = strings.ToUpper(strings.TrimSpace(base))
	switch base {
	case "CON", "CONIN$", "CONOUT$", "PRN", "AUX", "NUL":
		return false
	}
	return !(len(base) == 4 && (base[:3] == "COM" || base[:3] == "LPT") && base[3] >= '0' && base[3] <= '9')
}

func validateRoomFiles(files []RoomAttachment) error {
	if len(files) == 0 || len(files) > MaxRoomFiles {
		return ErrRoomFilesLimit
	}
	remaining := MaxRoomFileBytes
	for i, f := range files {
		if f.Size <= 0 || f.Size > remaining {
			return ErrRoomFilesLimit
		}
		remaining -= f.Size
		if !SafeRoomFilename(f.Name) {
			return ErrRoomFileName
		}
		if uuid.Validate(f.ID) != nil || len(f.ID) != 36 {
			return errRoomFileData
		}
		for _, prev := range files[:i] {
			if prev.ID == f.ID {
				return errRoomFileData
			}
		}
		switch f.Mime {
		case "image/png", "image/jpeg", "image/gif", "image/webp", "application/octet-stream":
		default:
			return errRoomFileData
		}
	}
	return nil
}

func decodeRoomPost(roomID, raw string) (string, *RoomAssistant, []RoomAttachment, error) {
	body, ok := strings.CutPrefix(raw, roomFilePrefix)
	if !ok {
		text, sender, err := decodeAssistant(raw)
		return text, sender, nil, err
	}
	var post roomFilePost
	if json.Unmarshal([]byte(body), &post) != nil || post.RoomID != roomID || validateRoomFiles(post.Files) != nil {
		return "", nil, nil, errRoomFileData
	}
	return post.Text, nil, post.Files, nil
}

func (s *Store) PostRoomFiles(revision int, roomID, text string, uploads []RoomUpload) (RoomMessage, error) {
	post := roomFilePost{RoomID: roomID, Text: text}
	for _, u := range uploads {
		post.Files = append(post.Files, RoomAttachment{ID: uuid.NewString(), Name: u.Name, Size: len(u.Data), Mime: u.Mime})
	}
	if err := validateRoomFiles(post.Files); err != nil {
		return RoomMessage{}, err
	}
	raw, err := json.Marshal(post)
	if err != nil {
		return RoomMessage{}, err
	}
	body, err := s.cipher.Seal(roomFilePrefix + string(raw))
	if err != nil {
		return RoomMessage{}, err
	}
	s.wmu.Lock()
	defer s.wmu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return RoomMessage{}, err
	}
	defer tx.Rollback()
	at := time.Now().UnixMilli()
	id, err := insertRoomMessage(tx, revision, roomID, "", body, nil, at)
	if err != nil {
		return RoomMessage{}, err
	}
	stmt, err := tx.Prepare("INSERT INTO room_file_chunks(message_id,file_id,number,data) VALUES(?,?,?,?)")
	if err != nil {
		return RoomMessage{}, err
	}
	defer stmt.Close()
	for i, upload := range uploads {
		file := post.Files[i]
		for n, start := 0, 0; start < file.Size; n, start = n+1, start+roomFileChunk {
			// Bind ciphertext to the message, unique file and part, including
			// after a restore has changed the profile encryption key.
			prefix := fmt.Sprintf("%d/%s/%d/", id, file.ID, n)
			blob, err := s.cipher.Seal(prefix + string(upload.Data[start:min(start+roomFileChunk, file.Size)]))
			if err != nil {
				return RoomMessage{}, err
			}
			if _, err := stmt.Exec(id, file.ID, n, blob); err != nil {
				return RoomMessage{}, err
			}
		}
	}
	if err := tx.Commit(); err != nil {
		return RoomMessage{}, err
	}
	return RoomMessage{ID: id, RoomID: roomID, Text: text, Attachments: post.Files, CreatedAt: at}, nil
}

func (s *Store) RoomFile(roomID string, messageID int64, fileID string) (RoomUpload, error) {
	m, err := s.RoomMessage(roomID, messageID)
	if err != nil {
		return RoomUpload{}, err
	}
	var file RoomAttachment
	for _, f := range m.Attachments {
		if f.ID == fileID {
			file = f
			break
		}
	}
	if file.ID == "" {
		return RoomUpload{}, ErrNotFound
	}
	rows, err := s.db.Query(`SELECT f.number,f.data FROM room_file_chunks f
		JOIN room_messages m ON m.id=f.message_id
		WHERE m.room_id=? AND m.id=? AND f.file_id=? ORDER BY f.number`, roomID, messageID, fileID)
	if err != nil {
		return RoomUpload{}, err
	}
	defer rows.Close()
	var data bytes.Buffer
	data.Grow(file.Size)
	for n := 0; rows.Next(); n++ {
		var part int
		var blob []byte
		if err := rows.Scan(&part, &blob); err != nil {
			return RoomUpload{}, err
		}
		raw, err := s.cipher.Open(blob)
		if err != nil {
			return RoomUpload{}, err
		}
		chunk, ok := strings.CutPrefix(raw, fmt.Sprintf("%d/%s/%d/", messageID, fileID, n))
		if !ok || part != n || chunk == "" || len(chunk) != min(roomFileChunk, file.Size-data.Len()) {
			return RoomUpload{}, errRoomFileData
		}
		data.WriteString(chunk)
	}
	if err := rows.Err(); err != nil {
		return RoomUpload{}, err
	}
	if data.Len() != file.Size {
		return RoomUpload{}, errRoomFileData
	}
	return RoomUpload{Name: file.Name, Mime: file.Mime, Data: data.Bytes()}, nil
}
