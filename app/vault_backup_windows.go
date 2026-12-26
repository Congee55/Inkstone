//go:build windows

package main

import (
	"errors"
	webview "github.com/jchv/go-webview2"
	"golang.org/x/sys/windows"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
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
	StoreID       string `json:"storeId"`
	SnapshotID    string `json:"snapshotId"`
	Action        string `json:"action"`
	ConfirmPicked string `json:"confirmPicked"`
	History       bool   `json:"history"`
	Enabled       bool   `json:"enabled"`
	Hours         int    `json:"hours"`
	Keep          int    `json:"keep"`
}
type backupStatus struct {
	Discovery *l30ColdDiscovery `json:"discovery,omitempty"`
	JobID     string            `json:"jobId,omitempty"`
	Busy      bool              `json:"busy"`
	Error     string            `json:"error,omitempty"`
	Result    archiveReceipt    `json:"result"`
}

func registerBackups(app webview.WebView, get func() (*vaultStore, error)) error {
	// The renderer never supplies a path. Only the trusted local page may ask
	// a native picker to select a folder; only the last restore can be activated.
	var mu sync.Mutex
	var status backupStatus
	var choosing bool
	var picked, restored string
	var cold l30ColdGrant
	var seq uint64
	if s, e := get(); e == nil {
		l30controller(s).queue(3*time.Second, false)
	}
	app.Init(l30BridgeScript)

	return bindDesktopModal(app, "inkVaultArchive", backupAction.needsDialog, func(q backupAction) (any, error) {
		mu.Lock()
		defer mu.Unlock()
		if q.Action == "status" {
			if choosing {
				return backupStatus{Busy: true}, nil
			}
			return status, nil
		}
		if (status.Busy && q.Action != "localStatus30" && q.Action != "localList30" && q.Action != "localWake30") || (choosing && q.Action != "policy" && q.Action != "localStatus30") {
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
		case "localStatus30":
			return s.l30statusNow(time.Now())
		case "localWake30":
			l30controller(s).queue(0, false)
			return true, nil
		case "localList30":
			p, e := s.backupPolicy()
			if e != nil {
				return nil, e
			}
			if p.Dir == "" {
				return []l30Row{}, nil
			}
			scope, e := s.l30location(p)
			if e != nil {
				return nil, e
			}
			a, e := l30pool(p, scope, false)
			if os.IsNotExist(e) {
				return []l30Row{}, nil
			}
			if e != nil {
				return nil, e
			}
			return a.list(p.VaultID, scope)
		case "localDiscover30":
			cold = l30ColdGrant{}
			path, e := choose("选择旧增量备份目录或备份总目录 · 只读")
			if e != nil || path == "" {
				return nil, e
			}
			seq++
			job := strconv.FormatUint(seq, 10)
			status = backupStatus{Busy: true, JobID: job}
			go func() {
				d, e := s.l30ColdDiscover(path)
				mu.Lock()
				defer mu.Unlock()
				status = backupStatus{JobID: job}
				if e != nil {
					status.Error = e.Error()
				} else {
					cold.discovery = d
					status.Discovery = &d
				}
			}()
			return status, nil
		case "localColdPreview30", "localColdRestore30":
			doRestore := q.Action == "localColdRestore30"
			c, e := cold.store(q.StoreID, q.SnapshotID, doRestore)
			if e != nil {
				return nil, e
			}
			dir := ""
			if doRestore {
				dir, e = choose("选择独立恢复父目录 · 不覆盖、不切换当前笔记库")
				if e != nil || dir == "" {
					return nil, e
				}
			}
			run = func() (archiveReceipt, error) {
				l30Gate.Lock()
				defer l30Gate.Unlock()
				return s.l30ColdRecover(c, q.SnapshotID, dir)
			}
		case "localBackupNow30":
			run = func() (archiveReceipt, error) { return s.l30attempt(time.Now(), true) }
		case "localPreview30", "localRestore30":
			p, e := s.backupPolicy()
			if e != nil {
				return nil, e
			}
			scope, e := s.l30location(p)
			if e != nil {
				return nil, e
			}
			a, e := l30pool(p, scope, false)
			if e != nil {
				return nil, e
			}
			if _, e = a.manifest(q.SnapshotID, p.VaultID, scope); e != nil {
				return nil, e
			}
			dir := ""
			if q.Action == "localRestore30" {
				restored = ""
				dir, e = choose("选择恢复父目录 · 只创建独立副本")
				if e != nil || dir == "" {
					return nil, e
				}
			}
			run = func() (archiveReceipt, error) {
				l30Gate.Lock()
				defer l30Gate.Unlock()
				return s.l30recover(p, q.SnapshotID, dir)
			}
		case "policy":
			return s.l30uiPolicy()
		case "choose":
			picked, err = choose("选择独立的本机增量备份目录")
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
			if !l30Gate.TryLock() {
				return nil, errors.New("本机备份操作进行中，请稍后再调整策略")
			}
			p, err := s.configureBackups(q.Enabled, path, q.Hours, q.Keep, q.History)
			l30Gate.Unlock()
			if err == nil {
				l30controller(s).queue(0, false)
			}
			if err == nil {
				picked = ""
			}
			return p, err
		case "tick":
			return nil, nil // native timer owns scheduled work, including when WebView throttles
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
		seq++
		job := strconv.FormatUint(seq, 10)
		status = backupStatus{Busy: true, JobID: job}
		go func() {
			r, e := run()
			mu.Lock()
			defer mu.Unlock()
			status = backupStatus{Result: r, JobID: job}
			if e != nil {
				status.Error = e.Error()
			} else if q.Action == "restore" || q.Action == "localRestore30" {
				restored = r.Path
			} else if q.Action == "localColdPreview30" {
				cold.previewed(r)
			}
		}()
		return status, nil
	})
}
