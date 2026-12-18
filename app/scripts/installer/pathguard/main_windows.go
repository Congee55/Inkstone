//go:build windows

package main

import (
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"os"
	"strings"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

type winFS struct{}

func (winFS) attrs(path string) (uint32, error) {
	p, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return 0, err
	}
	return windows.GetFileAttributes(p)
}

func (winFS) longName(path string) (string, error) {
	p, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return "", err
	}
	buf := make([]uint16, 1024)
	n, err := windows.GetLongPathName(p, &buf[0], uint32(len(buf)))
	if err != nil {
		return "", err
	}
	if n == 0 || n >= uint32(len(buf)) {
		return "", fs.ErrInvalid
	}
	return windows.UTF16ToString(buf[:n]), nil
}

func (winFS) volume(drive string) string {
	p, err := windows.UTF16PtrFromString(drive)
	const driveFixed = 3
	if err != nil || windows.GetDriveType(p) != driveFixed {
		return ""
	}
	d, _ := windows.UTF16PtrFromString(drive[:2])
	buf := make([]uint16, 4096)
	_, err = windows.QueryDosDevice(d, &buf[0], uint32(len(buf)))
	// SUBST and drive aliases resolve to paths in the object-manager
	// namespace rather than directly to a volume. Check the first target.
	name := strings.ToLower(windows.UTF16ToString(buf))
	tail, direct := strings.CutPrefix(name, "\\device\\")
	if err != nil || !direct || tail == "" || strings.ContainsRune(tail, '\\') {
		return ""
	}
	return tail
}

func (winFS) empty(path string) (bool, error) {
	dir, err := os.Open(path)
	if err != nil {
		return false, err
	}
	defer dir.Close()
	entries, err := dir.Readdirnames(1)
	if len(entries) != 0 {
		return false, nil
	}
	if errors.Is(err, io.EOF) {
		return true, nil
	}
	return false, err
}

func openData(path string, max int64) ([]byte, error) {
	p, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return nil, err
	}
	h, err := windows.CreateFile(p, windows.GENERIC_READ, windows.FILE_SHARE_READ, nil,
		windows.OPEN_EXISTING, windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return nil, err
	}
	file := os.NewFile(uintptr(h), path)
	defer file.Close()
	var info windows.ByHandleFileInformation
	if err := windows.GetFileInformationByHandle(h, &info); err != nil {
		return nil, err
	}
	if info.FileAttributes&(windows.FILE_ATTRIBUTE_DIRECTORY|windows.FILE_ATTRIBUTE_REPARSE_POINT) != 0 ||
		info.FileSizeHigh != 0 || uint64(info.FileSizeLow) > uint64(max) {
		return nil, fs.ErrInvalid
	}
	data, err := io.ReadAll(io.LimitReader(file, max+1))
	if int64(len(data)) > max {
		return nil, fs.ErrInvalid
	}
	return data, err
}

func (winFS) receiptMatches(path string) (bool, error) {
	data, err := openData(path, int64(len(receipt)))
	return string(data) == receipt, err
}

func known(id *windows.KNOWNFOLDERID) (string, error) {
	p, err := windows.KnownFolderPath(id, windows.KF_FLAG_DONT_VERIFY)
	return strings.TrimRight(p, "\\"), err
}

func systemContext() (context, error) {
	var c context
	var err error
	if c.local, err = known(windows.FOLDERID_LocalAppData); err != nil {
		return c, err
	}
	if c.profile, err = known(windows.FOLDERID_Profile); err != nil {
		return c, err
	}
	if c.profilesRoot, err = known(windows.FOLDERID_UserProfiles); err != nil {
		return c, err
	}
	for _, id := range []*windows.KNOWNFOLDERID{
		windows.FOLDERID_Windows,
		windows.FOLDERID_ProgramData,
		windows.FOLDERID_ProgramFiles,
		windows.FOLDERID_ProgramFilesX86,
		windows.FOLDERID_ProgramFilesX64,
		windows.FOLDERID_Public,
		windows.FOLDERID_RoamingAppData,
		windows.FOLDERID_LocalAppDataLow,
	} {
		p, err := known(id)
		if err != nil || p == "" {
			return c, fs.ErrInvalid
		}
		c.protected = append(c.protected, p)
	}
	for _, id := range []*windows.KNOWNFOLDERID{
		windows.FOLDERID_Desktop, windows.FOLDERID_Documents, windows.FOLDERID_Downloads,
		windows.FOLDERID_StartMenu, windows.FOLDERID_Startup, windows.FOLDERID_Programs,
	} {
		if p, err := known(id); err == nil && p != "" {
			c.exact = append(c.exact, p)
		}
	}
	f := winFS{}
	if !filePathOK(c.local, 240) || f.volume(c.local[:3]) == "" {
		return c, fs.ErrInvalid
	}
	profiles, err := otherProfiles(c.profile)
	c.profilesUncertain = err != nil
	c.protected = append(c.protected, profiles...)
	c.vaults, c.vaultUncertain = configuredVaults(f, stateHome(c))
	return c, nil
}

