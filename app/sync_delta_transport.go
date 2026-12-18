package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptrace"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"time"
)

const (
	deltaAttempts       = 3
	deltaRequestTimeout = 60 * time.Second
)

// Keep machine-readable causes separate from the message presented to users.
// A url.Error, server payload or filesystem path must never cross this boundary.
type deltaFault struct {
	code, text string
	cause      error
}

func (e deltaFault) Error() string { return e.text }
func (e deltaFault) Unwrap() error { return e.cause }
func deltaRetryable(err error) bool {
	var t syncTemporary
	return errors.As(err, &t)
}
func deltaFaultCode(err error) string {
	var f deltaFault
	switch {
	case err == nil:
		return ""
	case errors.As(err, &f):
		return f.code
	case errors.Is(err, context.Canceled):
		return "cancelled"
	case errors.Is(err, context.DeadlineExceeded):
		return "task_timeout"
	case errors.Is(err, errDeltaBlocked):
		return "local_file"
	case errors.Is(err, errDeltaInvalid):
		return "invalid"
	case errors.Is(err, errDeltaConflict):
		return "conflict"
	default:
		return "http_status"
	}
}

func (d *deltaObject) retry(name string, attempt int) error {
	syncProgressRetry(d.ctx, name, attempt)
	if attempt == 0 {
		return d.ctx.Err()
	}
	timer := time.NewTimer(150 * time.Millisecond << (attempt - 1))
	defer timer.Stop()
	select {
	case <-d.ctx.Done():
		return d.ctx.Err()
	case <-timer.C:
		return nil
	}
}

// Sources are replayable, not rewindable request bodies. A new reader is
// opened, validated and owned by each PUT. Bytes already in memory (notes,
// the marker and the manifest) are not copied for a retry.
type deltaSource struct {
	size   int64
	digest string
	open   func(context.Context) (io.ReadCloser, error)
}

func deltaBytes(raw []byte) deltaSource {
	return deltaSource{int64(len(raw)), syncSHA256(raw), func(ctx context.Context) (io.ReadCloser, error) {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		return io.NopCloser(bytes.NewReader(raw)), nil
	}}
}

type deltaLocalReader struct {
	ctx context.Context
	r   io.Reader
}

func (r deltaLocalReader) Read(p []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	return r.r.Read(p)
}
func openDeltaFile(ctx context.Context, path string, size int64, digest string) (*os.File, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	id := filepath.Base(path)
	if size < 0 || size > maxAssetSize || !validAsset.MatchString(id) || id[:64] != digest ||
		filepath.Base(filepath.Dir(path)) != attachmentDir || guardFile(path, false) != nil {
		return nil, errDeltaBlocked
	}
	before, err := os.Lstat(path)
	if err != nil || !before.Mode().IsRegular() || before.Size() != size {
		return nil, errDeltaBlocked
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, errDeltaBlocked
	}
	ok := false
	defer func() {
		if !ok {
			_ = f.Close()
		}
	}()
	opened, err := f.Stat()
	if err != nil || !opened.Mode().IsRegular() || !os.SameFile(before, opened) || opened.Size() != size {
		return nil, errDeltaBlocked
	}
	h := sha256.New()
	n, err := io.Copy(h, io.LimitReader(deltaLocalReader{ctx, f}, size+1))
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if err != nil || n != size || hex.EncodeToString(h.Sum(nil)) != digest {
		return nil, errDeltaBlocked
	}
	if _, err = f.Seek(0, io.SeekStart); err != nil {
		return nil, errDeltaBlocked
	}
	ok = true
	return f, nil
}
func verifyDeltaFile(ctx context.Context, path string, size int64, digest string) error {
	f, err := openDeltaFile(ctx, path, size, digest)
	if err != nil {
		return err
	}
	if f.Close() != nil {
		return errDeltaBlocked
	}
	return nil
}

