//go:build windows

package main

import (
	"fmt"
	"os"
	"time"
	"unsafe"

	webview "github.com/jchv/go-webview2"
	"golang.org/x/sys/windows"
)

const (
	desktopHostClass   = "Inkstone.Field.Tray.7034bd9e"
	desktopWake        = 0x8000 + 41
	desktopNotify      = 0x8000 + 42
	desktopExitTimer   = 0x1964
	desktopIconTimer   = 0x1965
	desktopPromptTimer = 0x1966
	desktopViewTimer   = 0x1967
	desktopWMClose     = 0x0010
)

var (
	desktopUser       = windows.NewLazySystemDLL("user32.dll")
	desktopPost       = desktopUser.NewProc("PostMessageW")
	desktopSetProc    = desktopUser.NewProc("SetWindowLongPtrW")
	desktopCallProc   = desktopUser.NewProc("CallWindowProcW")
	desktopShow       = desktopUser.NewProc("ShowWindow")
	desktopForeground = desktopUser.NewProc("SetForegroundWindow")
	desktopNotifyIcon = windows.NewLazySystemDLL("shell32.dll").NewProc("Shell_NotifyIconW")
)

func desktopWide(s string) *uint16 {
	p, _ := windows.UTF16PtrFromString(s)
	return p
}

// A hidden *top-level* window also receives TaskbarCreated after Explorer
// restarts. A message-only window would miss those broadcasts. A second
// process can only request that the existing editor be brought forward.
func wakeDesktopInstance() bool {
	find := desktopUser.NewProc("FindWindowW")
	// Do not rely on GetWindowText across processes for an uncaptioned HWND.
	class := desktopWide(desktopHostClass)
	for i := 0; i < 10; i++ {
		host, _, _ := find.Call(uintptr(unsafe.Pointer(class)), 0)
		if host != 0 {
			var pid uint32
			desktopUser.NewProc("GetWindowThreadProcessId").Call(host, uintptr(unsafe.Pointer(&pid)))
			if pid != 0 {
				desktopUser.NewProc("AllowSetForegroundWindow").Call(uintptr(pid))
			}
			ok, _, _ := desktopPost.Call(host, desktopWake, 0, 0)
			return ok != 0
		}
		time.Sleep(50 * time.Millisecond)
	}
	return false
}

type desktopPoint struct{ X, Y int32 }
type desktopClass struct {
	Style                   uint32
	Proc                    uintptr
	ClassExtra, WindowExtra int32
	Instance                windows.Handle
	Icon, Cursor, Brush     uintptr
	Menu, Name              *uint16
}
type desktopMsg struct {
	Hwnd           uintptr
	Message        uint32
	WParam, LParam uintptr
	Time           uint32
	Point          desktopPoint
	Private        uint32
}

// NOTIFYICONDATAW, Windows Vista and later.
type desktopIcon struct {
	Size               uint32
	Window             uintptr
	ID, Flags, Message uint32
	Icon               uintptr
	Tip                [128]uint16
	State, StateMask   uint32
	Info               [256]uint16
	Version            uint32
	Title              [64]uint16
	InfoFlags          uint32
	GUID               windows.GUID
	BalloonIcon        uintptr
}

// Use only on windows owned by our locked UI thread. Pass all unhandled
// messages (including WM_DESTROY) to the previous window procedure.
func desktopSubclass(hwnd uintptr, handle func(uintptr, uintptr, uintptr) bool) bool {
	return desktopSubclassResult(hwnd, func(msg, w, l uintptr) (uintptr, bool) { return 0, handle(msg, w, l) })
}

func desktopSubclassResult(hwnd uintptr, handle func(uintptr, uintptr, uintptr) (uintptr, bool)) bool {
	var previous uintptr
	const procIndex = ^uintptr(3) // GWLP_WNDPROC
	callback := windows.NewCallback(func(window, msg, w, l uintptr) uintptr {
		if msg == 0x0082 { // WM_NCDESTROY
			desktopSetProc.Call(window, procIndex, previous)
		}
		if result, handled := handle(msg, w, l); handled {
			return result
		}
		result, _, _ := desktopCallProc.Call(previous, window, msg, w, l)
		return result
	})
	previous, _, _ = desktopSetProc.Call(hwnd, procIndex, callback)
	return previous != 0
}

