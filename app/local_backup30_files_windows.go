//go:build windows

package main

import (
	"golang.org/x/sys/windows"
	"os"
	"unsafe"
)

func l30publish(old, new string) error {
	if e := guardFile(new, true); e != nil {
		return e
	}
	a, e := windows.UTF16PtrFromString(vaultSystemPath(old))
	if e != nil {
		return e
	}
	b, e := windows.UTF16PtrFromString(vaultSystemPath(new))
	if e != nil {
		return e
	}
	return windows.MoveFileEx(a, b, windows.MOVEFILE_WRITE_THROUGH)
}
func l30stamp(path string) (os.FileInfo, int64, error) {
	if e := guardFile(path, false); e != nil {
		return nil, 0, e
	}
	f, e := openVaultSharedRead(path)
	if e != nil {
		return nil, 0, e
	}
	defer f.Close()
	info, e := f.Stat()
	if e != nil {
		return nil, 0, e
	}
	var basic struct {
		Creation, Access, Write, Change int64
		Attributes, Padding             uint32
	}
	e = windows.GetFileInformationByHandleEx(windows.Handle(f.Fd()), windows.FileBasicInfo, (*byte)(unsafe.Pointer(&basic)), uint32(unsafe.Sizeof(basic)))
	if e != nil {
		return info, 0, nil
	}
	return info, basic.Change, nil
}