func otherProfiles(own string) ([]string, error) {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE,
		"SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\ProfileList",
		registry.ENUMERATE_SUB_KEYS|registry.QUERY_VALUE|registry.WOW64_64KEY)
	if err != nil {
		return nil, err
	}
	defer k.Close()
	keys, err := k.ReadSubKeyNames(-1)
	if err != nil {
		return nil, err
	}
	other := make([]string, 0, len(keys))
	for _, sid := range keys {
		if !strings.HasPrefix(strings.ToUpper(sid), "S-1-") {
			continue
		}
		pk, err := registry.OpenKey(k, sid, registry.QUERY_VALUE|registry.WOW64_64KEY)
		if err != nil {
			return nil, err
		}
		p, kind, err := pk.GetStringValue("ProfileImagePath")
		pk.Close()
		if errors.Is(err, registry.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		if kind == registry.EXPAND_SZ {
			p, err = registry.ExpandString(p)
			if err != nil {
				return nil, err
			}
		}
		p = strings.TrimRight(p, "\\")
		if p != "" && !same(p, own) {
			// Record the canonical spelling too when the profile is readable.
			// This does not follow links for an install operation; the
			// install destination has its own independent ancestor checks.
			other = append(other, p)
			if normal := canonicalLocal(winFS{}, p); normal != "" && !same(normal, p) {
				other = append(other, normal)
			}
		}
	}
	return other, nil
}

func canonicalLocal(f winFS, path string) string {
	if !filePathOK(path, 1024) || f.volume(path[:3]) == "" {
		return ""
	}
	for _, ancestor := range prefixes(path) {
		a, err := f.attrs(ancestor)
		if err != nil || a&attrReparse != 0 || a&attrDir == 0 {
			return ""
		}
	}
	long, _ := f.longName(path)
	return long
}

func configuredVaults(f winFS, home string) ([]string, bool) {
	// Do not traverse an unexpected link to discover a configuration
	// pointer. Only these two location records are opened, never notes.
	for _, ancestor := range prefixes(home) {
		found, code := inspectDirectory(f, ancestor)
		if code != ok {
			return nil, true
		}
		if !found {
			return nil, false
		}
	}
	var paths []string
	uncertain := false
	v2, status := inspectDirectory(f, home+"\\v2")
	if status != ok {
		uncertain = true
	}
	pointers := []string{home + "\\vault-location.json"}
	if v2 {
		pointers = append(pointers, home+"\\v2\\vault-location.json")
	}
	for _, name := range pointers {
		data, err := openData(name, 65536)
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		var location string
		if err != nil || json.Unmarshal(data, &location) != nil {
			uncertain = true
			continue
		}
		location = strings.TrimRight(location, "\\")
		if !filePathOK(location, 1024) {
			uncertain = true
			continue
		}
		paths = append(paths, location)
		if long := canonicalLocal(f, location); long != "" && !same(long, location) {
			paths = append(paths, long)
		}
	}
	return paths, uncertain
}

func main() {
	if err := windows.SetDefaultDllDirectories(windows.LOAD_LIBRARY_SEARCH_SYSTEM32); err != nil {
		os.Exit(pathIO)
	}
	// The parent sends the exact candidate via the child process environment
	// rather than interpolating a user string into a Windows command line.
	if len(os.Args) == 5 && os.Args[1] == "--inkstone-wizard" {
		os.Exit(runWizard(os.Args[2:]))
	}
	if len(os.Args) != 1 {
		os.Exit(badDestination)
	}
	c, err := systemContext()
	if err != nil {
		os.Exit(badLocal)
	}
	path := os.Getenv("INKSTONE_SETUP_PATH")
	op := mode(os.Getenv("INKSTONE_SETUP_MODE"))
	os.Exit(validation(c, path, op))
}
