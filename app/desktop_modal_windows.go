//go:build windows

package main

import (
	_ "embed"
	"encoding/json"
	"errors"

	webview "github.com/jchv/go-webview2"
)

//go:embed shell/desktop-modal.js
var desktopModalScript string

// An empty request type means an argument-free picker. Archive requests are
// typed normally; only non-modal actions may run in the RPC itself.
func bindDesktopModal[Q, R any](app webview.WebView, name string, needsDialog func(Q) bool, run func(Q) (R, error)) error {
	w, ok := app.(*vaultTrustedWebView)
	if !ok {
		return errors.New("文件选择器需要受信任的本机连接")
	}
	submit := func(q Q) (desktopModalReply, error) {
		return w.dialogs.submit(needsDialog == nil || needsDialog(q), w.Dispatch, func() (any, error) { return run(q) })
	}
	var begin any = submit
	if _, empty := any(*new(Q)).(struct{}); empty {
		begin = func() (desktopModalReply, error) { var q Q; return submit(q) }
	}
	// Bind through the gated wrapper, not through the embedded raw WebView.
	start, finish := name+"Start", name+"Result"
	if err := w.Bind(start, begin); err != nil {
		return err
	}
	if err := w.Bind(finish, w.dialogs.take); err != nil {
		return err
	}
	js := func(s string) string { v, _ := json.Marshal(s); return string(v) }
	w.Init(desktopModalScript + "(" + js(w.url) + "," + js(name) + ");")
	return nil
}

func (q backupAction) needsDialog() bool {
	switch q.Action {
	case "policy", "status", "configure", "activate", "tick", "localStatus30", "localList30", "localWake30", "localBackupNow30", "localPreview30", "localColdPreview30":
		return false
	default:
		return true
	}
}
