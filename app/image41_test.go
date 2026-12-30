package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPackedSchemaDefault41(t *testing.T) {
	s, _ := tempVault(t)
	b := []byte("synthetic-png-fixture")
	h := sha256.Sum256(b)
	id := hex.EncodeToString(h[:]) + ".png"
	p := filepath.Join(s.root, attachmentDir, id)
	if err := os.MkdirAll(filepath.Dir(p), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, b, 0600); err != nil {
		t.Fatal(err)
	}
	makeDoc := func(ref string) []byte {
		return []byte(fmt.Sprintf(`{"doc":{"type":"doc","content":[{"type":"image","attrs":{"assetId":%s,"inkstoneDiskFile":%q,"inkstoneDiskMime":"image/png"}}]}}`, ref, id))
	}
	raw := makeDoc("null")
	got, err := s.materializeNote(raw)
	if err != nil || !json.Valid(got) || !strings.Contains(string(got), id) || strings.Contains(string(got), diskRef) {
		t.Fatal("valid null legacy original not recovered", err)
	}
	if _, err = s.materializeNote(makeDoc(fmt.Sprintf("%q", id))); err == nil {
		t.Fatal("double reference accepted")
	}
	if err = os.Remove(p); err != nil {
		t.Fatal(err)
	}
	if _, err = s.materializeNote(raw); err == nil {
		t.Fatal("missing original accepted")
	}
	if err = os.WriteFile(p, []byte("different contents"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = s.materializeNote(raw); err == nil {
		t.Fatal("corrupt original accepted")
	}
}
