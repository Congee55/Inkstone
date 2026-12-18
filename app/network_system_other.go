//go:build !windows

package main

func readWindowsProxy() (windowsProxyInfo, error) {
	return windowsProxyInfo{}, networkConfigError("跟随系统代理需要 Windows 桌面版。请改用手动代理，未尝试直连。")
}
