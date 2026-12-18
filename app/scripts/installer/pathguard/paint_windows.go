//go:build windows

package main

import "unsafe"

var (
	drawText      = user.NewProc("DrawTextW")
	selectObject  = gdi.NewProc("SelectObject")
	fillRect      = user.NewProc("FillRect")
	setText       = gdi.NewProc("SetTextColor")
	setBackground = gdi.NewProc("SetBkColor")
	setMode       = gdi.NewProc("SetBkMode")
	createBrush   = gdi.NewProc("CreateSolidBrush")
	deleteObject  = gdi.NewProc("DeleteObject")
	stock         = gdi.NewProc("GetStockObject")
	sysColor      = user.NewProc("GetSysColor")
	stretchDIBits = gdi.NewProc("StretchDIBits")
	saveDC        = gdi.NewProc("SaveDC")
	restoreDC     = gdi.NewProc("RestoreDC")
)

func rgb(n uintptr) uintptr         { return (n&0xff)<<16 | n&0xff00 | (n>>16)&255 }
func pixel(n uintptr) uint32        { return uint32(rgb(n)) }
func systemColor(n uintptr) uintptr { c, _, _ := sysColor.Call(n); return c }

func (w *wizard) refreshTheme() {
	hc := struct {
		Size, Flags uint32
		scheme      uintptr
	}{Size: 16}
	user.NewProc("SystemParametersInfoW").Call(0x42, 16, uintptr(unsafe.Pointer(&hc)), 0)
	w.high = hc.Flags&1 != 0
	w.colors = palette{rgb(0xffffff), rgb(0x20212d), rgb(0x606372), rgb(0xdadbe3), rgb(0x6949c5), rgb(0xbb363d), rgb(0x53af61), rgb(0xffffff), rgb(0x858591), rgb(0xf0ecfc), rgb(0xf9f9fb)}
	if w.high {
		w.colors = palette{systemColor(5), systemColor(8), systemColor(8), systemColor(8), systemColor(13), systemColor(13), systemColor(8), systemColor(14), systemColor(17), systemColor(5), systemColor(5)}
		w.wash = raster{}
	}
	old, oldRead := w.brush, w.readBrush
	w.brush, _, _ = createBrush.Call(w.colors.paper)
	w.readBrush, _, _ = createBrush.Call(w.colors.locked)
	if old != 0 {
		deleteObject.Call(old)
	}
	if oldRead != 0 {
		deleteObject.Call(oldRead)
	}
	// Windows 11 opts into rounded corners; older window managers can
	// ignore the hint. The child controls never depend on DWM.
	corners := uint32(2)
	if attr := dwm.NewProc("DwmSetWindowAttribute"); attr.Find() == nil {
		attr.Call(w.window, 33, uintptr(unsafe.Pointer(&corners)), 4)
	}
}

func (w *wizard) loadIcons() {
	for i, size := range []int{16, 32, 80} {
		old := w.icons[i]
		d := uintptr(w.px(size))
		icon, _, _ := user.NewProc("LoadImageW").Call(w.instance, 2, 1, d, d, 0)
		if icon != 0 {
			w.icons[i] = icon
			if w.window != 0 && i < 2 {
				sendMessage.Call(w.window, 0x80, uintptr(i), icon)
			}
			if old != 0 && i == 2 {
				user.NewProc("DestroyIcon").Call(old)
			}
		}
	}
}

// BITMAPINFOHEADER, 32-bit BI_RGB (no color table). A negative height
// puts the start of the buffer at the top left.
type dibInfo struct {
	size                uint32
	width, height       int32
	planes, bits        uint16
	compression, length uint32
	xPPM, yPPM          int32
	colors, important   uint32
}

func (r raster) draw(dc uintptr, x, y int) bool {
	if len(r.pixels) == 0 || dc == 0 {
		return false
	}
	info := dibInfo{size: 40, width: int32(r.width), height: -int32(r.height), planes: 1, bits: 32}
	width, height := uintptr(r.width), uintptr(r.height)
	n, _, _ := stretchDIBits.Call(dc, uintptr(x), uintptr(y), width, height, 0, 0, width, height, uintptr(unsafe.Pointer(&r.pixels[0])), uintptr(unsafe.Pointer(&info)), 0, 0x00cc0020)
	return int32(n) > 0
}
func (w *wizard) controlColor(dc, h uintptr) uintptr {
	c := w.colors
	setText.Call(dc, c.text)
	setBackground.Call(dc, c.paper)
	setMode.Call(dc, 1)
	for _, item := range w.controls {
		if item.h != h {
			continue
		}
		setText.Call(dc, item.color)
		if item.id == idPath && w.first.Kind != kindInstall {
			setBackground.Call(dc, c.locked)
			return w.readBrush
		}
		if item.id >= idTitle && item.id <= idSubtitle && !w.high {
			// Paint only the background portion under this native STATIC. Windows
			// draws the real, accessible title even if the GPU or this blit fails.
			if w.wash.draw(dc, -w.px(int(item.box.x)), -w.px(int(item.box.y))) {
				brush, _, _ := stock.Call(5) // NULL_BRUSH
				if brush != 0 {
					return brush
				}
			}
		}
		break
	}
	return w.brush
}