type deltaHTTPTrace struct {
	ctx                context.Context
	watch              *deltaWatch
	asset, phase       string
	offset, full       int64
	connected, written atomic.Bool
	expected           int64
	actual             atomic.Int64
	code               string
	proxyStatus        int
}

func (t *deltaHTTPTrace) networkError(parent, req context.Context, err error, reading bool) error {
	// A user cancellation or the job's overall deadline must never trigger
	// another request, even when net/http reported a short body at the same time.
	if parent.Err() != nil {
		return parent.Err()
	}
	var ue *url.Error
	if errors.As(err, &ue) {
		err = ue.Err
	}
	var timed net.Error
	var cert *tls.CertificateVerificationError
	var dns *net.DNSError
	var op *net.OpError
	var pe *ProxyError
	retry := func(code, msg string, cause error) error { return syncTemporary{deltaFault{code, msg, cause}} }
	switch {
	case errors.Is(context.Cause(req), errDeltaIdle):
		switch {
		case reading:
			return retry("read_idle", fmt.Sprintf("读取响应长时间无进展（本次已读 %d 字节）。", t.actual.Load()), context.DeadlineExceeded)
		case !t.connected.Load():
			return retry("connect_timeout", "建立网络连接超时。", context.DeadlineExceeded)
		case !t.written.Load():
			return retry("upload_idle", "上传长时间无进展，须回读核对结果。", context.DeadlineExceeded)
		default:
			return retry("header_timeout", "等待服务器响应头超时，尚未确认远端结果。", context.DeadlineExceeded)
		}
	case errors.Is(err, context.Canceled):
		return context.Canceled
	case errors.As(err, &cert):
		return deltaFault{"tls", syncTransportError(err).Error(), nil}
	case errors.As(err, &pe):
		if pe.Status >= 100 && pe.Status <= 599 {
			t.proxyStatus = pe.Status
		}
		return syncProxyFault(pe)
	case errors.Is(req.Err(), context.DeadlineExceeded) || errors.Is(err, context.DeadlineExceeded) || errors.As(err, &timed) && timed.Timeout():
		switch {
		case reading:
			return retry("read_timeout", fmt.Sprintf("读取响应超时（已读 %d 字节），未确认完整内容。", t.actual.Load()), context.DeadlineExceeded)
		case !t.connected.Load() || (errors.As(err, &op) && op.Op == "dial"):
			return retry("connect_timeout", "建立网络连接超时，请检查网络和代理。", context.DeadlineExceeded)
		case !t.written.Load():
			return retry("upload_timeout", "发送请求体超时，尚未确认远端结果。", context.DeadlineExceeded)
		default:
			return retry("header_timeout", "等待服务器响应头超时，尚未确认远端结果。", context.DeadlineExceeded)
		}
	case errors.As(err, &dns):
		if dns.IsNotFound {
			return deltaFault{"dns", syncTransportError(err).Error(), nil}
		}
		return retry("dns", syncTransportError(err).Error(), nil)
	case errors.Is(err, io.ErrUnexpectedEOF) || errors.Is(err, io.EOF):
		if !reading {
			return retry("unexpected_eof", "收到完整响应头前连接已断开（EOF）。", io.ErrUnexpectedEOF)
		}
		if t.expected >= 0 {
			return retry("unexpected_eof", fmt.Sprintf("响应中途断开（unexpected EOF）：Content-Length 为 %d，实际读取 %d 字节。", t.expected, t.actual.Load()), io.ErrUnexpectedEOF)
		}
		return retry("unexpected_eof", fmt.Sprintf("响应中途断开（unexpected EOF），实际读取 %d 字节。", t.actual.Load()), io.ErrUnexpectedEOF)
	case reading:
		return retry("read_interrupted", fmt.Sprintf("响应读取中断（已读 %d 字节），未确认完整内容。", t.actual.Load()), nil)
	case errors.As(err, &timed):
		return retry("network", syncTransportError(err).Error(), nil)
	case t.written.Load():
		// Some HTTP/2 stream errors implement neither net.Error nor EOF.
		// Once a request was written, reconcile before deciding to retry.
		return retry("network", "请求已发送，但连接在收到有效响应前中断。", nil)
	default:
		return deltaFault{"network", syncTransportError(err).Error(), nil}
	}
}

