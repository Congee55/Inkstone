package main

import (
	"context"
	"crypto/rand"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

const maxAIWebBytes = 384 * 1024

type aiWebResult struct {
	State string `json:"state"`
	Text  string `json:"text,omitempty"`
	Kind  string `json:"kind,omitempty"`
	Label string `json:"label,omitempty"`
	Error string `json:"error,omitempty"`
}

var aiWebLabel = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$`)

func aiWebURL(raw string) (*url.URL, error) {
	raw = strings.TrimSpace(raw)
	bad := errors.New("请输入公开网页的 HTTPS 地址，不要包含查询参数、片段、账号或访问凭据。")
	if len(raw) > 1600 || strings.ContainsAny(raw, "?#[\\]\x00\r\n\t") {
		return nil, bad
	}
	u, e := url.Parse(raw)
	if e != nil || u == nil || u.User != nil || u.Scheme != "https" || u.Opaque != "" || u.Host != u.Hostname() && u.Host != u.Hostname()+":443" {
		return nil, bad
	}
	host := strings.ToLower(u.Hostname())
	if len(host) > 253 || !strings.Contains(host, ".") || net.ParseIP(host) != nil {
		return nil, bad
	}
	for _, label := range strings.Split(host, ".") {
		if !aiWebLabel.MatchString(label) {
			return nil, bad
		}
	}
	for _, suffix := range []string{".localhost", ".local", ".internal", ".home", ".lan", ".test", ".invalid", ".example", ".onion"} {
		if strings.HasSuffix(host, suffix) {
			return nil, bad
		}
	}
	u.Host = host
	return u, nil
}

var excludedWebNets = func() []netip.Prefix {
	var ns []netip.Prefix
	for _, p := range []string{
		"0.0.0.0/8", "100.64.0.0/10", "169.254.0.0/16", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "240.0.0.0/4",
		"2001::/23", "2001:db8::/32", "2002::/16", "3fff::/20",
	} {
		ns = append(ns, netip.MustParsePrefix(p))
	}
	return ns
}()
var ipv6Public = netip.MustParsePrefix("2000::/3")

func aiWebPublicIP(ip netip.Addr) bool {
	if ip.Zone() != "" {
		return false
	}
	ip = ip.Unmap()
	if !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.Is6() && !ipv6Public.Contains(ip) {
		return false
	}
	for _, p := range excludedWebNets {
		if p.Contains(ip) {
			return false
		}
	}
	return true
}

// Both public pages and the signed update feed require public destination
// addresses. A proxy is a different first hop, NOT a reason to delegate the
// origin DNS lookup to it. Reject mixed public/private answers, including
// synthesized fake-IP ranges, before any target is used.
var errPublicDNS = errors.New("本机无法解析目标域名。请检查 DNS 和网络与代理设置。")
var errNonPublicDNS = errors.New("目标域名含非公网地址。请检查 DNS；使用 Fake-IP 时请为该域名返回真实公网地址。")

type publicLookup func(context.Context, string, string) ([]netip.Addr, error)

func (lookup publicLookup) addresses(ctx context.Context, host string) ([]netip.Addr, error) {
	ips, err := lookup(ctx, "ip", host)
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if err != nil || len(ips) == 0 {
		return nil, errPublicDNS
	}
	for _, ip := range ips {
		if !aiWebPublicIP(ip) {
			return nil, errNonPublicDNS
		}
	}
	return ips, nil
}

func (lookup publicLookup) resolve(ctx context.Context, host string) (string, error) {
	ips, err := lookup.addresses(ctx, host)
	if err != nil {
		return "", err
	}
	// Some local proxy clients only provide IPv4 egress. Still support
	// IPv6-only sites. Never retry a failed proxy request over a direct route.
	for _, ip := range ips {
		if ip.Unmap().Is4() {
			return ip.Unmap().String(), nil
		}
	}
	return ips[0].String(), nil
}

func aiWebResolve(ctx context.Context, host string) (string, error) {
	return publicLookup(net.DefaultResolver.LookupNetIP).resolve(ctx, host)
}

func guardedPublicBase(timeout time.Duration, lookup publicLookup) *http.Client {
	t := &http.Transport{
		TLSClientConfig:     &tls.Config{MinVersion: tls.VersionTLS12},
		TLSHandshakeTimeout: 6 * time.Second, ResponseHeaderTimeout: 8 * time.Second,
		MaxResponseHeaderBytes: 32 * 1024, DisableKeepAlives: true,
	}
	// Direct route: do not perform a second lookup after checking the
	// answers. For HTTP CONNECT or SOCKS the manager pins the same way,
	// retaining the original host for Host, SNI and certificate checks.
	t.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(addr)
		if err != nil || port != "443" {
			return nil, errors.New("only HTTPS 443")
		}
		ips, err := lookup.addresses(ctx, host)
		if err != nil {
			return nil, err
		}
		// NetworkManager also bounds the entire dial (including DNS and
		// all candidates) by the current profile's connect timeout.
		dialer := net.Dialer{Timeout: 4 * time.Second}
		for _, ip := range ips {
			c, e := dialer.DialContext(ctx, "tcp", net.JoinHostPort(ip.Unmap().String(), port))
			if e == nil {
				return c, nil
			}
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
		}
		return nil, errors.New("public peer unavailable")
	}
	return &http.Client{Transport: t, Timeout: timeout, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

func guardedPublicClient(n *NetworkManager, module string, timeout time.Duration) *http.Client {
	base := guardedPublicBase(timeout, net.DefaultResolver.LookupNetIP)
	return n.PublicClient(module, base, aiWebResolve)
}

func aiWebClient() *http.Client {
	return guardedPublicClient(networkManager, "web", 14*time.Second)
}

// Never return url.Error or a proxy response verbatim; a release redirect
// may include a short-lived signature and a proxy URL may contain credentials.
func publicNetworkError(err error, fallback string) string {
	for _, known := range []error{errNonPublicDNS, errPublicDNS} {
		if errors.Is(err, known) {
			return known.Error()
		}
	}
	var pe *ProxyError
	if errors.As(err, &pe) || errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return networkUserError(err)
	}
	return fallback
}

func readAIWeb(ctx context.Context, client *http.Client, raw string) aiWebResult {
	fail := func(s string) aiWebResult { return aiWebResult{State: "error", Error: s} }
	u, e := aiWebURL(raw)
	if e != nil {
		return fail(e.Error())
	}
	req, e := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if e != nil {
		return fail("网页地址无效。")
	}
	req.Header.Set("Accept", "text/html, text/plain, text/markdown, application/json")
	resp, e := client.Do(req)
	if e != nil {
		return fail(publicNetworkError(e, "无法连接公开网页。请检查域名、代理和 HTTPS 证书；不读取本机或内网地址。"))
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 && resp.StatusCode < 400 {
		return fail("网页发生跳转，未访问跳转目标。请填写最终 HTTPS 地址。")
	}
	if resp.StatusCode != 200 {
		return fail(fmt.Sprintf("网页无法读取（HTTP %d）。仅支持无需登录的公开内容。", resp.StatusCode))
	}
	ct, par, e := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	if e != nil || ct != "text/html" && ct != "text/plain" && ct != "text/markdown" && ct != "application/json" && ct != "text/csv" {
		return fail("网页不是支持的文本格式。")
	}
	if ch := strings.ToLower(par["charset"]); ch != "" && ch != "utf-8" && ch != "utf8" && ch != "us-ascii" {
		return fail("网页不是 UTF-8 文本。")
	}
	b, e := io.ReadAll(io.LimitReader(resp.Body, maxAIWebBytes+1))
	if e != nil || len(b) > maxAIWebBytes {
		return fail("网页无法读完或超过 384 KiB。可以改用较短的公开页面。")
	}
	if !utf8.Valid(b) {
		return fail("网页不是有效的 UTF-8 文本。")
	}
	return aiWebResult{State: "ready", Text: string(b), Kind: ct, Label: u.Host}
}

type aiWebTask struct {
	out     chan aiWebResult
	stop    context.CancelFunc
	expires *time.Timer
}

type aiWebJobs struct {
	mu    sync.Mutex
	tasks map[string]*aiWebTask
}

func (q *aiWebJobs) start(raw string) (string, error) {
	return q.startWithClient(raw, aiWebClient())
}

func (q *aiWebJobs) startWithClient(raw string, client *http.Client) (string, error) {
	if _, err := aiWebURL(raw); err != nil {
		return "", err
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.tasks == nil {
		q.tasks = make(map[string]*aiWebTask)
	}
	if len(q.tasks) >= 2 {
		return "", errors.New("请等待当前网页读取完成。")
	}
	id := rand.Text()
	ctx, stop := context.WithTimeout(context.Background(), 15*time.Second)
	task := &aiWebTask{out: make(chan aiWebResult, 1), stop: stop}
	task.expires = time.AfterFunc(35*time.Second, func() { q.cancel(id) })
	q.tasks[id] = task
	go func() {
		defer stop()
		defer client.CloseIdleConnections()
		task.out <- readAIWeb(ctx, client, raw)
	}()
	return id, nil
}

// A stopped or expired job immediately relinquishes its slot; even if a
// response races cancellation, the old ticket can never return its contents.
func (q *aiWebJobs) cancel(id string) bool {
	q.mu.Lock()
	defer q.mu.Unlock()
	task := q.tasks[id]
	if task == nil {
		return false
	}
	delete(q.tasks, id)
	task.expires.Stop()
	task.stop()
	return true
}
func (q *aiWebJobs) poll(id string) aiWebResult {
	q.mu.Lock()
	defer q.mu.Unlock()
	task := q.tasks[id]
	if task == nil {
		return aiWebResult{State: "error", Error: "网页读取任务已取消或过期。"}
	}
	select {
	case result := <-task.out:
		delete(q.tasks, id)
		task.expires.Stop()
		return result
	default:
		return aiWebResult{State: "pending"}
	}
}
