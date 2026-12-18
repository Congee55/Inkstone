package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func archiveFixture(t *testing.T) (*vaultStore, string) {
	t.Helper()
	s, folder := tempVault(t)
	data := bytes.Repeat([]byte("abc"), 3000)
	id := archiveHash(data) + ".txt"
	if err := s.putAsset(id, data); err != nil {
		t.Fatal(err)
	}
	historical := []byte("history only")
	historicID := archiveHash(historical) + ".txt"
	if err := s.putAsset(historicID, historical); err != nil {
		t.Fatal(err)
	}
	asset := func(ref string, size int) map[string]any {
		return map[string]any{"type": "attachment", "attrs": map[string]any{"name": "资料.txt", "assetId": ref, "size": size, "mime": "text/plain", "open": false}}
	}
	doc := map[string]any{"type": "doc", "content": []any{asset(id, len(data)), asset(id, len(data)), map[string]any{"type": "paragraph", "content": []any{map[string]any{"type": "text", "text": "中文会议"}}}}}
	history := map[string]any{"type": "doc", "content": []any{asset(historicID, len(historical))}}
	n := map[string]any{"id": "note-a", "title": "会议", "folder": "文档/会议", "doc": doc, "tags": []string{"重要", "待办"}, "versions": []any{map[string]any{"at": 100, "title": "早期", "doc": history}}, "apiKey": "NEVER_EXPOSE_NOTE_AUTH", "revision": 2, "schemaVersion": 2}
	raw, _ := json.Marshal(n)
	n["id"] = "note-b"
	n["trash"] = true
	n["deleted"] = 1024
	trashed, _ := json.Marshal(n)
	m := json.RawMessage(`{"vaultId":"backup-test","serial":1,"current":"note-a","folders":["文档","文档/会议"],"tabs":["note-a"],"sidebar":true,"folderTrash":[{"root":"归档","folders":["归档"],"ids":["note-b"],"at":1024}],"settings":{"theme":"dark","apiKey":"NEVER_EXPOSE_SETTINGS_AUTH","aiEndpoint":"https://example.com","password":"bad"},"syncBases":{"token":"NEVER_EXPOSE_SYNC_AUTH"},"localNamespace":"old-private-device"}`)
	if err := s.writeVault(vaultPatch{Meta: m, Notes: []json.RawMessage{raw, trashed}}); err != nil {
		t.Fatal(err)
	}
	dest := filepath.Join(folder, "备份")
	if err := os.Mkdir(dest, 0700); err != nil {
		t.Fatal(err)
	}
	return s, dest
}
func archiveContents(t *testing.T, path string) map[string][]byte {
	t.Helper()
	z, e := zip.OpenReader(path)
	if e != nil {
		t.Fatal(e)
	}
	defer z.Close()
	got := map[string][]byte{}
	for _, entry := range z.File {
		r, e := entry.Open()
		if e != nil {
			t.Fatal(e)
		}
		data, e := io.ReadAll(r)
		if e != nil {
			t.Fatal(e)
		}
		r.Close()
		got[entry.Name] = data
	}
	return got
}
func TestArchiveRoundTripAndOmissions(t *testing.T) {
	s, dir := archiveFixture(t)
	for _, withHistory := range []bool{true, false} {
		r, e := s.archiveTo(dir, withHistory, false)
		if e != nil {
			t.Fatal(e)
		}
		expected := 1
		if withHistory {
			expected++
		}
		if r.Notes != 2 || r.Assets != expected || r.History != withHistory {
			t.Fatalf("unexpected coverage %+v", r)
		}
		files := archiveContents(t, r.Path)
		if len(files) != 4+expected {
			t.Fatalf("duplicate assets or missing entries: %d", len(files))
		}
		for k, b := range files {
			if bytes.Contains(b, []byte("NEVER_EXPOSE")) || bytes.Contains(b, []byte("old-private-device")) || bytes.Contains(b, []byte("aiEndpoint")) {
				t.Fatalf("private fields leaked to %s", k)
			}
		}
		if withHistory != bytes.Contains(files["notes/note-a.json"], []byte("早期")) {
			t.Fatal("historical version selection ignored")
		}
		orig := s.root
		out, e := s.restoreToNew(r.Path, dir)
		if e != nil {
			t.Fatal(e)
		}
		if out.Path == s.root || s.root != orig {
			t.Fatal("restore switched active vault early")
		}
		restored := &vaultStore{root: out.Path}
		index, e := restored.index()
		if e != nil || index.ReadOnly || len(index.IDs) != 2 {
			t.Fatalf("restored vault unreadable: %v %+v", e, index)
		}
		got, e := restored.readNote("note-a")
		if e != nil {
			t.Fatal(e)
		}
		if !bytes.Contains(got, []byte("重要")) || !bytes.Contains(got, []byte("文档/会议")) || !bytes.Contains(got, []byte("中文会议")) {
			t.Fatal("restored metadata or note changed")
		}
		if !bytes.Contains(index.Meta, []byte("restored-")) || !bytes.Contains(index.Meta, []byte("归档")) {
			t.Fatal("device namespace or trash metadata missing")
		}
		if !bytes.Contains(files["notes/note-b.json"], []byte(`"trash":true`)) {
			t.Fatal("trash lost")
		}
		for name, data := range files {
			if strings.HasPrefix(name, "attachments/") {
				copy, e := os.ReadFile(filepath.Join(out.Path, filepath.FromSlash(name)))
				if e != nil || !bytes.Equal(copy, data) {
					t.Fatal("attachment did not roundtrip")
				}
			}
		}
		if err := s.useRestored(out.Path); err != nil {
			t.Fatal(err)
		}
		if s.root != orig {
			t.Fatal("current writes redirected into restored vault")
		}
		reopened, err := openVaultStore(s.configHome, s.root)
		if err != nil || reopened.root != out.Path {
			t.Fatal("new library pointer not active on next start", err)
		}
		t.Logf("verified notes=%d assets=%d history=%v bytes=%d old root unchanged", out.Notes, out.Assets, out.History, out.Bytes)
	}
}
func TestArchiveRejectsCorruptionAndTraversal(t *testing.T) {
	s, dir := archiveFixture(t)
	original, e := s.archiveTo(dir, true, false)
	if e != nil {
		t.Fatal(e)
	}
	sentinel := filepath.Join(dir, "do-not-overwrite")
	if e = os.WriteFile(sentinel, []byte("keep"), 0600); e != nil {
		t.Fatal(e)
	}
	prior, _ := os.ReadFile(filepath.Join(s.root, vaultState))
	for _, bad := range []string{"hash", "missing", "duplicate", "traversal", "unsupported", "changed-source"} {
		files := archiveContents(t, original.Path)
		switch bad {
		case "hash":
			files["notes/note-a.json"][0]++
		case "missing":
			delete(files, "notes/note-b.json")
		case "traversal":
			files["../do-not-overwrite"] = []byte("damage")
		case "unsupported":
			files["manifest.json"] = bytes.Replace(files["manifest.json"], []byte(`"version":2`), []byte(`"version":3`), 1)
		case "changed-source":
			files["meta.json"] = bytes.Replace(files["meta.json"], []byte("backup-test"), []byte("other-vault"), 1)
		}
		path := filepath.Join(dir, "bad-"+bad+".zip")
		f, e := os.Create(path)
		if e != nil {
			t.Fatal(e)
		}
		z := zip.NewWriter(f)
		for name, data := range files {
			w, e := z.Create(name)
			if e != nil {
				t.Fatal(e)
			}
			w.Write(data)
		}
		if bad == "duplicate" {
			w, _ := z.Create("meta.json")
			w.Write(files["meta.json"])
		}
		if e = z.Close(); e != nil {
			t.Fatal(e)
		}
		f.Close()
		if _, e = s.restoreToNew(path, dir); e == nil {
			t.Fatalf("accepted %s", bad)
		}
		top, _ := os.ReadDir(dir)
		for _, entry := range top {
			if entry.IsDir() {
				t.Fatal("failure left an active or partial restore visible")
			}
		}
		content, _ := os.ReadFile(sentinel)
		now, _ := os.ReadFile(filepath.Join(s.root, vaultState))
		if string(content) != "keep" || !bytes.Equal(now, prior) {
			t.Fatal("damaged ZIP changed unrelated files")
		}
	}
	if _, e = s.archiveTo(s.root, true, false); e == nil {
		t.Fatal("recursive backup accepted")
	}
}
func TestArchiveScheduleDoesNotDeleteForeignFiles(t *testing.T) {
	s, dir := archiveFixture(t)
	if p, e := s.backupPolicy(); e != nil || p.Enabled {
		t.Fatal("automatic backups must be opt-in", e)
	}
	now := time.Unix(1800000000, 0)
	p, e := s.configureBackups(true, dir, 1, 1, true)
	if e != nil || !p.Enabled {
		t.Fatal(e)
	}
	first, e := s.runScheduledBackup(now)
	if e != nil || first.Path == "" {
		t.Fatal(e)
	}
	if second, e := s.runScheduledBackup(now.Add(15 * time.Minute)); e != nil || second.Path != "" {
		t.Fatal("ran before interval", e)
	}
	foreign := filepath.Join(dir, "Inkstone-Auto-20260101-120000-123.zip")
	if e = os.WriteFile(foreign, []byte("foreign"), 0600); e != nil {
		t.Fatal(e)
	}
	// Remove one history asset, then attempt a due backup. Do not rotate the
	// prior known-good ZIP even though the interval elapsed.
	path := filepath.Join(s.root, attachmentDir, archiveHash([]byte("history only"))+".txt")
	if e = os.Rename(path, path+".missing"); e != nil {
		t.Fatal(e)
	}
	if _, e = s.runScheduledBackup(now.Add(time.Hour)); e == nil {
		t.Fatal("missing asset accepted")
	}
	if _, e = verifyArchive(first.Path, ""); e != nil {
		t.Fatal("last good package lost")
	}
	if e = os.Rename(path+".missing", path); e != nil {
		t.Fatal(e)
	}
	next, e := s.runScheduledBackup(now.Add(2 * time.Hour))
	if e != nil || next.Path == "" {
		t.Fatal(e)
	}
	if _, e = os.Stat(first.Path); !os.IsNotExist(e) {
		t.Fatal("own verified predecessor not rotated")
	}
	if e = os.WriteFile(next.Path, []byte("user replaced this file"), 0600); e != nil {
		t.Fatal(e)
	}
	if _, e = s.runScheduledBackup(now.Add(3 * time.Hour)); e != nil {
		t.Fatal(e)
	}
	for _, p := range []string{next.Path, foreign} {
		if _, e = os.Stat(p); e != nil {
			t.Fatal("removed changed/foreign file", e)
		}
	}
	if _, e = s.configureBackups(false, "", 24, 7, true); e != nil {
		t.Fatal(e)
	}
	if r, e := s.runScheduledBackup(now.Add(4 * 24 * time.Hour)); e != nil || r.Path != "" {
		t.Fatal("backup still active")
	}
}

