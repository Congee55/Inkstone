//go:build windows

package webviewloader

import (
	"os"
	"path/filepath"
	"testing"
)

func TestInkstoneEvergreenPath(t *testing.T) {
	root := filepath.Join(t.TempDir(), "Application")
	rel := filepath.Join("143.1.2.3", "EBWebView", "x64", "EmbeddedBrowserWebView.dll")
	good := filepath.Join(root, rel)
	if err := os.MkdirAll(filepath.Dir(good), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(good, []byte("synthetic; never loaded"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, ok := evergreenDLLUnder(good, root); !ok {
		t.Fatal("normal versioned runtime path refused")
	}
	for _, f := range []string{
		filepath.Join(root, "..", rel),
		filepath.Join(root, "134.1.2", "EBWebView", "x64", "EmbeddedBrowserWebView.dll"),
		filepath.Join(root, "143.1.2.3", "EBWebView", "x86", "EmbeddedBrowserWebView.dll"),
		filepath.Join(root, "143.1.2.3", "EBWebView", "x64", "WebView2Loader.dll"),
	} {
		if _, ok := evergreenDLLUnder(f, root); ok {
			t.Fatalf("refused case admitted: %s", f)
		}
	}
	sibling := filepath.Join(t.TempDir(), "runtime")
	if err := os.MkdirAll(filepath.Join(sibling, "EBWebView", "x64"), 0700); err != nil {
		t.Fatal(err)
	}
	other := filepath.Join(sibling, "EBWebView", "x64", "EmbeddedBrowserWebView.dll")
	if err := os.WriteFile(other, []byte("must not open"), 0600); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(root, "144.1.2.3")
	if err := os.Symlink(sibling, link); err != nil {
		t.Skip("host does not allow creating symlinks")
	}
	if _, ok := evergreenDLLUnder(filepath.Join(link, "EBWebView", "x64", "EmbeddedBrowserWebView.dll"), root); ok {
		t.Fatal("redirected version folder admitted")
	}
}
