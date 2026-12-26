//go:build windows

package main

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Share deletion so the search/index reader keeps its original snapshot
// without blocking replacement by the atomic writer. Never follow a reparse
// point at the final component. readChecked also validates identity after open.
func openVaultSharedRead(path string) (*os.File, error) {
	p, err := windows.UTF16PtrFromString(vaultSystemPath(path))
	if err != nil {
		return nil, &os.PathError{Op: "open", Path: path, Err: err}
	}
	h, err := windows.CreateFile(p, windows.GENERIC_READ, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE,
		nil, windows.OPEN_EXISTING, windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return nil, &os.PathError{Op: "open", Path: path, Err: err}
	}
	var info windows.ByHandleFileInformation
	if err := windows.GetFileInformationByHandle(h, &info); err != nil {
		windows.CloseHandle(h)
		return nil, &os.PathError{Op: "open", Path: path, Err: err}
	}
	if info.FileAttributes&(windows.FILE_ATTRIBUTE_DIRECTORY|windows.FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
		windows.CloseHandle(h)
		return nil, &os.PathError{Op: "open", Path: path, Err: errVaultChangedDuringOpen}
	}
	return os.NewFile(uintptr(h), path), nil
}

// vaultSystemPath preserves native long path support for guarded local drives.
func vaultSystemPath(path string) string {
	abs, err := filepath.Abs(path)
	if err != nil {
		return path
	}
	if len(abs) >= 248 && !strings.HasPrefix(abs, "\\\\?\\") && !strings.HasPrefix(abs, "\\\\") {
		return "\\\\?\\" + abs
	}
	return abs
}

func atomicVaultRename(src, dst string, expected os.FileInfo) error {
	p, err := windows.UTF16PtrFromString(vaultSystemPath(src))
	if err != nil {
		return err
	}
	target, err := windows.UTF16FromString(vaultSystemPath(dst))
	if err != nil {
		return err
	}
	const share = windows.FILE_SHARE_READ | windows.FILE_SHARE_WRITE | windows.FILE_SHARE_DELETE
	h, err := windows.CreateFile(p, windows.DELETE|windows.FILE_READ_ATTRIBUTES, share, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return &os.LinkError{Op: "rename", Old: src, New: dst, Err: err}
	}
	file := os.NewFile(uintptr(h), src)
	defer file.Close()
	var raw windows.ByHandleFileInformation
	if err = windows.GetFileInformationByHandle(h, &raw); err != nil {
		return err
	}
	stat, err := file.Stat()
	if err != nil {
		return err
	}
	if raw.FileAttributes&(windows.FILE_ATTRIBUTE_DIRECTORY|windows.FILE_ATTRIBUTE_REPARSE_POINT) != 0 || !stat.Mode().IsRegular() || !os.SameFile(expected, stat) {
		return errDiskConflict
	}

	// FILE_RENAME_INFO, documented for FileRenameInfoEx. The POSIX replacement
	// flag lets readers continue using the prior file handle while all new opens
	// observe the new snapshot. No unlink-then-rename path or write-through
	// fallback is used; older unsupported filesystems keep the prior snapshot.
	type renameInfo struct {
		flags     uint32
		root      windows.Handle
		nameBytes uint32
		name      [1]uint16
	}
	nameOffset := unsafe.Offsetof(renameInfo{}.name)
	need := nameOffset + uintptr(len(target))*2
	if need < unsafe.Sizeof(renameInfo{}) {
		need = unsafe.Sizeof(renameInfo{})
	}
	buf := make([]byte, need)
	info := (*renameInfo)(unsafe.Pointer(&buf[0]))
	info.flags = windows.FILE_RENAME_REPLACE_IF_EXISTS | windows.FILE_RENAME_POSIX_SEMANTICS
	info.nameBytes = uint32((len(target) - 1) * 2)
	copy(unsafe.Slice(&info.name[0], len(target)), target)
	err = windows.SetFileInformationByHandle(h, windows.FileRenameInfoEx, &buf[0], uint32(len(buf)))
	runtime.KeepAlive(file)
	if err == nil {
		return nil
	}
	if errors.Is(err, windows.ERROR_INVALID_PARAMETER) || errors.Is(err, windows.ERROR_INVALID_FUNCTION) || errors.Is(err, windows.ERROR_NOT_SUPPORTED) {
		return os.Rename(src, dst)
	}
	return &os.LinkError{Op: "rename", Old: src, New: dst, Err: err}
}
