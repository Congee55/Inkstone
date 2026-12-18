package main

import (
	"bufio"
	"context"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"time"
)

func networkFailure(stage string, err error) error {
	var pe *ProxyError
	if errors.As(err, &pe) {
		return pe
	}
	if errors.Is(err, context.Canceled) {
		return context.Canceled
	}
	e := &ProxyError{Stage: stage, message: "代理握手失败，请检查代理类型、认证和目标地址。"}
	if stage == "proxy_tcp" {
		e.message = "无法连接代理端口，请检查客户端是否运行、地址和端口是否正确。"
	}
	var ne net.Error
	if errors.Is(err, context.DeadlineExceeded) || errors.As(err, &ne) && ne.Timeout() {
		e.cause = context.DeadlineExceeded
		e.message = "代理握手超时，请检查代理是否可用。"
		if stage == "proxy_tcp" {
			e.message = "连接代理端口超时。"
		}
	}
	return e
}

func proxyHTTPStatus(status int) error {
	if status == http.StatusOK {
		return nil
	}
	if status == http.StatusProxyAuthRequired {
		return &ProxyError{Stage: "proxy_auth", Status: status, Permanent: true, message: "HTTP 代理认证失败（407）。请检查用户名、密码或代理认证方式。"}
	}
	return &ProxyError{Stage: "proxy_handshake", Status: status, Permanent: status < 500 && status != 408 && status != 429,
		message: "HTTP 代理拒绝建立隧道（" + strconv.Itoa(status) + "）。"}
}

func proxyBasicHeader(u *url.Userinfo) string {
	if u == nil {
		return ""
	}
	pwd, _ := u.Password()
	return "Basic " + base64.StdEncoding.EncodeToString([]byte(u.Username()+":"+pwd))
}

// Probe does not issue a service request, send a target API key or follow
// redirects. Only the intended host:port is disclosed to the proxy.
func (n *NetworkManager) ProxyPortProbe(ctx context.Context, module string, target *url.URL) (ProxyRoute, error) {
	r, _, e := n.probe(ctx, module, target, false)
	return r, e
}

func (n *NetworkManager) ProxyProbe(ctx context.Context, module string, target *url.URL) (ProxyRoute, string, error) {
	return n.probe(ctx, module, target, true)
}

func (n *NetworkManager) probe(ctx context.Context, module string, target *url.URL, handshake bool) (ProxyRoute, string, error) {
	p := n.current()
	r, e := p.resolve(ctx, module, target)
	if e != nil {
		return r, "proxy_config", e
	}
	if r.URL == nil {
		return r, "proxy_config", networkConfigError("此目标实际为直连，未测试代理。")
	}
	ctx, cancel := context.WithTimeout(ctx, p.timeout())
	defer cancel()
	c, e := (&net.Dialer{}).DialContext(ctx, "tcp", r.URL.Host)
	if e != nil {
		return r, "proxy_tcp", networkFailure("proxy_tcp", e)
	}
	defer c.Close()
	if !handshake {
		return r, "proxy_tcp", nil
	}
	port := target.Port()
	if port == "" {
		port = "443"
		if target.Scheme == "http" {
			port = "80"
		}
	}
	addr := net.JoinHostPort(networkHost(target.Hostname()), port)
	e = networkBoundHandshake(ctx, c, func() error {
		if r.Mode == "socks5" {
			return socks5Connect(c, addr, r.URL.User)
		}
		req := &http.Request{Method: http.MethodConnect, URL: &url.URL{Opaque: addr}, Host: addr, Header: make(http.Header)}
		if auth := proxyBasicHeader(r.URL.User); auth != "" {
			req.Header.Set("Proxy-Authorization", auth)
		}
		if e := req.Write(c); e != nil {
			return e
		}
		// Discard any banner or body. Never trust a proxy's status text.
		res, e := http.ReadResponse(bufio.NewReader(io.LimitReader(c, 32<<10)), req)
		if e != nil {
			return e
		}
		return proxyHTTPStatus(res.StatusCode)
	})
	if e != nil {
		e = networkFailure("proxy_handshake", e)
		var pe *ProxyError
		if errors.As(e, &pe) {
			return r, pe.Stage, e
		}
	}
	return r, "proxy_handshake", e
}

