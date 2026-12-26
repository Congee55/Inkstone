//go:build !windows

package main

import (
	"errors"
	"syscall"
)

func platformTemporaryIndexRead(err error) bool {
	return errors.Is(err, syscall.EBUSY) || errors.Is(err, syscall.EAGAIN)
}
