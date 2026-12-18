package main

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"encoding/json"
	"os"
	"strings"
	"testing"
)

// Linux CI runs the native store with a substitute authenticated codec.
// Windows builds also run TestWindowsAIKey below using the OS implementation.
func TestProtectedAICredential(t *testing.T) {
	block, err := aes.NewCipher(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	gcm, err := cipher.NewGCMWithRandomNonce(block)
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	open := func() *aiKeyStore {
		return &aiKeyStore{dir: dir, protect: func(data, salt []byte) ([]byte, error) { return gcm.Seal(nil, nil, data, salt), nil }, unprotect: func(data, salt []byte) ([]byte, error) { return gcm.Open(nil, nil, data, salt) }}
	}
	store := open()
	addr := "https://test.invalid/v1"
	other := "https://test.invalid/v2"
	secret := "test-credential-should-never-be-in-the-ui"
	op := func(action, endpoint, key string) aiCredentialStatus {
		return store.manage(aiCredentialOp{Action: action, Endpoint: endpoint, Key: key})
	}
	if op("status", addr, "").Saved {
		t.Fatal("new directory has key")
	}
	if op("save", "http://insecure.invalid", secret).Error == "" || op("save", addr, "\rbad").Error == "" || op("save", addr, "").Error == "" {
		t.Fatal("invalid credentials accepted")
	}
	if got := op("save", addr, secret); !got.Saved || got.Error != "" {
		t.Fatalf("save failed: %#v", got)
	}
	store = open()
	if got := op("status", addr, ""); !got.Saved || got.Error != "" {
		t.Fatal(got)
	}
	if got := op("status", other, ""); got.Saved || got.Error != "" {
		t.Fatal(got)
	}
	if op("get", addr, "").Error == "" {
		t.Fatal("unexpected getter")
	}
	path, _, _ := store.target(addr)
	raw, err := os.ReadFile(path)
	if err != nil || len(raw) == 0 || bytes.Contains(raw, []byte(secret)) {
		t.Fatal("plaintext or missing data")
	}
	var in desktopAIRequest
	if err := json.Unmarshal([]byte(`{"action":"models","endpoint":"https://test.invalid/v1","useStored":true}`), &in); err != nil {
		t.Fatal(err)
	}
	if got, e := store.resolve(in); e != nil || got.Action != "models" || got.Key != secret {
		t.Fatal("restart did not recover credential")
	}
	in.UseStored = false
	if got, e := store.resolve(in); e != nil || got.Key != "" {
		t.Fatal("opt out failed")
	}
	in.UseStored = true
	in.Key = "manual"
	if got, e := store.resolve(in); e != nil || got.Key != "manual" {
		t.Fatal("manual override failed")
	}
	in.Key = ""
	in.Endpoint = other
	if got, e := store.resolve(in); e != nil || got.Key != "" {
		t.Fatal("credential forwarded to different API path")
	}
	alt, _, _ := store.target(other)
	if err := os.WriteFile(alt, raw, 0600); err != nil {
		t.Fatal(err)
	}
	if got, e := store.resolve(in); e == nil || got.Key != "" || strings.Contains(e.Error(), secret) {
		t.Fatal("copied ciphertext bypassed endpoint binding")
	}
	if got := op("forget", addr, ""); got.Saved || got.Error != "" {
		t.Fatal("remove failed")
	}
	if op("status", addr, "").Saved {
		t.Fatal("key not removed")
	}
}
