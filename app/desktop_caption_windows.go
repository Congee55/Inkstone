//go:build windows

package main

import (
	"fmt"
	"unsafe"

	webview "github.com/jchv/go-webview2"

	"golang.org/x/sys/windows"
)

const (
	desktopDWMImmersive = 20
	desktopDWMCaption   = 35 // Windows 11 build 22000+
	desktopDWMText      = 36
	desktopDWMDefault   = 0xffffffff
)

var desktopDWMSet = windows.NewLazySystemDLL("dwmapi.dll").NewProc("DwmSetWindowAttribute")
var captionCopyRect = windows.NewLazySystemDLL("ntdll.dll").NewProc("RtlMoveMemory")

type desktopCaption struct {
	initialized, updating bool
	requested, integrated bool
	dark                  bool
	background, text      uint32
}

func (c *desktopCaption) set(hwnd uintptr, dark bool, background, text uint32) {
	c.initialized, c.dark, c.background, c.text = true, dark, background, text
	c.refresh(hwnd)
}

type desktopContrast struct {
	size, flags uint32
	scheme      *uint16
}

func desktopHighContrast() bool {
	s := desktopContrast{size: uint32(unsafe.Sizeof(desktopContrast{}))}
	ok, _, _ := desktopUser.NewProc("SystemParametersInfoW").Call(0x42, uintptr(s.size), uintptr(unsafe.Pointer(&s)), 0) // SPI_GETHIGHCONTRAST
	return ok != 0 && s.flags&1 != 0                                                                                     // HCF_HIGHCONTRASTON
}

func desktopDWMAttribute(hwnd, attribute uintptr, value uint32) bool {
	result, _, _ := desktopDWMSet.Call(hwnd, attribute, uintptr(unsafe.Pointer(&value)), unsafe.Sizeof(value))
	return int32(result) >= 0 // HRESULT
}

func (c *desktopCaption) refresh(hwnd uintptr) {
	if hwnd == 0 || !c.initialized || c.updating || desktopDWMSet.Find() != nil {
		return
	}
	c.updating = true
	defer func() { c.updating = false }()

	background, text, dark := c.background, c.text, uint32(0)
	if desktopHighContrast() {
		// Do not replace the user's high-contrast system colors.
		background, text = desktopDWMDefault, desktopDWMDefault
	} else if c.dark {
		dark = 1
	}
	// Attribute 20 is supported on Windows 11; older Windows may accept 20
	// or its early compatible index 19. If neither works, keep the Windows
	// caption colors unchanged. Window operations still use Win32.
	if !desktopDWMAttribute(hwnd, desktopDWMImmersive, dark) {
		desktopDWMAttribute(hwnd, 19, dark)
	}
	// Explicit colors keep app light/dark in sync on Windows 11 even when
	// the app and the OS use different modes. Roll back a partial applied
	// pair so foreground and background always remain legible.
	if desktopDWMAttribute(hwnd, desktopDWMCaption, background) &&
		!desktopDWMAttribute(hwnd, desktopDWMText, text) {
		desktopDWMAttribute(hwnd, desktopDWMCaption, desktopDWMDefault)
	}
	desktopUser.NewProc("RedrawWindow").Call(hwnd, 0, 0, 0x441) // RDW_INVALIDATE | RDW_NOCHILDREN | RDW_FRAME
}

type captionRect struct{ Left, Top, Right, Bottom int32 }
type captionMonitor struct {
	Size          uint32
	Monitor, Work captionRect
	Flags         uint32
}

func (d *desktopWindow) captionMaximized() bool {
	r, _, _ := desktopUser.NewProc("IsZoomed").Call(d.window)
	return r != 0
}

func (d *desktopWindow) captionSignal() {
	if d.app == nil {
		return
	}
	d.app.Eval(fmt.Sprintf("dispatchEvent(new CustomEvent('ink-window-frame',{detail:{integrated:%t,maximized:%t}}))", d.caption.integrated, d.captionMaximized()))
}

func (d *desktopWindow) applyCaptionFrame() {
	c := &d.caption
	enabled := c.requested && !desktopHighContrast()
	if enabled != c.integrated {
		c.integrated = enabled
		// Retain WS_CAPTION/WS_THICKFRAME/SYSMENU for keyboard/system menu,
		// snapping and resizing. Only replace the extra non-client caption row.
		ok, _, _ := desktopUser.NewProc("SetWindowPos").Call(d.window, 0, 0, 0, 0, 0, 0x237) // NOSENDCHANGING | FRAMECHANGED | NOACTIVATE | NOZORDER | NOMOVE | NOSIZE
		if ok == 0 && enabled {
			c.integrated = false // Keep native close/min/max on frame setup failure.
		}
	}
	d.captionSignal()
}

