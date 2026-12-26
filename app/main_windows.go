//go:build windows

// 砚记's Windows WebView2 shell. Native access is restricted to validated
// vault folders and opt-in services; only active agent tasks bind loopback.
package main

import (
	_ "embed"
	"errors"
	"fmt"
	unified "inkstone/syncadapters/client"
	"net/url"
	"os"
	"path/filepath"
	"runtime"

	webview "github.com/jchv/go-webview2"
	"github.com/jchv/go-webview2/webviewloader"
	"golang.org/x/sys/windows"
)

//go:embed dist/index.html
var offlinePage []byte

func display(s string) {
	caption, _ := windows.UTF16PtrFromString("砚记")
	message, _ := windows.UTF16PtrFromString(s)
	_, _ = windows.MessageBox(0, message, caption, 0x40)
}

const (
	desktopAppMutex   = `Local\InkstoneNote.1.9cfb8816`
	desktopSetupMutex = `Local\InkstoneNote.Setup.9cfb8816`
)

func desktopSetupActive() bool {
	name, _ := windows.UTF16PtrFromString(desktopSetupMutex)
	handle, err := windows.OpenMutex(windows.SYNCHRONIZE, false, name)
	if handle != 0 {
		windows.CloseHandle(handle)
	}
	return handle != 0 || errors.Is(err, windows.ERROR_ACCESS_DENIED)
}

func run() error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	// Windows system libraries plus the installed Evergreen WebView2 Runtime via the pure Go loader.
	if err := windows.SetDefaultDllDirectories(windows.LOAD_LIBRARY_SEARCH_SYSTEM32); err != nil {
		return err
	}
	var desktop *desktopWindow
	label, _ := windows.UTF16PtrFromString(desktopAppMutex)
	mutex, err := windows.CreateMutex(nil, false, label)
	if mutex != 0 {
		defer windows.CloseHandle(mutex)
	}
	login := desktopLoginLaunch(os.Args[1:])
	if errors.Is(err, windows.ERROR_ALREADY_EXISTS) {
		if login || wakeDesktopInstance() {
			return nil
		}
		if !desktopSetupActive() {
			display("砚记已打开。请切换到原窗口或单击系统托盘中的砚记图标。")
			return nil
		}
	}
	if desktopSetupActive() {
		if !login {
			display("砚记正在安装、更新或卸载，请等待安装程序退出后再打开。")
		}
		return nil
	}
	if errors.Is(err, windows.ERROR_ALREADY_EXISTS) {
		// Setup may have just exited. Do not start against its stale handle.
		display("请从开始菜单重新打开砚记。")
		return nil
	}
	if err != nil {
		return err
	}

	base, err := os.UserCacheDir()
	if err != nil {
		return err
	}
	root := filepath.Join(base, "InkstoneNote")
	netPrefs := initNetworkSettings(root)
	defer netPrefs.close()
	desktop = newDesktopWindow(root)
	defer desktop.destroy()
	if !desktop.shouldOpen(login) {
		return nil
	}

	version, err := webviewloader.GetInstalledVersion()
	if err != nil || version == "" {
		return fmt.Errorf("未能初始化 Microsoft Edge WebView2 运行时。请安装或修复微软官方 WebView2 Runtime 后重试。\n\n也可以在 Edge 或 Chrome 打开随附的离线版 index.html。两个版本的数据独立，请用 JSON 备份迁移。")
	}

	page, err := prepareDesktopPage(root, offlinePage)
	if err != nil {
		return err
	}
	profile := filepath.Join(root, "Profile")
	if err := ensureDesktopDirectory(profile); err != nil {
		return fmt.Errorf("无法打开砚记本机配置目录：%w", err)
	}
	metrics := windows.NewLazySystemDLL("user32.dll").NewProc("GetSystemMetrics")
	w, _, _ := metrics.Call(0)
	h, _, _ := metrics.Call(1)
	width, height := uint(1320), uint(870)
	if w > 0 && uint(w) < width+80 {
		width = uint(w) * 94 / 100
	}
	if h > 0 && uint(h) < height+100 {
		height = uint(h) * 86 / 100
	}
	app := webview.NewWithOptions(webview.WebViewOptions{
		Debug: false, AutoFocus: true,
		DataPath:      profile,
		WindowOptions: webview.WindowOptions{Title: "砚记 · 本地笔记", Width: width, Height: height, IconId: 2, Center: true},
	})
	if app == nil {
		return fmt.Errorf("WebView2 窗口创建失败。请检查运行时，或使用随附的离线版 index.html。")
	}
	defer app.Destroy()
	if desktop.leaveTray {
		// The tray became available before WebView2 finished starting. Honor
		// an explicit quit from it before the renderer can open any notes.
		return nil
	}
	app.SetSize(760, 520, webview.HintMin)
	location := &url.URL{Scheme: "file", Path: "/" + filepath.ToSlash(page)}
	trusted, err := withVaultTrust(app, location.String())
	if err != nil {
		return err
	}
	if err := registerVault(trusted, root); err != nil {
		return fmt.Errorf("无法启用文件笔记库：%w", err)
	}
	if err := registerAssetPicker(trusted); err != nil {
		return fmt.Errorf("无法启用文件选择器：%w", err)
	}
	if err := netPrefs.bind(trusted); err != nil {
		return fmt.Errorf("无法启用网络设置：%w", err)
	}
	if err := desktop.bind(trusted); err != nil {
		return fmt.Errorf("无法启用桌面设置：%w", err)
	}
	// Optional service bindings are registered by their owning extensions.
	if err := registerAI(trusted); err != nil {
		return fmt.Errorf("无法启用 AI 功能：%w", err)
	}
	defer registerAgent(trusted)()
	if err := registerAIWeb(trusted); err != nil {
		return fmt.Errorf("无法启用工作台网页工具：%w", err)
	}
	if err := registerShare(trusted, desktop); err != nil {
		return fmt.Errorf("无法启用笔记分享：%w", err)
	}
	stopSync, err := bindInkstoneSync(trusted, root)
	if err != nil {
		return fmt.Errorf("无法启用同步功能：%w", err)
	}
	defer stopSync()
	disableAboutFrameBridge(app)
	app.Navigate(location.String())
	app.Run()
	return nil
}

func main() {
	if len(os.Args) == 2 && os.Args[1] == unified.DiscoveryHelperArg {
		unified.RunDiscoveryHelper()
		return
	}
	if len(os.Args) == 2 && os.Args[1] == finishUpdateArg {
		finishVerifiedUpdate()
		return
	}
	if err := run(); err != nil {
		display("无法启动砚记。\n\n" + err.Error())
	}
}
