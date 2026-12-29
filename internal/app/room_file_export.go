package app

import (
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"strings"

	"agentmux/internal/store"
)

var errAttachmentExport = errors.New("attachment_export_failed")
var errAttachmentExists = errors.New("attachment_exists")

// Avoid following symlinks or truncating an existing file, even if another
// process creates it after the picker returns. Never expose the path via RPC.
func saveRoomAttachment(file RoomFileData, choose func(string) (string, error)) (bool, error) {
	if !store.SafeRoomFilename(file.Name) || file.Data == "" || len(file.Data) > base64.StdEncoding.EncodedLen(store.MaxRoomFileBytes) {
		return false, errAttachmentExport
	}
	name := file.Name
	if strings.HasPrefix(name, ".") {
		name = "attachment" + name
	}
	path, err := choose(name)
	if err != nil {
		return false, errAttachmentExport
	}
	if path == "" {
		return false, nil
	}
	if !filepath.IsAbs(path) {
		return false, errAttachmentExport
	}
	data, err := base64.StdEncoding.Strict().DecodeString(file.Data)
	if err != nil || len(data) == 0 || len(data) > store.MaxRoomFileBytes {
		return false, errAttachmentExport
	}
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if errors.Is(err, os.ErrExist) {
		return false, errAttachmentExists
	}
	if err != nil {
		return false, errAttachmentExport
	}
	_, writeErr := f.Write(data)
	if closeErr := f.Close(); writeErr != nil || closeErr != nil {
		_ = os.Remove(path)
		return false, errAttachmentExport
	}
	return true, nil
}
