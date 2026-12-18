package main

import (
	"bytes"
	"errors"
	"golang.org/x/sys/windows"
	"runtime"
	"time"
	"unsafe"
)

type pasteData struct {
	HTML string `json:"html,omitempty"`
	PNG  []byte `json:"png,omitempty"`
	Text string `json:"text,omitempty"`
}

// Only registered on the capability-bound top-level local document.
// No listener, history API, global keyboard synthesis or clipboard logging.
func (d *desktopWindow) pasteCurrent(plain bool) (pasteData, error) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	var result pasteData
	unavailable := errors.New("当前剪贴板暂不可用")
	for i := 0; ; i++ {
		fg, _, _ := desktopUser.NewProc("GetForegroundWindow").Call()
		if fg == 0 || fg != d.window {
			return result, unavailable
		}
		ok, _, _ := desktopUser.NewProc("OpenClipboard").Call(d.window)
		if ok != 0 {
			break
		}
		if i >= 5 {
			return result, unavailable
		}
		time.Sleep(15 * time.Millisecond)
	}
	defer desktopUser.NewProc("CloseClipboard").Call()
	kernel := windows.NewLazySystemDLL("kernel32.dll")
	read := func(format uintptr) []byte {
		if format == 0 {
			return nil
		}
		h, _, _ := desktopUser.NewProc("GetClipboardData").Call(format)
		if h == 0 {
			return nil
		}
		n, _, _ := kernel.NewProc("GlobalSize").Call(h)
		if n == 0 || n > clipLimit {
			return nil
		}
		p, _, _ := kernel.NewProc("GlobalLock").Call(h)
		if p == 0 {
			return nil
		}
		defer kernel.NewProc("GlobalUnlock").Call(h)
		b := make([]byte, n)
		captionCopyRect.Call(uintptr(unsafe.Pointer(&b[0])), p, n)
		return b
	}
	named := func(name string) []byte {
		ptr, _ := windows.UTF16PtrFromString(name)
		f, _, _ := desktopUser.NewProc("RegisterClipboardFormatW").Call(uintptr(unsafe.Pointer(ptr)))
		return read(f)
	}
	if !plain {
		result.HTML = clipFragment(named("HTML Format"))
		if result.HTML != "" {
			return result, nil
		}
		if b := named("PNG"); bytes.HasPrefix(b, []byte("\x89PNG\r\n\x1a\n")) {
			result.PNG = b
			return result, nil
		}
		if b := clipDIB(read(8)); len(b) > 0 {
			result.PNG = b
			return result, nil
		}
	}
	result.Text = clipText(read(13))
	return result, nil
}
