//go:build windows

package main

import (
	"bytes"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"

	"golang.org/x/sys/windows"
)

// The desktop instance mutex is already held when this is constructed.
// No legacy scheduler is opened, no worker is started, no recovery replays an
// interrupted write. Archiving is local-only and never decodes credentials.
type syncTakeover struct {
	mu    sync.Mutex
	dir   string
	state takeoverState
}
type takeoverState struct {
	Archived bool `json:"archived"`
	Pending  bool `json:"pending"`
}

var errTakeover = errors.New("旧定时任务已在本次运行停止，但其设置尚未安全归档。请检查本机文件权限和磁盘空间，然后在「多端同步」重试接管。")

func (m *syncTakeover) check() takeoverState {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.state
}
func (m *syncTakeover) retry() takeoverState {
	m.mu.Lock()
	defer m.mu.Unlock()
	archived, err := archiveLegacySchedule(m.dir)
	m.state = takeoverState{Archived: archived, Pending: err != nil}
	return m.state
}
func archiveLegacySchedule(dir string) (bool, error) {
	src := filepath.Join(dir, syncAutoFilename)
	dst := src + ".retired"
	if err := guardFile(src, true); err != nil {
		return false, err
	}
	data, err := readChecked(src, syncAutoMax)
	if os.IsNotExist(err) {
		if err = guardFile(dst, true); err != nil {
			return false, err
		}
		_, err = os.Lstat(dst)
		if os.IsNotExist(err) {
			return false, nil
		}
		return err == nil, err
	}
	if err != nil {
		return false, err
	}
	// Keep the first encrypted receipt permanently. If the user deliberately
	// ran an older binary later, retain every distinct receipt as well.
	if err = guardFile(dst, true); err != nil {
		return false, err
	}
	_, err = os.Lstat(dst)
	if err == nil {
		dst += fmt.Sprintf("-%x", sha256.Sum256(data))
	} else if !os.IsNotExist(err) {
		return false, err
	}
	if err = guardFile(dst, true); err != nil {
		return false, err
	}
	existing, err := readChecked(dst, syncAutoMax)
	if err == nil {
		if !bytes.Equal(existing, data) {
			return false, errTakeover
		}
		// An identical verified ciphertext is already safe in the archive.
		if err = os.Remove(src); err != nil {
			return false, err
		}
	} else {
		if !os.IsNotExist(err) {
			return false, err
		}
		from, e := windows.UTF16PtrFromString(src)
		if e != nil {
			return false, e
		}
		to, e := windows.UTF16PtrFromString(dst)
		if e != nil {
			return false, e
		}
		// Same-directory atomic rename, NO replace-existing flag.
		if e = windows.MoveFileEx(from, to, windows.MOVEFILE_WRITE_THROUGH); e != nil {
			return false, e
		}
	}
	verify, e := readChecked(dst, syncAutoMax)
	if e != nil || !bytes.Equal(verify, data) {
		return false, errTakeover
	}
	if _, e = os.Lstat(src); !os.IsNotExist(e) {
		return false, errTakeover
	}
	return true, nil
}
