package kbparse

import (
	"bytes"
	"context"
	"errors"
	"image"
	_ "image/jpeg"
	"image/png"
	"io"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"time"
)

var (
	errOCRMissing = errors.New("ocr_unavailable")
	errOCRFailed  = errors.New("ocr_failed")
)

func ocrTool(name string) (string, error) {
	bin, err := exec.LookPath(name)
	if err != nil && runtime.GOOS == "darwin" {
		for _, p := range []string{"/opt/homebrew/bin/" + name, "/usr/local/bin/" + name} {
			if bin, err = exec.LookPath(p); err == nil {
				break
			}
		}
	}
	return bin, err
}

func (d *document) ocr(ext string, data []byte) error {
	cfg, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 ||
		(ext == ".png" && format != "png") || (ext != ".png" && format != "jpeg") {
		return errInvalid
	}
	if cfg.Width > 12000 || cfg.Height > 12000 || cfg.Width*cfg.Height > 16000000 {
		return errLarge
	}
	bin, err := ocrTool("tesseract")
	if err != nil {
		return errOCRMissing
	}
	ctx, cancel := context.WithTimeout(d.ctx, 30*time.Second)
	defer cancel()
	command := func(args ...string) *exec.Cmd {
		cmd := exec.CommandContext(ctx, bin, args...)
		cmd.Env = []string{"OMP_THREAD_LIMIT=1"}
		if prefix := os.Getenv("TESSDATA_PREFIX"); prefix != "" {
			cmd.Env = append(cmd.Env, "TESSDATA_PREFIX="+prefix)
		}
		return cmd
	}
	list, err := run(command("--list-langs"), nil, 64<<10)
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if err != nil {
		return errOCRMissing
	}
	// Never forward filenames, user options, or arbitrary model names.
	var langs []string
	for _, supported := range []string{"chi_sim", "chi_tra", "eng", "jpn"} {
		for _, name := range strings.Fields(string(list)) {
			if name == supported {
				langs = append(langs, supported)
				break
			}
		}
	}
	if len(langs) == 0 {
		return errOCRMissing
	}
	// Strip metadata and deliver a known raster format. Tesseract otherwise
	// also accepts a plaintext list of filesystem paths as its input.
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return errInvalid
	}
	input := &limitedBuffer{max: maxExpanded}
	if err = png.Encode(input, img); err != nil {
		return errLarge
	}
	cmd := command("stdin", "stdout", "-l", strings.Join(langs, "+"))
	out, err := run(cmd, input.Bytes(), MaxTextBytes)
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if err != nil {
		if errors.Is(err, errLarge) {
			return errLarge
		}
		return errOCRFailed
	}
	return d.add("OCR", strings.ReplaceAll(string(out), "\f", "\n"))
}

type limitedBuffer struct {
	buf bytes.Buffer
	max int
}

func (b *limitedBuffer) Bytes() []byte { return b.buf.Bytes() }

func (b *limitedBuffer) Write(p []byte) (int, error) {
	if len(p) > b.max-b.buf.Len() {
		return 0, errLarge
	}
	return b.buf.Write(p)
}

func run(cmd *exec.Cmd, data []byte, max int) ([]byte, error) {
	out := &limitedBuffer{max: max}
	if len(data) > 0 {
		cmd.Stdin = bytes.NewReader(data)
	}
	cmd.Stdout = out
	cmd.Stderr = io.Discard
	cmd.WaitDelay = 2 * time.Second
	hideWindow(cmd)
	if err := cmd.Run(); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}
