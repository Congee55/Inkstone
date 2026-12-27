package syncadapters

import (
	"context"
	"crypto/tls"
	"encoding/xml"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"sort"
 "sync"
	"strings"
	"time"

	core "inkstone/synccore"
)

type WebDAV struct {
	base       *url.URL
	user, pass string
	client     *http.Client
 // Per-open/session cache of idempotent parent setup only, never of reservations,
 // validators, authorizations, target emptiness, or directory contents.
 dirs33 sync.Map
}

// NewWebDAV creates a direct TLS client scoped to a fixed endpoint and disables redirects.
// Pass the root folder assigned to this new synchronization protocol, not a legacy manifest URL.
func NewWebDAV(endpoint, user, password string) (*WebDAV, error) {

	u, err := url.Parse(endpoint)
	if err != nil || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.ForceQuery || u.Opaque != "" || strings.ContainsAny(u.Path, "\\\x00") {
		return nil, fmt.Errorf("invalid WebDAV root")
	}
	if u.Scheme != "https" {
		return nil, fmt.Errorf("WebDAV requires HTTPS")
	}
	if strings.Contains(strings.ToLower(u.EscapedPath()), "%2f") {
		return nil, fmt.Errorf("encoded separator in WebDAV root")
	}
	for _, seg := range strings.Split(u.Path, "/") {
		if seg == "." || seg == ".." {
			return nil, fmt.Errorf("relative segments in WebDAV root")
		}
	}
	u.Path = strings.TrimRight(u.Path, "/") + "/"
	u.RawPath = ""
	tr := &http.Transport{
		DialContext:     (&net.Dialer{Timeout: 12 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
		TLSClientConfig: &tls.Config{MinVersion: tls.VersionTLS12}, TLSHandshakeTimeout: 12 * time.Second, ResponseHeaderTimeout: 20 * time.Second,
		IdleConnTimeout: 60 * time.Second, MaxIdleConns: 6, MaxIdleConnsPerHost: 3, MaxConnsPerHost: 4,
		DisableCompression: true, ForceAttemptHTTP2: true,
	}
	c := &http.Client{Transport: tr, Timeout: 10 * time.Minute, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return &WebDAV{base: u, user: user, pass: password, client: c}, nil
}

// PinCertificate must be called before the first request. Keep normal TLS
// hostname, validity, redirect, and certificate chain verification.
func (w *WebDAV) PinCertificate(der string) error { return pinTransport(w.client, der) }
func (s *S3) PinCertificate(der string) error     { return pinTransport(s.client, der) }
func pinTransport(client *http.Client, der string) error {
	if der == "" {
		return nil
	}
	b, err := secureClient(der)
	if err != nil {
		return err
	}
	client.Transport.(*http.Transport).TLSClientConfig = b.Transport.(*http.Transport).TLSClientConfig.Clone()
	return nil
}
func (w *WebDAV) Close() { w.client.CloseIdleConnections() }
func (w *WebDAV) target(key string, collection bool) url.URL {
	u := *w.base
	u.Path += key
	if collection && !strings.HasSuffix(u.Path, "/") {
		u.Path += "/"
	}
	return u
}
func (w *WebDAV) request(ctx context.Context, method, key string, collection bool, body io.Reader, size int64, headers map[string]string) (*http.Response, error) {
	u := w.target(key, collection)
	req, err := http.NewRequestWithContext(ctx, method, u.String(), body)
	if err != nil {
		return nil, err
	}
	if body != nil {
		req.ContentLength = size
		if size == 0 {
			req.Body = http.NoBody
		}
	}
	if w.user != "" || w.pass != "" {
		req.SetBasicAuth(w.user, w.pass)
	}
	req.Header.Set("Accept-Encoding", "identity")
	if method == http.MethodGet || method == "PROPFIND" {
		req.Header.Set("Cache-Control", "no-cache")
	}
	if method == http.MethodPut {
		req.GetBody = nil
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := w.client.Do(req)
 if err!=nil||resp.StatusCode==404||resp.StatusCode==409||resp.StatusCode==401||resp.StatusCode==403||((method=="MKCOL"||method=="PUT")&&resp.StatusCode>=400&&resp.StatusCode!=405){w.forgetDirs35()}
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if cause, ok := err.(*url.Error); ok {
			return nil, fmt.Errorf("WebDAV transport %s: %w", method, cause.Err)
		}
		return nil, err
	}
	if resp.StatusCode==429 || resp.StatusCode==503{resp.Body.Close();return nil,retryHeader32(resp.Header.Get("Retry-After"),time.Now())}
 if resp.StatusCode >= 300 && resp.StatusCode < 400 && !(resp.StatusCode==304&&method=="GET"&&strongETag(req.Header.Get("If-None-Match"))!="") {
		resp.Body.Close()
		return nil, fmt.Errorf("WebDAV %s redirect refused (%d)", method, resp.StatusCode)
	}
	return resp, nil
}

func davStatus(method string, s int) error {
	switch s {
	case 403:
		return fmt.Errorf("%w: %w", ErrDAVFolderAccess, ErrStoreLogin)
	case 401:
		return ErrStoreLogin
	case 429, 503:
		return ErrStoreLimit
	case http.StatusNotFound:
		return core.ErrNotFound
	case http.StatusPreconditionFailed:
		return core.ErrPrecondition
	}
	return &DAVStatus38{Code: s, Method: method}
}

type DAVStatus38 struct {
	Code   int
	Method string
}

func (s *DAVStatus38) Error() string {
	return fmt.Sprintf("WebDAV %s returned HTTP %d", s.Method, s.Code)
}
// Only gateway failures on a read may request one fresh verification read.
func (s *DAVStatus38) RetryReceiptRead38() bool {
	return s.Method == "GET" && (s.Code == 502 || s.Code == 504)
}

func strongETag(s string) string {
	if len(s) < 2 || s[0] != '"' || s[len(s)-1] != '"' {
		return ""
	}
	for i := 1; i < len(s)-1; i++ {
		if s[i] <= 0x20 || s[i] == 0x22 || s[i] == 0x7f {
			return ""
		}
	}
	return s
}
// Return tags only from successful directory entries at the expected depth.
func(w *WebDAV) DeviceList35(ctx context.Context)([]string,map[string]string,error){
 tags:=map[string]string{};rows,e:=w.children32(ctx,"devices",tags);if e==core.ErrNotFound{return []string{},nil,nil};if e!=nil{return nil,nil,e};keys:=[]string{}
 for _,r:=range rows{if r.dir{return nil,nil,core.ErrIntegrity};keys=append(keys,r.key);tags[r.key]=strongETag(tags[r.key])}
 sort.Strings(keys);return keys,tags,nil
}
// A 304 without an identical strong ETag is not a proof. It triggers full GET.
func(w *WebDAV) Unchanged35(ctx context.Context,k,tag string)(bool,error){
 if !validKey(k)||strongETag(tag)==""{return false,nil}
 r,e:=w.request(ctx,"GET",k,false,nil,0,map[string]string{"If-None-Match":tag});if e!=nil{return false,e};defer r.Body.Close()
 switch r.StatusCode{case 304:return strongETag(r.Header.Get("ETag"))==tag,nil
 case 200,400,405,501:return false,nil
 default:return false,davStatus("GET",r.StatusCode)}
}
func (w *WebDAV) Get(ctx context.Context, key string) (io.ReadCloser, core.ObjectInfo, error) {
	if !validKey(key) {
		return nil, core.ObjectInfo{}, fmt.Errorf("invalid synchronization key")
	}
	resp, err := w.request(ctx, http.MethodGet, key, false, nil, 0, nil)
	if err != nil {
		return nil, core.ObjectInfo{}, err
	}
	if resp.StatusCode != http.StatusOK {
		resp.Body.Close()
		return nil, core.ObjectInfo{}, davStatus(http.MethodGet, resp.StatusCode)
	}
	if enc := resp.Header.Get("Content-Encoding"); enc != "" && !strings.EqualFold(enc, "identity") {
		resp.Body.Close()
		return nil, core.ObjectInfo{}, core.ErrUnsupported
	}
	return resp.Body, core.ObjectInfo{Size: resp.ContentLength, Validator: strongETag(resp.Header.Get("ETag"))}, nil
}
func (w *WebDAV) forgetDirs35(){w.dirs33.Range(func(k,v any)bool{w.dirs33.Delete(k);return true})}
func (w *WebDAV) ensureParents(ctx context.Context, key string) error {return w.ensureParents36(ctx,key,nil)}
func (w *WebDAV) ensureParents36(ctx context.Context, key string, guard func(context.Context)error) error {
	p := strings.Split(key, "/")
	// The designated root is created explicitly by setup or must already exist.
	for i := 1; i < len(p); i++ {
		dir:=strings.Join(p[:i], "/")
 if v,ok:=w.dirs33.Load(dir);ok&&time.Since(v.(time.Time))<time.Minute{continue}
 resp, err := w.request(ctx, "MKCOL", dir, true, nil, 0, nil)
		if err != nil {
			return err
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusCreated && resp.StatusCode != http.StatusMethodNotAllowed {
			return davStatus("MKCOL", resp.StatusCode)
		}
 if resp.StatusCode==http.StatusCreated&&guard!=nil{if e:=guard(ctx);e!=nil{w.forgetDirs35();return e}}
 w.dirs33.Store(dir,time.Now())
	}
	return nil
}
func (w *WebDAV) Put(ctx context.Context, key string, body io.Reader, size int64, expected *string) (core.ObjectInfo, error) {
	var zero core.ObjectInfo
	if !validKey(key) || body == nil || size < 0 || size > MaxObjectSize {
		return zero, fmt.Errorf("invalid synchronization key or byte count")
	}
	headers := map[string]string{"Content-Type": "application/octet-stream"}
	if expected != nil {
		if *expected == "" {
			headers["If-None-Match"] = "*"
		} else {
			if strongETag(*expected) == "" {
				return zero, core.ErrUnsupported
			}
			headers["If-Match"] = *expected
		}
	}
	guard:=repairable36(ctx,key,expected)
 if err := w.ensureParents36(ctx, key,guard); err != nil {
		return zero, err
	}
 var replay func()io.Reader
 if guard!=nil{var e error;body,replay,e=replayBody36(body,size);if e!=nil{return zero,e}}
 resp, err := w.request(ctx, http.MethodPut, key, false, body, size, headers)
 if err==nil && (resp.StatusCode==404||resp.StatusCode==409) && guard!=nil {
  resp.Body.Close();w.forgetDirs35()
  if err=guard(ctx);err!=nil{return zero,err}
  if err=w.ensureParents(ctx,key);err!=nil{return zero,err}
  if err=guard(ctx);err!=nil{return zero,err}
  resp,err=w.request(ctx,http.MethodPut,key,false,replay(),size,headers)
 }
	if err != nil {
		return zero, err
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusCreated && resp.StatusCode != http.StatusNoContent {
		return zero, davStatus(http.MethodPut, resp.StatusCode)
	}
	return core.ObjectInfo{Size: size, Validator: strongETag(resp.Header.Get("ETag"))}, nil
}
func (w *WebDAV) removeProbe(ctx context.Context, key, validator string) error {
	if !strings.HasPrefix(key, "probes/") || !validKey(key) || strongETag(validator) == "" {
		return core.ErrUnsupported
	}
	resp, err := w.request(ctx, http.MethodDelete, key, false, nil, 0, map[string]string{"If-Match": validator})
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusOK, http.StatusNoContent, http.StatusNotFound:
		return nil
	default:
		return davStatus(http.MethodDelete, resp.StatusCode)
	}
}

type davListing struct {
	XMLName   xml.Name `xml:"DAV: multistatus"`
	Responses []struct {
		Href     string `xml:"DAV: href"`
		Propstat []struct {
			Status string `xml:"DAV: status"`
			Prop   struct {
				ETag string `xml:"DAV: getetag"`
                Type *struct {
					Collection *struct{} `xml:"DAV: collection"`
				} `xml:"DAV: resourcetype"`
			} `xml:"DAV: prop"`
		} `xml:"DAV: propstat"`
	} `xml:"DAV: response"`
}
type davChild struct {
	key string
	dir bool
}

func (w *WebDAV) children(ctx context.Context, dir string) ([]davChild, error) {
	return w.children32(ctx,dir,nil)
}
func (w *WebDAV) children32(ctx context.Context, dir string,tags map[string]string) ([]davChild,error){
 contents := "<?xml version=\"1.0\"?><D:propfind xmlns:D=\"DAV:\"><D:prop><D:resourcetype/><D:getetag/></D:prop></D:propfind>"
	r, err := w.request(ctx, "PROPFIND", dir, true, strings.NewReader(contents), int64(len(contents)), map[string]string{"Depth": "1", "Content-Type": "application/xml; charset=utf-8"})
	if err != nil {
		return nil, err
	}
	defer r.Body.Close()
	if r.StatusCode != http.StatusMultiStatus {
		return nil, davStatus("PROPFIND", r.StatusCode)
	}
	const maxXML = 12 << 20
	raw, err := io.ReadAll(io.LimitReader(r.Body, maxXML+1))
	if err != nil {
		return nil, err
	}
	if len(raw) > maxXML {
		return nil, fmt.Errorf("WebDAV listing exceeds safety limit")
	}
	var doc davListing
	if err := xml.Unmarshal(raw, &doc); err != nil {
		return nil, fmt.Errorf("invalid WebDAV directory listing: %w", core.ErrIntegrity)
	}
	if len(doc.Responses) > maxListEntries {
		return nil, fmt.Errorf("WebDAV listing exceeds entry limit")
	}
	prefix := dir
	if prefix != "" {
		prefix += "/"
	}
	parent := w.target(dir, true)
	foundSelf := false
	seen := map[string]bool{}
	var list []davChild
	for _, entry := range doc.Responses {
		h, err := url.Parse(strings.TrimSpace(entry.Href))
		if err != nil || h.RawQuery != "" || h.Fragment != "" || h.User != nil || h.Opaque != "" || strings.Contains(strings.ToLower(h.EscapedPath()), "%2f") {
			return nil, core.ErrIntegrity
		}
		for _, seg := range strings.Split(h.Path, "/") {
			if seg == "." || seg == ".." {
				return nil, core.ErrIntegrity
			}
		}
		v := parent.ResolveReference(h)
		// A DAV collection is often reported without its trailing slash (RFC 4918 clients must recognize self).
		if strings.TrimSuffix(v.Path, "/") == strings.TrimSuffix(parent.Path, "/") {
			v.Path = parent.Path
		}
		if v.Scheme != w.base.Scheme || !strings.EqualFold(v.Host, w.base.Host) || !strings.HasPrefix(v.Path, w.base.Path) {
			return nil, core.ErrIntegrity
		}
		key := strings.TrimSuffix(strings.TrimPrefix(v.Path, w.base.Path), "/")
		if key != dir && !strings.HasPrefix(key, prefix) {
			return nil, core.ErrIntegrity
		}
		if seen[key] {
			return nil, core.ErrIntegrity
		}
		seen[key] = true
		success, isDir := false, false
		for _, ps := range entry.Propstat {
			st := strings.Fields(ps.Status)
			if len(st) >= 2 && st[1] == "200" && ps.Prop.Type != nil {
				success = true
				isDir = ps.Prop.Type.Collection != nil
                if tags!=nil{tags[key]=ps.Prop.ETag}
				break
			}
		}
		if key == dir {
			if !success || !isDir {
				return nil, ErrDAVBadList
			}
			foundSelf = true
			continue
		}
		if !validKey(key) {
			if dir == "" {
				list = append(list, davChild{"@occupied", false})
			}
			continue
		}
		if strings.Contains(strings.TrimPrefix(key, prefix), "/") {
			continue
		}
		if !success {
			return nil, core.ErrIntegrity
		}
		list = append(list, davChild{key, isDir})
	}
	if !foundSelf {
		return nil, ErrDAVBadList
	}
	return list, nil
}
func (w *WebDAV) List(ctx context.Context, prefix string) ([]string, error) {
	d, err := listDir(prefix)
	if err != nil {
		return nil, err
	}
	q := []string{d}
	out := make([]string, 0)
	for i := 0; i < len(q); i++ {
		if len(q) > maxListDirs || len(out) > maxListEntries {
			return nil, fmt.Errorf("WebDAV traversal exceeds safety limit")
		}
		list, err := w.children(ctx, q[i])
		if err == core.ErrNotFound && i == 0 && d != "" {
			return out, nil
		}
		if err != nil {
			return nil, err
		}
		for _, x := range list {
			if x.dir {
				q = append(q, x.key)
			} else {
				out = append(out, x.key)
			}
		}
	}
	if len(out) > maxListEntries {
		return nil, fmt.Errorf("WebDAV traversal exceeds safety limit")
	}
	sort.Strings(out)
	return out, nil
}
