//go:build windows

package main

import (
	"golang.org/x/sys/windows"
	"os"
	"runtime"
	"strconv"
	"unsafe"
)

type bridge struct {
	parent, mapping, push, reply windows.Handle
	address                      uintptr
}

var copyNative = windows.NewLazySystemDLL("ntdll.dll").NewProc("RtlMoveMemory")

func (b *bridge) open(args []string) bool {
	ppid := os.Getppid()
	if ppid <= 0 || len(args) != 3 {
		return false
	}
	h, err := windows.OpenProcess(windows.PROCESS_DUP_HANDLE|windows.SYNCHRONIZE, false, uint32(ppid))
	if err != nil {
		return false
	}
	b.parent = h
	for i, target := range []*windows.Handle{&b.mapping, &b.push, &b.reply} {
		n, e := strconv.ParseUint(args[i], 10, 64)
		if e != nil || n == 0 {
			return false
		}
		rights := []uint32{windows.FILE_MAP_READ | windows.FILE_MAP_WRITE, windows.SYNCHRONIZE, windows.EVENT_MODIFY_STATE}
		if windows.DuplicateHandle(h, windows.Handle(n), windows.CurrentProcess(), target, rights[i], false, 0) != nil {
			return false
		}
	}
	addr, err := windows.MapViewOfFile(b.mapping, windows.FILE_MAP_READ|windows.FILE_MAP_WRITE, 0, 0, 4096)
	if err != nil {
		return false
	}
	b.address = addr
	return true
}
func (b *bridge) receive(timeout uint32) (frame, bool) {
	var f frame
	what, e := windows.WaitForMultipleObjects([]windows.Handle{b.push, b.parent}, false, timeout)
	if e != nil || what != 0 {
		return f, false
	}
	copyNative.Call(uintptr(unsafe.Pointer(&f)), b.address, unsafe.Sizeof(f))
	return f, true
}
func (b *bridge) send(code, desktop uint32, path string) bool {
	f := frame{Phase: code, Kind: desktop}
	w, err := windows.UTF16FromString(path)
	if err != nil || len(w) > len(f.Path) {
		return false
	}
	copy(f.Path[:], w)
	copyNative.Call(b.address, uintptr(unsafe.Pointer(&f)), unsafe.Sizeof(f))
	return windows.SetEvent(b.reply) == nil
}

func runWizard(args []string) int {
	runtime.LockOSThread()
	b := new(bridge)
	// All handles and the view are process-local and live until the UI's
	// only message loop exits. No worker touches memory after process exit.
	if !b.open(args) {
		return pathIO
	}
	first, ok := b.receive(30000)
	if !ok || first.Phase != phaseStart || first.Kind < kindInstall || first.Kind > kindRemove {
		return pathIO
	}
	v, prior := windows.UTF16ToString(first.Version[:]), windows.UTF16ToString(first.Previous[:])
	if !versionOK(v, 3) || (first.Kind != kindInstall && !versionOK(prior, 3)) {
		return pathIO
	}
	return showWizard(b, first)
}