type deltaWireReader struct {
	io.ReadCloser
	ctx   context.Context
	up    bool
	trace *deltaHTTPTrace
}

func (r *deltaWireReader) Read(p []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	if r.up {
		left := r.trace.expected - r.trace.actual.Load()
		if left <= 0 {
			return 0, io.EOF
		}
		if int64(len(p)) > left {
			p = p[:left]
		}
	}
	n, err := r.ReadCloser.Read(p)
	if n > 0 {
		r.trace.touch()
		read := r.trace.actual.Add(int64(n))
		if r.trace.asset != "" {
			syncStreamProgress(r.ctx, r.trace, r.trace.offset+read)
		}
		syncProgressBytes(r.ctx, r.up, int64(n))
	}
	return n, err
}

type deltaExchange struct {
	stage, method, name, version string
	body                         *deltaSource
	attempt                      int
	size, offset                 int64
}

// One finite deadline per exchange, including body reads. Never defer cancel
// in a helper that returns a live response body. The callback consumes it here
// and all exit paths close it *before* releasing the deadline or worker slot.
func (d *deltaObject) exchange(x deltaExchange, consume func(*http.Response, *deltaHTTPTrace) error) (status int, err error) {
	if strings.ContainsAny(x.name, "/\\?#%\r\n\x00") || x.name == "." || x.name == ".." || x.name == "" && x.method != "MKCOL" || x.version != "" && !validETag(x.version) {
		return 0, errDeltaInvalid
	}
	if err = d.flow.enter(d.ctx); err != nil {
		return 0, err
	}
	defer func() { d.flow.leave(deltaRetryable(err), x.attempt) }()
	t := &deltaHTTPTrace{expected: -1}
	syncProgressStage(d.ctx, x.stage, x.name)
	start := time.Now()
	defer func() {
		if err != nil {
			t.code = deltaFaultCode(err)
			if d.ctx.Err() == nil {
				detail := x.method
				if label := deltaObjectLabel(x.name); x.name != "" && !strings.Contains(x.stage, label) {
					detail = label + " " + detail
				}
				if x.attempt > 0 {
					detail += fmt.Sprintf("，第 %d 次", x.attempt+1)
				}
				err = fmt.Errorf("%s（%s）：%w", x.stage, detail, err)
			}
		}
		// CONNECT status belongs to the proxy, not to the storage service.
		// Record it without treating it as the result of a PUT/GET.
		logStatus := status
		if logStatus == 0 {
			logStatus = t.proxyStatus
		}
		syncProgressHTTP(d.ctx, x.stage, x.method, logStatus, time.Since(start), t.expected, t.actual.Load(), t.code)
	}()
	u := *d.prefix
	u.Path += x.name
	q := d.q
	q.Revision = x.version
	q.binaryObject = strings.HasPrefix(x.name, "asset-")
	var stream int64
	if q.binaryObject {
		if x.body != nil {
			stream = x.body.size
		} else if x.method == http.MethodGet {
			stream = x.size
		}
		q.resumeFrom = x.offset
		if stream > 0 {
			t.asset = x.name
			t.full = stream
			t.offset = x.offset
			t.phase = x.stage
			defer syncStreamEnd(d.ctx, t)
		}
	}
	if d.strictTimeout {
		stream = 0
	}
	ctx, cancel := t.timedContext(d.ctx, d.timeout, stream)
	defer cancel()
	ctx = httptrace.WithClientTrace(ctx, &httptrace.ClientTrace{
		GotConn: func(httptrace.GotConnInfo) { t.connected.Store(true); t.touch() },
		WroteRequest: func(info httptrace.WroteRequestInfo) {
			if info.Err == nil {
				t.written.Store(true)
				t.touch()
			}
		},
	})
	t.ctx = ctx
	var body io.ReadCloser
	size, hash := int64(0), syncSHA256(nil)
	if x.body != nil {
		size, hash = x.body.size, x.body.digest
		t.expected = size
		file, e := x.body.open(ctx)
		if e != nil {
			return 0, e
		}
		if size == 0 {
			_ = file.Close()
			body = http.NoBody
		} else {
			body = &deltaWireReader{file, ctx, true, t}
		}
	}
	req, err := prepareSyncRequest(ctx, &u, q, x.method, body, size, hash)
	if err != nil {
		if body != nil {
			_ = body.Close()
		}
		return 0, err
	}
	// net/http owns and closes req.Body on success and failure. No GetBody
	// is supplied for PUT: a retry must first reconcile the remote bytes.
	resp, err := d.client.Do(req)
	if err != nil {
		return 0, t.networkError(d.ctx, ctx, err, false)
	}
	defer resp.Body.Close()
	t.touch()
	if x.method == http.MethodGet {
		if resp.StatusCode == http.StatusOK {
			t.offset = 0
		}
		if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusPartialContent {
			t.asset = ""
		}
		t.expected = resp.ContentLength
		resp.Body = &deltaWireReader{resp.Body, ctx, false, t}
	}
	status = resp.StatusCode
	if d.ctx.Err() != nil {
		return status, d.ctx.Err()
	}
	err = consume(resp, t)
	if d.ctx.Err() != nil {
		return status, d.ctx.Err()
	}
	return status, err
}

