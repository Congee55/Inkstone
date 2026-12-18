//go:build windows

package main

import (
	"unsafe"
)

func (w *wizard) resize(dpi int, suggested rect) {
	if dpi < 72 || dpi > 960 {
		dpi = 96
	}
	w.dpi = dpi
	w.wash = raster{}
	var work rect
	user.NewProc("SystemParametersInfoW").Call(48, 0, uintptr(unsafe.Pointer(&work)), 0)
	if suggested.r > suggested.x {
		mon, _, _ := user.NewProc("MonitorFromRect").Call(uintptr(unsafe.Pointer(&suggested)), 2)
		info := struct {
			size         uint32
			bounds, work rect
			flags        uint32
		}{size: 40}
		if ok, _, _ := user.NewProc("GetMonitorInfoW").Call(mon, uintptr(unsafe.Pointer(&info))); ok != 0 {
			work = info.work
		}
	}
	if work.r <= work.x || work.b <= work.y {
		work = rect{0, 0, 1024, 768}
	}
	width := min(w.px(700), int(work.r-work.x))
	height := min(w.px(560), int(work.b-work.y))
	x, y := int(work.x)+(int(work.r-work.x)-width)/2, int(work.y)+(int(work.b-work.y)-height)/2
	if suggested.r > suggested.x {
		x = min(max(int(work.x), int(suggested.x)), int(work.r)-width)
		y = min(max(int(work.y), int(suggested.y)), int(work.b)-height)
	}
	old := w.fonts
	w.fonts = map[int]uintptr{}
	if suggested.r > suggested.x {
		w.loadIcons()
	}
	move.Call(w.window, uintptr(x), uintptr(y), uintptr(width), uintptr(height), 1)
	w.reflow()
	for _, v := range old {
		gdi.NewProc("DeleteObject").Call(v)
	}
}

