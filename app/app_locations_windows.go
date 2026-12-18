//go:build windows

package main

import (
	"errors"
	"os"
	"path/filepath"

	webview "github.com/jchv/go-webview2"
	"golang.org/x/sys/windows"
)

// Fixed kinds, derived from this instance or the active vault. The bridge
// deliberately accepts no file path and does not start or inspect OpenCode.
type appFileLocation struct {
	Kind    string `json:"kind"`
	Path    string `json:"path,omitempty"`
	CanOpen bool   `json:"canOpen"`
	State   string `json:"state,omitempty"`
}

func appFileLocations(configHome string, get func() (*vaultStore, error)) []appFileLocation {
	rows := make([]appFileLocation, 0, 8)
	add := func(kind, path, open, state string) {
		if !filepath.IsAbs(path) {
			path = ""
		}
		rows = append(rows, appFileLocation{Kind: kind, Path: path, CanOpen: path != "" && open != "" && guardDir(open) == nil, State: state})
	}
	exe, _ := os.Executable()
	home := filepath.Dir(exe)
	add("program", home, home, "")
	add("application", configHome, configHome, "")
	profile := filepath.Join(configHome, "Profile")
	add("profile", profile, profile, "")
	downloads, _ := windows.KnownFolderPath(windows.FOLDERID_Downloads, windows.KF_FLAG_DONT_VERIFY)
	add("downloads", downloads, downloads, "")
	opencode := agentManagedPath()
	state := "absent"
	if opencode != "" && guardFile(opencode, false) == nil {
		state = "present"
	}
	add("opencode", opencode, filepath.Dir(opencode), state)
	if state == "absent" {
		if found, err := agentFind(""); err == nil {
			add("opencodeDetected", found, filepath.Dir(found), "")
		}
	}
	store, err := get()
	if err != nil {
		add("backup", "", "", "unavailable")
		return rows
	}
	policy, err := store.backupPolicy()
	if err != nil {
		add("backup", "", "", "unavailable")
		return rows
	}
	backupState := "disabled"
	if policy.Enabled {
		backupState = "enabled"
	}
	add("backup", policy.Dir, policy.Dir, backupState)
	if n := len(policy.Files); n != 0 {
		latest := policy.Files[n-1].Name
		if autoFileName.MatchString(latest) && filepath.IsAbs(policy.Dir) {
			path := filepath.Join(policy.Dir, latest)
			if guardFile(path, false) == nil {
				add("backupLast", path, policy.Dir, "")
			}
		}
	}
	return rows
}

func registerAppFileLocations(app webview.WebView, configHome string, get func() (*vaultStore, error)) error {
	rows := func() []appFileLocation { return appFileLocations(configHome, get) }
	if err := app.Bind("inkAppFileLocations", rows); err != nil {
		return err
	}
	return app.Bind("inkAppOpenFileLocation", func(kind string) error {
		for _, item := range rows() {
			if item.Kind != kind || !item.CanOpen {
				continue
			}
			dir := item.Path
			if kind == "opencode" || kind == "opencodeDetected" || kind == "backupLast" {
				dir = filepath.Dir(dir)
			}
			return openDirectoryAt(uintptr(app.Window()), dir)
		}
		return errors.New("此位置目前无法在资源管理器中打开")
	})
}
