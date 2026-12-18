//go:build windows

package main

import (
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/sys/windows/registry"
)

const desktopInstallKey = `Software\Microsoft\Windows\CurrentVersion\Uninstall\InkstoneNote.9cfb8816`

// No renderer-supplied executable, path, registry key or command. Never
// follow a registry path: inspect only a tiny receipt next to this binary.
func desktopUpdateEdition() string {
	exe, err := os.Executable()
	if err != nil {
		return "unknown"
	}
	return desktopUpdateEditionAt(exe)
}
func desktopUpdateEditionAt(exe string) string {
	var err error
	if !strings.EqualFold(filepath.Base(exe), "Inkstone.exe") || guardFile(exe, false) != nil {
		return "unknown"
	}
	dir := filepath.Dir(exe)
	receipt, readErr := readChecked(filepath.Join(dir, ".inkstone-program"), 64)
	var location, marker string
	k, err := registry.OpenKey(registry.CURRENT_USER, desktopInstallKey, registry.QUERY_VALUE|registry.WOW64_64KEY)
	if err == nil {
		defer k.Close()
		var kind uint32
		if marker, kind, err = k.GetStringValue("InstallMarker"); err != nil || kind != registry.SZ {
			return "unknown"
		}
		if location, kind, err = k.GetStringValue("InstallLocation"); err != nil || kind != registry.SZ {
			return "unknown"
		}
	}
	return desktopEdition(dir, location, marker, err, receipt, readErr)
}
