//go:build windows

package main

import (
	"os"
	"runtime"
	"testing"
	"unsafe"
)

// Windows-only integration test for Win32 message delivery and ABI. No tray
// icon is displayed, no WebView opened and no registry value read or written.
func TestDesktopWindowHost(t *testing.T) {
	if unsafe.Sizeof(uintptr(0)) == 8 && (unsafe.Sizeof(desktopIcon{}) != 976 || unsafe.Sizeof(desktopMsg{}) != 48 || unsafe.Sizeof(desktopClass{}) != 72) {
		t.Fatal("unexpected x64 Win32 layout", unsafe.Sizeof(desktopIcon{}), unsafe.Sizeof(desktopMsg{}), unsafe.Sizeof(desktopClass{}))
	}
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	d := newDesktopWindow(t.TempDir())
	defer d.destroy()
	if d.owner == 0 || d.icon.Window != d.owner {
		t.Fatal("tray host not created")
	}
	if ok, _, _ := desktopUser.NewProc("IsWindowVisible").Call(d.owner); ok != 0 {
		t.Fatal("host must stay hidden")
	}
	class := desktopWide(desktopHostClass)
	if found, _, _ := desktopUser.NewProc("FindWindowW").Call(uintptr(unsafe.Pointer(class)), 0); found == 0 {
		t.Fatal("secondary launch cannot find the host")
	}
	d.settings.prefs.Silent = "always"
	d.icon.Window = 0
	if !d.shouldOpen(true) {
		t.Fatal("without a tray an editor must open visibly")
	}
	var intercepted bool
	if !desktopSubclass(d.owner, func(msg, w, l uintptr) bool {
		if msg == desktopWMClose {
			intercepted = true
			return true
		}
		return false
	}) {
		t.Fatal("subclass failed")
	}
	desktopUser.NewProc("SendMessageW").Call(d.owner, desktopWMClose, 0, 0)
	if !intercepted {
		t.Fatal("close interception failed")
	}
	desktopUser.NewProc("SendMessageW").Call(d.owner, desktopWake, 0, 0)
	if !d.startEditor {
		t.Fatal("restore message not received")
	}
	d.requestExit()
	if !d.leaveTray {
		t.Fatal("exit request ignored in startup tray")
	}
}

func TestDesktopExplorerIcon(t *testing.T) {
	if os.Getenv("INKSTONE_TEST_TRAY") != "1" {
		t.Skip("opt in on an interactive Windows desktop with Explorer")
	}
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	d := newDesktopWindow(t.TempDir())
	defer d.destroy()
	if !d.shouldOpen(false) || !d.hasIcon || !d.settings.trayAvailable {
		t.Fatal("a visible app did not register with Explorer on launch")
	}
	w, l := uintptr(1), uintptr(0x202)
	if d.version4 {
		w, l = 0, (1<<16)|0x401
	}
	desktopUser.NewProc("SendMessageW").Call(d.owner, desktopNotify, w, l)
	if !d.startEditor || !d.hasIcon {
		t.Fatal("tray activation must restore without removing the icon")
	}
	// The host tests the same Shell_NotifyIcon registration against an
	// uncaptioned fixture HWND, without opening the notebook or WebView2.
	d.window = d.owner
	if !d.hideToTray() || !d.hidden || !d.hasIcon {
		t.Fatal("hiding must retain the notification icon")
	}
	d.restore()
	if d.hidden || !d.hasIcon {
		t.Fatal("restoring must retain the notification icon")
	}
	// Simulate Explorer having already discarded the icon prior to its
	// TaskbarCreated broadcast. This does not actually restart Explorer.
	if !d.notify(2) {
		t.Fatal("could not remove the test icon")
	}
	desktopUser.NewProc("SendMessageW").Call(d.owner, d.taskbarCreated, 0, 0)
	if !d.hasIcon || !d.settings.trayAvailable {
		t.Fatal("TaskbarCreated did not restore the registration")
	}
	d.removeIcon()
	if d.hasIcon || d.settings.trayAvailable {
		t.Fatal("notification icon not removed")
	}
}

func TestDesktopIntegratedWin32Frame(t *testing.T) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()

	inst, _, _ := desktopUser.NewProc("GetDesktopWindow").Call()
	if inst == 0 {
		t.Skip("no interactive Win32 desktop")
	}
	ptr := desktopWide("STATIC")
	// Hidden overlapped fixture with an actual DWM/Win32 client rectangle.
	hwnd, _, _ := desktopUser.NewProc("CreateWindowExW").Call(0, uintptr(unsafe.Pointer(ptr)), 0, 0x00CF0000, 40, 40, 680, 520, 0, 0, 0, 0)
	if hwnd == 0 {
		t.Fatal("unable to create overlapped fixture")
	}
	defer desktopUser.NewProc("DestroyWindow").Call(hwnd)
	d := &desktopWindow{window: hwnd}
	getRect := func() captionRect {
		var r captionRect
		ok, _, _ := desktopUser.NewProc("GetClientRect").Call(hwnd, uintptr(unsafe.Pointer(&r)))
		if ok == 0 {
			t.Fatal("GetClientRect failed")
		}
		return r
	}
	before := getRect()
	var guarded bool
	if !desktopSubclassResult(hwnd, func(msg, w, l uintptr) (uintptr, bool) {
		if msg == desktopWMClose {
			guarded = true
			return 0, true
		}
		return d.captionFrameMessage(msg, w, l)
	}) {
		t.Fatal("subclass failed")
	}
	d.caption.requested = true
	if desktopHighContrast() {
		t.Skip("system high contrast retains native caption")
	}
	d.applyCaptionFrame()
	after := getRect()
	if !d.caption.integrated || after.Bottom <= before.Bottom {
		t.Fatalf("caption did not return vertical space: before %+v after %+v", before, after)
	}
	send := desktopUser.NewProc("SendMessageW")
	send.Call(hwnd, desktopWMClose, 0, 0)
	if !guarded {
		t.Fatal("existing close gate bypassed")
	}
	d.caption.requested = false
	d.applyCaptionFrame()
	if back := getRect(); back != before {
		t.Fatalf("native fallback did not restore original frame: before %+v after %+v", before, back)
	}
}
