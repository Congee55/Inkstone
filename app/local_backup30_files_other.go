//go:build !windows

package main

import (
	"os"
)

// Tests on other OSes always rehash; no claims about Windows change-times.
func l30publish(old, new string) error { return os.Link(old, new) }
func l30stamp(path string) (os.FileInfo, int64, error) {
	if e := guardFile(path, false); e != nil {
		return nil, 0, e
	}
	s, e := os.Stat(path)
	return s, 0, e
}
