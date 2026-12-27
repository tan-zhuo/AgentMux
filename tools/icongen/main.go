// Command icongen draws the AgentMux application icon and writes every size the
// platforms ask for.
//
// The two blue panes are the .overview-logo mark in frontend/src/index.css.
// Desktop icons, the browser, Android launchers and splash screens share
// this geometry. Only the padding and the tile silhouette change.
//
// Run it from the repository root:
//
//	go run ./tools/icongen
//
// The -iconset flag additionally writes a macOS .iconset directory, which
// `iconutil -c icns` turns into the bundle icon. Every size is drawn from the
// same 1024px master rather than upscaled, so the Retina sizes are crisp:
//
//	go run ./tools/icongen -iconset build/appicon/AgentMux.iconset
package main

import (
	"bytes"
	"encoding/binary"
	"flag"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"math"
	"os"
	"path/filepath"
)

// Size of the raster master. The drawing uses CSS coordinates on a 54px
// square, with the 38px-wide logo centered at (27, 27).
const (
	master = 1024
	canvas = 54.0
	width  = 29.0
	height = 23.0
	radius = 5.0
)

var background = color.NRGBA{0x10, 0x13, 0x19, 0xff}
var skew = math.Tan(15 * math.Pi / 180)

type pane struct {
	x, y     float64
	angle    float64
	from, to color.NRGBA
}

var panes = []pane{
	{8, 12, 140, color.NRGBA{0x52, 0x7f, 0xff, 255}, color.NRGBA{0x16, 0x36, 0xac, 255}},
	{17, 19, 135, color.NRGBA{0x65, 0x8a, 0xff, 255}, color.NRGBA{0x24, 0x46, 0xee, 255}},
}

// The CSS gradient starts and ends at the projections of opposite corners.
func (p pane) gradient() (dx, dy float64) {
	s, c := math.Sincos(p.angle * math.Pi / 180)
	extent := width*s - height*c
	return s * extent, -c * extent
}

// Signed distance from a rounded rectangle centered at the origin. Negative
// values are inside. A single pixel of coverage at the boundary smooths edges.
func distance(x, y, w, h, r float64) float64 {
	dx, dy := math.Abs(x)-w/2+r, math.Abs(y)-h/2+r
	return math.Hypot(max(0, dx), max(0, dy)) + min(max(dx, dy), 0) - r
}

func clamp(v float64) float64 {
	return max(0, min(1, v))
}

func mix(a, b color.NRGBA, t float64) color.NRGBA {
	lerp := func(start, end uint8) uint8 {
		return uint8(math.Round(float64(start) + t*(float64(end)-float64(start))))
	}
	return color.NRGBA{lerp(a.R, b.R), lerp(a.G, b.G), lerp(a.B, b.B), lerp(a.A, b.A)}
}

func drawMark() *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, master, master))
	const pixel = canvas / master
	for _, p := range panes {
		dx, dy := p.gradient()
		for y := 0; y < master; y++ {
			for x := 0; x < master; x++ {
				// Inverse of skewY(-15deg) about the pane's center.
				u := (float64(x)+0.5)*pixel - p.x - width/2
				v := (float64(y)+0.5)*pixel - p.y - height/2 + u*skew
				d := distance(u, v, width, height, radius)
				if d > 5 {
					continue
				}
				under := img.NRGBAAt(x, y)
				// A soft shadow where the front pane overlaps the rear.
				if under.A != 0 && d > -pixel {
					shadow := clamp(0.5 - distance(u, v-2, width, height, radius)/6)
					under = mix(under, color.NRGBA{7, 26, 80, under.A}, shadow*0.16)
					img.SetNRGBA(x, y, under)
				}
				coverage := clamp(0.5 - d/pixel)
				if coverage == 0 {
					continue
				}
				t := clamp(0.5 + (u*dx+v*dy)/(dx*dx+dy*dy))
				ink := mix(p.from, p.to, t)
				// Inset highlight along the slanted upper edge.
				highlight := clamp(0.5 + distance(u, v-1, width, height, radius)/1.5)
				ink = mix(ink, color.NRGBA{255, 255, 255, 255}, highlight*0.27)
				if under.A == 0 {
					ink.A = uint8(math.Round(coverage * 255))
				} else {
					ink = mix(under, ink, coverage)
				}
				img.SetNRGBA(x, y, ink)
			}
		}
	}
	return img
}

