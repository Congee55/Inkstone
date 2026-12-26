package syncadapters

import (
	"errors"
	"os"
	"syscall"
	"unsafe"
)

var lockFileEx = syscall.NewLazyDLL("kernel32.dll").NewProc("LockFileEx")

func lockFile(f *os.File) error {
	var ol syscall.Overlapped
	const flags = 0x00000001 | 0x00000002 // fail immediately, exclusive
	ok, _, err := lockFileEx.Call(f.Fd(), flags, 0, 1, 0, uintptr(unsafe.Pointer(&ol)))
	if ok != 0 {
		return nil
	}
	if errors.Is(err, syscall.Errno(33)) {
		return ErrBusy
	}
	return err
}
