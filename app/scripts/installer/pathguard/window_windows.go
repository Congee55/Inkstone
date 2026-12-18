//go:build windows

package main

import (
	"strings"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	wmEvent   = 0x8001
	wmLost    = 0x8002
	wmKey     = 0x100
	wmAlt     = 0x104
	wsChild   = 0x40000000
	wsVisible = 0x10000000
	// Retain the real system menu and minimize behavior; the two title
	// controls are standard, accessible buttons inside the client area.
	frameStyle = 0x00ca0000 // WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX
	exParent   = 0x10000
)

type point struct{ x, y int32 }
type message struct {
	h       uintptr
	msg     uint32
	w, l    uintptr
	time    uint32
	mouse   point
	private uint32
}
type winClass struct {
	size, style                   uint32
	proc                          uintptr
	clsExtra, wndExtra            int32
	instance, icon, cursor, brush uintptr
	menu, name                    *uint16
	smallIcon                     uintptr
}
type barInfo struct {
	size, mask uint32
	min, max   int32
	page       uint32
	pos, track int32
}
type wizard struct {
	presentation
	session                           *bridge
	next                              chan frame
	window, body, instance            uintptr
	dpi                               int
	icons                             [3]uintptr
	fonts                             map[int]uintptr
	brush, readBrush                  uintptr
	high                              bool
	sending, closing, layingOut, dead bool
	focused                           uintptr
	scroll, maxScroll                 int
	layout                            geometry
	wash                              raster
	showKeys, keyboard, pathTouched   bool
}

var (
	active      *wizard
	defWindow   = user.NewProc("DefWindowProcW")
	sendMessage = user.NewProc("SendMessageW")
	postMessage = user.NewProc("PostMessageW")
	wndText     = user.NewProc("SetWindowTextW")
	setFocus    = user.NewProc("SetFocus")
	getFocus    = user.NewProc("GetFocus")
	show        = user.NewProc("ShowWindow")
	move        = user.NewProc("MoveWindow")
	invalidate  = user.NewProc("InvalidateRect")
	client      = user.NewProc("GetClientRect")
	enable      = user.NewProc("EnableWindow")
	destroy     = user.NewProc("DestroyWindow")
	getSysDPI   = user.NewProc("GetDpiForSystem")
	className   = wide("Inkstone.Installation.Host")
	bodyName    = wide("Inkstone.Installation.View")
)

func (w *wizard) px(v int) int {
	// Coordinates can be negative when the content area is scrolled.
	if v < 0 {
		return -((-v*w.dpi + 48) / 96)
	}
	return (v*w.dpi + 48) / 96
}
func (w *wizard) unit(v int32) int { return (int(v)*96 + w.dpi/2) / w.dpi }
func (w *wizard) controlsInit() {
	for _, c := range w.definitions() {
		parent := w.body
		if frameControl(c.id) {
			parent = w.window
		}
		c.applied = c.text
		h, _, _ := user.NewProc("CreateWindowExW").Call(0, uintptr(unsafe.Pointer(wide(c.cls))), uintptr(unsafe.Pointer(wide(c.text))),
			wsChild|c.flags, 0, 0, 1, 1, parent, uintptr(c.id), w.instance, 0)
		if h == 0 {
			w.dead = true
			return
		}
		c.h = h
	}
	sendMessage.Call(w.h(idPath), 0xc5, 4096, 0)
	if w.first.Kind != kindInstall {
		sendMessage.Call(w.h(idPath), 0xcf, 1, 0)
	}
	if w.first.Step >= 2 {
		enable.Call(w.h(idCheck), 0)
	}
	if w.first.Step == 1 || w.first.Step == 3 {
		sendMessage.Call(w.h(idCheck), 0xf1, 1, 0)
	}
}

