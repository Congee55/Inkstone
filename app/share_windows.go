//go:build windows

package main

import (
	"errors"
	webview "github.com/jchv/go-webview2"
	"golang.org/x/sys/windows"
	"os"
	"path/filepath"
)

func registerShare(app webview.WebView, d *desktopWindow) error {
	root, err := os.UserCacheDir()
	if err != nil {
		return err
	}
	keys := &shareCredentialStore{dir: filepath.Join(root, "InkstoneNote"), protect: windowsAIKeyCodec(true), unprotect: windowsAIKeyCodec(false)}
	if err := app.Bind("inkShareCredential", keys.manage); err != nil {
		return err
	}
	j := &shareJobs{}
	if err := app.Bind("inkShareStart", func(q shareRequest) (string, error) {
		q, err := keys.resolve(q)
		if err != nil {
			return "", err
		}
		return j.start(q)
	}); err != nil {
		return err
	}
	if err := app.Bind("inkSharePoll", j.poll); err != nil {
		return err
	}
	if err := app.Bind("inkShareCancel", j.cancel); err != nil {
		return err
	}
	return bindDesktopModal(app, "inkShareOpen", nil, func(q struct {
		Ticket string `json:"ticket"`
		URL    string `json:"url"`
	}) (bool, error) {
		url := j.page(q.Ticket)
		ready := func() bool {
			return url != "" && url == q.URL && j.page(q.Ticket) == url && !d.hidden && !d.allowClose && !d.exit.pending && !d.prompt.gate.pending
		}
		if !ready() {
			return false, errors.New("分享页面已失效，请重新查询。")
		}
		// The active link and capability ticket must both match the exact
		// URL shown in the themed user confirmation. Never navigate this WebView.
		if windows.ShellExecute(windows.Handle(d.window), desktopWide("open"), desktopWide(url), nil, nil, 1) != nil {
			return false, errors.New("未能打开默认浏览器。请复制分享链接。")
		}
		return true, nil
	})
}
