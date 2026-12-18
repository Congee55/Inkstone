package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"sync"
	"time"
)

// The key never contains a credential. A password/profile edit replaces the
// entire pool generation; Windows system proxy changes select a new key.
type networkPoolKey struct {
	base                            *http.Transport
	module, mode, proxy, serverName string
	tunnel                          bool
}

type networkTransport struct {
	owner   *NetworkManager
	module  string
	base    http.RoundTripper
	public  bool
	resolve func(context.Context, string) (string, error)
}

type networkRouteContext struct{}
type networkSetupContext struct{}

func withNetworkRoute(ctx context.Context, fn func(ProxyRoute)) context.Context {
	return context.WithValue(ctx, networkRouteContext{}, fn)
}

// Redirect rules, cookie jar and total request timeout stay with the calling
// service. No caller transport is mutated. The new wrapper resolves a fresh
// policy for every request (including a redirected request or a retry).
func (n *NetworkManager) Client(module string, base *http.Client) *http.Client {
	return n.wrap(module, base, false, nil)
}

// The direct transport must already be a guarded public-IP dialer. A proxy
// cannot use that dialer for its own first hop. Instead we pin the *target*
// after checking all DNS answers and still use the original Host and SNI.
func (n *NetworkManager) PublicClient(module string, base *http.Client, resolve func(context.Context, string) (string, error)) *http.Client {
	return n.wrap(module, base, true, resolve)
}

func (n *NetworkManager) wrap(module string, base *http.Client, public bool, resolve func(context.Context, string) (string, error)) *http.Client {
	var c http.Client
	if base != nil {
		c = *base
	}
	if c.Transport == nil {
		c.Transport = http.DefaultTransport
	}
	if prev, ok := c.Transport.(*networkTransport); ok {
		c.Transport = prev.base
		if prev.public && !public {
			public = true
			resolve = prev.resolve
		}
	}
	c.Transport = &networkTransport{owner: n, module: module, base: c.Transport, public: public, resolve: resolve}
	return &c
}

func (t *networkTransport) CloseIdleConnections() {
	b, ok := t.base.(*http.Transport)
	if !ok {
		if c, ok := t.base.(interface{ CloseIdleConnections() }); ok {
			c.CloseIdleConnections()
		}
		return
	}
	var list []*http.Transport
	t.owner.mu.Lock()
	for k, tr := range t.owner.pools {
		if k.base == b && k.module == t.module {
			list = append(list, tr)
			delete(t.owner.pools, k)
		}
	}
	t.owner.mu.Unlock()
	for _, tr := range list {
		tr.CloseIdleConnections()
	}
}

