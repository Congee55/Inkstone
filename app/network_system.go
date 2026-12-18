package main

import (
	"net"
	"net/netip"
	"net/url"
	"path"
	"strconv"
	"strings"
)

// Keep only a boolean for the PAC URL. Never persist it or forward signed
// target URLs to a script. The application does not download or execute PAC.
type windowsProxyInfo struct {
	static     string
	bypass     string
	pac        bool
	autoDetect bool
}

func (s windowsProxyInfo) route(scheme, host, port string, force bool) (ProxyRoute, error) {
	if s.pac {
		return ProxyRoute{}, networkConfigError("Windows 使用 PAC 脚本，此版本不执行 PAC。请改用手动代理，未自动直连。")
	}
	spec := strings.TrimSpace(s.static)
	if spec == "" {
		if s.autoDetect {
			return ProxyRoute{}, networkConfigError("Windows 只启用了自动发现（WPAD），请改用手动代理，未自动直连。")
		}
		if force {
			return ProxyRoute{}, networkConfigError("Windows 没有可用的静态代理，已阻止强制代理请求。")
		}
		return ProxyRoute{Mode: "direct", Reason: "system_direct"}, nil
	}
	if len(spec) > 8192 || len(s.bypass) > 32768 {
		return ProxyRoute{}, networkConfigError("Windows 代理设置过长，请改用手动代理。")
	}
	if port == "" {
		port = "443"
		if scheme == "http" {
			port = "80"
		}
	}
	bypass, err := windowsMatchBypass(host, port, s.bypass)
	if err != nil {
		return ProxyRoute{}, err
	}
	if bypass {
		if force {
			return ProxyRoute{}, networkConfigError("此目标在 Windows 直连列表中，与“使用代理”冲突，未发出请求。")
		}
		return ProxyRoute{Mode: "direct", Reason: "system_bypass"}, nil
	}
	// WinINET syntax: https=proxy:port selects a regular HTTP CONNECT
	// proxy for HTTPS destinations. It does not mean TLS to the proxy.
	selected := ""
	unsupported := networkConfigError("无法安全识别 Windows 的代理类型、代理链或凭据。请手动填写 HTTP 或 SOCKS5 代理。")
	if strings.Contains(spec, "=") {
		seen := make(map[string]bool)
		for _, entry := range strings.Split(spec, ";") {
			entry = strings.TrimSpace(entry)
			if entry == "" {
				continue
			}
			k, v, ok := strings.Cut(entry, "=")
			k = strings.ToLower(strings.TrimSpace(k))
			v = strings.TrimSpace(v)
			if !ok || v == "" || seen[k] {
				return ProxyRoute{}, unsupported
			}
			seen[k] = true
			switch k {
			case "http", "https", "ftp", "socks", "socks5":
			default:
				return ProxyRoute{}, unsupported
			}
			if k == scheme {
				selected = v
			}
		}
		if selected == "" {
			return ProxyRoute{}, networkConfigError("Windows 未配置适用于此协议的静态代理，请改用手动代理。")
		}
	} else {
		selected = strings.TrimSuffix(spec, ";")
	}
	if !strings.Contains(selected, "://") {
		selected = "http://" + selected
	}
	u, e := url.Parse(selected)
	if e != nil || u.User != nil || u.Opaque != "" || u.Path != "" || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || strings.ContainsAny(selected, "#;,\\") ||
		u.Scheme != "http" && u.Scheme != "socks5" {
		return ProxyRoute{}, unsupported
	}
	h := networkHost(u.Hostname())
	num, e := strconv.ParseUint(u.Port(), 10, 16)
	if e != nil || num == 0 || h == "" || strings.Contains(h, "%") {
		return ProxyRoute{}, unsupported
	}
	reason := "system"
	if s.autoDetect {
		reason = "system_static_no_wpad"
	}
	return ProxyRoute{Mode: u.Scheme, URL: &url.URL{Scheme: u.Scheme, Host: net.JoinHostPort(h, strconv.Itoa(int(num)))}, Reason: reason}, nil
}

func windowsMatchBypass(host, port, list string) (bool, error) {
	bad := networkConfigError("无法识别 Windows 的代理例外规则，请检查系统配置或改为手动代理。")
	for _, entry := range strings.Split(list, ";") {
		v := strings.ToLower(strings.TrimSpace(entry))
		if v == "" || v == "<-loopback>" {
			continue
		}
		if v == "<local>" {
			if proxyBypassMatch(host, v) {
				return true, nil
			}
			continue
		}
		if len(v) > 300 || strings.ContainsAny(v, " \t\r\n\\,?@") {
			return false, bad
		}
		if h, p, e := net.SplitHostPort(v); e == nil {
			if n, e := strconv.ParseUint(p, 10, 16); e != nil || n == 0 {
				return false, bad
			}
			if p != port {
				continue
			}
			v = h
		}
		if strings.Contains(v, "/") {
			prefix, e := netip.ParsePrefix(v)
			if e != nil {
				return false, bad
			}
			if ip, e := netip.ParseAddr(host); e == nil && prefix.Contains(ip) {
				return true, nil
			}
			continue
		}
		if strings.Contains(v, "*") {
			if strings.ContainsAny(v, "[]:<>") {
				return false, bad
			}
			if match, e := path.Match(v, host); e != nil {
				return false, bad
			} else if match {
				return true, nil
			}
			continue
		}
		h := networkHost(v)
		if h == "" {
			return false, bad
		}
		if h == host {
			return true, nil
		}
	}
	return false, nil
}
