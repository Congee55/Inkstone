package main

import "strings"

// Win32 x64 layouts: NMHDR is a *nested, padded* 24-byte struct.
// Only decode NMCUSTOMDRAW after checking the common NMHDR prefix.
// https://learn.microsoft.com/windows/win32/api/commctrl/ns-commctrl-nmcustomdraw
type notifyHeader struct {
	control, id uintptr
	code        uint32
}
type customDraw struct {
	header notifyHeader
	stage  uint32
	dc     uintptr
	bounds rect
	item   uintptr
	state  uint32
	data   uintptr
}
type paintInfo struct {
	dc              uintptr
	erase           int32
	bounds          rect
	restore, update int32
	reserved        [32]byte
}

const (
	nmCustomDraw = ^uint32(11) // NM_CUSTOMDRAW = -12
	cdPrePaint   = 1
)

func (w *presentation) canStyle(n notifyHeader) bool {
	c := w.controls[int(n.id)]
	return n.code == nmCustomDraw && n.control != 0 && c != nil && c.h == n.control && c.visible && c.cls == "BUTTON"
}
func (w *presentation) captionAt(x, y, height int) bool {
	if y < 0 || y >= height || x < 0 {
		return false
	}
	for _, id := range []int{idMinimize, idClose} {
		c := w.controls[id]
		if c != nil && c.visible && x >= int(c.box.x) && y < int(c.box.b) {
			return false
		}
	}
	return true
}
func (w *presentation) buttonLabel(id int, accelerators bool) string {
	label := w.controls[id].text
	if !accelerators {
		if p := strings.Index(label, "(&"); p >= 0 && len(label) >= p+4 && label[p+3] == ')' {
			label = label[:p] + label[p+4:]
		}
	}
	return label
}