func (w *wizard) paint(h, dc uintptr) {
	var box rect
	client.Call(h, uintptr(unsafe.Pointer(&box)))
	fillRect.Call(dc, uintptr(unsafe.Pointer(&box)), w.brush)
	if h == w.window {
		if !w.high {
			w.wash.draw(dc, 0, 0)
		}
		i := w.logo
		d := uintptr(w.px(int(i.r)))
		if d > 0 && w.icons[2] != 0 {
			user.NewProc("DrawIconEx").Call(dc, uintptr(w.px(int(i.x))), uintptr(w.px(int(i.y))), w.icons[2], d, d, 0, 0, 3)
		}
		return
	}
	if h != w.body {
		return
	}
	c := w.colors
	if w.drawInput {
		e := w.input
		x, y := int(e.x), int(e.y)-w.scroll
		path := tile(w.px(int(e.r)), w.px(int(e.b)))
		path.fill(pixel(c.paper))
		line, edge, fill := c.line, 1, c.paper
		if w.first.Kind != kindInstall {
			fill = c.locked
		}
		if focus, _, _ := getFocus.Call(); focus == w.h(idPath) && (w.keyboard || w.pathTouched || w.high) {
			line = c.purple
			edge = 2
		}
		if w.failure != "" {
			line = c.red
			edge = 2
		}
		path.rounded(0, 0, float64(path.width), float64(path.height), float64(w.px(7)), float64(w.px(edge)), pixel(line), pixel(fill))
		path.glyph(w.px(15), w.px(8), w.px(24)).folder(pixel(c.help))
		path.draw(dc, w.px(x), w.px(y))
	}
	if w.uninstall() && w.initial() {
		for _, id := range []int{idRemove, idKeep} {
			row := w.controls[id].box
			size := w.px(24)
			icon := tile(size, size)
			icon.fill(pixel(c.paper))
			pen := icon.glyph(0, 0, size)
			if id == idRemove {
				pen.bin(pixel(c.help))
			} else {
				pen.shield(pixel(c.success), pixel(c.paper))
			}
			icon.draw(dc, w.px(w.layout.Pad), w.px(int(row.y)+3-w.scroll))
		}
	}
	if w.checkOK {
		text := w.controls[idRuntimeInfo].box
		size := w.px(19)
		d := float64(size)
		badge := tile(size, size)
		badge.fill(pixel(c.paper))
		badge.rounded(0, 0, d, d, d/2, 0, pixel(c.success), pixel(c.success))
		badge.glyph(0, 0, size).tick(pixel(c.paper))
		badge.draw(dc, w.px(w.layout.Pad), w.px(int(text.y)-w.scroll+2))
	}
}