func (d *deltaObject) serviceError(r *http.Response) error {
	e := syncServiceError(d.q, d.prefix, r.StatusCode, syncServiceCode(r))
	if r.StatusCode == 408 || r.StatusCode == 500 {
		return syncTemporary{e}
	}
	return e
}

type deltaRead struct {
	raw            []byte
	size, declared int64
	digest, tag    string
	missing        bool
}
type deltaReadSpec struct {
	name, stage         string
	limit               int64
	digest              string
	exact, buffer, wait bool
}

func deltaStrongTag(r *http.Response) string {
	v := r.Header.Get("ETag")
	if validETag(v) && len(r.Header.Values("ETag")) == 1 {
		return v
	}
	return ""
}

func (d *deltaObject) fetch(s deltaReadSpec) (result deltaRead, err error) {
	if s.limit < 0 || s.limit > deltaNoteLimit {
		return deltaRead{}, errDeltaInvalid
	}
	attempts := deltaAttempts
	// The scheduler already backs off its initial read across runs; do not
	// multiply that retry budget. Object transfers keep the per-file budget.
	if d.automatic && s.name == deltaName && !s.wait {
		attempts = 1
	}
	// Keep the digest state (not the original) for a streamed verification.
	// Only a pull which needs the actual object also keeps a bounded buffer.
	var buf bytes.Buffer
	h := sha256.New()
	var offset int64
	var tag string
	asset := s.exact && s.limit > 0 && s.limit <= maxAssetSize && strings.HasPrefix(s.name, "asset-") && deltaHash(s.digest)
	for attempt := 0; attempt < attempts; attempt++ {
		if err = d.retry(s.name, attempt); err != nil {
			return deltaRead{}, err
		}
		result = deltaRead{declared: -1}
		x := deltaExchange{stage: s.stage, method: "GET", name: s.name, attempt: attempt}
		if asset {
			x.size = s.limit
		}
		if offset > 0 {
			x.stage = "断点续读附件"
			x.version = tag
			x.offset = offset
		}
		_, err = d.exchange(x, func(r *http.Response, t *deltaHTTPTrace) error {
			if offset > 0 {
				// Servers are free to ignore a Range and send a complete 200.
				// Refused ranges get at most the remaining normal retry budget.
				switch r.StatusCode {
				case 200:
					offset = 0
					tag = ""
				case 206:
					if !validDeltaSuffix(r, tag, offset, s.limit) {
						offset = 0
						tag = ""
						return syncTemporary{deltaFault{"range_invalid", "续读位置、长度或版本不符，已弃用先前片段。", errDeltaInvalid}}
					}
				case 400, 404, 405, 412, 416, 501:
					offset = 0
					tag = ""
					return syncTemporary{deltaFault{"range_unsupported", "服务未接受断点请求，须重新读取完整对象。", nil}}
				default:
					return d.serviceError(r)
				}
			}
			switch r.StatusCode {
			case 404:
				code := syncServiceCode(r)
				if d.q.Provider == "s3" && code != "" && code != "NoSuchKey" && code != "NotFound" {
					return syncServiceError(d.q, d.prefix, 404, code)
				}
				result.missing = true
				t.code = "missing"
				return nil
			case 200:
			case 206:
				if offset == 0 {
					return deltaFault{"range_invalid", "未请求分段，服务却只返回部分对象。", errDeltaInvalid}
				}
			default:
				return d.serviceError(r)
			}
			if encoding := r.Header.Get("Content-Encoding"); len(r.Header.Values("Content-Encoding")) > 1 || encoding != "" && !strings.EqualFold(encoding, "identity") || offset == 0 && len(r.Header.Values("Content-Range")) != 0 {
				return deltaFault{"encoding", "服务未返回完整的原始表示，未进行覆盖。", errDeltaInvalid}
			}
			if r.ContentLength > s.limit {
				return deltaFault{"too_large", fmt.Sprintf("Content-Length 为 %d，超过允许的 %d 字节。", r.ContentLength, s.limit), errDeltaInvalid}
			}
			if offset == 0 {
				buf.Reset()
				h.Reset()
			}
			var dst io.Writer = h
			if s.buffer {
				dst = io.MultiWriter(h, &buf)
			}
			n, e := io.Copy(dst, io.LimitReader(r.Body, s.limit-offset+1))
			if e != nil {
				tErr := t.networkError(d.ctx, t.ctx, e, true)
				etag := deltaStrongTag(r)
				if asset && etag != "" && r.ContentLength == s.limit-offset && offset+n > 0 && offset+n < s.limit && deltaRetryable(tErr) {
					offset += n
					tag = etag
				} else {
					offset = 0
					tag = ""
				}
				return tErr
			}
			if n+offset > s.limit {
				return deltaFault{"too_large", "实际读取超过预期长度，已停止。", errDeltaInvalid}
			}
			if r.ContentLength >= 0 && r.ContentLength != n {
				offset = 0
				tag = ""
				return syncTemporary{deltaFault{"content_length", fmt.Sprintf("Content-Length 为 %d，实际读取 %d 字节，响应长度不符。", r.ContentLength, n), io.ErrUnexpectedEOF}}
			}
			declared := r.ContentLength
			if offset > 0 {
				n += offset
				declared += offset
			}
			result = deltaRead{size: n, declared: declared, tag: deltaStrongTag(r), raw: buf.Bytes(), digest: hex.EncodeToString(h.Sum(nil))}
			if s.name == deltaName && result.tag == "" {
				t.code = "missing_etag"
			}
			if s.exact && n != s.limit {
				return deltaFault{"content_length", fmt.Sprintf("完整响应为 %d 字节，原件应为 %d 字节，远端对象长度不符。", n, s.limit), errDeltaInvalid}
			}
			if s.digest != "" && result.digest != s.digest {
				return deltaFault{"sha256", "实际内容的 SHA-256 与预期不符，未确认新版本。", errDeltaInvalid}
			}
			return nil
		})
		if !deltaRetryable(err) && !(s.wait && result.missing && err == nil) {
			break
		}
	}
	return
}