func drawIcon(mark *image.NRGBA, corner float64) *image.NRGBA {
	tile := image.NewNRGBA(mark.Bounds())
	for y := 0; y < master; y++ {
		for x := 0; x < master; x++ {
			d := distance(float64(x)+0.5-master/2, float64(y)+0.5-master/2, master, master, corner*master)
			if d > 0.5 {
				continue
			}
			col := background
			col.A = uint8(math.Round(255 * clamp(0.5-d)))
			tile.SetNRGBA(x, y, col)
		}
	}
	draw.Draw(tile, tile.Bounds(), mark, image.Point{}, draw.Over)
	return tile
}

// resize does a box-filter downsample, which is the right filter when going
// from one large master to small icon sizes.
func resize(src *image.NRGBA, size int) *image.NRGBA {
	dst := image.NewNRGBA(image.Rect(0, 0, size, size))
	scale := float64(src.Bounds().Dx()) / float64(size)
	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			x0, x1 := int(float64(x)*scale), int(float64(x+1)*scale)
			y0, y1 := int(float64(y)*scale), int(float64(y+1)*scale)
			var r, g, b, a, n float64
			for sy := y0; sy < y1; sy++ {
				for sx := x0; sx < x1; sx++ {
					i := src.PixOffset(sx, sy)
					pa := float64(src.Pix[i+3]) / 255
					r += float64(src.Pix[i]) * pa
					g += float64(src.Pix[i+1]) * pa
					b += float64(src.Pix[i+2]) * pa
					a += pa
					n++
				}
			}
			if n == 0 {
				continue
			}
			j := dst.PixOffset(x, y)
			if a > 0 {
				dst.Pix[j] = uint8(math.Round(r / a))
				dst.Pix[j+1] = uint8(math.Round(g / a))
				dst.Pix[j+2] = uint8(math.Round(b / a))
			}
			dst.Pix[j+3] = uint8(math.Round(a / n * 255))
		}
	}
	return dst
}

func writePNG(path string, img image.Image) error {
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	defer f.Close()
	return png.Encode(f, img)
}

// dibPayload encodes one icon image as a bottom-up 32-bit BGRA DIB with the
// trailing AND mask an .ico entry expects.
//
// Small entries must be DIB rather than PNG. PNG payloads are legal from Vista
// onwards but only reliably honoured at 256px; several shell paths — and
// System.Drawing, which is what creates the shortcut — read a small PNG entry as
// raw DIB bytes and render noise.
func dibPayload(im *image.NRGBA) []byte {
	w := im.Bounds().Dx()
	h := im.Bounds().Dy()

	// AND mask rows are 1 bit per pixel, padded to a 4-byte boundary.
	maskStride := ((w + 31) / 32) * 4
	var buf bytes.Buffer

	// BITMAPINFOHEADER. The height covers both the colour data and the mask.
	_ = binary.Write(&buf, binary.LittleEndian, uint32(40))
	_ = binary.Write(&buf, binary.LittleEndian, int32(w))
	_ = binary.Write(&buf, binary.LittleEndian, int32(h*2))
	_ = binary.Write(&buf, binary.LittleEndian, uint16(1))
	_ = binary.Write(&buf, binary.LittleEndian, uint16(32))
	_ = binary.Write(&buf, binary.LittleEndian, uint32(0)) // BI_RGB
	_ = binary.Write(&buf, binary.LittleEndian, uint32(w*h*4+maskStride*h))
	_ = binary.Write(&buf, binary.LittleEndian, int32(0))
	_ = binary.Write(&buf, binary.LittleEndian, int32(0))
	_ = binary.Write(&buf, binary.LittleEndian, uint32(0))
	_ = binary.Write(&buf, binary.LittleEndian, uint32(0))

	// Colour data, bottom-up, BGRA with premultiplied-looking straight alpha.
	for y := h - 1; y >= 0; y-- {
		for x := 0; x < w; x++ {
			i := im.PixOffset(x, y)
			buf.WriteByte(im.Pix[i+2]) // B
			buf.WriteByte(im.Pix[i+1]) // G
			buf.WriteByte(im.Pix[i+0]) // R
			buf.WriteByte(im.Pix[i+3]) // A
		}
	}
	// AND mask: all zero, meaning "use the alpha channel".
	buf.Write(make([]byte, maskStride*h))
	return buf.Bytes()
}

