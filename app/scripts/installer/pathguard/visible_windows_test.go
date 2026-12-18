//go:build windows

package main

import (
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"unsafe"

	"golang.org/x/sys/windows"
)

// This opt-in test only INSPECTS an already open real NSIS wizard on a
// disposable Windows desktop. It never submits, closes or changes a field.
// Capturing a bitmap instead of merely reading the button caption catches
// the 0.2.9 failure mode where a perfectly named control rendered blank.
func TestVisibleInstaller(t *testing.T) {
	mode := os.Getenv("INKSTONE_UI_CHECK")
	if mode == "" {
		t.Skip("set INKSTONE_UI_CHECK in a disposable Windows test account")
	}
	kinds := map[string]uint32{"install": kindInstall, "upgrade": kindUpgrade, "repair": kindRepair, "uninstall": kindRemove}
	kind := kinds[mode]
	if kind == 0 {
		t.Fatal("expected install, upgrade, repair or uninstall")
	}
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	dpi := user.NewProc("SetThreadDpiAwarenessContext")
	if dpi.Find() == nil {
		if before, _, _ := dpi.Call(^uintptr(3)); before != 0 {
			defer dpi.Call(before)
		}
	}
	h, _, _ := user.NewProc("FindWindowW").Call(uintptr(unsafe.Pointer(className)), 0)
	if h == 0 {
		t.Fatal("open the real installer or registered uninstaller first")
	}
	if iconic, _, _ := user.NewProc("IsIconic").Call(h); iconic != 0 {
		t.Fatal("restore the window first")
	}
	var pid uint32
	user.NewProc("GetWindowThreadProcessId").Call(h, uintptr(unsafe.Pointer(&pid)))
	process, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		t.Fatal(err)
	}
	defer windows.CloseHandle(process)
	var name [32768]uint16
	n := uint32(len(name))
	if e := windows.QueryFullProcessImageName(process, 0, &name[0], &n); e != nil || !strings.EqualFold(filepath.Base(windows.UTF16ToString(name[:])), "InkstonePathCheck.exe") {
		t.Fatal("not the setup helper")
	}
	var title [128]uint16
	user.NewProc("GetWindowTextW").Call(h, uintptr(unsafe.Pointer(&title[0])), uintptr(len(title)))
	if uninstall := strings.Contains(windows.UTF16ToString(title[:]), "卸载"); uninstall != (kind == kindRemove) {
		t.Fatal("wrong wizard type")
	}
	body, _, _ := user.NewProc("FindWindowExW").Call(h, 0, uintptr(unsafe.Pointer(bodyName)), 0)
	if body == 0 {
		t.Fatal("wizard body not found")
	}
	bounds := func(h uintptr) rect {
		var b rect
		if ok, _, _ := user.NewProc("GetWindowRect").Call(h, uintptr(unsafe.Pointer(&b))); ok == 0 {
			t.Fatal("cannot locate native window")
		}
		return b
	}
	outer := bounds(h)
	width, height := int(outer.r-outer.x), int(outer.b-outer.y)
	data := tile(width, height)
	if len(data.pixels) == 0 {
		t.Fatalf("bad wizard dimensions %dx%d", width, height)
	}
	dc, _, _ := gdi.NewProc("CreateCompatibleDC").Call(0)
	if dc == 0 {
		t.Fatal("Cannot create capture DC")
	}
	defer gdi.NewProc("DeleteDC").Call(dc)
	info := dibInfo{size: 40, width: int32(width), height: -int32(height), planes: 1, bits: 32}
	var pixels uintptr
	bitmap, _, _ := gdi.NewProc("CreateDIBSection").Call(dc, uintptr(unsafe.Pointer(&info)), 0, uintptr(unsafe.Pointer(&pixels)), 0, 0)
	if bitmap == 0 || pixels == 0 {
		t.Fatal("Cannot create capture DIB")
	}
	defer deleteObject.Call(bitmap)
	prev, _, _ := selectObject.Call(dc, bitmap)
	defer selectObject.Call(dc, prev)
	// Capture just this window, never the screen or other applications.
	if ok, _, _ := user.NewProc("PrintWindow").Call(h, dc, 0); ok == 0 {
		t.Fatal("PrintWindow failed")
	}
	gdi.NewProc("GdiFlush").Call()
	copyNative.Call(uintptr(unsafe.Pointer(&data.pixels[0])), pixels, uintptr(4*len(data.pixels)))
	if path := os.Getenv("INKSTONE_UI_CAPTURE"); path != "" {
		if !filepath.IsAbs(path) || !strings.EqualFold(filepath.Ext(path), ".png") {
			t.Fatal("use a new, absolute PNG path for the opt-in capture")
		}
		f, e := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
		if e != nil {
			t.Fatal(e)
		}
		out := image.NewRGBA(image.Rect(0, 0, width, height))
		for i, c := range data.pixels {
			out.SetRGBA(i%width, i/width, color.RGBA{R: uint8(c >> 16), G: uint8(c >> 8), B: uint8(c), A: 255})
		}
		e = png.Encode(f, out)
		if closeErr := f.Close(); e != nil || closeErr != nil {
			t.Fatalf("PNG encoding or close failed: %v %v", e, closeErr)
		}
	}
	ids := []int{idTitle, idBrand, idSubtitle, idMinimize, idClose, idCancel, idConfirm, idGroup, idPath}
	if kind == kindInstall {
		ids = append(ids, idBrowse)
	}
	if kind == kindRemove {
		ids = append(ids, idRemove, idKeep, idInfo, idStep)
	} else {
		ids = append(ids, idCheck)
	}
	for _, id := range ids {
		parent := body
		if frameControl(id) {
			parent = h
		}
		control, _, _ := user.NewProc("GetDlgItem").Call(parent, uintptr(id))
		if visible, _, _ := user.NewProc("IsWindowVisible").Call(control); control == 0 || visible == 0 {
			t.Errorf("control %d is missing or hidden", id)
			continue
		}
		b := bounds(control)
		if b.x < outer.x || b.r > outer.r || b.y < outer.y || b.b > outer.b {
			t.Errorf("control %d outside window; restore the initial view", id)
			continue
		}
		// Ignore outlines, focus rings and shadows. Genuine label glyphs have
		// contrast in the center portion, even against a filled primary button.
		insetX, insetY := (b.r-b.x)/20, (b.b-b.y)/5
		lo, hi := 255, 0
		for y := int(b.y - outer.y + insetY); y < int(b.b-outer.y-insetY); y++ {
			for x := int(b.x - outer.x + insetX); x < int(b.r-outer.x-insetX); x++ {
				c := data.pixels[y*width+x]
				v := int((c&255)+((c>>8)&255)*2+((c>>16)&255)) / 4
				lo = min(lo, v)
				hi = max(hi, v)
			}
		}
		if hi-lo < 60 {
			t.Errorf("control %d appears blank or has low contrast (%d)", id, hi-lo)
		}
	}
	t.Logf("actual %s window %dx%d, %d native regions", mode, width, height, len(ids))
}