func (w *wizard) readPath() string {
	n, _, _ := user.NewProc("GetWindowTextLengthW").Call(w.h(idPath))
	if n > 4096 {
		return ""
	}
	buf := make([]uint16, n+1)
	user.NewProc("GetWindowTextW").Call(w.h(idPath), uintptr(unsafe.Pointer(&buf[0])), n+1)
	return windows.UTF16ToString(buf)
}
func (w *wizard) setPath(s string) {
	wndText.Call(w.h(idPath), uintptr(unsafe.Pointer(wide(s))))
	sendMessage.Call(w.h(idPath), 0xb1, 0, 0)
}
func (w *wizard) focus(id int) { setFocus.Call(w.h(id)); w.reveal(w.h(id)) }
func (w *wizard) reply(code, desk uint32, path string) {
	if w.closing {
		return
	}
	w.closing = true
	if !w.dead {
		w.session.send(code, desk, path)
	}
	destroy.Call(w.window)
}
func (w *wizard) cancel() {
	if w.sending || w.phase == phaseWork {
		return
	}
	w.reply(dismiss, 0, "")
}
func (w *wizard) problem(s string) {
	w.failure = s
	w.reflow()
	if w.first.Kind == kindInstall {
		w.focus(idPath)
	} else {
		w.focus(idCancel)
	}
}
func (w *wizard) click(id int) {
	if id == idMinimize && !w.closing {
		sendMessage.Call(w.window, 0x112, 0xf020, 0) // WM_SYSCOMMAND / SC_MINIMIZE
		return
	}
	if w.closing || w.sending || w.phase == phaseWork {
		return
	}
	if c := w.controls[id]; c == nil || !c.visible {
		return
	}
	switch id {
	case idClose:
		// A system close and the caption button take the same cancellation
		// path. Neither invokes "open Inkstone" on the completion screen.
		sendMessage.Call(w.window, 0x10, 0, 0)
	case idCancel:
		if w.phase == phaseDone && !w.uninstall() && w.state > 0 {
			if w.state = detectRuntime(); w.state > 0 {
				w.reply(launch, 0, "")
				return
			}
			w.reflow()
			return
		}
		w.cancel()
	case idBrowse:
		if w.first.Kind != kindInstall {
			return
		}
		path, err := pickFolder(w.window)
		if err != nil {
			w.problem(err.Error())
			return
		}
		if path != "" {
			if units(path) > 4096 {
				w.problem("目录超出可输入长度，请选择较短路径。")
				return
			}
			w.setPath(path)
			w.failure = ""
			w.reflow()
			w.focus(idPath)
		}
	case idRuntime:
		if err := windows.ShellExecute(windows.Handle(w.window), wide("open"), wide(webURL), nil, nil, 1); err != nil {
			w.failure = "无法打开微软网站。请检查默认浏览器或使用微软官方离线安装包。"
			w.reflow()
		}
	case idRetry:
		w.state = detectRuntime()
		if strings.HasPrefix(w.failure, "无法打开微软网站") {
			w.failure = ""
		}
		w.reflow()
		w.focus(idConfirm)
	case idConfirm:
		if !w.initial() {
			w.reply(dismiss, 0, "")
			return
		}
		path := w.actualPath
		if w.first.Kind == kindInstall {
			path = finalPath(w.readPath())
			if !filePathOK(path, 200) {
				w.problem("请输入本机完整目录，最长 200 个字符；不能使用盘符根目录或保留名称。")
				return
			}
			w.setPath(path)
		}
		var desk uint32
		if w.first.Step < 2 {
			v, _, _ := sendMessage.Call(w.h(idCheck), 0xf0, 0, 0)
			if v == 1 {
				desk = 1
			}
		}
		w.actualPath = path
		w.sending = true
		w.failure = ""
		w.phase = phaseWork
		w.step = 0
		w.scroll = 0
		w.info = "正在检查程序占用、安装位置和文件归属…"
		w.reflow()
		if !w.session.send(apply, desk, path) {
			w.disconnected()
		}
	}
}
func (w *wizard) disconnected() {
	if w.closing {
		return
	}
	w.dead = true
	w.sending = false
	w.phase = phaseError
	w.info = "安装引擎已停止，无法确认结果。请在 Windows 已安装的应用中核对版本后再重试。"
	w.reflow()
	w.focus(idConfirm)
}

func (w *wizard) event() {
	select {
	case state := <-w.next:
		if state.Kind != w.first.Kind || state.Phase == phaseStart || state.Phase > phaseRetry {
			w.disconnected()
			return
		}
		w.phase, w.step, w.sending = state.Phase, state.Step, false
		w.info = windows.UTF16ToString(state.Message[:])
		w.scroll = 0
		if w.phase == phaseRetry {
			w.problem(w.info)
			return
		}
		if !w.uninstall() && w.phase == phaseDone {
			w.state = detectRuntime()
		}
		w.reflow()
		if w.phase == phaseWork {
			if !w.session.send(acknowledged, 0, "") {
				w.disconnected()
			}
		} else {
			w.focus(idConfirm)
		}
	default: // A window message alone never authorizes a change.
	}
}