// writeICO packs images into a Windows .ico, choosing the payload format each
// size is actually read correctly in.
func writeICO(path string, images []*image.NRGBA) error {
	var payloads [][]byte
	for _, im := range images {
		if im.Bounds().Dx() >= 256 {
			var buf bytes.Buffer
			if err := png.Encode(&buf, im); err != nil {
				return err
			}
			payloads = append(payloads, buf.Bytes())
			continue
		}
		payloads = append(payloads, dibPayload(im))
	}

	var out bytes.Buffer
	_ = binary.Write(&out, binary.LittleEndian, uint16(0)) // reserved
	_ = binary.Write(&out, binary.LittleEndian, uint16(1)) // type: icon
	_ = binary.Write(&out, binary.LittleEndian, uint16(len(images)))

	offset := 6 + 16*len(images)
	for i, im := range images {
		size := im.Bounds().Dx()
		dim := byte(size)
		if size >= 256 {
			dim = 0 // 0 means 256 in the ICO directory
		}
		out.WriteByte(dim)
		out.WriteByte(dim)
		out.WriteByte(0)                                        // palette size
		out.WriteByte(0)                                        // reserved
		_ = binary.Write(&out, binary.LittleEndian, uint16(1))  // planes
		_ = binary.Write(&out, binary.LittleEndian, uint16(32)) // bits per pixel
		_ = binary.Write(&out, binary.LittleEndian, uint32(len(payloads[i])))
		_ = binary.Write(&out, binary.LittleEndian, uint32(offset))
		offset += len(payloads[i])
	}
	for _, p := range payloads {
		out.Write(p)
	}
	return os.WriteFile(path, out.Bytes(), 0o644)
}

func hex(c color.NRGBA) string {
	return fmt.Sprintf("#%02x%02x%02x", c.R, c.G, c.B)
}