func captionBorder(hwnd uintptr) (x, y int32) {
	metrics := desktopUser.NewProc("GetSystemMetrics")
	dpiProc := desktopUser.NewProc("GetDpiForWindow")
	byDPI := desktopUser.NewProc("GetSystemMetricsForDpi")
	var dpi uintptr
	if dpiProc.Find() == nil && byDPI.Find() == nil {
		dpi, _, _ = dpiProc.Call(hwnd)
	}
	get := func(n uintptr) int32 {
		if dpi != 0 {
			v, _, _ := byDPI.Call(n, dpi)
			return int32(v)
		}
		v, _, _ := metrics.Call(n)
		return int32(v)
	}
	padding := get(92) // SM_CXPADDEDBORDER
	return max(1, get(32)+padding), max(1, get(33)+padding)
}

func (d *desktopWindow) captionFrameMessage(msg, w, l uintptr) (uintptr, bool) {
	c := &d.caption
	switch msg {
	case 0x0083: // WM_NCCALCSIZE, RECT first in both argument layouts
		if !c.integrated || l == 0 {
			break
		}
		// The message owns this RECT; copy synchronously and never retain the
		// raw LPARAM as a Go pointer (wParam may mean NCCALCSIZE_PARAMS,
		// whose first member is the same RECT).
		var r captionRect
		captionCopyRect.Call(uintptr(unsafe.Pointer(&r)), l, unsafe.Sizeof(r))
		defer func() { captionCopyRect.Call(l, uintptr(unsafe.Pointer(&r)), unsafe.Sizeof(r)) }()
		if d.captionMaximized() {
			// During a monitor change the HWND may still describe the old screen.
			proposed := r
			h, _, _ := desktopUser.NewProc("MonitorFromRect").Call(uintptr(unsafe.Pointer(&proposed)), 2)
			mi := captionMonitor{Size: uint32(unsafe.Sizeof(captionMonitor{}))}
			if h != 0 {
				ok, _, _ := desktopUser.NewProc("GetMonitorInfoW").Call(h, uintptr(unsafe.Pointer(&mi)))
				if ok != 0 && max(r.Left, mi.Work.Left) < min(r.Right, mi.Work.Right) && max(r.Top, mi.Work.Top) < min(r.Bottom, mi.Work.Bottom) {
					r.Left = max(r.Left, mi.Work.Left)
					r.Top = max(r.Top, mi.Work.Top)
					r.Right = min(r.Right, mi.Work.Right)
					r.Bottom = min(r.Bottom, mi.Work.Bottom)
					return 0, true
				}
			}
		}
		// Keep the native frame hit area outside the WebView (all four edges).
		x, y := captionBorder(d.window)
		r.Left += x
		r.Top += y
		r.Right -= x
		r.Bottom -= y
		return 0, true
	case 0x0084: // WM_NCHITTEST, lParam is signed screen coordinates
		if !c.integrated {
			break
		}
		if d.captionMaximized() {
			return 1, true
		}
		var r captionRect
		ok, _, _ := desktopUser.NewProc("GetWindowRect").Call(d.window, uintptr(unsafe.Pointer(&r)))
		if ok == 0 {
			break
		}
		x, y := int32(int16(l)), int32(int16(l>>16))
		bx, by := captionBorder(d.window)
		if zone := captionHit(x, y, r.Left, r.Top, r.Right, r.Bottom, bx, by); zone != 0 {
			return zone, true
		}
		// Force client for app content instead of allowing a stale system caption
		// hotspot to intercept the actual note tabs or app window buttons.
		return 1, true
	case 0x0005: // WM_SIZE: go-webview2 forwards even a minimized client to PutBounds.
		if w == 1 || l&0xffff == 0 || (l>>16)&0xffff == 0 {
			return 0, true
		}
		if !d.refreshingView {
			d.queueViewRefresh()
		}

		if c.requested && d.app != nil {
			d.app.Dispatch(d.captionSignal)
		}
	case 0x0113:
		if w == desktopViewTimer {
			desktopUser.NewProc("KillTimer").Call(d.window, desktopViewTimer)
			d.refreshView()
			return 0, true
		}
	case 0x02e0: // WM_DPICHANGED, if the process is per-monitor aware.
		if l != 0 {
			var r captionRect
			captionCopyRect.Call(uintptr(unsafe.Pointer(&r)), l, unsafe.Sizeof(r))
			if r.Right > r.Left && r.Bottom > r.Top {
				desktopUser.NewProc("SetWindowPos").Call(d.window, 0, uintptr(r.Left), uintptr(r.Top), uintptr(r.Right-r.Left), uintptr(r.Bottom-r.Top), 0x14)
			}
		}
		d.queueViewRefresh()
	case 0x0232, 0x007e, 0x0018: // exit move/size, display change, show
		d.queueViewRefresh()
	case 0x0006: // taskbar activation, including restore at the same size
		if w&0xffff != 0 {
			d.queueViewRefresh()
		}
	case 0x001a, 0x031a: // High contrast can be toggled during this session.
		if c.requested && !c.updating && d.app != nil {
			d.app.Dispatch(d.applyCaptionFrame)
		}
	}
	return 0, false
}

