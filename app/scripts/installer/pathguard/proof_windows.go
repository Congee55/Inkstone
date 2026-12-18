//go:build windows

package main

import (
	"errors"
	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
	"io/fs"
	"os"
	"strconv"
	"strings"
)

var minimumKB = "32768" // overridden from the actual payload size at build time

const uninstallKey = "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\InkstoneNote.9cfb8816"

// Obtain the right to create a subdirectory on the nearest existing parent.
// This changes nothing on disk (including for /CHECK and Cancel).
func capacity(path string) int {
	parent := path
	for {
		a, err := (winFS{}).attrs(parent)
		if err == nil {
			if a&attrDir == 0 || a&attrReparse != 0 {
				return wrongType
			}
			break
		}
		if !errors.Is(err, fs.ErrNotExist) || len(parent) <= 3 {
			return pathIO
		}
		n := strings.LastIndexByte(parent, '\\')
		if n <= 2 {
			parent = path[:3]
		} else {
			parent = parent[:n]
		}
	}
	p, e := windows.UTF16PtrFromString(parent)
	if e != nil {
		return badSyntax
	}
	h, err := windows.CreateFile(p, 0x4, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE, nil,
		windows.OPEN_EXISTING, windows.FILE_FLAG_BACKUP_SEMANTICS|windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return notWritable
	}
	windows.CloseHandle(h)
	var free uint64
	if windows.GetDiskFreeSpaceEx(p, &free, nil, nil) != nil {
		return pathIO
	}
	required, err := strconv.ParseUint(minimumKB, 10, 32)
	if err != nil || required == 0 {
		return pathIO
	}
	if free < required*1024 {
		return noSpace
	}
	return ok
}

func hashProgram(path string) (string, error) {
	p, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return "", err
	}
	h, err := windows.CreateFile(p, windows.GENERIC_READ, windows.FILE_SHARE_READ, nil,
		windows.OPEN_EXISTING, windows.FILE_FLAG_OPEN_REPARSE_POINT|windows.FILE_FLAG_SEQUENTIAL_SCAN, 0)
	if err != nil {
		return "", err
	}
	file := os.NewFile(uintptr(h), path)
	defer file.Close()
	var info windows.ByHandleFileInformation
	if err := windows.GetFileInformationByHandle(h, &info); err != nil {
		return "", err
	}
	if info.FileAttributes&(attrDir|attrReparse) != 0 || info.NumberOfLinks != 1 || info.FileSizeHigh != 0 || info.FileSizeLow > 256<<20 {
		return "", fs.ErrInvalid
	}
	return streamSHA(file)
}

func validation(c context, path string, op mode) int {
	if code := inspect(winFS{}, c, path, op); code != ok {
		return code
	}
	if op != first {
		k, err := registry.OpenKey(registry.CURRENT_USER, uninstallKey, registry.QUERY_VALUE|registry.WOW64_64KEY)
		if err != nil {
			return 18005
		}
		defer k.Close()
		value := func(name string) string {
			v, t, e := k.GetStringValue(name)
			if e != nil || t != registry.SZ {
				return ""
			}
			return v
		}
		if value("InstallMarker") != strings.TrimSpace(receipt) || !same(value("InstallLocation"), path) ||
			!strings.EqualFold(value("UninstallString"), "\""+path+"\\Uninstall.exe\"") {
			return 18004
		}
		proof, t, err := k.GetStringValue("PayloadSHA256")
		if (err != nil && !errors.Is(err, registry.ErrNotExist)) || (err == nil && t != registry.SZ) {
			return wrongPayload
		}
		if op == post && proof == "" {
			return wrongPayload
		}
		if code := verifyPayload(value("DisplayVersion"), proof, op == post, func(name string) (string, error) {
			return hashProgram(path + "\\" + name)
		}); code != ok {
			return code
		}
	}
	if op != remove && op != post {
		return capacity(path)
	}
	return ok
}
