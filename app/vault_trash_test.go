package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func trashFixture(t *testing.T) (*vaultStore, trashRequest) {
	t.Helper()
	s, _ := tempVault(t)
	seed := fixturePatch("原文", 9)
	seed.Meta = json.RawMessage(`{"vaultId":"fixture","serial":9,"current":"note-123","settings":{"theme":"dark"},"tabs":["note-123"],"recent":["trash-a","note-123","trash-b"],"noteOrder":["note-123","trash-b","trash-a"],"folderTrash":[{"root":"旧目录","ids":["trash-a"]}]}`)
	// The deleted note and an unrelated active note share identical blobs.
	raw := bytes.Replace(seed.Notes[0], []byte(`"id":"note-123"`), []byte(`"id":"trash-a","trash":true,"deleted":700,"updated":700`), 1)
	seed.Notes = append(seed.Notes, raw, json.RawMessage(`{"id":"trash-b","trash":true,"updated":600,"doc":{"type":"doc"},"versions":[{"title":"旧文"}]}`))
	if err := s.writeVault(seed); err != nil {
		t.Fatal(err)
	}
	return s, trashRequest{VaultID: "fixture", Serial: 9, Batches: 1, Targets: []trashTarget{{ID: "trash-a", Updated: 700, Deleted: 700}, {ID: "trash-b", Updated: 600}}}
}

func TestVaultTrashDurableAndScopeLimited(t *testing.T) {
	s, req := trashFixture(t)
	active, err := s.readNote("note-123")
	if err != nil {
		t.Fatal(err)
	}
	other := filepath.Join(s.root, noteDir, "misc.txt")
	if err := os.WriteFile(other, []byte("keep"), 0600); err != nil {
		t.Fatal(err)
	}
	if rev, err := s.clearTrash(req); err != nil || rev != 10 {
		t.Fatalf("clear: rev=%d err=%v", rev, err)
	}
	reopened, err := openVaultStore(s.configHome, s.root)
	if err != nil {
		t.Fatal(err)
	}
	idx, err := reopened.index()
	if err != nil || !reflect.DeepEqual(idx.IDs, []string{"note-123"}) {
		t.Fatalf("reopened: %+v %v", idx, err)
	}
	for _, sub := range []string{`"folderTrash":[]`, `"tabs":["note-123"]`, `"noteOrder":["note-123"]`, `"recent":["note-123"]`, `"theme":"dark"`, `"serial":10`} {
		if !bytes.Contains(idx.Meta, []byte(sub)) {
			t.Fatalf("missing %s in %s", sub, idx.Meta)
		}
	}
	if actual, err := reopened.readNote("note-123"); err != nil || !bytes.Equal(active, actual) {
		t.Fatalf("shared assets or active note were modified: %v", err)
	}
	if b, err := os.ReadFile(other); err != nil || string(b) != "keep" {
		t.Fatal("unrelated file was changed")
	}
	for _, n := range req.Targets {
		a, b := s.trashPaths(n.ID)
		for _, p := range []string{a, b, filepath.Join(s.root, vaultJournal)} {
			if _, err := os.Lstat(p); !os.IsNotExist(err) {
				t.Fatalf("trash file still exists: %s", p)
			}
		}
	}
	if _, err := s.clearTrash(req); err == nil {
		t.Fatal("stale request accepted again")
	}
}

func TestVaultTrashPreflightsEntireBatch(t *testing.T) {
	s, req := trashFixture(t)
	reject := func(r trashRequest) {
		t.Helper()
		if _, err := s.clearTrash(r); err == nil {
			t.Fatalf("unexpectedly accepted %+v", r)
		}
		idx, err := s.index()
		if err != nil || len(idx.IDs) < 3 || !bytes.Contains(idx.Meta, []byte(`"serial":9`)) {
			t.Fatalf("invalid request changed data: %v %+v", err, idx)
		}
	}
	for _, id := range []string{"../other", "note-123", "trash-a", "missing", "nul", "con", ""} {
		copy := req
		copy.Targets = []trashTarget{req.Targets[0], {ID: id}}
		reject(copy)
	}
	copy := req
	copy.Serial = 8
	reject(copy)
	copy = req
	copy.VaultID = "another"
	reject(copy)
	copy = req
	copy.Batches = 0
	reject(copy)
	copy = req
	copy.Targets = []trashTarget{req.Targets[0], {ID: "trash-b", Updated: 598}}
	reject(copy)
	second, _ := s.trashPaths("trash-b")
	for _, body := range []string{
		`{"id":"trash-b","updated":600,"trash":false}`,
		`{"id":"not-this-note","updated":600,"trash":true}`,
		`{"id":"trash-b","trash":true,"updated":601}`,
	} {
		if err := saveAtomic(second, []byte(body)); err != nil {
			t.Fatal(err)
		}
		reject(req)
	}
}