type desktopWindow struct {
	minimized33 bool // UI-thread state; WebView2 visibilitychange alone is not a reliable WM_SIZE signal.

	settings                           *desktopSettings
	releases                           *releaseService
	handoff                            releaseHandoff
	instance                           windows.Handle
	owner, window, taskbarCreated      uintptr
	app                                webview.WebView
	icon                               desktopIcon
	hasIcon, version4                  bool
	retries                            int
	startEditor, leaveTray, allowClose bool
	hidden                             bool
	refreshingView                     bool
	exit                               desktopExitGate
	exitUntil, promptUntil             time.Time
	prompt                             desktopClosePrompt
	caption                            desktopCaption
}

func newDesktopWindow(root string) *desktopWindow {
	exe, _ := os.Executable()
	if checkLocalVaultVolume(exe) != nil {
		exe = "" // Never register an executable on a mapped network drive.
	}
	d := &desktopWindow{settings: openDesktopSettings(root, exe, desktopWindowsLogin{})}
	var instance windows.Handle
	if windows.GetModuleHandleEx(2, nil, &instance) != nil { // UNCHANGED_REFCOUNT
		return d
	}
	defProc := desktopUser.NewProc("DefWindowProcW")
	class := desktopClass{Instance: instance, Name: desktopWide(desktopHostClass)}
	class.Proc = windows.NewCallback(func(hwnd, msg, w, l uintptr) uintptr {
		if d.trayMessage(msg, w, l) {
			return 0
		}
		r, _, _ := defProc.Call(hwnd, msg, w, l)
		return r
	})
	if atom, _, _ := desktopUser.NewProc("RegisterClassW").Call(uintptr(unsafe.Pointer(&class))); atom == 0 {
		return d
	}
	d.instance = instance
	// WS_EX_TOOLWINDOW | WS_POPUP, deliberately no WS_VISIBLE.
	d.owner, _, _ = desktopUser.NewProc("CreateWindowExW").Call(0x80, uintptr(unsafe.Pointer(class.Name)), 0, 0x80000000, 0, 0, 0, 0, 0, 0, uintptr(instance), 0)
	if d.owner == 0 {
		return d
	}
	d.taskbarCreated, _, _ = desktopUser.NewProc("RegisterWindowMessageW").Call(uintptr(unsafe.Pointer(desktopWide("TaskbarCreated"))))
	width, _, _ := desktopUser.NewProc("GetSystemMetrics").Call(49) // SM_CXSMICON
	height, _, _ := desktopUser.NewProc("GetSystemMetrics").Call(50)
	icon, _, _ := desktopUser.NewProc("LoadImageW").Call(uintptr(instance), 2, 1, width, height, 0x8000) // IMAGE_ICON, LR_SHARED
	if icon == 0 {
		icon, _, _ = desktopUser.NewProc("LoadIconW").Call(0, 32512)
	}
	if icon == 0 || d.taskbarCreated == 0 {
		return d
	}
	d.icon = desktopIcon{Size: uint32(unsafe.Sizeof(desktopIcon{})), Window: d.owner, ID: 1, Flags: 0x87, Message: desktopNotify, Icon: icon}
	tip, _ := windows.UTF16FromString("砚记 · 单击打开，右键退出")
	copy(d.icon.Tip[:], tip)
	return d
}

func (d *desktopWindow) destroy() {
	if d.releases != nil {
		d.releases.stop()
	}
	d.removeIcon()
	if d.owner != 0 {
		desktopUser.NewProc("DestroyWindow").Call(d.owner)
		d.owner = 0
	}
	if d.instance != 0 {
		desktopUser.NewProc("UnregisterClassW").Call(uintptr(unsafe.Pointer(desktopWide(desktopHostClass))), uintptr(d.instance))
		d.instance = 0
	}
}

