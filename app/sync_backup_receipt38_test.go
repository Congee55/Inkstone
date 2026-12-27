package main

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// The current scheduler stores verified incremental snapshots, not ZIP files.
// Exercise the user restore-as-copy path when a source note or attachment vanishes.
func TestSyncBackupIndependence38(t *testing.T) {
	s, dir := archiveFixture(t)
	p, e := s.configureBackups(true, dir, 1, 1, true)
	if e != nil {
		t.Fatal(e)
	}
	now := time.Now()
	first, e := s.runScheduledBackup(now)
	if e != nil || first.Notes != 2 || !first.History || first.SnapshotID == "" {
		t.Fatalf("initial snapshot: %+v %v", first, e)
	}
	protected := []byte("history only")
	id := archiveHash(protected) + ".txt"
	if e = os.Remove(filepath.Join(s.root, attachmentDir, id)); e != nil {
		t.Fatal(e)
	}
	if e = os.Remove(filepath.Join(s.root, noteDir, "note-b.json")); e != nil {
		t.Fatal(e)
	}
	if r, e := s.runScheduledBackup(now.Add(2 * time.Hour)); e == nil || r.SnapshotID != "" {
		t.Fatalf("missing local note accepted: %+v %v", r, e)
	}
	recovered, e := s.l30recover(p, first.SnapshotID, t.TempDir())
	if e != nil || recovered.Notes != 2 || !recovered.History || recovered.Path == s.root {
		t.Fatalf("restore as copy: %+v %v", recovered, e)
	}
	data, e := os.ReadFile(filepath.Join(recovered.Path, attachmentDir, id))
	if e != nil || !bytes.Equal(data, protected) {
		t.Fatal("missing historical attachment in recovered copy", e)
	}
	if _, e = os.Stat(filepath.Join(recovered.Path, noteDir, "note-b.json")); e != nil {
		t.Fatal(e)
	}
	if _, e = os.Stat(filepath.Join(s.root, noteDir, "note-b.json")); !os.IsNotExist(e) {
		t.Fatal("recovery changed original fixture")
	}
}
