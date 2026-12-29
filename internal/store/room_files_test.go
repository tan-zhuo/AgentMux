package store

import (
	"bytes"
	"errors"
	"path/filepath"
	"slices"
	"testing"
)

func TestRoomFilesEncryptedRecoveryAndDeletion(t *testing.T) {
	st, pub, key := backupFixture(t)
	if err := st.SaveRoomDirectory(0, "roster", nil); err != nil {
		t.Fatal(err)
	}
	payload := bytes.Repeat([]byte("private attachment contents\xff\x00"), 17000)
	uploads := []RoomUpload{{"private manual.pdf", "application/octet-stream", payload}}
	m, err := st.PostRoomFiles(1, "team", "private caption", uploads)
	if err != nil {
		t.Fatal(err)
	}
	id := m.Attachments[0].ID
	var note, chunk []byte
	if err := st.db.QueryRow("SELECT body,data FROM room_messages JOIN room_file_chunks ON message_id=id WHERE file_id=? AND number=0", id).Scan(&note, &chunk); err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(note, []byte("private")) || bytes.Contains(chunk, []byte("private")) {
		t.Fatal("unsealed caption, filename or payload")
	}
	var archive bytes.Buffer
	if err := st.WriteBackup(t.Context(), &archive, pub); err != nil {
		t.Fatal(err)
	}
	target := filepath.Join(t.TempDir(), "restored")
	info, err := RestoreBackup(t.Context(), bytes.NewReader(archive.Bytes()), key, target)
	if err != nil || info.Messages != 1 || info.Files != 0 {
		t.Fatal(info, err)
	}
	t.Setenv("AGENTMUX_DATA_DIR", target)
	clone, err := Open()
	if err != nil {
		t.Fatal(err)
	}
	defer clone.Close()
	history, err := clone.RoomMessages("team", 0)
	if err != nil || len(history) != 1 || history[0].Text != m.Text || !slices.Equal(history[0].Attachments, m.Attachments) {
		t.Fatal("lost metadata", err)
	}
	file, err := clone.RoomFile("team", m.ID, id)
	if err != nil || file.Name != uploads[0].Name || !bytes.Equal(file.Data, payload) {
		t.Fatal("lost attachment on re-key", err)
	}
	if _, err := clone.db.Exec("UPDATE room_file_chunks SET data=(SELECT data FROM room_file_chunks WHERE number=0) WHERE number=1"); err != nil {
		t.Fatal(err)
	}
	if _, err := clone.RoomFile("team", m.ID, id); !errors.Is(err, errRoomFileData) {
		t.Fatal("accepted a misrouted file chunk", err)
	}
	if err := clone.SaveRoomDirectory(1, "empty", []string{"team"}); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := clone.db.QueryRow("SELECT COUNT(*) FROM room_file_chunks").Scan(&n); err != nil || n != 0 {
		t.Fatal("deleted room retained payloads", n, err)
	}
}

func TestRoomFilesAtomicWriteAndStaleRoster(t *testing.T) {
	st, _, _ := backupFixture(t)
	file := RoomUpload{"example.bin", "application/octet-stream", []byte("abc")}
	if _, err := st.PostRoomFiles(1, "all", "", []RoomUpload{file}); !errors.Is(err, ErrRoomDirectoryChanged) {
		t.Fatal(err)
	}
	if _, err := st.db.Exec(`CREATE TRIGGER fail_second BEFORE INSERT ON room_file_chunks
		WHEN EXISTS(SELECT 1 FROM room_file_chunks)
		BEGIN SELECT RAISE(ABORT, 'simulated failure'); END`); err != nil {
		t.Fatal(err)
	}
	if _, err := st.PostRoomFiles(0, "all", "caption", []RoomUpload{file, file}); err == nil {
		t.Fatal("failed second file ignored")
	}
	var n int
	if err := st.db.QueryRow("SELECT (SELECT COUNT(*) FROM room_messages)+(SELECT COUNT(*) FROM room_file_chunks)").Scan(&n); err != nil || n != 0 {
		t.Fatal("partial attachment transaction", n, err)
	}
}

func TestRoomFilesLegacySnapshot(t *testing.T) {
	st, _, _ := backupFixture(t)
	if _, err := st.db.Exec("DROP TABLE room_file_chunks"); err != nil {
		t.Fatal(err)
	}
	if err := checkSnapshot(t.Context(), st.db, false); err == nil {
		t.Fatal("export accepted missing attachment table")
	}
	if err := checkSnapshot(t.Context(), st.db, true); err != nil {
		t.Fatal(err)
	}
	if _, err := st.db.Exec("ALTER TABLE room_file_chunks DROP COLUMN data"); err != nil {
		t.Fatal(err)
	}
	if err := checkSnapshot(t.Context(), st.db, true); err == nil {
		t.Fatal("accepted incomplete attachment table")
	}
}