func (d *desktopWindow) notify(action uintptr) bool {
	ret, _, _ := desktopNotifyIcon.Call(action, uintptr(unsafe.Pointer(&d.icon)))
	return ret != 0
}

func (d *desktopWindow) setTrayAvailability(available bool) {
	if d.settings.trayAvailable == available {
		return
	}
	d.settings.trayAvailable = available
	if d.app != nil {
		d.app.Eval("window.dispatchEvent(new Event('ink-desktop-tray-state'))")
	}
}

func (d *desktopWindow) addIcon() bool {
	if d.hasIcon {
		return true
	}
	if d.icon.Window == 0 {
		return false
	}
	d.icon.Version = 0
	if !d.notify(0) && !d.notify(1) {
		return false
	} // NIM_ADD, NIM_MODIFY
	d.hasIcon = true
	d.setTrayAvailability(true)
	d.icon.Version = 4
	d.version4 = d.notify(4) // NIM_SETVERSION
	return true
}

// Explorer can still be starting when Windows launches Run entries. Keep the
// message loop responsive during this short grace period, then fail visible.
func (d *desktopWindow) addIconWithRetry() bool {
	return d.addIcon() || d.scheduleIconRetry()
}

func (d *desktopWindow) scheduleIconRetry() bool {
	if d.icon.Window == 0 {
		return false
	}
	if d.retries > 0 {
		return true
	}
	timer, _, _ := desktopUser.NewProc("SetTimer").Call(d.owner, desktopIconTimer, 500, 0)
	if timer == 0 {
		return false
	}
	d.retries = 8
	return true
}

func (d *desktopWindow) removeIcon() {
	if d.retries > 0 {
		desktopUser.NewProc("KillTimer").Call(d.owner, desktopIconTimer)
		d.retries = 0
	}
	if d.hasIcon {
		d.notify(2)
		d.hasIcon = false
	}
	d.settings.trayAvailable = false
}

// go-webview2 shows its HWND inside NewWithOptions. For a silent start,
// delay constructing the WebView and opening the vault until the first
// explicit restore. If Windows cannot display the icon, always open normally.
func (d *desktopWindow) shouldOpen(login bool) bool {
	// Register once for both visible and silent launches. A restore never
	// removes the icon, and only real process shutdown deletes it.
	canReachTray := d.addIconWithRetry()
	if !d.settings.prefs.startsInTray(login) || !canReachTray {
		return true
	}
	get := desktopUser.NewProc("GetMessageW")
	translate := desktopUser.NewProc("TranslateMessage")
	dispatch := desktopUser.NewProc("DispatchMessageW")
	var msg desktopMsg
	for !d.startEditor && !d.leaveTray {
		r, _, _ := get.Call(uintptr(unsafe.Pointer(&msg)), 0, 0, 0)
		if int32(r) == 0 {
			return false
		}
		if int32(r) < 0 {
			return true
		}
		translate.Call(uintptr(unsafe.Pointer(&msg)))
		dispatch.Call(uintptr(unsafe.Pointer(&msg)))
	}
	return !d.leaveTray
}

func (d *desktopWindow) restore() {
	l30wake(nil, "resume")
	d.hidden = false
	if d.window == 0 {
		d.startEditor = true
		desktopPost.Call(d.owner, 0, 0, 0)
		return
	}
	iconic, _, _ := desktopUser.NewProc("IsIconic").Call(d.window)
	if iconic != 0 {
		desktopShow.Call(d.window, 9)
	} else {
		desktopShow.Call(d.window, 5)
	}
	desktopForeground.Call(d.window)
	d.queueViewRefresh()
}

func (d *desktopWindow) trayLost() {
	d.hasIcon = false
	d.setTrayAvailability(false)
	if !d.addIconWithRetry() && (d.hidden || d.window == 0) {
		d.restore()
	}
}

