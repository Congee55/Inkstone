//go:build windows

package main

import "testing"

func TestWindowsAIKey(t *testing.T) {
	dir := t.TempDir()
	store := &aiKeyStore{dir: dir, protect: windowsAIKeyCodec(true), unprotect: windowsAIKeyCodec(false)}
	addr := "https://example.invalid/v1"
	if got := store.manage(aiCredentialOp{Action: "save", Endpoint: addr, Key: "demo-key"}); got.Error != "" || !got.Saved {
		t.Fatal(got)
	}
	req, err := store.resolve(desktopAIRequest{aiRequest: aiRequest{Endpoint: addr}, UseStored: true})
	if err != nil || req.Key != "demo-key" {
		t.Fatal("Windows user key round trip failed", err)
	}
}
