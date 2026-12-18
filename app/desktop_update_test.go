package main

import (
	"io/fs"
	"testing"
)

func TestDesktopUpdateEdition(t *testing.T) {
	const here = `D:\我的程序\Inkstone`
	const elsewhere = `D:\旧安装\Inkstone`
	const owner = desktopInstallOwner
	const receipt = owner + "\r\n"
	for _, tc := range []struct {
		name, path, marker, file string
		regErr, fileErr          error
		want                     string
	}{
		{"registered", `d:\我的程序\INKSTONE`, owner, receipt, nil, nil, "installed"},
		{"portable", "", "", "", fs.ErrNotExist, fs.ErrNotExist, "portable"},
		{"parallel portable", elsewhere, owner, "", nil, fs.ErrNotExist, "portable"},
		{"copied program", elsewhere, owner, receipt, nil, nil, "unknown"},
		{"registry unavailable", "", "", "", fs.ErrPermission, fs.ErrNotExist, "unknown"},
		{"unregistered receipt", "", "", receipt, fs.ErrNotExist, nil, "unknown"},
		{"unreadable receipt", here, owner, "", nil, fs.ErrPermission, "unknown"},
		{"receipt mismatch", here, owner, "other", nil, nil, "unknown"},
		{"missing receipt", here, owner, "", nil, fs.ErrNotExist, "unknown"},
		{"missing marker", here, "", receipt, nil, nil, "unknown"},
		{"missing location", "", owner, receipt, nil, nil, "unknown"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := desktopEdition(here, tc.path, tc.marker, tc.regErr, []byte(tc.file), tc.fileErr); got != tc.want {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
		})
	}
}
