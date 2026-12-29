//go:build !headless

package app

import (
	"errors"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// WindowService is not in the server's HTTP registry. The caller supplies
// opaque attachment identifiers only, never bytes or a filesystem path.
func (w *WindowService) SaveRoomAttachment(room string, messageID int64, fileID string) (bool, error) {
	app := application.Get()
	if app == nil {
		return false, errors.New("application is not running")
	}
	file, err := NewOrchService(w.core).RoomFile(room, messageID, fileID)
	if err != nil {
		return false, err
	}
	return saveRoomAttachment(file, func(name string) (string, error) {
		return app.Dialog.SaveFile().SetFilename(name).PromptForSingleSelection()
	})
}
