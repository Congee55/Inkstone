package main

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

// One immutable policy revision per Apply. Password is never encoded as part
// of these preferences (it belongs to the per-user DPAPI store).
type ProxyConfig struct {
	Mode      string            `json:"mode"`
	ProxyType string            `json:"proxyType"`
	Host      string            `json:"host"`
	Port      int               `json:"port"`
	Username  string            `json:"username"`
	Password  string            `json:"-"`
	Timeout   int               `json:"timeout"`
	Bypass    []string          `json:"bypass"`
	Policies  map[string]string `json:"policies"`
}

type ProxyRoute struct {
	Mode   string   `json:"mode"`
	URL    *url.URL `json:"-"` // in-process transport only: may carry proxy credentials
	Reason string   `json:"reason"`
}

func (c ProxyConfig) String() string   { return "ProxyConfig(" + c.Mode + ")" }
func (c ProxyConfig) GoString() string { return c.String() }
func (r ProxyRoute) String() string    { return r.Mode + " (" + r.Reason + ")" }
func (r ProxyRoute) GoString() string  { return r.String() }

// ProxyManager never reads HTTP_PROXY / NO_PROXY or writes system settings.
// readSystem only returns WinHTTP's current-user information; it is not given
// any target URL (particularly no signed download or Gitee query tokens).
type ProxyManager struct {
	config     ProxyConfig
	blocked    bool
	readSystem func() (windowsProxyInfo, error)
}

type NetworkManager struct {
	mu     sync.Mutex
	active *ProxyManager
	pools  map[networkPoolKey]*http.Transport
}

var networkManager = NewNetworkManager()

func NewNetworkManager() *NetworkManager {
	n := new(NetworkManager)
	_ = n.Apply(ProxyConfig{})
	return n
}

func cloneProxyConfig(in ProxyConfig) ProxyConfig {
	c := in
	c.Bypass = append([]string{}, in.Bypass...)
	c.Policies = make(map[string]string, len(in.Policies))
	for k, v := range in.Policies {
		c.Policies[k] = v
	}
	return c
}

func proxyModule(s string) bool {
	switch s {
	case "ai", "agent", "web", "webdav", "s3", "github", "gitee", "git", "update", "webview":
		return true
	}
	return false
}

func networkHost(s string) string {
	s = strings.ToLower(strings.TrimSuffix(s, "."))
	if strings.HasPrefix(s, "[") && strings.HasSuffix(s, "]") {
		if ip, err := netip.ParseAddr(s[1 : len(s)-1]); err == nil && ip.Is6() {
			return ip.Unmap().String()
		}
		return ""
	}
	if ip, err := netip.ParseAddr(s); err == nil {
		return ip.Unmap().String()
	}
	if s == "" || len(s) > 253 {
		return ""
	}
	for _, label := range strings.Split(s, ".") {
		if len(label) == 0 || len(label) > 63 || label[0] == '-' || label[len(label)-1] == '-' {
			return ""
		}
		for _, r := range label {
			if !(r == '-' || r >= 'a' && r <= 'z' || r >= '0' && r <= '9') {
				return ""
			}
		}
	}
	return s
}

func normalizeBypass(s string) (string, bool) {
	s = strings.ToLower(strings.TrimSpace(s))
	if s == "<local>" || s == "<lan>" {
		return s, true
	}
	if p, e := netip.ParsePrefix(s); e == nil {
		if p.Bits() == 0 || p.Addr().Is4In6() {
			return "", false
		}
		return p.Masked().String(), true
	}
	wildcard := ""
	if strings.HasPrefix(s, "*.") || strings.HasPrefix(s, ".") {
		wildcard = "*."
		s = strings.TrimPrefix(strings.TrimPrefix(s, "*"), ".")
	}
	s = networkHost(s)
	if s == "" || strings.Contains(s, "%") {
		return "", false
	}
	if _, e := netip.ParseAddr(s); e == nil && wildcard != "" {
		return "", false
	}
	return wildcard + s, true
}