func (d *desktopWindow) hideToTray() bool {
	// Ensure Explorer still owns the icon. A cached registration immediately
	// after Explorer has quit is not adequate reason to hide the only window.
	if d.hasIcon && !d.notify(1) { // NIM_MODIFY
		d.hasIcon = false
		d.setTrayAvailability(false)
	}
	if !d.addIconWithRetry() || !d.hasIcon {
		return false // The window must stay open while Explorer is retried.
	}
	d.hidden = true
	l30wake(nil, "tray")
	desktopShow.Call(d.window, 0)
	return true
}

func (d *desktopWindow) trayMessage(msg, w, l uintptr) bool {
	switch {
	case msg == 0x218 && (w == 7 || w == 18):
		l30wake(nil, "resume")
		return false // WM_POWERBROADCAST resume
	case msg == desktopWake:
		d.restore()
	case msg == 0x113 && w == desktopIconTimer && d.retries > 0: // WM_TIMER
		d.retries--
		if d.addIcon() || d.retries == 0 {
			desktopUser.NewProc("KillTimer").Call(d.owner, desktopIconTimer)
			d.retries = 0
			if !d.hasIcon && (d.hidden || d.window == 0) {
				d.restore()
			}
		}
	case msg == desktopNotify && d.hasIcon:
		event := l & 0xffff
		if d.version4 && l>>16 != 1 || !d.version4 && w != 1 {
			return true
		}
		switch {
		case event == 0x400 || event == 0x401 || event == 0x202: // NIN_SELECT, NIN_KEYSELECT, WM_LBUTTONUP
			d.restore()
		case event == 0x7b || (!d.version4 && event == 0x205):
			d.menu()
		}
	case msg != 0 && msg == d.taskbarCreated && d.icon.Window != 0:
		d.trayLost()
	case msg == desktopWMClose:
		// The host is not the editor. Only an explicit menu choice quits.
		return true
	default:
		return false
	}
	return true
}

func (d *desktopWindow) menu() {
	m, _, _ := desktopUser.NewProc("CreatePopupMenu").Call()
	if m == 0 {
		d.restore()
		return
	}
	defer desktopUser.NewProc("DestroyMenu").Call(m)
	appendItem := desktopUser.NewProc("AppendMenuW")
	appendItem.Call(m, 0, 1, uintptr(unsafe.Pointer(desktopWide("打开砚记"))))
	appendItem.Call(m, 0x800, 0, 0)
	appendItem.Call(m, 0, 2, uintptr(unsafe.Pointer(desktopWide("退出砚记"))))
	var point desktopPoint
	desktopUser.NewProc("GetCursorPos").Call(uintptr(unsafe.Pointer(&point)))
	desktopForeground.Call(d.owner)
	item, _, _ := desktopUser.NewProc("TrackPopupMenu").Call(m, 0x102, uintptr(point.X), uintptr(point.Y), 0, d.owner, 0) // TPM_RETURNCMD | TPM_RIGHTBUTTON
	desktopPost.Call(d.owner, 0, 0, 0)
	switch item {
	case 1:
		d.restore()
	case 2:
		d.requestExit()
	default:
		if d.hasIcon {
			d.notify(3)
		} // NIM_SETFOCUS
	}
}