func (w *wizard) font(size int) uintptr {
	if h := w.fonts[size]; h != 0 {
		return h
	}
	weight, px := 400, size
	if size < 0 {
		weight = 700
		px = -size
	}
	h, _, _ := gdi.NewProc("CreateFontW").Call(uintptr(-w.px(px)), 0, 0, 0, uintptr(weight), 0, 0, 0, 1, 0, 0, 5, 0, uintptr(unsafe.Pointer(wide("Microsoft YaHei UI"))))
	w.fonts[size] = h
	return h
}
func (w *wizard) measureLines(text string, width, size int) int {
	dc, _, _ := user.NewProc("GetDC").Call(w.body)
	old, _, _ := selectObject.Call(dc, w.font(size))
	b := rect{r: int32(w.px(max(width, 1)))}
	drawText.Call(dc, uintptr(unsafe.Pointer(wide(text))), ^uintptr(0), uintptr(unsafe.Pointer(&b)), 0x400|0x10|0x800|0x2000)
	selectObject.Call(dc, old)
	user.NewProc("ReleaseDC").Call(w.body, dc)
	// Reserve a few extra physical pixels so a native STATIC never clips
	// the final row at fractional scaling. Do not truncate error messages.
	return max(23, w.unit(b.b)+6)
}
func (w *wizard) reflow() {
	if w.layingOut || w.closing || w.h(idConfirm) == 0 {
		return
	}
	w.layingOut = true
	defer func() { w.layingOut = false }()
	var bounds rect
	client.Call(w.window, uintptr(unsafe.Pointer(&bounds)))
	if bounds.r <= 0 || bounds.b <= 0 {
		return
	}
	g := measure(w.unit(bounds.r), w.unit(bounds.b), w.uninstall(), w.first.Kind != kindInstall)
	move.Call(w.body, 0, uintptr(w.px(g.Header)), uintptr(bounds.r), uintptr(w.px(g.View)), 1)
	height := w.flow(g)
	if height > g.View {
		g.Main -= 20
		g.Input -= 20
		height = w.flow(g)
	}
	w.layout = g
	if !w.high && (w.wash.width != int(bounds.r) || w.wash.height != w.px(g.Header)) {
		w.wash = headerArt(int(bounds.r), w.px(g.Header), g.Width >= 552)
	}
	w.maxScroll = max(0, height-g.View)
	w.scroll = min(w.scroll, w.maxScroll)
	w.moveControls()
	allowed := uintptr(1)
	if w.phase == phaseWork {
		allowed = 0
	}
	enable.Call(w.h(idConfirm), allowed)
	enable.Call(w.h(idClose), allowed)
	if w.phase == phaseWork {
		bar := w.h(idProgress)
		if w.step == 0 {
			user.NewProc("SetWindowLongPtrW").Call(bar, ^uintptr(15), wsChild|wsVisible|8)
			sendMessage.Call(bar, 0x40a, 1, 0) // native PBM_SETMARQUEE, not timed percentages
		} else {
			sendMessage.Call(bar, 0x40a, 0, 0)
			user.NewProc("SetWindowLongPtrW").Call(bar, ^uintptr(15), wsChild|wsVisible)
			count := 8
			if w.uninstall() {
				count = 6
			}
			sendMessage.Call(bar, 0x406, 0, uintptr(count))
			sendMessage.Call(bar, 0x402, uintptr(w.step), 0)
		}
	}
	user.NewProc("RedrawWindow").Call(w.window, 0, 0, 0x185)
}
func (w *wizard) moveControls() {
	info := barInfo{size: 28, mask: 7, max: int32(w.maxScroll + w.layout.View - 1), page: uint32(w.layout.View), pos: int32(w.scroll)}
	user.NewProc("SetScrollInfo").Call(w.body, 1, uintptr(unsafe.Pointer(&info)), 1)
	for _, c := range w.controls {
		if !c.visible {
			show.Call(c.h, 0)
			continue
		}
		y := int(c.box.y)
		if !frameControl(c.id) {
			y -= w.scroll
		}
		if c.id != idPath && c.applied != c.text {
			c.applied = c.text
			wndText.Call(c.h, uintptr(unsafe.Pointer(wide(c.text))))
		}
		c.font = w.font(c.size)
		sendMessage.Call(c.h, 0x30, c.font, 0)
		move.Call(c.h, uintptr(w.px(int(c.box.x))), uintptr(w.px(y)), uintptr(w.px(int(c.box.r))), uintptr(w.px(int(c.box.b))), 1)
		show.Call(c.h, 5)
	}
	invalidate.Call(w.body, 0, 0)
}
func (w *wizard) scrollTo(y int) {
	if w.layingOut || w.closing || w.body == 0 {
		return
	}
	y = max(0, min(y, w.maxScroll))
	if y == w.scroll {
		return
	}
	w.scroll = y
	w.moveControls()
}
func (w *wizard) reveal(h uintptr) {
	if w.maxScroll == 0 || w.closing {
		return
	}
	for id, c := range w.controls {
		if c.h != h || !c.visible || frameControl(id) {
			continue
		}
		y, end := int(c.box.y)-12, int(c.box.y+c.box.b)+12
		if y < w.scroll {
			w.scrollTo(y)
		} else if end > w.scroll+w.layout.View {
			w.scrollTo(end - w.layout.View)
		}
		return
	}
}
func (w *wizard) vscroll(a uintptr) {
	switch a & 65535 {
	case 0:
		w.scrollTo(w.scroll - 20)
	case 1:
		w.scrollTo(w.scroll + 20)
	case 2:
		w.scrollTo(w.scroll - w.layout.View + 10)
	case 3:
		w.scrollTo(w.scroll + w.layout.View - 10)
	case 4, 5:
		w.scrollTo(int(a >> 16 & 65535))
	case 6:
		w.scrollTo(0)
	case 7:
		w.scrollTo(w.maxScroll)
	}
}