func validateProxyConfig(raw ProxyConfig) (ProxyConfig, error) {
	c := cloneProxyConfig(raw)
	if c.Mode == "" {
		c.Mode = "direct"
	}
	if c.ProxyType == "" {
		c.ProxyType = "http"
	}
	switch c.Mode {
	case "direct", "system":
	case "http", "socks5":
		c.ProxyType = c.Mode
	default:
		return c, networkConfigError("代理模式无效，请重新选择。")
	}
	if c.ProxyType != "http" && c.ProxyType != "socks5" {
		return c, networkConfigError("请选择 HTTP 或 SOCKS5 代理。")
	}
	if c.Timeout == 0 {
		c.Timeout = 15
	}
	if c.Timeout < 1 || c.Timeout > 120 {
		return c, networkConfigError("连接超时应为 1 至 120 秒。")
	}
	needManual := c.Mode == "http" || c.Mode == "socks5"
	for k, v := range c.Policies {
		if !proxyModule(k) || (v != "global" && v != "direct" && v != "proxy") {
			return c, networkConfigError("网络服务或连接策略无效。")
		}
		if c.Mode == "direct" && v == "proxy" {
			needManual = true
		}
	}
	c.Host = strings.TrimSpace(c.Host)
	if c.Host != "" {
		c.Host = networkHost(c.Host)
		if c.Host == "" || strings.Contains(c.Host, "%") {
			return c, networkConfigError("代理地址只填写主机名或 IP，不要包含协议、账号或端口。")
		}
	}
	if c.Port < 0 || c.Port > 65535 || needManual && c.Port == 0 {
		return c, networkConfigError("代理端口应为 1 至 65535。")
	}
	if needManual && c.Host == "" {
		return c, networkConfigError("已选择使用代理，请先填写代理地址和端口。")
	}
	for _, s := range []string{c.Username, c.Password} {
		if !utf8.ValidString(s) || len(s) > 255 || strings.IndexFunc(s, unicode.IsControl) >= 0 {
			return c, networkConfigError("代理账号和密码均不能含控制字符，且不能超过 255 字节。")
		}
	}
	if strings.Contains(c.Username, ":") || c.Password != "" && c.Username == "" {
		return c, networkConfigError("代理用户名不能为空或包含冒号。")
	}
	if c.ProxyType == "socks5" && c.Username != "" && c.Password == "" {
		return c, networkConfigError("SOCKS5 用户名和密码需同时填写。")
	}
	if len(c.Bypass) > 256 {
		return c, networkConfigError("直连规则不能超过 256 条。")
	}
	seen := make(map[string]bool)
	clean := []string{}
	for _, s := range c.Bypass {
		if strings.TrimSpace(s) == "" {
			continue
		}
		h, ok := normalizeBypass(s)
		if !ok {
			return c, networkConfigError("无效的直连规则。可填写主机名、*.域名、IP、CIDR、<local> 或 <lan>。")
		}
		if !seen[h] {
			clean = append(clean, h)
			seen[h] = true
		}
	}
	c.Bypass = clean
	return c, nil
}

func (n *NetworkManager) Apply(raw ProxyConfig) error {
	c, err := validateProxyConfig(raw)
	if err != nil {
		return err
	}
	n.install(&ProxyManager{config: c, readSystem: readWindowsProxy})
	return nil
}

// Corrupt preferences or an encrypted secret that cannot be read must never
// silently switch remote traffic to a direct connection.
func (n *NetworkManager) Block() {
	c, _ := validateProxyConfig(ProxyConfig{})
	n.install(&ProxyManager{config: c, blocked: true})
}

func (n *NetworkManager) install(p *ProxyManager) {
	n.mu.Lock()
	old := n.pools
	n.pools = make(map[networkPoolKey]*http.Transport)
	n.active = p
	n.mu.Unlock()
	// In-flight streams finish on their original transport. Only new requests
	// use the new generation, even in clients constructed before the change.
	for _, t := range old {
		t.CloseIdleConnections()
	}
}

func (n *NetworkManager) current() *ProxyManager {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.active == nil {
		return &ProxyManager{config: ProxyConfig{Timeout: 15}, blocked: true}
	}
	return n.active
}

func (n *NetworkManager) Snapshot() ProxyConfig { return cloneProxyConfig(n.current().config) }

func localNetworkHost(host string) bool {
	if host == "localhost" || strings.HasSuffix(host, ".localhost") {
		return true
	}
	ip, e := netip.ParseAddr(host)
	return e == nil && (ip.Unmap().IsLoopback() || ip.Unmap().IsUnspecified())
}