func (d *desktopWindow) bind(app webview.WebView) error {
	d.app = app
	d.window = uintptr(app.Window())
	if !desktopSubclassResult(d.window, func(msg, w, l uintptr) (uintptr, bool) {
        // Observe without consuming the message; caption, resize, modal and tray handlers still run.
        switch msg {
        case 0x0005: // WM_SIZE / SIZE_MINIMIZED
            d.syncVisibility33(w == 1 || d.hidden)
        case 0x0018: // WM_SHOWWINDOW (including tray hide and restore)
            iconic,_,_:=desktopUser.NewProc("IsIconic").Call(d.window)
            d.syncVisibility33(w == 0 || iconic != 0)
        }

		if result, handled := d.captionFrameMessage(msg, w, l); handled {
			return result, true
		}
		return 0, d.editorMessage(msg, w, l)
	}) {
		return fmt.Errorf("未能启用安全关闭保护")
	}
	if err := app.Bind("inkPasteCurrent", d.pasteCurrent); err != nil {
		return err
	}
	if err := d.bindCaption(app); err != nil {
		return err
	}
	if err := d.bindReleases(app); err != nil {
		return err
	}
	if err := app.Bind("inkDesktopUpdateEdition", desktopUpdateEdition); err != nil {
		return err
	}
	if err := app.Bind("inkDesktopState", d.settings.state); err != nil {
		return err
	}
	if err := app.Bind("inkDesktopSet", d.settings.set); err != nil {
		return err
	}
	if err := app.Bind("inkDesktopCloseShown", func(id uint32) {
		app.Dispatch(func() {
			if d.prompt.show(id) {
				desktopUser.NewProc("KillTimer").Call(d.window, desktopPromptTimer)
			}
		})
	}); err != nil {
		return err
	}
	if err := app.Bind("inkDesktopCloseChoice", func(id uint32, choice string) {
		app.Dispatch(func() { d.finishPrompt(id, choice) })
	}); err != nil {
		return err
	}
	if err := app.Bind("inkDesktopExitReady", func(id uint32, saved bool) {
		// Do not run a native modal loop inside a WebView2 RPC callback.
		app.Dispatch(func() { d.finishExit(id, saved) })
	}); err != nil {
		return err
	}
	return app.Bind("inkDesktopTheme", func(dark bool, background, text string) error {
		bg, bgOK := desktopColor(background)
		fg, fgOK := desktopColor(text)
		if !fgOK || !bgOK {
			return fmt.Errorf("无效的标题栏主题颜色")
		}
		app.Dispatch(func() { d.caption.set(d.window, dark, bg, fg) })
		return nil
	})
}

// Only a fixed lifecycle boolean crosses this boundary. No address, identity or credentials.
func (d *desktopWindow) syncVisibility33(hidden bool) {
 if d.app==nil||d.minimized33==hidden{return};d.minimized33=hidden
 js:="window.__inkWindowHidden33=false;window.dispatchEvent(new Event('ink33-native-visibility'))"
 if hidden{js="window.__inkWindowHidden33=true;window.dispatchEvent(new Event('ink33-native-visibility'))"}
 d.app.Dispatch(func(){ if d.app!=nil&&d.minimized33==hidden { d.app.Eval(js) } })
}

func (d *desktopWindow) editorMessage(msg, w, _ uintptr) bool {
	switch msg {
	case 0x0015, 0x001a, 0x031a, 0x031e: // WM_SYSCOLORCHANGE, WM_SETTINGCHANGE, WM_THEMECHANGED, WM_DWMCOMPOSITIONCHANGED
		d.caption.refresh(d.window)
	case 0x113: // WM_TIMER
		if w == desktopExitTimer {
			if d.exit.pending && !time.Now().Before(d.exitUntil) {
				d.finishExit(d.exit.sequence, false)
			}
			return true
		}
		if w == desktopPromptTimer {
			if time.Now().Before(d.promptUntil) {
				return true // A WM_TIMER queued for an older prompt may survive KillTimer.
			}
			if kind, id, ok := d.prompt.expire(); ok {
				d.clearPromptUI(id)
				if kind == desktopPromptUnsaved {
					d.lastResortExitPrompt()
				}
			}
			return true
		}
	case desktopWMClose:
		if d.allowClose {
			return false
		}
		if d.exit.pending || d.prompt.gate.pending {
			return true
		}
		switch d.settings.prefs.Close {
		case "exit":
			d.requestExit()
		case "ask":
			d.openPrompt(desktopPromptAsk)
		default:
			if !d.hideToTray() {
				d.openPrompt(desktopPromptUnavailable)
			}
		}
		return true
	}
	return false
}

