package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestAssetRefsAndRecovery(t *testing.T) {
	s, _ := tempVault(t)
	if err := s.writeVault(fixturePatch("原始版本", 1)); err != nil {
		t.Fatal(err)
	}
	old, err := s.readNoteBytes("note-123")
	if err != nil {
		t.Fatal(err)
	}
	before := s.assetReadBytes.Load()
	compact, err := s.materializeNote(old)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(compact, []byte("assetId")) || bytes.Contains(compact, []byte(diskRef)) || bytes.Contains(compact, []byte("ZmlsZS0x")) || s.assetReadBytes.Load() != before {
		t.Fatal("legacy migration hydrated assets")
	}
	patch := fixturePatch("新版本", 2)
	patch.Notes = []json.RawMessage{compact}
	if err = s.writeVault(patch); err != nil {
		t.Fatal(err)
	}
	loc, err := s.info("note-123")
	if err != nil || len(loc.Attachments) != 4 {
		t.Fatalf("list %v %v", loc, err)
	}
	if _, err = s.readAsset("../other"); err == nil {
		t.Fatal("traversal accepted")
	}
	if _, err = s.readAsset(strings.Repeat("a", 64) + ".txt"); err == nil {
		t.Fatal("unregistered resource")
	}
	if err = s.putAsset(strings.Repeat("a", 64)+".txt", []byte("fixture")); err == nil {
		t.Fatal("hash mismatch")
	}
	bridge := new(assetBridge)
	id := filepath.Base(loc.Attachments[1].Path)
	q := assetRequest{Op: "read", VaultID: "other", ID: id, MIME: "text/plain", Size: 6}
	if _, err = bridge.call(s, q); err == nil {
		t.Fatal("wrong vault")
	}
	q.VaultID = "fixture"
	q.MIME = "application/pdf"
	if _, err = bridge.call(s, q); err == nil {
		t.Fatal("wrong MIME")
	}
	q.MIME = "text/plain"
	q.Size = 7
	if _, err = bridge.call(s, q); err == nil {
		t.Fatal("wrong size")
	}
	q.Size = 6
	s.readOnly = "test"
	if _, err = bridge.call(s, q); err == nil {
		t.Fatal("ordinary credential still usable in rescue")
	}
	q.VaultID = "rescue-" + s.cacheID()
	if result, e := bridge.call(s, q); e != nil || result != "ZmlsZS0x" {
		t.Fatalf("read-only locked recovery failed %q: %v", result, e)
	}
	q.Op = "put"
	q.Data = "ZmlsZS0x"
	if _, err = bridge.call(s, q); err == nil {
		t.Fatal("write in rescue")
	}
	s.readOnly = ""
	if err = os.WriteFile(loc.Attachments[1].Path, []byte("file-2"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = s.readAsset(id); err == nil {
		t.Fatal("same-size modification not detected")
	}
	if err = s.putAsset(id, []byte("file-1")); err == nil {
		t.Fatal("damaged file overwritten")
	}
	t.Log("Legacy disk → refs, zero payload reads; reserved paths, MIME, size, vault scope, SHA and rescue boundaries verified")
}
func TestAssetT06Native(t *testing.T) {
	s, _ := tempVault(t)
	// A real file-backed vault with a blank note and ten distinct content IDs.
	first := vaultPatch{Meta: json.RawMessage(`{"vaultId":"asset-test","serial":1,"current":"blank"}`), Notes: []json.RawMessage{json.RawMessage(`{"id":"blank","doc":{"type":"doc","content":[{"type":"paragraph"}]}}`)}}
	if err := s.writeVault(first); err != nil {
		t.Fatal(err)
	}
	bridge := new(assetBridge)
	var ids []string
	for batch := 0; batch < 5; batch++ {
		part := vaultPatch{Meta: json.RawMessage(fmt.Sprintf(`{"vaultId":"asset-test","serial":%d,"current":"blank"}`, batch+2))}
		for j := 0; j < 2; j++ {
			num := batch*2 + j
			raw := bytes.Repeat([]byte{byte(65 + num)}, assetFileLimit)
			copy(raw, []byte("%PDF-1.4\n"))
			id := vaultHash(raw) + ".pdf"
			ids = append(ids, id)
			for offset := 0; offset < len(raw); offset += assetPart {
				end := min(offset+assetPart, len(raw))
				q := assetRequest{Op: "put", VaultID: "asset-test", ID: id, MIME: "application/pdf", Size: len(raw), Offset: offset, Data: base64.StdEncoding.EncodeToString(raw[offset:end])}
				result, err := bridge.call(s, q)
				if err != nil {
					t.Fatal(err)
				}
				if end == len(raw) && result != id || end < len(raw) && result != "" {
					t.Fatal("premature or invalid receipt")
				}
			}
			if err := s.putAsset(id, raw); err != nil {
				t.Fatal(err)
			}
			content := fmt.Sprintf(`{"type":"attachment","attrs":{"assetId":"%s","size":%d,"mime":"application/pdf","name":"%d.pdf","open":false}}`, id, len(raw), num)
			note := fmt.Sprintf(`{"id":"pdf-%d","schemaVersion":2,"revision":1,"doc":{"type":"doc","content":[%s,%s]},"versions":[{"doc":{"type":"doc","content":[%s]}}]}`, num, content, content, content)
			part.Notes = append(part.Notes, json.RawMessage(note))
		}
		if err := s.writeVault(part); err != nil {
			t.Fatal(err)
		}
	}
	files, err := os.ReadDir(filepath.Join(s.root, attachmentDir))
	if err != nil || len(files) != 10 {
		t.Fatalf("dedup=%d %v", len(files), err)
	}
	reopened, err := openVaultStore(s.configHome, s.root)
	if err != nil {
		t.Fatal(err)
	}
	idx, err := reopened.index()
	if err != nil || len(idx.IDs) != 11 {
		t.Fatalf("reopen=%d %v", len(idx.IDs), err)
	}
	for _, id := range idx.IDs {
		b, err := reopened.readNoteBytes(id)
		if err != nil {
			t.Fatal(err)
		}
		small, err := reopened.materializeNote(b)
		if err != nil || len(small) > 4096 {
			t.Fatalf("not compact %d %v", len(small), err)
		}
	}
	if reopened.assetReads.Load() != 0 || reopened.assetReadBytes.Load() != 0 {
		t.Fatal("startup read originals")
	}
	id := ids[6]
	var restored []byte
	for offset := 0; offset < assetFileLimit; offset += assetPart {
		part, err := bridge.call(reopened, assetRequest{Op: "read", VaultID: "asset-test", ID: id, MIME: "application/pdf", Size: assetFileLimit, Offset: offset})
		if err != nil {
			t.Fatal(err)
		}
		b, err := base64.StdEncoding.DecodeString(part)
		if err != nil {
			t.Fatal(err)
		}
		restored = append(restored, b...)
	}
	if vaultHash(restored)+".pdf" != id || len(bridge.sessions) != 0 || reopened.assetReads.Load() != 1 || reopened.assetReadBytes.Load() != assetFileLimit {
		t.Fatal("range receipt or cache leak")
	}
	t.Logf("5 x 2 x 10 MiB; 10 immutable originals, 30 refs, 11 notes incl blank; startup 0 B, first preview %d B, hash verified, sessions released", reopened.assetReadBytes.Load())
}
