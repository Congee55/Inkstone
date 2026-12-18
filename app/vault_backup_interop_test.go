//go:build inkstone_archive_qa

package main

// Only tests/backup-archive.cjs invokes this adapter. It exercises the real
// native reader and writer on a Playwright-produced, entirely synthetic ZIP.
import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDesktopZIPInterchange(t *testing.T) {
	dir := os.Getenv("INKSTONE_TEST_ARCHIVE_DIR")
	if !filepath.IsAbs(dir) || filepath.Dir(dir) != filepath.Clean(os.TempDir()) || !strings.HasPrefix(filepath.Base(dir), "inkstone-archive-test-") {
		t.Fatal("expected the ephemeral backup-archive.cjs workspace")
	}
	s, _ := tempVault(t)
	in, err := s.restoreToNew(filepath.Join(dir, "archive.zip"), dir)
	if err != nil {
		t.Fatalf("restore browser ZIP: %v", err)
	}
	if in.Notes != 6 || in.Assets != 2 || !in.History {
		t.Fatal("browser ZIP did not include the expected notes/assets/history flag")
	}
	reopened := &vaultStore{root: in.Path, configHome: s.configHome}
	index, err := reopened.index()
	if err != nil || index.ReadOnly || len(index.IDs) != in.Notes {
		t.Fatal("restored browser ZIP could not be opened", err)
	}
	export := filepath.Join(dir, "out")
	if err = os.Mkdir(export, 0700); err != nil {
		t.Fatal(err)
	}
	out, err := reopened.archiveTo(export, true, false)
	if err != nil {
		t.Fatal("re-export from restored ZIP", err)
	}
	if out.Assets != in.Assets || out.Notes != in.Notes || out.VaultID != in.VaultID {
		t.Fatal("changing backend modified package identity")
	}
	t.Logf("browser -> native restore -> native ZIP: notes=%d assets=%d", out.Notes, out.Assets)
}