func (t *networkTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	fail := func(err error) (*http.Response, error) {
		if req.Body != nil {
			_ = req.Body.Close()
		}
		return nil, err
	}
	p := t.owner.current()
	route, err := p.resolve(req.Context(), t.module, req.URL)
	if err != nil {
		return fail(err)
	}
	if notify, ok := req.Context().Value(networkRouteContext{}).(func(ProxyRoute)); ok && notify != nil {
		notify(ProxyRoute{Mode: route.Mode, Reason: route.Reason})
	}
	// Drop every spelling, including non-canonical keys inserted directly
	// into the map. Never modify the original request or its header slice.
	wire := req
	for k := range req.Header {
		if strings.EqualFold(k, "Proxy-Authorization") {
			if wire == req {
				wire = req.Clone(req.Context())
			}
			delete(wire.Header, k)
		}
	}
	base, ok := t.base.(*http.Transport)
	if !ok {
		// Explicit non-network test/service adapters cannot safely proxy an
		// opaque operation. Never let such an adapter bypass a proxy mandate.
		if route.URL != nil || t.public || t.base == nil {
			return fail(networkConfigError("此连接适配器不支持要求的代理或安全校验。"))
		}
		return t.base.RoundTrip(wire)
	}
	key := networkPoolKey{base: base, module: t.module, mode: route.Mode, tunnel: route.Mode == "http" && req.URL.Scheme == "https"}
	if route.URL != nil {
		key.proxy = route.URL.Host
	}
	if t.public {
		host := networkHost(req.URL.Hostname())
		if req.URL.Scheme != "https" || req.URL.Port() != "" && req.URL.Port() != "443" || localNetworkHost(host) || t.resolve == nil {
			return fail(networkConfigError("公开网络请求仅允许经校验的 HTTPS 443 地址。"))
		}
		if route.URL == nil {
			if base == http.DefaultTransport || base.DialContext == nil || base.DialTLSContext != nil || base.DialTLS != nil {
				return fail(networkConfigError("公开网络请求缺少受保护的直连解析器。"))
			}
		} else {
			ctx, cancel := context.WithTimeout(req.Context(), p.timeout())
			ipString, e := t.resolve(ctx, host)
			cancel()
			if e != nil {
				return fail(e)
			}
			ip, e := netip.ParseAddr(ipString)
			if e != nil || !aiWebPublicIP(ip) {
				return fail(networkConfigError("目标不是公网地址，已阻止请求。"))
			}
			key.serverName = host
			if wire == req {
				wire = req.Clone(req.Context())
			}
			wire.URL.Host = net.JoinHostPort(ip.Unmap().String(), "443")
			wire.Host = req.URL.Host
		}
	}
	// Only a forward proxy for plain HTTP receives a proxy auth header
	// on the request. For HTTPS it belongs exclusively to CONNECT.
	if route.Mode == "http" && !key.tunnel && route.URL.User != nil {
		if wire == req {
			wire = req.Clone(req.Context())
		}
		if wire.Header == nil {
			wire.Header = make(http.Header)
		}
		wire.Header.Set("Proxy-Authorization", proxyBasicHeader(route.URL.User))
	}
	setup := &networkSetup{ctx: req.Context()}
	defer setup.finish()
	wire = wire.WithContext(context.WithValue(wire.Context(), networkSetupContext{}, setup))
	pool := t.owner.pool(p, key, route)
	resp, err := pool.RoundTrip(wire)
	if err != nil {
		if req.Context().Err() != nil {
			return nil, req.Context().Err()
		}
		var pe *ProxyError
		if errors.As(err, &pe) {
			return nil, pe
		}
		if route.Mode == "http" && (!key.tunnel || setup.awaiting()) {
			return nil, networkFailure("proxy_handshake", err)
		}
		return nil, err
	}
	if route.Mode == "http" && !key.tunnel && resp.StatusCode == http.StatusProxyAuthRequired {
		resp.Body.Close()
		return nil, proxyHTTPStatus(resp.StatusCode)
	}
	// Preserve the original URL for relative redirects, signing and callers.
	resp.Request = req
	return resp, nil
}

// Bound the number of service/base/SNI combinations held, including short
// lived adapters with custom trust roots. Never close active response bodies.
const networkMaximumPools = 64

func (n *NetworkManager) pool(p *ProxyManager, k networkPoolKey, r ProxyRoute) *http.Transport {
	n.mu.Lock()
	if n.active == p {
		if existing := n.pools[k]; existing != nil {
			n.mu.Unlock()
			return existing
		}
	}
	n.mu.Unlock()
	tr := newNetworkPool(p, k, r)
	var retired *http.Transport
	n.mu.Lock()
	if n.active != p {
		// Apply raced a DNS resolution: don't retain the old pool.
		tr.DisableKeepAlives = true
	} else if existing := n.pools[k]; existing != nil {
		tr = existing
	} else {
		if len(n.pools) >= networkMaximumPools {
			for key, t := range n.pools {
				delete(n.pools, key)
				retired = t
				break
			}
		}
		n.pools[k] = tr
	}
	n.mu.Unlock()
	if retired != nil {
		retired.CloseIdleConnections()
	}
	return tr
}

