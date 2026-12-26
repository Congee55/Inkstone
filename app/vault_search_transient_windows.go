//go:build windows

package main

import (
	"errors"
	"golang.org/x/sys/windows"
)

func platformTemporaryIndexRead(err error) bool {
	// A transient OS denial can be retried only through the same guards; it
	// is never reinterpreted as successful authentication or a missing note.
	return errors.Is(err, windows.ERROR_SHARING_VIOLATION) || errors.Is(err, windows.ERROR_LOCK_VIOLATION) || errors.Is(err, windows.ERROR_DELETE_PENDING) || errors.Is(err, windows.ERROR_ACCESS_DENIED)
}
