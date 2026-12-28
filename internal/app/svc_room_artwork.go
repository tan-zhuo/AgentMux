package app

import (
	"bytes"
	"encoding/base64"
	"errors"
	"image/png"
)

// Only accept a small raster. Re-encode on the core, regardless of how a
// client prepared it, to drop metadata, additional frames and trailing data.
func canonicalRoomSticker(data string) (string, error) {
	const limit = 384 << 10
	invalid := errors.New("expected a PNG sticker up to 320 × 320 pixels and 384 KiB")
	if len(data) > base64.StdEncoding.EncodedLen(limit) {
		return "", invalid
	}
	b, err := base64.StdEncoding.DecodeString(data)
	if err != nil {
		return "", invalid
	}
	cfg, err := png.DecodeConfig(bytes.NewReader(b))
	if err != nil || cfg.Width > 320 || cfg.Height > 320 {
		return "", invalid
	}
	img, err := png.Decode(bytes.NewReader(b))
	if err != nil {
		return "", invalid
	}
	var clean bytes.Buffer
	if err := png.Encode(&clean, img); err != nil || clean.Len() > limit {
		return "", invalid
	}
	return base64.StdEncoding.EncodeToString(clean.Bytes()), nil
}

func (o *OrchService) RoomStickerLibrary() ([]string, error) {
	return o.core.Store.ListRoomStickers()
}
func (o *OrchService) RoomStickerImage(id string) (string, error) {
	return o.core.Store.GetRoomSticker(id)
}

func (o *OrchService) RoomAddSticker(image string) (string, error) {
	data, err := canonicalRoomSticker(image)
	if err != nil {
		return "", err
	}
	id, err := o.core.Store.AddRoomSticker(data)
	if err == nil {
		o.core.Emit("rooms:stickers", id)
	}
	return id, err
}

func (o *OrchService) RoomRemoveSticker(id string) error {
	if err := o.core.Store.RemoveRoomSticker(id); err != nil {
		return err
	}
	o.core.Emit("rooms:stickers", id)
	return nil
}