func newNetworkPool(p *ProxyManager, k networkPoolKey, r ProxyRoute) *http.Transport {
	tr := k.base.Clone()
	tr.Proxy = nil // direct is never ProxyFromEnvironment
	tr.ProxyConnectHeader = nil
	tr.GetProxyConnectHeader = nil
	tr.OnProxyConnectResponse = nil
	limit := p.timeout()
	if tr.TLSHandshakeTimeout == 0 || tr.TLSHandshakeTimeout > limit {
		tr.TLSHandshakeTimeout = limit
	}
	if tr.IdleConnTimeout == 0 {
		tr.IdleConnTimeout = 90 * time.Second
	}
	dial := tr.DialContext
	if dial == nil || k.serverName != "" {
		dial = (&net.Dialer{Timeout: limit, KeepAlive: 30 * time.Second}).DialContext
	}
	if r.URL != nil {
		// No alternate TLS dialer may route around the selected proxy.
		tr.DialTLS = nil
		tr.DialTLSContext = nil
	}
	if k.serverName != "" {
		if tr.TLSClientConfig == nil {
			tr.TLSClientConfig = &tls.Config{MinVersion: tls.VersionTLS12}
		}
		tr.TLSClientConfig.ServerName = k.serverName
	}
	if r.Mode == "http" {
		// Keep userinfo out of proxy URLs used as connection-pool keys,
		// debug strings, and HTTP trace data.
		tr.Proxy = http.ProxyURL(&url.URL{Scheme: r.URL.Scheme, Host: r.URL.Host})
		if k.tunnel {
			if h := proxyBasicHeader(r.URL.User); h != "" {
				tr.ProxyConnectHeader = http.Header{"Proxy-Authorization": []string{h}}
			}
			tr.OnProxyConnectResponse = func(ctx context.Context, _ *url.URL, _ *http.Request, res *http.Response) error {
				if e := proxyHTTPStatus(res.StatusCode); e != nil {
					return e
				}
				setup, _ := ctx.Value(networkSetupContext{}).(*networkSetup)
				if setup == nil {
					return networkConfigError("代理握手状态丢失，已阻止请求。")
				}
				return setup.connected()
			}
		}
	}
	tr.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		// net/http deliberately detaches dials from request cancellation.
		// Reconnect the cancellation signal during TCP and proxy setup only.
		setup, _ := ctx.Value(networkSetupContext{}).(*networkSetup)
		ctx, cancel := context.WithTimeout(ctx, limit)
		defer cancel()
		if setup != nil {
			stop := context.AfterFunc(setup.ctx, cancel)
			defer stop()
		}
		next := addr
		if r.Mode == "socks5" {
			next = r.URL.Host
		}
		if r.Mode == "http" && next != r.URL.Host {
			return nil, networkConfigError("代理地址不一致，已阻止请求。")
		}
		c, err := dial(ctx, network, next)
		if err != nil {
			if r.URL != nil {
				return nil, networkFailure("proxy_tcp", err)
			}
			return nil, err
		}
		switch {
		case r.Mode == "socks5":
			err = networkBoundHandshake(ctx, c, func() error { return socks5Connect(c, addr, r.URL.User) })
		case k.tunnel:
			if setup == nil {
				err = networkConfigError("代理握手状态不可用。")
			} else {
				deadline, _ := ctx.Deadline()
				err = setup.start(c, deadline)
			}
		}
		if err != nil {
			_ = c.Close()
			return nil, networkFailure("proxy_handshake", err)
		}
		return c, nil
	}
	return tr
}

// Bound net/http's standard HTTP CONNECT setup independently of the stream.
// A detached late dial is closed on timeout/cancellation; once CONNECT is
// accepted the socket is handed back to net/http without setup deadlines.
type networkSetup struct {
	ctx  context.Context
	mu   sync.Mutex
	conn net.Conn
	stop func() bool
	done bool
}

func (s *networkSetup) start(c net.Conn, deadline time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.done || s.ctx.Err() != nil {
		return context.Canceled
	}
	if e := c.SetDeadline(deadline); e != nil {
		return e
	}
	s.conn = c
	s.stop = context.AfterFunc(s.ctx, func() { _ = c.Close() })
	return nil
}
func (s *networkSetup) connected() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.conn == nil || !s.stop() {
		return context.Canceled
	}
	c := s.conn
	s.conn = nil
	s.stop = nil
	if e := c.SetDeadline(time.Time{}); e != nil {
		_ = c.Close()
		return networkFailure("proxy_handshake", e)
	}
	return nil
}
func (s *networkSetup) awaiting() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.conn != nil
}
func (s *networkSetup) finish() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.done = true
	if s.conn != nil {
		s.stop()
		_ = s.conn.Close()
		s.conn = nil
		s.stop = nil
	}
}

func networkSafeTargetError(err error) string {
	var cert *tls.CertificateVerificationError
	var ca x509.UnknownAuthorityError
	var host x509.HostnameError
	var invalid x509.CertificateInvalidError
	if errors.As(err, &cert) || errors.As(err, &ca) || errors.As(err, &host) || errors.As(err, &invalid) {
		return "目标 HTTPS 证书校验失败，请检查证书、系统时间或代理配置。"
	}
	var badTLS tls.RecordHeaderError
	if errors.As(err, &badTLS) {
		return "目标 TLS 握手失败，请检查协议和端口。"
	}
	return "无法连接目标服务，请检查网络和连接设置。"
}
