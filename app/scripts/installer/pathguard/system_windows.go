//go:build windows

package main

import (
	"errors"
	"fmt"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

const (
	webKey = "Software\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
	webURL = "https://developer.microsoft.com/microsoft-edge/webview2/#download-section"
)

func runtimeVersion(path string) string {
	n, e := windows.GetFileVersionInfoSize(path, nil)
	if e != nil || n < 52 || n > 4<<20 {
		return ""
	}
	b := make([]byte, n)
	if windows.GetFileVersionInfo(path, 0, n, unsafe.Pointer(&b[0])) != nil {
		return ""
	}
	var words *[13]uint32
	var size uint32
	if windows.VerQueryValue(unsafe.Pointer(&b[0]), "\\", unsafe.Pointer(&words), &size) != nil || size < 52 || words == nil || words[0] != 0xfeef04bd {
		return ""
	}
	return fmt.Sprintf("%d.%d.%d.%d", words[2]>>16, words[2]&65535, words[3]>>16, words[3]&65535)
}

// No execution of a runtime or downloaded bootstrapper just to show UI.
// Check both Microsoft-documented Evergreen keys, then verify the binary
// and file version. Stale, access-denied and nonstandard installs are not
// presented as a confirmed offline-ready runtime.
func detectRuntime() int {
	state := 0
	for _, scope := range []struct {
		hive      registry.Key
		view      uint32
		locations []*windows.KNOWNFOLDERID
	}{
		{registry.CURRENT_USER, registry.WOW64_64KEY, []*windows.KNOWNFOLDERID{windows.FOLDERID_LocalAppData}},
		{registry.LOCAL_MACHINE, registry.WOW64_32KEY, []*windows.KNOWNFOLDERID{windows.FOLDERID_ProgramFilesX86, windows.FOLDERID_ProgramFilesX64}},
	} {
		k, e := registry.OpenKey(scope.hive, webKey, registry.QUERY_VALUE|scope.view)
		if errors.Is(e, registry.ErrNotExist) {
			continue
		}
		if e != nil {
			state = -1
			continue
		}
		v, kind, e := k.GetStringValue("pv")
		k.Close()
		if errors.Is(e, registry.ErrNotExist) || v == "0.0.0.0" || e == nil && v == "" {
			continue
		}
		if e != nil || kind != registry.SZ || !versionOK(v, 4) {
			state = -1
			continue
		}
		state = -1
		for _, id := range scope.locations {
			root, e := known(id)
			if e != nil || root == "" {
				continue
			}
			path := root + "\\Microsoft\\EdgeWebView\\Application\\" + v + "\\msedgewebview2.exe"
			if runtimeVersion(path) == v {
				return 1
			}
		}
	}
	return state
}

var (
	user   = windows.NewLazySystemDLL("user32.dll")
	gdi    = windows.NewLazySystemDLL("gdi32.dll")
	kernel = windows.NewLazySystemDLL("kernel32.dll")
	ole    = windows.NewLazySystemDLL("ole32.dll")
	common = windows.NewLazySystemDLL("comctl32.dll")
	dwm    = windows.NewLazySystemDLL("dwmapi.dll")
)

func wide(s string) *uint16 { p, _ := windows.UTF16PtrFromString(s); return p }

func native[T any](ptr uintptr) T {
	var v T
	if ptr != 0 {
		copyNative.Call(uintptr(unsafe.Pointer(&v)), ptr, unsafe.Sizeof(v))
	}
	return v
}

// IFileOpenDialog::SetOptions(FOS_PICKFOLDERS|FOS_FORCEFILESYSTEM|
// FOS_PATHMUSTEXIST|FOS_NOCHANGEDIR|FOS_DONTADDTORECENT).
// Select the actual final folder, not its parent. No guessed directory,
// no second Inkstone suffix, no use of an untrusted value as the start path.
type comObject struct{ vt *[26]uintptr }

func pickFolder(hwnd uintptr) (string, error) {
	clsid, _ := windows.GUIDFromString("{DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7}")
	iid, _ := windows.GUIDFromString("{D57C7288-D4AD-4768-BE02-9D969532D960}")
	var dlg *comObject
	r, _, _ := ole.NewProc("CoCreateInstance").Call(uintptr(unsafe.Pointer(&clsid)), 0, 1, uintptr(unsafe.Pointer(&iid)), uintptr(unsafe.Pointer(&dlg)))
	fail := errors.New("无法打开系统文件夹选择器，请直接输入完整路径。")
	if int32(r) < 0 || dlg == nil {
		return "", fail
	}
	defer syscall.SyscallN(dlg.vt[2], uintptr(unsafe.Pointer(dlg)))
	r, _, _ = syscall.SyscallN(dlg.vt[9], uintptr(unsafe.Pointer(dlg)), 0x02000868)
	if int32(r) < 0 {
		return "", fail
	}
	syscall.SyscallN(dlg.vt[17], uintptr(unsafe.Pointer(dlg)), uintptr(unsafe.Pointer(wide("选择砚记程序的最终安装目录"))))
	syscall.SyscallN(dlg.vt[18], uintptr(unsafe.Pointer(dlg)), uintptr(unsafe.Pointer(wide("使用此文件夹"))))
	r, _, _ = syscall.SyscallN(dlg.vt[3], uintptr(unsafe.Pointer(dlg)), hwnd)
	if uint32(r) == 0x800704c7 {
		return "", nil
	}
	if int32(r) < 0 {
		return "", fail
	}
	var item *comObject
	r, _, _ = syscall.SyscallN(dlg.vt[20], uintptr(unsafe.Pointer(dlg)), uintptr(unsafe.Pointer(&item)))
	if int32(r) < 0 || item == nil {
		return "", fail
	}
	defer syscall.SyscallN(item.vt[2], uintptr(unsafe.Pointer(item)))
	var s *uint16
	r, _, _ = syscall.SyscallN(item.vt[5], uintptr(unsafe.Pointer(item)), 0x80058000, uintptr(unsafe.Pointer(&s)))
	if int32(r) < 0 || s == nil {
		return "", fail
	}
	defer windows.CoTaskMemFree(unsafe.Pointer(s))
	return windows.UTF16PtrToString(s), nil
}
