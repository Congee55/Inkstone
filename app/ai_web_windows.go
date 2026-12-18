//go:build windows

package main

import webview "github.com/jchv/go-webview2"

func registerAIWeb(app webview.WebView) error {
	q := &aiWebJobs{}
	if err := app.Bind("inkAIWebStart", q.start); err != nil {
		return err
	}
	if err := app.Bind("inkAIWebCancel", q.cancel); err != nil {
		return err
	}
	return app.Bind("inkAIWebPoll", q.poll)
}