func writeBrowserAssets(icon *image.NRGBA) error {
	const dir = "frontend/public"
	for _, size := range []int{192, 512} {
		if err := writePNG(filepath.Join(dir, fmt.Sprintf("icon-%d.png", size)), resize(icon, size)); err != nil {
			return err
		}
	}
	var svg bytes.Buffer
	fmt.Fprintf(&svg, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %g %g">
  <defs>
`, canvas, canvas)
	for i, p := range panes {
		dx, dy := p.gradient()
		fmt.Fprintf(&svg, `    <linearGradient id="pane%d" gradientUnits="userSpaceOnUse" x1="%.3f" y1="%.3f" x2="%.3f" y2="%.3f">
      <stop stop-color="%s"/>
      <stop offset="1" stop-color="%s"/>
    </linearGradient>
`, i, (width-dx)/2, (height-dy)/2, (width+dx)/2, (height+dy)/2, hex(p.from), hex(p.to))
	}
	fmt.Fprintf(&svg, `  </defs>
  <rect width="%g" height="%g" rx="12" fill="%s"/>
`, canvas, canvas, hex(background))
	for i, p := range panes {
		fmt.Fprintf(&svg, `  <rect width="%g" height="%g" rx="%g" transform="translate(%g %.3f) skewY(-15)" fill="url(#pane%d)"/>
`, width, height, radius, p.x, p.y+width*skew/2, i)
	}
	svg.WriteString("</svg>\n")
	return os.WriteFile(filepath.Join(dir, "favicon.svg"), svg.Bytes(), 0o644)
}

// Center the asset without scaling the artwork to a non-square screen.
func centered(mark *image.NRGBA, w, h, size int, bg color.NRGBA) *image.NRGBA {
	imageOut := image.NewNRGBA(image.Rect(0, 0, w, h))
	if bg.A != 0 {
		draw.Draw(imageOut, imageOut.Bounds(), image.NewUniform(bg), image.Point{}, draw.Src)
	}
	origin := image.Pt((w-size)/2, (h-size)/2)
	draw.Draw(imageOut, image.Rect(0, 0, size, size).Add(origin), resize(mark, size), image.Point{}, draw.Over)
	return imageOut
}

func writeAndroidAssets(icon, mark *image.NRGBA) error {
	const res = "mobile/android/app/src/main/res"
	round := drawIcon(mark, 0.5)
	sizes := []struct {
		density     string
		dp          float64
		short, long int
	}{
		{"mdpi", 1, 320, 480},
		{"hdpi", 1.5, 480, 800},
		{"xhdpi", 2, 720, 1280},
		{"xxhdpi", 3, 960, 1600},
		{"xxxhdpi", 4, 1280, 1920},
	}
	for _, size := range sizes {
		dir := filepath.Join(res, "mipmap-"+size.density)
		launcher := int(48 * size.dp)
		layer := int(108 * size.dp)
		// The 72dp drawing includes its own margin. The colored panes stay
		// inside the 66dp safe circle even on a circular adaptive launcher.
		foreground := centered(mark, layer, layer, int(72*size.dp), color.NRGBA{})
		if err := writePNG(filepath.Join(dir, "ic_launcher_foreground.png"), foreground); err != nil {
			return err
		}
		if err := writePNG(filepath.Join(dir, "ic_launcher.png"), resize(icon, launcher)); err != nil {
			return err
		}
		if err := writePNG(filepath.Join(dir, "ic_launcher_round.png"), resize(round, launcher)); err != nil {
			return err
		}

		// AndroidX shows the foreground directly. Keep fallback splash art
		// in both orientations consistent with the launch theme as well.
		portrait := centered(mark, size.short, size.long, layer, background)
		landscape := centered(mark, size.long, size.short, layer, background)
		if err := writePNG(filepath.Join(res, "drawable-port-"+size.density, "splash.png"), portrait); err != nil {
			return err
		}
		if err := writePNG(filepath.Join(res, "drawable-land-"+size.density, "splash.png"), landscape); err != nil {
			return err
		}
		if size.density == "mdpi" {
			if err := writePNG(filepath.Join(res, "drawable", "splash.png"), landscape); err != nil {
				return err
			}
		}
	}
	return nil
}

func main() {
	iconset := flag.String("iconset", "", "also write a macOS .iconset directory here")
	flag.Parse()

	outDir := filepath.Join("build", "appicon")
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		panic(err)
	}

	mark := drawMark()
	icon := drawIcon(mark, 0.22)

	sizes := []int{16, 24, 32, 48, 64, 128, 256}
	var icoImages []*image.NRGBA
	for _, s := range sizes {
		im := resize(icon, s)
		icoImages = append(icoImages, im)
		if s == 256 || s == 128 {
			if err := writePNG(filepath.Join(outDir, fmt.Sprintf("icon-%d.png", s)), im); err != nil {
				panic(err)
			}
		}
	}
	if err := writePNG(filepath.Join(outDir, "icon.png"), resize(icon, 512)); err != nil {
		panic(err)
	}
	if err := writeICO(filepath.Join(outDir, "icon.ico"), icoImages); err != nil {
		panic(err)
	}

	fmt.Printf("wrote %s: icon.ico (%d sizes), icon.png, icon-256.png, icon-128.png\n", outDir, len(sizes))

	if err := writeBrowserAssets(icon); err != nil {
		panic(err)
	}
	if err := writeAndroidAssets(icon, mark); err != nil {
		panic(err)
	}
	fmt.Println("wrote PWA icons, favicon, Android launcher and splash assets")

	if *iconset != "" {
		if err := writeIconset(*iconset, icon); err != nil {
			panic(err)
		}
		fmt.Printf("wrote %s\n", *iconset)
	}
}

// writeIconset lays out the file names iconutil expects. The @2x entries are
// the next size up under a different name, which is what Apple's tooling wants
// — not an upscaled copy of the 1x file. Every one is drawn from the same
// 1024px master, so nothing here is a blur.
func writeIconset(dir string, src *image.NRGBA) error {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	// Apple's icon grid: the tile occupies 824 of the 1024 canvas and the rest
	// is transparent margin — every system icon obeys it, and a tile drawn
	// edge to edge sits in the Dock visibly larger than all of them. The
	// margin belongs only here: Windows and Linux icons are full-bleed by
	// their own conventions, so the master itself stays untouched.
	const tile = 824
	inset := image.NewNRGBA(image.Rect(0, 0, master, master))
	art := resize(src, tile)
	off := (master - tile) / 2
	draw.Draw(inset, image.Rect(off, off, off+tile, off+tile), art, image.Point{}, draw.Src)
	src = inset
	names := map[string]int{
		"icon_16x16.png": 16, "icon_16x16@2x.png": 32,
		"icon_32x32.png": 32, "icon_32x32@2x.png": 64,
		"icon_128x128.png": 128, "icon_128x128@2x.png": 256,
		"icon_256x256.png": 256, "icon_256x256@2x.png": 512,
		"icon_512x512.png": 512, "icon_512x512@2x.png": 1024,
	}
	for name, size := range names {
		if err := writePNG(filepath.Join(dir, name), resize(src, size)); err != nil {
			return err
		}
	}
	return nil
}
