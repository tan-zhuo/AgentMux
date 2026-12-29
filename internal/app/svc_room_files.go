package app

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"image"
	"image/gif"
	_ "image/jpeg"
	_ "image/png"
	"path"
	"strings"

	"agentmux/internal/store"
	_ "golang.org/x/image/webp"
)

type RoomFileInput struct {
	Name string `json:"name"`
	Data string `json:"data"`
}

type RoomFileData struct {
	Name string `json:"name"`
	Mime string `json:"mime"`
	Data string `json:"data"`
}

var (
	errRoomImage = errors.New("invalid or oversized attachment image")
	errFileData  = errors.New("invalid attachment data")
)

// A caption, even one containing a mention or an instruction, is only part
// of the posted note. Do not write assistant history, create a team run or
// index any of the payload as knowledge.
func (o *OrchService) RoomPostFiles(roomID string, revision int, text string, files []RoomFileInput) (store.RoomMessage, error) {
	current, err := o.roomRevision(roomID)
	if err != nil {
		return store.RoomMessage{}, err
	}
	if current != revision {
		return store.RoomMessage{}, store.ErrRoomDirectoryChanged
	}
	text = strings.TrimSpace(text)
	if !roomText(text, 4000, true) {
		return store.RoomMessage{}, errors.New("invalid attachment caption (up to 4000 characters)")
	}
	if len(files) == 0 || len(files) > store.MaxRoomFiles {
		return store.RoomMessage{}, store.ErrRoomFilesLimit
	}
	remaining := store.MaxRoomFileBytes
	uploads := make([]store.RoomUpload, 0, len(files))
	for _, f := range files {
		if !store.SafeRoomFilename(f.Name) {
			return store.RoomMessage{}, store.ErrRoomFileName
		}
		if f.Data == "" || len(f.Data) > base64.StdEncoding.EncodedLen(remaining) {
			return store.RoomMessage{}, store.ErrRoomFilesLimit
		}
		if strings.ContainsAny(f.Data, "\r\n") {
			return store.RoomMessage{}, errFileData
		}
		data, err := base64.StdEncoding.Strict().DecodeString(f.Data)
		if err != nil {
			return store.RoomMessage{}, errFileData
		}
		if len(data) == 0 || len(data) > remaining {
			return store.RoomMessage{}, store.ErrRoomFilesLimit
		}
		remaining -= len(data)
		mime, err := roomFileMIME(f.Name, data)
		if err != nil {
			return store.RoomMessage{}, err
		}
		uploads = append(uploads, store.RoomUpload{Name: f.Name, Mime: mime, Data: data})
	}
	// Check revision again inside the same transaction as the chunks.
	m, err := o.core.Store.PostRoomFiles(revision, roomID, text, uploads)
	if err == nil {
		o.core.Emit("rooms:changed", roomID)
	}
	return m, err
}

func (o *OrchService) RoomFile(roomID string, messageID int64, fileID string) (RoomFileData, error) {
	if messageID <= 0 || !roomUUID(fileID) {
		return RoomFileData{}, store.ErrNotFound
	}
	if _, err := o.roomRevision(roomID); err != nil {
		return RoomFileData{}, err
	}
	f, err := o.core.Store.RoomFile(roomID, messageID, fileID)
	if err != nil {
		return RoomFileData{}, err
	}
	return RoomFileData{Name: f.Name, Mime: f.Mime, Data: base64.StdEncoding.EncodeToString(f.Data)}, nil
}

// Only fully decoded raster formats can be rendered inline. Everything
// else, including SVG and HTML, is an opaque download. Preserve file bytes.
func roomFileMIME(name string, data []byte) (string, error) {
	const binaryFile = "application/octet-stream"
	ext := strings.TrimPrefix(strings.ToLower(path.Ext(name)), ".")
	switch ext {
	case "jpg":
		ext = "jpeg"
	case "png", "jpeg", "gif", "webp":
	default:
		return binaryFile, nil
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || format != ext || cfg.Width < 1 || cfg.Height < 1 ||
		cfg.Width > 12000 || cfg.Height > 12000 || cfg.Width*cfg.Height > 16_000_000 {
		return "", errRoomImage
	}
	if format == "webp" {
		if len(data) < 20 || binary.LittleEndian.Uint32(data[4:]) != uint32(len(data)-8) {
			return "", errRoomImage
		}
		// The Go decoder does not support animated WebP.
		if string(data[12:16]) == "VP8X" && len(data) >= 30 && data[20]&2 != 0 {
			return binaryFile, nil
		}
	}
	if format == "gif" {
		if !roomGIFBudget(data) {
			return "", errRoomImage
		}
		if _, err := gif.DecodeAll(bytes.NewReader(data)); err != nil {
			return "", errRoomImage
		}
	} else if _, _, err := image.Decode(bytes.NewReader(data)); err != nil {
		return "", errRoomImage
	}
	return "image/" + format, nil
}

// gif.DecodeAll retains each decoded frame. Count image descriptors and
// their total pixel area before allocating, skipping length-prefixed blocks.
// The standard decoder then checks the actual image and compression data.
func roomGIFBudget(data []byte) bool {
	if len(data) < 13 {
		return false
	}
	palette := func(flags byte) int {
		if flags&0x80 == 0 {
			return 0
		}
		return 6 << (flags & 7)
	}
	frames, pixels := 0, int64(0)
	for i := 13 + palette(data[10]); i < len(data); {
		switch data[i] {
		case 0x3b: // trailer
			return frames > 0 && i == len(data)-1
		case 0x21: // extension and its label
			i += 2
		case 0x2c: // image descriptor, optional palette and LZW code size
			if i+10 > len(data) {
				return false
			}
			frames++
			pixels += int64(binary.LittleEndian.Uint16(data[i+5:])) * int64(binary.LittleEndian.Uint16(data[i+7:]))
			if frames > 256 || pixels > 64_000_000 {
				return false
			}
			i += 11 + palette(data[i+9])
		default:
			return false
		}
		for i < len(data) && data[i] != 0 {
			i += 1 + int(data[i])
		}
		i++
	}
	return false
}
