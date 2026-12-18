//go:build windows

package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unsafe"

	webview "github.com/jchv/go-webview2"
	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
	feed "inkstone/shell/updatefeed"
)

var errUpdateTrust = errors.New("未能再次核实安装位置、版本、下载文件或 Windows 签名。未启动安装程序。")

func confirmRelease(owner uintptr, text string) bool {
	// Yes / No, warning, No is default. The existing deferred modal gate keeps
	// this independent of the WebView callback and any nested dispatch.
	answer, e := windows.MessageBox(windows.HWND(owner), desktopWide(text), desktopWide("砚记 · 软件更新"), 0x134)
	return e == nil && answer == 6
}
func markInternet(path string) error {
	// Preserve normal Windows download policy. A volume without alternate
	// streams cannot be used for an in-app release download.
	if guardFile(path, false) != nil {
		return errReleaseWrite
	}
	return os.WriteFile(path+":Zone.Identifier", []byte("[ZoneTransfer]\r\nZoneId=3\r\n"), 0600)
}

// Recheck identity and digest under a handle that denies modification or
// deletion. Keep that handle alive across the final shell handoff.
func trustedSetup(file releaseFile, origin string, run func() error) error {
	if origin == "" {
		origin, _ = os.Executable()
	}
	_, program, _ := (feed.Release{Version: file.Version}).Package(true)
	current, valid := feed.Number(appVersion)
	next, ok := feed.Number(file.Version)
	if !valid || !ok || next <= current || file.Expires <= time.Now().Unix() || desktopUpdateEditionAt(origin) != "installed" ||
		filepath.Base(file.Setup) != program || filepath.Dir(file.Setup) != filepath.Dir(file.ZIP) || guardFile(file.Setup, false) != nil {
		return errUpdateTrust
	}
	path, e := windows.UTF16PtrFromString(file.Setup)
	if e != nil {
		return errUpdateTrust
	}
	h, e := windows.CreateFile(path, windows.GENERIC_READ, windows.FILE_SHARE_READ, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if e != nil {
		return errUpdateTrust
	}
	f := os.NewFile(uintptr(h), file.Setup)
	defer f.Close()
	orig, e := os.Lstat(file.Setup)
	st, e2 := f.Stat()
	if e != nil || e2 != nil || !st.Mode().IsRegular() || !os.SameFile(st, orig) || st.Size() > feed.MaxSize {
		return errUpdateTrust
	}
	hash := sha256.New()
	if n, e := io.Copy(hash, io.LimitReader(f, feed.MaxSize+1)); e != nil || n != st.Size() || hex.EncodeToString(hash.Sum(nil)) != file.SHA {
		return errUpdateTrust
	}
	if _, e = f.Seek(0, io.SeekStart); e != nil {
		return errUpdateTrust
	}
	data := &windows.WinTrustData{
		Size: uint32(unsafe.Sizeof(windows.WinTrustData{})), UIChoice: windows.WTD_UI_NONE,
		RevocationChecks: windows.WTD_REVOKE_WHOLECHAIN, UnionChoice: windows.WTD_CHOICE_FILE, StateAction: windows.WTD_STATEACTION_VERIFY,
		FileOrCatalogOrBlobOrSgnrOrCert: unsafe.Pointer(&windows.WinTrustFileInfo{Size: uint32(unsafe.Sizeof(windows.WinTrustFileInfo{})), FilePath: path, File: h}),
		ProvFlags:                       windows.WTD_MOTW | windows.WTD_REVOCATION_CHECK_CHAIN_EXCLUDE_ROOT | windows.WTD_DISABLE_MD2_MD4, UIContext: windows.WTD_UICONTEXT_INSTALL,
	}
	verify := windows.WinVerifyTrustEx(windows.InvalidHWND, &windows.WINTRUST_ACTION_GENERIC_VERIFY_V2, data)
	data.StateAction = windows.WTD_STATEACTION_CLOSE
	closeErr := windows.WinVerifyTrustEx(windows.InvalidHWND, &windows.WINTRUST_ACTION_GENERIC_VERIFY_V2, data)
	if verify != nil || closeErr != nil || guardFile(file.Setup, false) != nil || file.Expires <= time.Now().Unix() {
		return errUpdateTrust
	}
	now, e := os.Lstat(file.Setup)
	if e != nil || !os.SameFile(st, now) {
		return errUpdateTrust
	}
	if run != nil {
		if desktopSetupActive() || desktopUpdateEditionAt(origin) != "installed" {
			return errUpdateTrust
		}
		return run()
	}
	return nil
}

// ShellExecuteEx preserves Windows' normal MOTW/SmartScreen flow and gives
// us the actual started process, not just success queuing a shell action.
// Do not elevate, invoke a command interpreter, or use a relative path.
type updateShellInfo struct {
	size, mask            uint32
	window                uintptr
	verb, file, args, dir *uint16
	show                  int32
	instance, items       uintptr
	class                 *uint16
	classKey              uintptr
	hotkey                uint32
	icon                  uintptr
	process               windows.Handle
}

func startQuietSetup(file releaseFile, origin string) (wait func() error, err error) {
	err = trustedSetup(file, origin, func() error {
		hr, _, _ := oleVault.NewProc("OleInitialize").Call(0)
		if int32(hr) < 0 {
			return errUpdateTrust
		}
		defer oleVault.NewProc("OleUninitialize").Call()
		info := updateShellInfo{
			mask: 0x140, verb: desktopWide("open"), file: desktopWide(file.Setup),
			args: desktopWide("/S"), dir: desktopWide(filepath.Dir(file.Setup)), show: 1,
		}
		info.size = uint32(unsafe.Sizeof(info))
		ok, _, _ := windows.NewLazySystemDLL("shell32.dll").NewProc("ShellExecuteExW").Call(uintptr(unsafe.Pointer(&info)))
		if ok == 0 || info.process == 0 {
			if info.process != 0 {
				windows.CloseHandle(info.process)
			}
			return errors.New("Windows 未启动已验证的安装程序。请打开发布页手动更新。")
		}
		wait = func() error {
			defer windows.CloseHandle(info.process)
			state, e := windows.WaitForSingleObject(info.process, 5*60*1000)
			if e != nil || state != windows.WAIT_OBJECT_0 {
				return errors.New("未能确认安装结束。没有强制停止安装，请在 Windows 检查结果后再打开砚记。")
			}
			var exit uint32
			if e = windows.GetExitCodeProcess(info.process, &exit); e != nil {
				return errors.New("无法核对安装结果，未自动重开。")
			}
			if exit != 0 {
				return fmt.Errorf("安装未确认完成（Windows 退出码 %d）。请在 Windows 检查结果，笔记数据不会由安装器更新。", exit)
			}
			return nil
		}
		return nil
	})
	return
}

// Reopen only the same registered installation after its verified setup
// reports success. Check the install receipt and first package digest,
// holding the same file under a non-writable handle through launch.
func restartInstalledUpdate(exe, version string) error {
	fail := errors.New("安装程序已返回成功，但无法核实新版本并重开。请从开始菜单启动砚记。")
	if desktopSetupActive() || desktopUpdateEditionAt(exe) != "installed" || guardFile(exe, false) != nil {
		return fail
	}
	k, e := registry.OpenKey(registry.CURRENT_USER, desktopInstallKey, registry.QUERY_VALUE|registry.WOW64_64KEY)
	if e != nil {
		return fail
	}
	defer k.Close()
	v, kind, e := k.GetStringValue("DisplayVersion")
	if e != nil || kind != registry.SZ || v != version {
		return fail
	}
	proof, kind, e := k.GetStringValue("PayloadSHA256")
	digest, _, _ := strings.Cut(proof, ",")
	if e != nil || kind != registry.SZ || len(digest) != 64 {
		return fail
	}
	path, e := windows.UTF16PtrFromString(exe)
	if e != nil {
		return fail
	}
	h, e := windows.CreateFile(path, windows.GENERIC_READ, windows.FILE_SHARE_READ, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if e != nil {
		return fail
	}
	f := os.NewFile(uintptr(h), exe)
	defer f.Close()
	a, e := f.Stat()
	b, e2 := os.Lstat(exe)
	if e != nil || e2 != nil || !a.Mode().IsRegular() || !os.SameFile(a, b) {
		return fail
	}
	hash := sha256.New()
	n, e := io.Copy(hash, io.LimitReader(f, feed.MaxSize+1))
	if e != nil || n != a.Size() || n > feed.MaxSize || hex.EncodeToString(hash.Sum(nil)) != digest {
		return fail
	}
	if windows.ShellExecute(0, desktopWide("open"), path, nil, desktopWide(filepath.Dir(exe)), 1) != nil {
		return fail
	}
	return nil
}

func (d *desktopWindow) bindReleases(app webview.WebView) error {
	// Resolve the "update" route on every request, including automatic checks
	// after startup and the manifest recheck before a download. releaseService
	// supplies task deadlines; pin public IPs. The only accepted redirect
	// is a separately validated credential-free GitHub binary asset GET.
	client := guardedPublicClient(networkManager, "update", 0)
	s := &releaseService{
		officialOnly: true, root: filepath.Dir(d.settings.path), edition: desktopUpdateEdition(), current: appVersion,
		client: client, seal: windowsAIKeyCodec(true), open: windowsAIKeyCodec(false), mark: markInternet,
		trust: func(file releaseFile) error { return trustedSetup(file, "", nil) },
	}
	d.releases = s
	s.load()
	var approvedVersion string
	var approvalUntil time.Time
	modal := func(a string) bool {
		switch a {
		case "automatic-on", "install", "download-auto", "folder", "github-page", "github-project", "github-feedback":
			return true
		}
		return strings.HasPrefix(a, "github-page:")
	}
	return bindDesktopModal(app, "inkDesktopRelease", modal, func(action string) (releaseStatus, error) {
		if action == "status" {
			return s.snapshot(), nil
		}
		if d.allowClose || d.exit.pending || d.prompt.gate.pending || d.hidden && modal(action) {
			return s.snapshot(), errReleaseBusy
		}
		owner := d.window
		confirm := func(text string) bool {
			return confirmRelease(owner, text) && !d.allowClose && !d.exit.pending && !d.hidden && !d.prompt.gate.pending
		}
		var e error
		requestedTag, exact := strings.CutPrefix(action, "github-page:")
		if exact {
			action = "github-page"
		}
		switch action {
		case "github-page", "github-project", "github-feedback":
			target := feed.GitHubReleasesURL
			if action == "github-project" {
				target = "https://github.com/" + feed.GitHubRepository
			} else if action == "github-feedback" {
				target = "https://github.com/" + feed.GitHubRepository + "/issues"
			} else if exact {
				target = s.snapshot().ReleasePage
				if target != feed.GitHubReleasesURL+"/tag/"+requestedTag {
					return s.snapshot(), errors.New("版本已变化，请重新打开发布链接。")
				}
			}
			// The renderer invokes only fixed About actions from trusted clicks.
			// ShellExecute opens the validated target without sending a token.
			if windows.ShellExecute(windows.Handle(owner), desktopWide("open"), desktopWide(target), nil, nil, 1) != nil {
				e = errors.New("无法打开默认浏览器，请手动访问 GitHub 发布页。")
			}
		case "automatic-on", "automatic-off":
			e = s.automatic(action == "automatic-on")
		case "check", "download":
			approvedVersion = ""
			e = s.start(action == "download")
		case "download-auto":
			approvedVersion = ""
			st := s.snapshot()
			if s.edition != "installed" || (!st.CanRetryDownload && st.State != "available") || st.Version == "" {
				e = errUpdateTrust
				break
			}
			warning := ""
			if st.Prerelease {
				warning = "这是测试版，可能不稳定。\n"
			}
			if !confirm(warning + fmt.Sprintf("下载并验证砚记 v%s？只有签名清单、文件、版本和 Windows 签名全部通过，才会在确认保存后退出、安装并重新启动。\n\n请先独立备份笔记。", st.Version)) {
				break
			}
			if e = s.start(true); e == nil {
				approvedVersion = st.Version
				approvalUntil = time.Now().Add(10 * time.Minute)
			}
		case "cancel":
			approvedVersion = ""
			s.stop()
		case "folder":
			var f releaseFile
			if f, e = s.readyFile(); e == nil {
				e = openDirectoryAt(owner, filepath.Dir(f.ZIP))
			}
		case "install", "install-approved":
			var f releaseFile
			if f, e = s.readyFile(); e != nil || f.Setup == "" {
				e = errUpdateTrust
				break
			}
			if action == "install-approved" {
				if approvedVersion != f.Version || time.Now().After(approvalUntil) {
					e = errUpdateTrust
					break
				}
			} else if !confirm(fmt.Sprintf("保存笔记并退出砚记，安装 %s → %s，然后重新打开？\n\n更新源：%s\n保存失败不会安装。", appVersion, f.Version, s.snapshot().Source)) {
				break
			}
			approvedVersion = ""
			if current, err := s.readyFile(); err != nil || current != f || desktopUpdateEdition() != "installed" {
				e = errUpdateTrust
				break
			}
			d.requestExitWithRelease(f)
		default:
			e = errors.New("不支持的更新操作。")
		}
		return s.snapshot(), e
	})
}
