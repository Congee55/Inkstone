package main

import (
	"errors"
	"io/fs"
	"strings"
)

// Keep this in sync with scripts/installer/setup.nsi. The result is a hint
// for choosing the right release archive, not authority to replace any file.
// The installer still independently checks ownership and the target path.
const desktopInstallOwner = "InkstoneNote.Setup.9cfb8816"

func desktopEdition(dir, registered, marker string, registrationErr error, receipt []byte, receiptErr error) string {
	if dir == "" || registrationErr != nil && !errors.Is(registrationErr, fs.ErrNotExist) {
		return "unknown"
	}
	if registrationErr == nil {
		if marker != desktopInstallOwner || registered == "" {
			return "unknown"
		}
		if strings.EqualFold(dir, registered) {
			if receiptErr == nil && string(receipt) == desktopInstallOwner+"\r\n" {
				return "installed"
			}
			return "unknown"
		}
	}
	// A stray receipt (e.g. an installed folder copied elsewhere) is not
	// enough to classify this as either an installed or a portable copy.
	if errors.Is(receiptErr, fs.ErrNotExist) {
		return "portable"
	}
	return "unknown"
}
