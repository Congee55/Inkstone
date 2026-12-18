//go:build windows

package webviewloader

import (
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/sys/windows"
)

// Do not let a registry string turn a note app into an arbitrary DLL loader.
// Derive trusted roots from Windows Known Folders, not process environment.
func approvedEvergreenDLL(name string) (string, error) {
	if !filepath.IsAbs(name) || strings.HasPrefix(name, `\\`) {
		return "", errNoClientDLLFound
	}
	for _, id := range []*windows.KNOWNFOLDERID{windows.FOLDERID_ProgramFiles, windows.FOLDERID_ProgramFilesX86, windows.FOLDERID_LocalAppData} {
		base, err := windows.KnownFolderPath(id, 0)
		if err != nil {
			continue
		}
		if p, ok := evergreenDLLUnder(name, filepath.Join(base, "Microsoft", "EdgeWebView", "Application")); ok {
			return p, nil
		}
	}
	return "", errNoClientDLLFound
}

func evergreenDLLUnder(name, root string) (string, bool) {
	// The registry spelling must target the expected subtree before touching the
	// filesystem (and must still be inside it after reparse-point resolution).
	rel, err := filepath.Rel(root, name)
	if err != nil || !runtimeRelativeDLL(rel) {
		return "", false
	}
	rootCanonical, err := filepath.EvalSymlinks(root)
	if err != nil || !strings.EqualFold(root, rootCanonical) || strings.HasPrefix(rootCanonical, `\\`) {
		return "", false
	}
	folderCanonical, err := filepath.EvalSymlinks(filepath.Join(root, strings.Split(rel, string(os.PathSeparator))[0]))
	if err != nil {
		return "", false
	}
	child, err := filepath.Rel(rootCanonical, folderCanonical)
	if err != nil || strings.ContainsRune(child, os.PathSeparator) || !strings.EqualFold(child, strings.Split(rel, string(os.PathSeparator))[0]) {
		return "", false
	}
	whole, err := filepath.EvalSymlinks(name)
	if err != nil {
		return "", false
	}
	verified, err := filepath.Rel(rootCanonical, whole)
	if err != nil || !strings.EqualFold(rel, verified) || !runtimeRelativeDLL(verified) {
		return "", false
	}
	info, err := os.Stat(whole)
	if err != nil || !info.Mode().IsRegular() {
		return "", false
	}
	return whole, true
}

func runtimeRelativeDLL(relative string) bool {
	parts := strings.Split(relative, string(os.PathSeparator))
	if len(parts) != 4 || strings.HasPrefix(parts[0], ".") || !strings.EqualFold(parts[1], "EBWebView") ||
		!strings.EqualFold(parts[2], "x64") || !strings.EqualFold(parts[3], "EmbeddedBrowserWebView.dll") {
		return false
	}
	if strings.Count(parts[0], ".") != 3 {
		return false
	}
	for _, r := range parts[0] {
		if r != '.' && (r < '0' || r > '9') {
			return false
		}
	}
	_, err := parseVersion(parts[0])
	return err == nil
}
