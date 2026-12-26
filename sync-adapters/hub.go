// SPDX-License-Identifier: GPL-3.0-only
package syncadapters

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"errors"
	c "inkstone/synccore"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

var ErrAccess = errors.New("device access denied")
var hubToken = regexp.MustCompile("^[0-9a-f]{64}$")

type Grant struct {
	ID, Device     string
	Owner, Revoked bool
}
type HubEvent struct {
	Via            string `json:",omitempty"`
	Cursor, Secret string
	Grants         []Grant
}
type Hub struct {
	lan         atomic.Bool
	root, token string
	client      *http.Client
}

func NewHub(endpoint, token, der string) (*Hub, error) {
	u, e := url.Parse(endpoint)
	if e != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.Fragment != "" || u.RawQuery != "" || u.ForceQuery || u.RawPath != "" || u.Path != "" && u.Path != "/" || !hubToken.MatchString(token) {
		return nil, c.ErrUnsupported
	}
	cli, e := secureClient(der)
	if e != nil {
		return nil, e
	}
	return &Hub{root: "https://" + u.Host + "/v1/", token: token, client: cli}, nil
}

// Use the same origin, SNI and certificate checks on both paths. Never retry a
// write after a connected socket, and never fall back on failed authentication.
func NewHubRoute(endpoint, token, der, lan string) (*Hub, error) {
	h, e := NewHub(endpoint, token, der)
	if e != nil || lan == "" {
		return h, e
	}
	addr, port, e := net.SplitHostPort(lan)
	ip := net.ParseIP(addr)
	number, err := strconv.Atoi(port)
	if e != nil || err != nil || number < 1 || number > 65535 || port != strconv.Itoa(number) || ip == nil || (!ip.IsPrivate() && !ip.IsLoopback()) || ip.IsUnspecified() {
		return nil, c.ErrUnsupported
	}
	tr := h.client.Transport.(*http.Transport)
	tr.DialContext = func(ctx context.Context, network, address string) (net.Conn, error) {
		d := net.Dialer{Timeout: 8 * time.Second}
		near, stop := context.WithTimeout(ctx, 800*time.Millisecond)
		conn, err := d.DialContext(near, "tcp", lan)
		stop()
		if err == nil {
			h.lan.Store(true)
			return conn, nil
		}
		h.lan.Store(false)
		return d.DialContext(ctx, network, address)
	}
	return h, nil
}
func secureClient(der string) (*http.Client, error) {
	cfg := &tls.Config{MinVersion: tls.VersionTLS13}
	if der != "" {
		if len(der) > 16384 {
			return nil, c.ErrUnsupported
		}
		raw, e := base64.StdEncoding.DecodeString(der)
		if e != nil {
			return nil, c.ErrIntegrity
		}
		cert, e := x509.ParseCertificate(raw)
		if e != nil {
			return nil, c.ErrIntegrity
		}
		cfg.RootCAs = x509.NewCertPool()
		cfg.RootCAs.AddCert(cert)
		cfg.VerifyConnection = func(s tls.ConnectionState) error {
			if len(s.PeerCertificates) < 1 || !cert.Equal(s.PeerCertificates[0]) {
				return c.ErrIntegrity
			}
			return nil
		}
	}
	return &http.Client{Transport: &http.Transport{TLSClientConfig: cfg, DisableCompression: true, MaxIdleConnsPerHost: 3, IdleConnTimeout: 20 * time.Second}, Timeout: 60 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}, nil
}
func (h *Hub) Close() { h.client.CloseIdleConnections() }
func (h *Hub) call(ctx context.Context, method, route string, r io.Reader, n int64, v *string) (*http.Response, error) {
	req, e := http.NewRequestWithContext(ctx, method, h.root+route, r)
	if e != nil {
		return nil, e
	}
	req.Header.Set("Authorization", "Bearer "+h.token)
	if v != nil {
		if *v == "" {
			req.Header.Set("If-None-Match", "*")
		} else if hubToken.MatchString(*v) {
			req.Header.Set("If-Match", `"`+*v+`"`)
		} else {
			return nil, c.ErrIntegrity
		}
		req.ContentLength = n
	}
	res, e := h.client.Do(req)
	if e != nil {
		return nil, e
	}
	switch res.StatusCode {
	case 200:
		return res, nil
	case 403, 401:
		e = ErrAccess
	case 404:
		e = c.ErrNotFound
	case 412, 409:
		e = c.ErrPrecondition
	default:
		e = c.ErrUnsupported
	}
	res.Body.Close()
	return nil, e
}
func (h *Hub) Get(ctx context.Context, k string) (io.ReadCloser, c.ObjectInfo, error) {
	if !validKey(k) {
		return nil, c.ObjectInfo{}, c.ErrIntegrity
	}
	res, e := h.call(ctx, "GET", "data/"+k, nil, 0, nil)
	if e != nil {
		return nil, c.ObjectInfo{}, e
	}
	v := strings.Trim(res.Header.Get("ETag"), `"`)
	if !hubToken.MatchString(v) || res.ContentLength < 0 || res.ContentLength > 32<<20 {
		res.Body.Close()
		return nil, c.ObjectInfo{}, c.ErrIntegrity
	}
	return res.Body, c.ObjectInfo{Size: res.ContentLength, Validator: v}, nil
}
func (h *Hub) Put(ctx context.Context, k string, r io.Reader, n int64, t *string) (c.ObjectInfo, error) {
	if !validKey(k) || n < 0 || n > 32<<20 || t == nil {
		return c.ObjectInfo{}, c.ErrUnsupported
	}
	res, e := h.call(ctx, "PUT", "data/"+k, r, n, t)
	if e != nil {
		return c.ObjectInfo{}, e
	}
	res.Body.Close()
	v := strings.Trim(res.Header.Get("ETag"), `"`)
	if !hubToken.MatchString(v) {
		return c.ObjectInfo{}, c.ErrIntegrity
	}
	return c.ObjectInfo{Size: n, Validator: v}, nil
}
func (h *Hub) List(ctx context.Context, k string) ([]string, error) {
	if _, e := listDir(k); e != nil {
		return nil, e
	}
	res, e := h.call(ctx, "GET", "list?prefix="+url.QueryEscape(k), nil, 0, nil)
	if e != nil {
		return nil, e
	}
	defer res.Body.Close()
	var result []string
	if json.NewDecoder(io.LimitReader(res.Body, 16<<20)).Decode(&result) != nil || len(result) > maxListEntries {
		return nil, c.ErrIntegrity
	}
	for _, key := range result {
		if !validKey(key) || !strings.HasPrefix(key, k) {
			return nil, c.ErrIntegrity
		}
	}
	return result, nil
}
func (h *Hub) Control(ctx context.Context, op, arg string) (out HubEvent, err error) {
	method, route := "GET", ""
	switch op {
	case "watch":
		// Notification long polls share the client queue with local edits. Limit only notification waits; preserve upload and authorization deadlines.
		var stop context.CancelFunc
		ctx, stop = context.WithTimeout(ctx, 4*time.Second)
		defer stop()
		route = "changes?after=" + url.QueryEscape(arg)
	case "grants":
		route = "access"
	case "issue-device":
		if !pairedDeviceID.MatchString(arg) {
			return out, c.ErrIntegrity
		}
		method = "POST"
		route = "access-device/" + arg
	case "issue":
		method = "POST"
		route = "access"
	case "reissue":
		if !hubToken.MatchString(arg) {
			return out, c.ErrIntegrity
		}
		method = "POST"
		route = "access/" + arg
	case "revoke":
		if !hubToken.MatchString(arg) {
			return out, c.ErrIntegrity
		}
		method = "DELETE"
		route = "access/" + arg
	default:
		return out, c.ErrUnsupported
	}
	res, e := h.call(ctx, method, route, nil, 0, nil)
	if e != nil {
		return out, e
	}
	defer res.Body.Close()
	if json.NewDecoder(io.LimitReader(res.Body, 256<<10)).Decode(&out) != nil {
		return out, c.ErrIntegrity
	}
	if op == "watch" && !hubToken.MatchString(out.Cursor) || (op == "issue" || op == "reissue" || op == "issue-device") && !hubToken.MatchString(out.Secret) {
		return HubEvent{}, c.ErrIntegrity
	}
	out.Via = "origin"
	if h.lan.Load() {
		out.Via = "lan"
	}
	return out, nil
}
