package main

import (
	"bytes"
	"os"
	"path/filepath"
)

func ensureDesktopDirectory(path string) error {
	if err := checkedPath(path); err != nil {
		return err
	}
	if err := os.MkdirAll(path, 0700); err != nil {
		return err
	}
	return guardDir(path)
}

// The cache contains only the reproducible renderer, not the WebView profile
// or vault. Don't follow redirected directories or load a stale/incomplete page.
func prepareDesktopPage(root string, content []byte) (string, error) {
	dir := filepath.Join(root, "app")
	if err := ensureDesktopDirectory(dir); err != nil {
		return "", err
	}
	dst := filepath.Join(dir, "index.html")
	if err := guardFile(dst, true); err != nil {
		return "", err
	}
	if st, err := os.Lstat(dst); err == nil && st.Size() == int64(len(content)) {
		previous, e := readChecked(dst, int64(len(content)))
		if e != nil {
			return "", e
		}
		if bytes.Equal(previous, content) {
			return dst, nil
		}
	} else if err != nil && !os.IsNotExist(err) {
		return "", err
	}
	if err := saveAtomic(dst, content); err != nil {
		return "", err
	}
	return dst, nil
}