func TestVaultTrashRecoveryBeforeAndAfterCommit(t *testing.T) {
	for _, commit := range []bool{false, true} {
		s, req := trashFixture(t)
		j, next, err := s.prepareTrash(req)
		if err != nil {
			t.Fatal(err)
		}
		journal, _ := json.Marshal(vaultCommit{Trash: j})
		if err = saveAtomic(filepath.Join(s.root, vaultJournal), journal); err != nil {
			t.Fatal(err)
		}
		for _, n := range req.Targets {
			active, staged := s.trashPaths(n.ID)
			if err = os.Rename(active, staged); err != nil {
				t.Fatal(err)
			}
			if !commit {
				break // Interrupted while staging the first note.
			}
		}
		if commit {
			if err := saveAtomic(filepath.Join(s.root, vaultState), next); err != nil {
				t.Fatal(err)
			}
			_, first := s.trashPaths(req.Targets[0].ID)
			if err := os.Remove(first); err != nil {
				t.Fatal(err)
			}
		}
		idx, err := s.index()
		want := 3
		if commit {
			want = 1
		}
		if err != nil || len(idx.IDs) != want {
			t.Fatalf("wrong recovery direction: commit=%t ids=%+v err=%v", commit, idx.IDs, err)
		}
		again, err := s.index()
		if err != nil || !reflect.DeepEqual(again, idx) {
			t.Fatal("recovery is not idempotent")
		}
		for _, n := range req.Targets {
			_, staged := s.trashPaths(n.ID)
			if _, err := os.Lstat(staged); !os.IsNotExist(err) {
				t.Fatal("recovery left a staged file")
			}
		}
	}
}

func TestVaultTrashEmptyFolderOnly(t *testing.T) {
	s, _ := tempVault(t)
	seed := fixturePatch("保留", 1)
	seed.Meta = json.RawMessage(`{"vaultId":"fixture","serial":1,"current":"note-123","folderTrash":[{"root":"空目录","ids":[]}]}`)
	if err := s.writeVault(seed); err != nil {
		t.Fatal(err)
	}
	if _, err := s.clearTrash(trashRequest{VaultID: "fixture", Serial: 1, Batches: 1}); err != nil {
		t.Fatal(err)
	}
	idx, err := s.index()
	if err != nil || len(idx.IDs) != 1 || !bytes.Contains(idx.Meta, []byte(`"folderTrash":[]`)) {
		t.Fatalf("empty folders persisted or note lost: %s %v", idx.Meta, err)
	}
}

func TestTrash217LocationAndEntireInventory(t *testing.T) {
	a, r := trashFixture(t)
	b, _ := trashFixture(t) // same logical ID, same serial, different physical library
	loc, e := a.info("")
	if e != nil || loc.Workspace == "" {
		t.Fatal("missing review identity", e)
	}
	r.Workspace = loc.Workspace
	if _, e = b.clearTrash(r); e == nil {
		t.Fatal("review bytes followed another workspace")
	}
	part := r
	part.Targets = r.Targets[:1]
	if _, e = a.clearTrash(part); e == nil {
		t.Fatal("partial inventory accepted")
	}
	newPath, _ := a.trashPaths("new-trash")
	if e = os.WriteFile(newPath, []byte(`{"id":"new-trash","updated":10,"deleted":10,"trash":true,"doc":{"type":"doc"}}`), 0600); e != nil {
		t.Fatal(e)
	}
	if _, e = a.clearTrash(r); e == nil {
		t.Fatal("stale inventory accepted")
	}
	if e = os.Remove(newPath); e != nil {
		t.Fatal(e)
	}
	if _, e = a.clearTrash(r); e != nil {
		t.Fatal(e)
	}
	if _, e = a.clearTrash(r); e == nil {
		t.Fatal("request replay accepted")
	}
	index, e := b.index()
	if e != nil || len(index.IDs) != 3 {
		t.Fatal("unrelated workspace changed", e)
	}
}