func (d *desktopWindow) bindCaption(app webview.WebView) error {
	if err := app.Bind("inkWindowFrameReady", func() {
		app.Dispatch(func() { d.caption.requested = true; d.applyCaptionFrame() })
	}); err != nil {
		return err
	}
	return app.Bind("inkWindowFrameAction", func(action string) {
		app.Dispatch(func() {
			if !d.caption.integrated || d.allowClose || d.exit.pending || d.prompt.gate.pending || d.hidden {
				return
			}
			switch action {
			case "minimize":
				desktopPost.Call(d.window, 0x0112, 0xf020, 0) // WM_SYSCOMMAND, SC_MINIMIZE
			case "maximize":
				command := uintptr(0xf030) // SC_MAXIMIZE
				if d.captionMaximized() {
					command = 0xf120
				} // SC_RESTORE
				desktopPost.Call(d.window, 0x0112, command, 0)
			case "close":
				desktopPost.Call(d.window, desktopWMClose, 0, 0) // Same save barrier / tray handling.
			case "drag":
				// Do not begin a move if the renderer's IPC arrived after button-up.
				key, _, _ := desktopUser.NewProc("GetAsyncKeyState").Call(1)
				if key&0x8000 == 0 {
					return
				}
				var p desktopPoint
				if ok, _, _ := desktopUser.NewProc("GetCursorPos").Call(uintptr(unsafe.Pointer(&p))); ok == 0 {
					return
				}
				desktopUser.NewProc("ReleaseCapture").Call()
				packed := uintptr(uint32(uint16(p.X)) | uint32(uint16(p.Y))<<16)
				desktopPost.Call(d.window, 0x00a1, 2, packed) // WM_NCLBUTTONDOWN, HTCAPTION
			}
		})
	})
}

// Coalesce monitor, activation and restore notifications on the owner thread.
// The pinned go-webview2 wndproc maps WM_MOVE to NotifyParentWindowPositionChanged
// and WM_SIZE to GetClientRect + PutBounds. Never resize or show the host here.
func (d *desktopWindow) queueViewRefresh() {
	if d.window != 0 && d.app != nil && !d.hidden && !d.allowClose && !d.refreshingView {
		desktopUser.NewProc("SetTimer").Call(d.window, desktopViewTimer, 65, 0)
	}
}
func (d *desktopWindow) refreshView() {
	if d.hidden || d.allowClose || d.window == 0 || d.refreshingView {
		return
	}
	iconic, _, _ := desktopUser.NewProc("IsIconic").Call(d.window)
	visible, _, _ := desktopUser.NewProc("IsWindowVisible").Call(d.window)
	var r captionRect
	ok, _, _ := desktopUser.NewProc("GetClientRect").Call(d.window, uintptr(unsafe.Pointer(&r)))
	if iconic != 0 || visible == 0 || ok == 0 || r.Right <= 0 || r.Bottom <= 0 {
		return
	}
	d.refreshingView = true
	defer func() { d.refreshingView = false }()
	send := desktopUser.NewProc("SendMessageW")
	send.Call(d.window, 3, 0, 0)
	var state uintptr
	if d.captionMaximized() {
		state = 2
	}
	send.Call(d.window, 5, state, uintptr(r.Right)&0xffff|uintptr(r.Bottom)<<16)
	desktopUser.NewProc("RedrawWindow").Call(d.window, 0, 0, 0x0181) // INVALIDATE | ALLCHILDREN | UPDATENOW
}