// A connection deadline is only active for proxy setup; the bulk upload,
// streamed response or SSE keep its own independent cancellation/deadline.
func networkBoundHandshake(ctx context.Context, c net.Conn, handshake func() error) error {
	if until, ok := ctx.Deadline(); ok {
		if err := c.SetDeadline(until); err != nil {
			return err
		}
	}
	stop := context.AfterFunc(ctx, func() { _ = c.Close() })
	err := handshake()
	if !stop() || ctx.Err() != nil {
		return ctx.Err()
	}
	if err != nil {
		return err
	}
	return c.SetDeadline(time.Time{})
}

// SOCKS5 RFC 1928 + RFC 1929. Offer exactly one method; an authenticated
// profile must not silently accept a downgrade to NO AUTHENTICATION.
// Send a domain name to the proxy for ordinary requests, or an already
// validated IP literal for public-only requests.
func socks5Connect(c net.Conn, target string, user *url.Userinfo) error {
	protocol := &ProxyError{Stage: "proxy_handshake", Permanent: true, message: "SOCKS5 代理响应无效。请检查代理类型和端口。"}
	auth := &ProxyError{Stage: "proxy_auth", Permanent: true, message: "SOCKS5 代理认证失败，请检查用户名、密码或认证方式。"}
	host, port, err := net.SplitHostPort(target)
	if err != nil || host == "" || len(host) > 255 {
		return protocol
	}
	num, e := strconv.ParseUint(port, 10, 16)
	if e != nil || num == 0 {
		return protocol
	}
	method := byte(0)
	if user != nil {
		method = 2
	}
	var response [4]byte
	if _, err = c.Write([]byte{5, 1, method}); err != nil {
		return err
	}
	if _, err = io.ReadFull(c, response[:2]); err != nil {
		return err
	}
	if response[0] != 5 {
		return protocol
	}
	if response[1] != method {
		return auth
	}
	if user != nil {
		username := user.Username()
		password, _ := user.Password()
		if len(username) == 0 || len(username) > 255 || len(password) == 0 || len(password) > 255 {
			return auth
		}
		request := append([]byte{1, byte(len(username))}, username...)
		request = append(request, byte(len(password)))
		request = append(request, password...)
		_, err = c.Write(request)
		clear(request)
		if err != nil {
			return err
		}
		if _, err = io.ReadFull(c, response[:2]); err != nil {
			return err
		}
		if response[0] != 1 || response[1] != 0 {
			return auth
		}
	}
	packet := []byte{5, 1, 0}
	if ip, e := netip.ParseAddr(host); e == nil {
		ip = ip.Unmap()
		if ip.Zone() != "" {
			return protocol
		}
		if ip.Is4() {
			packet = append(packet, 1)
		} else {
			packet = append(packet, 4)
		}
		packet = append(packet, ip.AsSlice()...)
	} else {
		packet = append(packet, 3, byte(len(host)))
		packet = append(packet, host...)
	}
	packet = binary.BigEndian.AppendUint16(packet, uint16(num))
	if _, err = c.Write(packet); err != nil {
		return err
	}
	if _, err = io.ReadFull(c, response[:]); err != nil {
		return err
	}
	if response[0] != 5 || response[2] != 0 {
		return protocol
	}
	if code := response[1]; code != 0 {
		return &ProxyError{Stage: "proxy_handshake", Permanent: code == 2 || code == 7 || code == 8,
			message: "SOCKS5 代理无法连接目标（响应码 " + strconv.Itoa(int(code)) + "）。"}
	}
	size := 0
	switch response[3] {
	case 1:
		size = 4
	case 4:
		size = 16
	case 3:
		if _, err = io.ReadFull(c, response[:1]); err != nil {
			return err
		}
		size = int(response[0])
		if size == 0 {
			return protocol
		}
	default:
		return protocol
	}
	_, err = io.CopyN(io.Discard, c, int64(size)+2)
	return err
}
