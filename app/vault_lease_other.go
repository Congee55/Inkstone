//go:build !windows

package main

import (
	"os"
	"syscall"
)

// Locking the existing marker leaves no stale sentinel after a process crash.
func leaseMarker(f *os.File) error {
	return syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB)
}

func nativeDiskFull(error) bool     { return false }
func nativeDiskReadOnly(error) bool { return false }