func (d *desktopWindow) openPrompt(kind desktopPromptKind) bool {
	id := d.prompt.begin(kind)
	if id == 0 {
		return false
	}
	d.promptUntil = time.Now().Add(4 * time.Second)
	timer, _, _ := desktopUser.NewProc("SetTimer").Call(d.window, desktopPromptTimer, 4000, 0)
	if timer == 0 {
		d.prompt.gate.finish(id)
		return false
	}
	d.app.Eval(fmt.Sprintf("window.dispatchEvent(new CustomEvent('ink-desktop-close',{detail:{id:%d,kind:%q,canHide:%t}}))", id, kind, d.hasIcon))
	return true
}

func (d *desktopWindow) clearPromptUI(id uint32) {
	desktopUser.NewProc("KillTimer").Call(d.window, desktopPromptTimer)
	d.app.Eval(fmt.Sprintf("window.dispatchEvent(new CustomEvent('ink-desktop-close-clear',{detail:%d}))", id))
}

func (d *desktopWindow) finishPrompt(id uint32, choice string) {
	if !d.prompt.resolve(id, choice) {
		return
	}
	desktopUser.NewProc("KillTimer").Call(d.window, desktopPromptTimer)
	switch choice {
	case "tray":
		if !d.hideToTray() {
			d.openPrompt(desktopPromptUnavailable)
		}
	case "exit":
		d.requestExit()
	case "force":
		d.closeNow()
	}
}

func (d *desktopWindow) requestExit() { d.requestExitWithRelease(releaseFile{}) }

func (d *desktopWindow) requestExitWithRelease(file releaseFile) {
	if d.window == 0 {
		d.leaveTray = true
		desktopPost.Call(d.owner, 0, 0, 0)
		return
	}
	id := d.exit.begin()
	if id == 0 {
		return
	}
	// Arm before any operation that could dispatch a nested window message.
	if file.Setup != "" {
		d.handoff = releaseHandoff{request: file, sequence: id}
	}
	if promptID := d.prompt.gate.sequence; d.prompt.gate.finish(promptID) {
		d.clearPromptUI(promptID)
	}
	desktopUser.NewProc("EnableWindow").Call(d.window, 0)
	d.exitUntil = time.Now().Add(12 * time.Second)
	timer, _, _ := desktopUser.NewProc("SetTimer").Call(d.window, desktopExitTimer, 12000, 0)
	if timer == 0 {
		d.finishExit(id, false)
		return
	}
	d.app.Eval(fmt.Sprintf("window.dispatchEvent(new CustomEvent('ink-desktop-exit',{detail:%d}))", id))
}

func (d *desktopWindow) finishExit(id uint32, saved bool) {
	if !d.exit.finish(id) {
		return
	}
	d.handoff.complete(id, saved)
	desktopUser.NewProc("KillTimer").Call(d.window, desktopExitTimer)
	if !saved {
		desktopUser.NewProc("EnableWindow").Call(d.window, 1)
		d.restore()
		if !d.openPrompt(desktopPromptUnsaved) {
			d.lastResortExitPrompt()
		}
		return
	}
	if f := d.handoff.approved; f.Setup != "" {
		d.handoff.approved = releaseFile{}
		if err := armVerifiedUpdate(f); err != nil {
			desktopUser.NewProc("EnableWindow").Call(d.window, 1)
			d.restore()
			display("笔记已保存，但未能启动更新交接。旧版仍在运行。请稍后重试或手动安装。")
			return
		}
	}
	d.closeNow()
}

func (d *desktopWindow) lastResortExitPrompt() {
	// Only after an explicit quit and failed save verification, if the
	// renderer cannot draw its accessible warning (e.g. WebView crashed).
	// Keep the window open by default instead of losing unsaved data.
	answer, _ := windows.MessageBox(windows.HWND(d.window), desktopWide("无法确认保存、备份或导入已完成。是否仍要退出？\n\n选择「否」可继续等待，或在窗口恢复后导出备份。"), desktopWide("砚记 · 保存尚未完成"), 0x134)
	if answer == 6 {
		d.closeNow()
	}
}

func (d *desktopWindow) closeNow() {
	l30exit(1500 * time.Millisecond)
	d.allowClose = true
	desktopPost.Call(d.window, desktopWMClose, 0, 0)
}
