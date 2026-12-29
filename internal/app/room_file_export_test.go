package app

import (
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestRoomAttachmentExport(t *testing.T) {
	f := RoomFileData{Name: ".note", Data: base64.StdEncoding.EncodeToString([]byte("private"))}
	if ok, err := saveRoomAttachment(f, func(string) (string, error) { return "", nil }); err != nil || ok {
		t.Fatal("cancel did not stop save")
	}
	dest := filepath.Join(t.TempDir(), "file.txt")
	choose := func(name string) (string, error) {
		if name != "attachment.note" {
			t.Fatalf("bad suggestion %q", name)
		}
		return dest, nil
	}
	if ok, err := saveRoomAttachment(f, choose); err != nil || !ok {
		t.Fatal(err)
	}
	f.Data = base64.StdEncoding.EncodeToString([]byte("replacement"))
	if _, err := saveRoomAttachment(f, choose); !errors.Is(err, errAttachmentExists) {
		t.Fatal("overwrite", err)
	}
	target := dest
	dest = filepath.Join(filepath.Dir(dest), "link")
	if err := os.Symlink(target, dest); err == nil {
		if _, err := saveRoomAttachment(f, choose); !errors.Is(err, errAttachmentExists) {
			t.Fatal("symlink followed", err)
		}
	}
	if out, err := os.ReadFile(target); err != nil || string(out) != "private" {
		t.Fatal("unexpected bytes", err)
	}
	f.Name = "../escape"
	if _, err := saveRoomAttachment(f, func(string) (string, error) { t.Fatal("picker opened for unsafe input"); return "", nil }); err == nil {
		t.Fatal("unsafe name")
	}
}
