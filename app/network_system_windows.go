//go:build windows

package main

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

// WINHTTP_CURRENT_USER_IE_PROXY_CONFIG; WinHTTP supplies the active
// connection's per-user data. Never read the machine/service proxy instead.
// https://learn.microsoft.com/windows/win32/api/winhttp/nf-winhttp-winhttpgetieproxyconfigforcurrentuser
type networkCurrentUserProxy struct {
	autoDetect int32
	autoURL    *uint16
	proxy      *uint16
	bypass     *uint16
}

var networkQueryWindows = windows.NewLazySystemDLL("winhttp.dll").NewProc("WinHttpGetIEProxyConfigForCurrentUser")
var networkGlobalFree = windows.NewLazySystemDLL("kernel32.dll").NewProc("GlobalFree")

func readWindowsProxy() (windowsProxyInfo, error) {
	var v networkCurrentUserProxy
	bad := networkConfigError("无法读取 Windows 当前用户代理设置，请改用手动代理，未尝试直连。")
	if networkQueryWindows.Find() != nil || networkGlobalFree.Find() != nil {
		return windowsProxyInfo{}, bad
	}
	ok, _, _ := networkQueryWindows.Call(uintptr(unsafe.Pointer(&v)))
	if ok == 0 {
		return windowsProxyInfo{}, bad
	}
	for _, p := range []*uint16{v.autoURL, v.proxy, v.bypass} {
		if p != nil {
			defer networkGlobalFree.Call(uintptr(unsafe.Pointer(p)))
		}
	}
	return windowsProxyInfo{
		autoDetect: v.autoDetect != 0,
		pac:        v.autoURL != nil && *v.autoURL != 0,
		static:     windows.UTF16PtrToString(v.proxy),
		bypass:     windows.UTF16PtrToString(v.bypass),
	}, nil
}