func TestMigrationResumeWithoutOriginalWrites(t *testing.T) {
	s, _ := archiveFixture(t)
	home := s.configHome
	legacy := s.root
	marker := filepath.Join(legacy, vaultMarker)
	if err := os.WriteFile(marker, []byte(legacyVaultSignature), 0600); err != nil {
		t.Fatal(err)
	}
	oldData, err := os.ReadFile(filepath.Join(legacy, noteDir, "note-a.json"))
	if err != nil {
		t.Fatal(err)
	}
	oldData = bytes.ReplaceAll(oldData, []byte(`"assetId"`), []byte(`"inkstoneDiskFile"`))
	if err = os.WriteFile(filepath.Join(legacy, noteDir, "note-a.json"), oldData, 0600); err != nil {
		t.Fatal(err)
	}
	config := filepath.Join(home, "v2")
	if e := os.Mkdir(config, 0700); e != nil {
		t.Fatal(e)
	}
	stop := errors.New("interrupt migration checkpoint")
	if _, e := migrateLegacyVault(config, legacy, func(n int) error {
		if n == 2 {
			return stop
		}
		return nil
	}); !errors.Is(e, stop) {
		t.Fatal(e)
	}
	if _, e := os.Lstat(filepath.Join(config, "vault-location.json")); !os.IsNotExist(e) {
		t.Fatal("early commit")
	}
	saved, err := os.ReadFile(filepath.Join(config, migrationFile))
	if err != nil {
		t.Fatal(err)
	}
	var state migrationProgress
	if json.Unmarshal(saved, &state) != nil || state.Copied != 2 || state.Verified {
		t.Fatal("wrong checkpoint")
	}
	migrated, err := openV2VaultStore(home, legacy)
	if err != nil || migrated.root != state.Stage || migrated.readOnly != "" {
		t.Fatalf("resume failed: %v %#v", err, migrated)
	}
	newNote, err := os.ReadFile(filepath.Join(migrated.root, noteDir, "note-a.json"))
	if err != nil || bytes.Contains(newNote, []byte(diskRef)) || !bytes.Contains(newNote, []byte("assetId")) {
		t.Fatal("source references were not upgraded", err)
	}
	oldStill, err := os.ReadFile(filepath.Join(legacy, noteDir, "note-a.json"))
	if err != nil || !bytes.Equal(oldStill, oldData) {
		t.Fatal("changed old note")
	}
	if b, _ := os.ReadFile(marker); string(b) != legacyVaultSignature {
		t.Fatal("upgraded source marker")
	}
	again, err := openV2VaultStore(home, legacy)
	if err != nil || again.root != migrated.root {
		t.Fatal("not reopened", err)
	}
	if err = checkVaultPath(legacy); err == nil {
		t.Fatal("old vault treated as a writable v2 target")
	}
	t.Log("migration checkpoint 2, resumed in the same trial copy; v1 note bytes unchanged")
}