func (w *wizard) key(msg message) bool {
	if msg.msg != wmKey && msg.msg != wmAlt {
		return false
	}
	h, _, _ := getFocus.Call()
	if msg.msg == wmAlt || msg.w == 9 {
		w.keyboard = true
		if msg.msg == wmAlt && msg.w == 18 {
			w.showKeys = !w.showKeys
		}
		user.NewProc("RedrawWindow").Call(w.window, 0, 0, 0x81)
	}
	if msg.msg == wmAlt {
		for _, id := range []int{idBrowse, idCheck, idRuntime, idRetry, idCancel, idConfirm} {
			c := w.controls[id]
			if c.visible && strings.Contains(c.text, "(&"+string(rune(msg.w))+")") {
				if id == idCheck {
					sendMessage.Call(c.h, 0xf5, 0, 0)
				} else {
					w.click(id)
				}
				return true
			}
		}
		return false
	}
	switch msg.w {
	case 27:
		w.cancel()
		return true
	case 13:
		if msg.l&(1<<30) != 0 {
			return true
		}
		for _, id := range []int{idBrowse, idRuntime, idRetry, idCancel, idConfirm, idMinimize, idClose} {
			if h == w.h(id) {
				w.click(id)
				return true
			}
		}
		if h == w.h(idPath) && executeAtFocus(13, h, w.h(idConfirm), w.h(idCancel), w.uninstall()) {
			w.click(idConfirm)
		}
		return true
	case 'A':
		if h == w.h(idPath) {
			v, _, _ := user.NewProc("GetKeyState").Call(17)
			if v&0x8000 != 0 {
				sendMessage.Call(h, 0xb1, 0, ^uintptr(0))
				return true
			}
		}
	case 33, 34:
		if w.maxScroll > 0 {
			delta := w.layout.View - 12
			if msg.w == 33 {
				delta = -delta
			}
			w.scrollTo(w.scroll + delta)
			return true
		}
	}
	return false
}

func wndProc(h, msg, a, b uintptr) uintptr {
	w := active
	if w != nil {
		switch msg {
		case 0x83: // WM_NCCALCSIZE: extend the client over the original caption.
			if h == w.window || w.window == 0 {
				return 0
			}
		case 0x84: // WM_NCHITTEST. Return HTCAPTION only for unused header.
			if h == w.window && w.body != 0 {
				p := point{int32(int16(b)), int32(int16(b >> 16))}
				if ok, _, _ := user.NewProc("ScreenToClient").Call(h, uintptr(unsafe.Pointer(&p))); ok != 0 {
					if w.captionAt(w.unit(p.x), w.unit(p.y), w.layout.Header) {
						return 2
					}
					return 1
				}
			}
		case 0x85: // WM_NCPAINT: no legacy caption or disabled maximize button.
			if h == w.window {
				return 0
			}
		case 0x86: // WM_NCACTIVATE: don't repaint the old caption on activation.
			if h == w.window {
				r, _, _ := defWindow.Call(h, msg, a, ^uintptr(0))
				return r
			}
		case 0x10: // WM_CLOSE
			if h == w.window {
				w.cancel()
				return 0
			}
		case 2:
			if h == w.window {
				user.NewProc("PostQuitMessage").Call(0)
				return 0
			}
		case 5:
			if h == w.window && a != 1 && w.h(idConfirm) != 0 {
				w.reflow()
				return 0
			}
		case 0x2e0:
			if h == w.window && w.h(idConfirm) != 0 {
				w.resize(int(a&0xffff), native[rect](b))
				return 0
			}
		case 0x1a, 0x31a:
			if h == w.window && w.h(idConfirm) != 0 {
				w.refreshTheme()
				w.reflow()
				return 0
			}
		case wmEvent:
			if h == w.window {
				w.event()
				return 0
			}
		case wmLost:
			if h == w.window {
				w.disconnected()
				return 0
			}
		case 0x111:
			id := int(a & 0xffff)
			if b != 0 && b == w.h(id) {
				if a>>16 == 0 {
					w.click(id)
					return 0
				}
				if id == idPath && (a>>16 == 0x100 || a>>16 == 0x200) {
					invalidate.Call(w.body, 0, 1)
				}
			}
		case 0x114, 0x115:
			if h == w.body && msg == 0x115 {
				w.vscroll(a)
				return 0
			}
		case 0x20a:
			w.scrollTo(w.scroll - int(int16(a>>16))*72/120)
			return 0
		case 0x133, 0x135, 0x138:
			if w.brush != 0 {
				return w.controlColor(a, b)
			}
		case 0x4e: // WM_NOTIFY. Return CDRF_DODEFAULT unless painting succeeded.
			if b != 0 && !w.high {
				notice := native[notifyHeader](b)
				if w.canStyle(notice) && w.drawButton(native[customDraw](b)) {
					return 4
				}
			}
			return 0
		case 0x14: // WM_ERASEBKGND, handled atomically with WM_PAINT.
			if w.brush != 0 && (h == w.window || h == w.body) {
				return 1
			}
		case 0xf:
			if w.brush != 0 && (h == w.window || h == w.body) {
				var p paintInfo
				dc, _, _ := user.NewProc("BeginPaint").Call(h, uintptr(unsafe.Pointer(&p)))
				if dc != 0 {
					w.paint(h, dc)
				}
				user.NewProc("EndPaint").Call(h, uintptr(unsafe.Pointer(&p)))
				return 0
			}
		case 0x318: // WM_PRINTCLIENT (e.g. screen magnification)
			if w.brush != 0 && a != 0 && (h == w.window || h == w.body) {
				w.paint(h, a)
				return 0
			}
		}
	}
	r, _, _ := defWindow.Call(h, msg, a, b)
	return r
}

