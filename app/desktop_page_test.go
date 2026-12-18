package main

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestDesktopPageRefreshLeavesProfileUntouched(t *testing.T) {
	root := t.TempDir()
	profile := filepath.Join(root, "Profile")
	if err := os.Mkdir(profile, 0700); err != nil {
		t.Fatal(err)
	}
	saved := filepath.Join(profile, "notebook-sentinel.bin")
	if err := os.WriteFile(saved, []byte("retained"), 0600); err != nil {
		t.Fatal(err)
	}
	dst, err := prepareDesktopPage(root, []byte("older"))
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(dst, []byte(strings.Repeat("stale renderer", 65536)), 0600); err != nil {
		t.Fatal(err)
	}
	dst, err = prepareDesktopPage(root, []byte("current"))
	if err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(dst)
	if err != nil || string(got) != "current" {
		t.Fatalf("renderer %q, %v", got, err)
	}
	got, err = os.ReadFile(saved)
	if err != nil || string(got) != "retained" {
		t.Fatalf("profile %q, %v", got, err)
	}
}
func TestDesktopPageRefusesRedirectedDirectory(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symbolic links may require Windows developer mode")
	}
	root, other := t.TempDir(), t.TempDir()
	if err := os.Symlink(other, filepath.Join(root, "app")); err != nil {
		t.Fatal(err)
	}
	if _, err := prepareDesktopPage(root, []byte("renderer")); err == nil {
		t.Fatal("redirected directory accepted")
	}
	if _, err := os.Lstat(filepath.Join(other, "index.html")); !os.IsNotExist(err) {
		t.Fatalf("altered the foreign directory: %v", err)
	}
}
