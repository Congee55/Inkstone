//go:build windows

package main

import (
	"encoding/json"
	webview "github.com/jchv/go-webview2"
)

func registerVaultAssets(app webview.WebView, get func() (*vaultStore, error)) error {
	bridge := &assetBridge{}
	if err := app.Bind("inkVaultAsset", func(q assetRequest) (string, error) {
		s, err := get()
		if err != nil {
			return "", err
		}
		return bridge.call(s, q)
	}); err != nil {
		return err
	}
	return app.Bind("inkVaultReadRefs", func(id string) (json.RawMessage, error) {
		s, err := get()
		if err != nil {
			return nil, err
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		b, err := s.readNoteBytes(id)
		if err != nil {
			return nil, err
		}
		return s.materializeNote(b)
	})
}
