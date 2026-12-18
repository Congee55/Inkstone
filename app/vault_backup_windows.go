//go:build windows

package main

import (
	"errors"
	webview "github.com/jchv/go-webview2"
	"golang.org/x/sys/windows"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode/utf16"
	"unsafe"
)

func chooseArchiveFile(owner uintptr) (string, error) {
	caption, _ := windows.UTF16PtrFromString("选择砚记 ZIP 备份 · 仅恢复到新目录")
	filters := utf16.Encode([]rune("砚记备份 (*.zip)\x00*.zip\x00\x00"))
	buf := make([]uint16, 65536)
	ofn := assetOpenFilename{owner: owner, filter: &filters[0], filterIndex: 1, file: &buf[0], maxFile: uint32(len(buf) - 1), title: caption, flags: 0x4 | 0x8 | 0x800 | 0x1000 | 0x80000 | 0x800000 | 0x2000000}
	ofn.structSize = uint32(unsafe.Sizeof(ofn))
	lib := windows.NewLazySystemDLL("comdlg32.dll")
	ok, _, _ := lib.NewProc("GetOpenFileNameW").Call(uintptr(unsafe.Pointer(&ofn)))
	runtime.KeepAlive(&ofn)
	if ok == 0 {
		code, _, _ := lib.NewProc("CommDlgExtendedError").Call()
		if code != 0 {
			return "", errors.New("无法打开 ZIP 文件选择器")
		}
		return "", nil
	}
	path := filepath.Clean(syscall.UTF16ToString(buf))
	if !strings.EqualFold(filepath.Ext(path), ".zip") {
		return "", errors.New("请选择砚记 ZIP 备份")
	}
	return path, guardFile(path, false)
}

type backupAction struct {
	Action        string `json:"action"`
	ConfirmPicked string `json:"confirmPicked"`
	History       bool   `json:"history"`
	Enabled       bool   `json:"enabled"`
	Hours         int    `json:"hours"`
	Keep          int    `json:"keep"`
}
type backupStatus struct {
	Busy   bool           `json:"busy"`
	Error  string         `json:"error,omitempty"`
	Result archiveReceipt `json:"result"`
}

func registerBackups(app webview.WebView, get func() (*vaultStore, error)) error {
	// The renderer never supplies a path. Only the trusted local page may ask
	// a native picker to select a folder; only the last restore can be activated.
	var mu sync.Mutex
	var status backupStatus
	var choosing bool
	var picked, restored string
	return bindDesktopModal(app, "inkVaultArchive", backupAction.needsDialog, func(q backupAction) (any, error) {
		mu.Lock()
		defer mu.Unlock()
		if q.Action == "status" {
			if choosing {
				return backupStatus{Busy: true}, nil
			}
			return status, nil
		}
		if status.Busy || (choosing && q.Action != "policy") {
			return nil, errors.New("上一次备份操作尚未完成")
		}
		s, err := get()
		if err != nil {
			return nil, err
		}
		owner := uintptr(app.Window())
		// A modal picker pumps the UI thread. Keep status and policy
		// requests responsive, and reject concurrent writes before taking
		// any action. Never hold the backup mutex across this loop.
		pick := func(dialog func() (string, error)) (string, error) {
			choosing = true
			mu.Unlock()
			defer func() { mu.Lock(); choosing = false }()
			return dialog()
		}
		choose := func(title string) (string, error) {
			return pick(func() (string, error) { return pickVaultFolderNamed(owner, title) })
		}
		var run func() (archiveReceipt, error)
		switch q.Action {
		case "policy":
			return s.backupPolicy()
		case "choose":
			picked, err = choose("选择独立的本机 ZIP 备份目录")
			if err == nil && picked != "" {
				err = archiveSafeFolder(s, picked)
			}
			if err != nil {
				picked = ""
			}
			return picked, err
		case "configure":
			path := ""
			if q.ConfirmPicked != "" {
				if q.ConfirmPicked != picked {
					return nil, errors.New("目录选择已过期，请重新选择备份目录")
				}
				path = picked
			}
			p, err := s.configureBackups(q.Enabled, path, q.Hours, q.Keep, q.History)
			if err == nil {
				picked = ""
			}
			return p, err
		case "tick":
			run = func() (archiveReceipt, error) { return s.runScheduledBackup(time.Now()) }
		case "export":
			dir, e := choose("选择 ZIP 备份保存目录 · 不会覆盖已有文件")
			if e != nil || dir == "" {
				return nil, e
			}
			run = func() (archiveReceipt, error) { return s.archiveTo(dir, q.History, false) }
		case "restore":
			restored = ""
			path, e := pick(func() (string, error) { return chooseArchiveFile(owner) })
			if e != nil || path == "" {
				return nil, e
			}
			dir, e := choose("选择恢复位置 · 将创建独立新库，原笔记库保持不变")
			if e != nil || dir == "" {
				return nil, e
			}
			run = func() (archiveReceipt, error) { return s.restoreToNew(path, dir) }
		case "activate":
			if restored == "" {
				return nil, errors.New("请先恢复并验证一个新库")
			}
			if err := s.useRestored(restored); err != nil {
				return nil, err
			}
			restored = ""
			return true, nil
		case "switch":
			path, e := choose("选择已验证的砚记二代笔记库 · 将在下次启动时打开")
			if e != nil || path == "" {
				return nil, e
			}
			if e = s.useRestored(path); e != nil {
				return nil, e
			}
			return path, nil
		default:
			return nil, errors.New("不支持的备份操作")
		}
		status = backupStatus{Busy: true}
		go func() {
			r, e := run()
			mu.Lock()
			defer mu.Unlock()
			status = backupStatus{Result: r}
			if e != nil {
				status.Error = e.Error()
			} else if q.Action == "restore" {
				restored = r.Path
			}
		}()
		return status, nil
	})
}