// Prepaint is optional: button type, text, tab behavior, checkbox and
// accessibility remain native. Return false on *every* rendering failure
// to let the themed control render itself (CDRF_DODEFAULT).
func (w *wizard) drawButton(d customDraw) bool {
	if d.stage != cdPrePaint || d.dc == 0 || w.high || !w.canStyle(d.header) {
		return false
	}
	id := int(d.header.id)
	c := w.controls[id]
	if c.font == 0 || c.text == "" {
		return false
	}
	var area rect
	// NMCUSTOMDRAW.rc is not guaranteed at CDDS_PREPAINT.
	if ok, _, _ := client.Call(c.h, uintptr(unsafe.Pointer(&area))); ok == 0 {
		return false
	}
	width, height := int(area.r), int(area.b)
	surface := tile(width, height)
	if len(surface.pixels) == 0 {
		return false
	}
	dc := d.dc
	saved, _, _ := saveDC.Call(dc)
	if saved == 0 {
		return false
	}
	defer restoreDC.Call(dc, saved)
	if font, _, _ := selectObject.Call(dc, c.font); font == 0 || font == ^uintptr(0) {
		return false
	}
	if ok, _, _ := setMode.Call(dc, 1); ok == 0 {
		return false
	}
	p := w.colors
	bg, line, fg := p.paper, p.line, c.color
	hot, pressed, disabled := d.state&0x40 != 0, d.state&1 != 0, d.state&4 != 0
	focused, _, _ := getFocus.Call()
	if isEnabled, _, _ := user.NewProc("IsWindowEnabled").Call(c.h); isEnabled == 0 {
		disabled = true
	}
	surface.fill(pixel(p.paper))
	haveText := true
	flags := uintptr(0x25) // DT_CENTER|DT_SINGLELINE|DT_VCENTER
	label := w.buttonLabel(id, w.showKeys)
	textBox := area
	switch id {
	case idMinimize, idClose:
		haveText = false
		// Align the title controls with the same wash as the caption.
		ox, oy := w.px(int(c.box.x)), w.px(int(c.box.y))
		for j := 0; j < height && oy+j < w.wash.height; j++ {
			if ox >= w.wash.width {
				break
			}
			start := (oy+j)*w.wash.width + ox
			count := min(width, w.wash.width-ox)
			copy(surface.pixels[j*width:j*width+count], w.wash.pixels[start:start+count])
		}
		if hot {
			fg = p.purple
			if id == idClose && !disabled {
				fg = p.red
			}
		}
		if pressed {
			surface.fill(pixel(p.line))
			if id == idClose && !disabled {
				surface.fill(pixel(p.red))
				fg = p.action
			}
		}
		if disabled {
			fg = p.disabled
		}
		size := w.px(21)
		pen := surface.glyph((width-size)/2, (height-size)/2, size)
		if id == idClose {
			pen.path(pixel(fg), 1.9, xy{5.5, 5.5}, xy{18.5, 18.5})
			pen.path(pixel(fg), 1.9, xy{18.5, 5.5}, xy{5.5, 18.5})
		} else {
			pen.path(pixel(fg), 1.8, xy{4, 12}, xy{20, 12})
		}
	case idCheck:
		flags = 0x24 // DT_LEFT
		textBox.x = int32(w.px(31))
		status, _, _ := sendMessage.Call(c.h, 0xf0, 0, 0)
		line = p.help
		if hot || pressed {
			line = p.purple
		}
		if status == 1 {
			line, bg = p.purple, p.purple
		}
		if disabled {
			fg, line = p.disabled, p.disabled
			if status == 1 {
				bg = line
			}
		}
		size := w.px(19)
		y := (height - size) / 2
		surface.rounded(0, float64(y), float64(size), float64(size), float64(w.px(4)), float64(w.dpi)/80, pixel(line), pixel(bg))
		if status == 1 {
			surface.glyph(0, y, size).tick(pixel(p.action))
		}
	default:
		if id == idConfirm {
			bg = p.purple
			if pressed {
				bg = rgb(0x5132a2)
			}
			if w.uninstall() && w.initial() {
				bg = p.red
				if pressed {
					bg = rgb(0x93212a)
				}
			}
			line, fg = bg, p.action
			if hot && !pressed {
				line = p.help
			}
		} else if hot || pressed {
			line, fg = p.purple, p.purple
			if pressed {
				bg = p.accent
			}
		}
		if disabled {
			bg, line, fg = p.accent, p.line, p.disabled
		}
		surface.rounded(0, 0, float64(width), float64(height), float64(w.px(8)), float64(w.dpi)/96, pixel(line), pixel(bg))
		if w.drawPrimaryArrow(id, width >= w.px(148), w.showKeys) {
			textBox.r -= int32(w.px(24))
			size := w.px(22)
			pen := surface.glyph(width-w.px(44), (height-size)/2, size)
			pen.path(pixel(fg), 1.6, xy{3, 12}, xy{20, 12})
			pen.path(pixel(fg), 1.6, xy{13, 5}, xy{20, 12}, xy{13, 19})
		}
	}
	if !surface.draw(dc, 0, 0) {
		return false
	}
	if haveText {
		if result, _, _ := setText.Call(dc, fg); uint32(result) == 0xffffffff {
			return false
		}
		if drawn, _, _ := drawText.Call(dc, uintptr(unsafe.Pointer(wide(label))), ^uintptr(0), uintptr(unsafe.Pointer(&textBox)), flags); drawn == 0 {
			return false
		}
	}
	if (d.state&16 != 0 || focused == c.h) && w.keyboard {
		q := int32(w.px(4))
		focus := rect{q, q, area.r - q, area.b - q}
		user.NewProc("DrawFocusRect").Call(dc, uintptr(unsafe.Pointer(&focus)))
	}
	return true
}