func showWizard(b *bridge, f frame) int {
	w := &wizard{session: b, next: make(chan frame, 1), dpi: 96, presentation: presentation{
		first: f, actualPath: windows.UTF16ToString(f.Path[:]), version: windows.UTF16ToString(f.Version[:]),
		previous: windows.UTF16ToString(f.Previous[:]),
	}}
	w.presentation.lines = w.measureLines
	active = w
	if getSysDPI.Find() == nil {
		d, _, _ := getSysDPI.Call()
		if d > 0 {
			w.dpi = int(d)
		}
	}
	if !w.uninstall() {
		w.state = detectRuntime()
	}
	if err := windows.CoInitializeEx(0, 2); err == nil {
		defer windows.CoUninitialize()
	}
	ic := [2]uint32{8, 0x20 | 0x4000}
	common.NewProc("InitCommonControlsEx").Call(uintptr(unsafe.Pointer(&ic)))
	w.instance, _, _ = kernel.NewProc("GetModuleHandleW").Call(0)
	cursor, _, _ := user.NewProc("LoadCursorW").Call(0, 32512)
	w.loadIcons()
	proc := windows.NewCallback(wndProc)
	for _, name := range []*uint16{className, bodyName} {
		cls := winClass{style: 3, proc: proc, instance: w.instance, icon: w.icons[1], smallIcon: w.icons[0], cursor: cursor, name: name}
		cls.size = uint32(unsafe.Sizeof(cls))
		if a, _, _ := user.NewProc("RegisterClassExW").Call(uintptr(unsafe.Pointer(&cls))); a == 0 {
			return pathIO
		}
	}
	title := "砚记 · 安装"
	if w.uninstall() {
		title = "砚记 · 卸载"
	}
	w.window, _, _ = user.NewProc("CreateWindowExW").Call(exParent, uintptr(unsafe.Pointer(className)), uintptr(unsafe.Pointer(wide(title))),
		frameStyle|0x02000000, 0, 0, 1, 1, 0, 0, w.instance, 0)
	if w.window == 0 {
		return pathIO
	}
	w.body, _, _ = user.NewProc("CreateWindowExW").Call(exParent, uintptr(unsafe.Pointer(bodyName)), 0, wsChild|wsVisible|0x02000000|0x00200000, 0, 0, 1, 1, w.window, 0, w.instance, 0)
	if w.body == 0 {
		return pathIO
	}
	w.controlsInit()
	if w.dead {
		return pathIO
	}
	w.refreshTheme()
	w.resize(w.dpi, rect{})
	show.Call(w.window, 5)
	user.NewProc("UpdateWindow").Call(w.window)
	user.NewProc("SetForegroundWindow").Call(w.window)
	// Cancel is the safe first action. Do not select or visually focus a
	// read-only location. The installation field remains the first Tab stop.
	if f.Kind == kindInstall {
		w.focus(idPath)
	} else {
		w.focus(idCancel)
	}
	go func() {
		for {
			item, ok := b.receive(windows.INFINITE)
			if !ok {
				postMessage.Call(w.window, wmLost, 0, 0)
				return
			}
			w.next <- item
			postMessage.Call(w.window, wmEvent, 0, 0)
		}
	}()
	get := user.NewProc("GetMessageW")
	dialog := user.NewProc("IsDialogMessageW")
	translate := user.NewProc("TranslateMessage")
	dispatch := user.NewProc("DispatchMessageW")
	var m message
	for {
		r, _, _ := get.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
		if int32(r) < 0 {
			return pathIO
		}
		if r == 0 {
			break
		}
		if m.h == w.h(idPath) && (m.msg == 0x201 || m.msg == wmKey) && !w.pathTouched {
			w.pathTouched = true
			invalidate.Call(w.body, 0, 0)
		}
		if m.msg == 0x201 && (w.showKeys || w.keyboard) {
			w.keyboard = false
			w.showKeys = false
			user.NewProc("RedrawWindow").Call(w.window, 0, 0, 0x81)
		}
		if !w.key(m) {
			used, _, _ := dialog.Call(w.window, uintptr(unsafe.Pointer(&m)))
			if used == 0 {
				translate.Call(uintptr(unsafe.Pointer(&m)))
				dispatch.Call(uintptr(unsafe.Pointer(&m)))
			}
		}
		if h, _, _ := getFocus.Call(); h != w.focused {
			w.focused = h
			w.reveal(h)
		}
	}
	return 0
}
