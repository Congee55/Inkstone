//go:build windows

package main

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"path/filepath"
	"reflect"
	"strings"
	"sync/atomic"
	"syscall"
	"unsafe"

	webview "github.com/jchv/go-webview2"
	"golang.org/x/sys/windows"
)

var (
	shellVault  = windows.NewLazySystemDLL("shell32.dll")
	kernelVault = windows.NewLazySystemDLL("kernel32.dll")
	oleVault    = windows.NewLazySystemDLL("ole32.dll")
)

func checkLocalVaultVolume(path string) error {
	vol := filepath.VolumeName(path)
	if len(vol) != 2 || vol[1] != ':' || strings.HasPrefix(path, `\\`) {
		return errors.New("请选择本机磁盘上的文件夹，不支持网络共享或设备路径")
	}
	// ADS and device names must not be accepted as vault paths.
	if strings.ContainsAny(path[len(vol):], "\x00:") {
		return errors.New("不支持的本机文件夹路径")
	}
	v, err := windows.UTF16PtrFromString(vol + `\`)
	if err != nil {
		return err
	}
	typ, _, _ := kernelVault.NewProc("GetDriveTypeW").Call(uintptr(unsafe.Pointer(v)))
	if typ != 2 && typ != 3 {
		return errors.New("笔记库需要本机固定或移动磁盘")
	}
	return nil
}
func rejectVaultReparse(path string) error {
	p, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return err
	}
	attr, err := windows.GetFileAttributes(p)
	if err != nil {
		return err
	}
	if attr&windows.FILE_ATTRIBUTE_REPARSE_POINT != 0 {
		return errors.New("笔记库不能经过目录联接、符号链接或其他重解析位置")
	}
	return nil
}

type browseVaultInfo struct {
	hwndOwner      uintptr
	pidlRoot       uintptr
	pszDisplayName *uint16
	lpszTitle      *uint16
	ulFlags        uint32
	lpfn           uintptr
	lParam         uintptr
	iImage         int32
}

func pickVaultFolder(parent uintptr) (string, error) {
	return pickVaultFolderNamed(parent, "选择一个空的本机文件夹作为砚记笔记库")
}
func pickVaultFolderNamed(parent uintptr, title string) (string, error) {
	caption, _ := windows.UTF16PtrFromString(title)
	var displayName [260]uint16
	v := browseVaultInfo{hwndOwner: parent, lpszTitle: caption, pszDisplayName: &displayName[0], ulFlags: 0x0001 | 0x0010 | 0x0040}
	// WebView2 runs an STA message loop. Keep SHBrowseForFolder on that thread.
	res, _, _ := oleVault.NewProc("OleInitialize").Call(0)
	if int32(res) < 0 {
		return "", errors.New("无法打开系统文件夹选择器")
	}
	defer oleVault.NewProc("OleUninitialize").Call()
	pidl, _, _ := shellVault.NewProc("SHBrowseForFolderW").Call(uintptr(unsafe.Pointer(&v)))
	if pidl == 0 {
		return "", nil
	}
	defer oleVault.NewProc("CoTaskMemFree").Call(pidl)
	var dir [260]uint16
	ok, _, _ := shellVault.NewProc("SHGetPathFromIDListW").Call(pidl, uintptr(unsafe.Pointer(&dir[0])))
	if ok == 0 {
		return "", errors.New("没有选择可用的本机文件夹，或路径太长")
	}
	path := filepath.Clean(syscall.UTF16ToString(dir[:]))
	if err := guardDir(path); err != nil {
		return "", err
	}
	return path, nil
}
func openDirectoryAt(parent uintptr, path string) error {
	if err := guardDir(path); err != nil {
		return err
	}
	verb, _ := windows.UTF16PtrFromString("open")
	name, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return err
	}
	r, _, _ := shellVault.NewProc("ShellExecuteW").Call(parent, uintptr(unsafe.Pointer(verb)), uintptr(unsafe.Pointer(name)), 0, 0, 1)
	if r <= 32 {
		return errors.New("Windows 无法打开此文件夹")
	}
	return nil
}

// Every native binding is gated by a process-specific random capability. The
// application-only JS shim receives it exclusively on the exact trusted local
// document (never a frame). A navigation cannot use bare WebView host messages
// to recover the capability, open files, read notes or initiate network jobs.
type vaultTrustedWebView struct {
	webview.WebView
	url        string
	capability string
	dialogs    desktopModals
}

func withVaultTrust(app webview.WebView, url string) (*vaultTrustedWebView, error) {
	token := make([]byte, 32)
	if _, err := rand.Read(token); err != nil {
		return nil, err
	}
	return &vaultTrustedWebView{WebView: app, url: url, capability: hex.EncodeToString(token)}, nil
}
func (w *vaultTrustedWebView) Bind(name string, fn any) error {
	f := reflect.ValueOf(fn)
	if f.Kind() != reflect.Func {
		return errors.New("native handler is not callable")
	}
	t := f.Type()
	errType := reflect.TypeOf((*error)(nil)).Elem()
	if t.IsVariadic() || t.NumOut() > 2 || t.NumOut() == 2 && !t.Out(1).Implements(errType) {
		return errors.New("invalid native handler signature")
	}
	rawName := "__inkstone_rpc_" + name
	if err := w.WebView.Bind(rawName, func(capability string, args []json.RawMessage) (any, error) {
		if subtle.ConstantTimeCompare([]byte(capability), []byte(w.capability)) != 1 {
			return nil, errors.New("native bridge unavailable outside Inkstone")
		}
		if len(args) != t.NumIn() {
			return nil, errors.New("native handler argument count mismatch")
		}
		decoded := make([]reflect.Value, len(args))
		for i, raw := range args {
			if len(raw) > maxNoteSize {
				return nil, errors.New("本机请求超过大小限制")
			}
			x := reflect.New(t.In(i))
			if err := json.Unmarshal(raw, x.Interface()); err != nil {
				return nil, err
			}
			decoded[i] = x.Elem()
		}
		out := f.Call(decoded)
		switch len(out) {
		case 0:
			return nil, nil
		case 1:
			if e, ok := out[0].Interface().(error); ok {
				return nil, e
			}
			return out[0].Interface(), nil
		case 2:
			e, _ := out[1].Interface().(error)
			return out[0].Interface(), e
		default:
			return nil, errors.New("native handler response not supported")
		}
	}); err != nil {
		return err
	}
	js := func(str string) string { v, _ := json.Marshal(str); return string(v) }
	w.Init(fmt.Sprintf(`(()=>{if(window.top!==window||location.href!==new URL(%s).href)return;
  const cap=%s,raw=%s;
  Object.defineProperty(window,%s,{value:(...args)=>{
    if(raw==='__inkstone_rpc_inkPasteCurrent'&&(!document.hasFocus()||!navigator.userActivation?.isActive))return Promise.reject(new Error('需要主动粘贴'));
    return window[raw](cap,args)
  },configurable:false,writable:false});})();`, js(w.url), js(w.capability), js(rawName), js(name)))
	return nil
}

var syncV2Store atomic.Pointer[vaultStore]

func registerVault(app webview.WebView, configHome string) error {
	store, problem := openV2VaultStore(configHome, filepath.Join(configHome, "Vault"))
	if problem == nil {
		syncV2Store.Store(store)
	}
	var picked string
	// Keep the renderer alive if the configured external drive is detached.
	// The bridge reports the error instead of silently opening an empty vault.
	check := func() error {
		if problem != nil {
			store, problem = openV2VaultStore(configHome, filepath.Join(configHome, "Vault"))
		}
		if problem == nil {
			syncV2Store.Store(store)
		}
		return problem
	}
	get := func() (*vaultStore, error) {
		if err := check(); err != nil {
			return nil, err
		}
		return store, nil
	}
	if err := registerBackups(app, get); err != nil {
		return err
	}
	if err := registerAppFileLocations(app, configHome, get); err != nil {
		return err
	}
	if err := registerVaultAssets(app, get); err != nil {
		return err
	}
	if err := registerVaultSearch(app, get); err != nil {
		return err
	}
	bind := func(name string, fn any) error { return app.Bind(name, fn) }
	if err := bind("inkVaultIndex", func() (vaultIndex, error) {
		if err := check(); err != nil {
			return vaultIndex{}, err
		}
		idx, err := store.index()
		if err == nil && !idx.ReadOnly && len(idx.Issues) == 0 {
			store.mu.Lock()
			indexWarm(store.root, idx.IDs)
			store.mu.Unlock()
		}
		return idx, err
	}); err != nil {
		return err
	}
	if err := bind("inkVaultRead", func(id string) (json.RawMessage, error) {
		if err := check(); err != nil {
			return nil, err
		}
		return store.readNote(id)
	}); err != nil {
		return err
	}
	if err := bind("inkVaultWrite", func(p vaultPatch) (vaultBaseline, error) {
		if err := check(); err != nil {
			return vaultBaseline{}, err
		}
		return store.writeVerified(p)
	}); err != nil {
		return err
	}
	if err := bind("inkVaultHealth", func() (vaultHealth, error) {
		if err := check(); err != nil {
			return vaultHealth{}, err
		}
		return store.health()
	}); err != nil {
		return err
	}
	if err := bind("inkVaultFingerprint", func(id string) (string, error) {
		if err := check(); err != nil {
			return "", err
		}
		return store.fingerprint(id)
	}); err != nil {
		return err
	}
	if err := bind("inkVaultObservedHashes", func() (map[string]string, error) {
		if err := check(); err != nil {
			return nil, err
		}
		store.mu.Lock()
		defer store.mu.Unlock()
		return maps.Clone(store.observed.Hashes), nil
	}); err != nil {
		return err
	}
	// Deliberately not exposed as an agent command or a generic file API.
	if err := bind("inkVaultClearTrash", func(r trashRequest) (uint64, error) {
		if err := check(); err != nil {
			return 0, err
		}
		return store.clearTrash(r)
	}); err != nil {
		return err
	}
	if err := bind("inkVaultInfo", func(id string) (vaultLocation, error) {
		if err := check(); err != nil {
			return vaultLocation{}, err
		}
		return store.info(id)
	}); err != nil {
		return err
	}
	if err := bindDesktopModal(app, "inkVaultChoose", nil, func(_ struct{}) (string, error) {
		if err := check(); err != nil {
			return "", err
		}
		picked = ""
		path, err := pickVaultFolder(uintptr(app.Window()))
		if err == nil {
			picked = path
		}
		return path, err
	}); err != nil {
		return err
	}
	if err := bind("inkVaultMove", func(path string) (vaultLocation, error) {
		if err := check(); err != nil {
			return vaultLocation{}, err
		}
		previous := picked
		picked = ""
		if path == "" || path != previous {
			return vaultLocation{}, errors.New("请先通过系统文件夹选择器确认目录")
		}
		if err := store.relocate(path); err != nil {
			return vaultLocation{}, err
		}
		return store.info("")
	}); err != nil {
		return err
	}
	return bind("inkVaultOpen", func(kind string) error {
		if err := check(); err != nil {
			return err
		}
		i, err := store.info("")
		if err != nil {
			return err
		}
		path := ""
		switch kind {
		case "root":
			path = i.Root
		case "notes":
			path = i.NotesPath
		case "attachments":
			path = i.AttachmentsPath
		default:
			return errors.New("未知的笔记库目录")
		}
		return openDirectoryAt(uintptr(app.Window()), path)
	})
}
