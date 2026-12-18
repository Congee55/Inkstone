package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func tempVault(t *testing.T) (*vaultStore, string) {
	t.Helper()
	p := t.TempDir()
	config := filepath.Join(p, "profile")
	if err := os.Mkdir(config, 0700); err != nil {
		t.Fatal(err)
	}
	s, err := openVaultStore(config, filepath.Join(config, "Vault"))
	if err != nil {
		t.Fatal(err)
	}
	return s, p
}
func fixturePatch(title string, serial int) vaultPatch {
	n := map[string]any{"id": "note-123", "title": title, "doc": map[string]any{"type": "doc", "content": []any{
		map[string]any{"type": "image", "attrs": map[string]any{"src": "data:image/png;base64,YWJj", "alt": "图片.png"}},
		map[string]any{"type": "attachment", "attrs": map[string]any{"mime": "text/plain", "data": "ZmlsZS0x", "name": "附件.txt", "size": 6}},
		map[string]any{"type": "attachment", "attrs": map[string]any{"mime": "text/plain", "data": "ZmlsZS0x", "name": "副本.txt", "size": 6}},
		map[string]any{"type": "attachment", "attrs": map[string]any{"mime": "text/plain", "data": "", "name": "空文件.txt", "size": 0}},
	}}}
	b, _ := json.Marshal(n)
	m, _ := json.Marshal(map[string]any{"vaultId": "fixture", "serial": serial, "settings": map[string]any{"theme": "light"}})
	return vaultPatch{Meta: m, Notes: []json.RawMessage{b}}
}
func TestVaultMaterializesAndMovesActualFiles(t *testing.T) {
	s, home := tempVault(t)
	old := s.root
	patch := fixturePatch("原始笔记", 1)
	if err := s.writeVault(patch); err != nil {
		t.Fatal(err)
	}
	loc, err := s.info("note-123")
	if err != nil {
		t.Fatal(err)
	}
	if len(loc.Attachments) != 4 || loc.Attachments[1].Path != loc.Attachments[2].Path {
		t.Fatalf("unexpected attachments: %+v", loc.Attachments)
	}
	read := func(p string) []byte {
		t.Helper()
		b, err := os.ReadFile(p)
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	b := read(loc.NotePath)
	if bytes.Contains(b, []byte("YWJj")) || bytes.Contains(b, []byte("ZmlsZS0x")) || !bytes.Contains(b, []byte("原始笔记")) {
		t.Fatalf("note data wasn't separated: %s", b)
	}
	if string(read(loc.Attachments[1].Path)) != "file-1" || len(read(loc.Attachments[3].Path)) != 0 {
		t.Fatal("real binary attachments missing")
	}
	recovered, err := s.readNote("note-123")
	if err != nil {
		t.Fatal(err)
	}
	var want, got any
	json.Unmarshal(patch.Notes[0], &want)
	json.Unmarshal(recovered, &got)
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("rehydrated content differs: %s", recovered)
	}
	nonempty := filepath.Join(home, "no-overwrite")
	if err = os.Mkdir(nonempty, 0700); err != nil {
		t.Fatal(err)
	}
	sent := filepath.Join(nonempty, "existing.txt")
	os.WriteFile(sent, []byte("protect"), 0600)
	if err = s.relocate(nonempty); err == nil || string(read(sent)) != "protect" {
		t.Fatal("nonempty destination must be preserved")
	}
	newRoot := filepath.Join(home, "新笔记库")
	if err = os.Mkdir(newRoot, 0700); err != nil {
		t.Fatal(err)
	}
	if err = s.relocate(newRoot); err != nil {
		t.Fatal(err)
	}
	if s.root != newRoot {
		t.Fatal("path did not change")
	}
	s2, err := openVaultStore(s.configHome, old)
	if err != nil {
		t.Fatal(err)
	}
	loc2, err := s2.info("note-123")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(loc2.NotePath, newRoot) || !bytes.Equal(read(loc2.NotePath), b) {
		t.Fatal("moved note did not persist across app restart")
	}
	if !bytes.Equal(read(loc.NotePath), b) {
		t.Fatal("source was changed")
	}
	if err = s2.writeVault(fixturePatch("新位置保存", 2)); err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(read(loc2.NotePath), []byte("新位置保存")) || !bytes.Equal(read(loc.NotePath), b) {
		t.Fatal("save didn't target only new location")
	}
}
func TestVaultRejectsBadPathsAndHashMismatch(t *testing.T) {
	s, home := tempVault(t)
	if err := s.writeVault(fixturePatch("safe", 1)); err != nil {
		t.Fatal(err)
	}
	if _, err := s.readNote(".."); err == nil {
		t.Fatal("traversal was accepted")
	}
	loc, err := s.info("note-123")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(loc.Attachments[0].Path, []byte("modified"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = s.readNote("note-123"); err == nil {
		t.Fatal("modified blob passed checksum")
	}
	if err = s.writeVault(fixturePatch("should not overwrite", 2)); err == nil {
		t.Fatal("corrupt target attachment was overwritten")
	}
	there := filepath.Join(home, "target")
	if err = os.Mkdir(there, 0700); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(home, "link")
	if err = os.Symlink(there, link); err == nil {
		if err = s.relocate(link); err == nil {
			t.Fatal("symbolic link destination accepted")
		}
	}
}
func TestVaultReplaysInterruptedCommit(t *testing.T) {
	s, _ := tempVault(t)
	patch := fixturePatch("first", 1)
	if err := s.writeVault(patch); err != nil {
		t.Fatal(err)
	}
	// Simulate a crash after persisting a valid WAL but before metadata commit.
	j := fixturePatch("replayed", 2)
	var d any
	json.Unmarshal(j.Notes[0], &d)
	if err := s.transform(d, true, nil); err != nil {
		t.Fatal(err)
	}
	j.Notes[0], _ = json.Marshal(d)
	raw, _ := json.Marshal(j)
	if err := saveAtomic(filepath.Join(s.root, vaultJournal), raw); err != nil {
		t.Fatal(err)
	}
	index, err := s.index()
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(index.Meta, []byte(`"serial":2`)) {
		t.Fatalf("new commit did not apply: %s", index.Meta)
	}
	doc, err := s.readNote("note-123")
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(doc, []byte("replayed")) {
		t.Fatal("recovery did not materialize note")
	}
	if _, err = os.Stat(filepath.Join(s.root, vaultJournal)); !os.IsNotExist(err) {
		t.Fatal("journal was not cleared")
	}
}