func proxyBypassMatch(host, rule string) bool {
	if host == rule {
		return true
	}
	if strings.HasPrefix(rule, "*.") {
		return host == rule[2:] || strings.HasSuffix(host, rule[1:])
	}
	ip, err := netip.ParseAddr(host)
	switch rule {
	case "<local>":
		return err != nil && !strings.Contains(host, ".")
	case "<lan>":
		return err == nil && (ip.IsPrivate() || ip.IsLinkLocalUnicast())
	}
	if err == nil && strings.Contains(rule, "/") {
		p, e := netip.ParsePrefix(rule)
		return e == nil && p.Contains(ip)
	}
	return false
}

func (n *NetworkManager) Route(ctx context.Context, module string, target *url.URL) (ProxyRoute, error) {
	return n.current().resolve(ctx, module, target)
}

func (p *ProxyManager) resolve(ctx context.Context, module string, target *url.URL) (ProxyRoute, error) {
	if e := ctx.Err(); e != nil {
		return ProxyRoute{}, e
	}
	module = strings.ToLower(module)
	if module == "r2" {
		module = "s3"
	}
	if !proxyModule(module) {
		return ProxyRoute{}, networkConfigError("未登记的网络服务，已阻止请求。")
	}
	if target == nil || target.Opaque != "" || (target.Scheme != "http" && target.Scheme != "https") || target.User != nil {
		return ProxyRoute{}, networkConfigError("目标须为不含凭据的 HTTP 或 HTTPS 地址。")
	}
	host := networkHost(target.Hostname())
	if host == "" {
		return ProxyRoute{}, networkConfigError("目标主机名或 IP 无效。")
	}
	if port := target.Port(); port != "" {
		if v, e := strconv.ParseUint(port, 10, 16); e != nil || v == 0 {
			return ProxyRoute{}, networkConfigError("目标端口无效。")
		}
	}
	direct := func(why string) (ProxyRoute, error) { return ProxyRoute{Mode: "direct", Reason: why}, nil }
	if localNetworkHost(host) {
		return direct("local")
	}
	if p.blocked {
		return ProxyRoute{}, networkConfigError("网络设置或凭据无法读取，已暂停外部连接。请检查并重新保存。")
	}
	c := p.config
	policy := c.Policies[module]
	if policy == "direct" {
		return direct("policy")
	}
	for _, r := range c.Bypass {
		if proxyBypassMatch(host, r) {
			return direct("bypass")
		}
	}
	if c.Mode == "direct" && policy != "proxy" {
		return direct("global")
	}
	if c.Mode == "system" {
		info, err := p.readSystem()
		if err != nil {
			return ProxyRoute{}, err
		}
		return info.route(target.Scheme, host, target.Port(), policy == "proxy")
	}
	if c.Host == "" || c.Port < 1 {
		return ProxyRoute{}, networkConfigError("代理未配置，未尝试直连。")
	}
	u := &url.URL{Scheme: c.ProxyType, Host: net.JoinHostPort(c.Host, strconv.Itoa(c.Port))}
	if c.Username != "" {
		u.User = url.UserPassword(c.Username, c.Password)
	}
	return ProxyRoute{Mode: c.ProxyType, URL: u, Reason: "manual"}, nil
}

func (p *ProxyManager) timeout() time.Duration { return time.Duration(p.config.Timeout) * time.Second }

// These errors carry no target URLs, proxy userinfo, arbitrary remote status
// text or headers. Preserve only safe causes for cancellation/timeout handling.
type ProxyError struct {
	Stage     string
	Status    int
	Permanent bool
	message   string
	cause     error
}

func (e *ProxyError) Error() string   { return e.message }
func (e *ProxyError) Unwrap() error   { return e.cause }
func (e *ProxyError) Timeout() bool   { return errors.Is(e.cause, context.DeadlineExceeded) }
func (e *ProxyError) Temporary() bool { return !e.Permanent }

func networkConfigError(message string) *ProxyError {
	return &ProxyError{Stage: "proxy_config", Permanent: true, message: message}
}
func networkUserError(err error) string {
	if err == nil {
		return ""
	}
	var pe *ProxyError
	if errors.As(err, &pe) {
		return pe.Error()
	}
	if errors.Is(err, context.Canceled) {
		return "已取消网络请求。"
	}
	var ne net.Error
	if errors.Is(err, context.DeadlineExceeded) || errors.As(err, &ne) && ne.Timeout() {
		return "网络请求超时。"
	}
	var dns *net.DNSError
	if errors.As(err, &dns) {
		return "无法解析目标域名。"
	}
	return networkSafeTargetError(err)
}
