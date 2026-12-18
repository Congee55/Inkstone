package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"time"
)

// The old endpoint is only a compatibility source. Its sibling <file>.v2/
// is distinct even if two vaults share a WebDAV collection or an S3 bucket.
type deltaObject struct {
	ctx           context.Context
	client        *http.Client
	q             inkSyncRequest
	prefix        *url.URL
	writable      bool
	automatic     bool
	timeout       time.Duration
	strictTimeout bool
	flow          *deltaFlow
	repairCheck   func(name string) bool
	observed      *deltaRead
	publishedTag  string
}

func openDeltaObject(ctx context.Context, c *http.Client, q inkSyncRequest) (*deltaObject, error) {
	if q.Provider != "s3" && q.Provider != "webdav" {
		return nil, errors.New("未识别的对象同步服务。")
	}
	u, e := resolveInkEndpoint(q)
	if e != nil {
		return nil, e
	}
	u.Path += ".v2/"
	u.RawPath = ""
	c2 := syncProviderClient(c, q.Provider)
	if q.Provider == "s3" && q.Region == "" && strings.HasSuffix(strings.ToLower(u.Hostname()), ".r2.cloudflarestorage.com") {
		q.Region = "auto"
	}
	// Use a single context-owned timer. The ordinary 60 seconds is the
	// idle limit for originals, still a hard cap for control operations.
	// Retain a deliberately shorter caller-supplied hard deadline.
	timeout := deltaRequestTimeout
	strict := c2.Timeout > 0 && c2.Timeout < timeout
	if strict {
		timeout = c2.Timeout
	}
	c2.Timeout = 0
	automatic := q.Action == "delta-auto"
	q.Revision = ""
	q.Action = "delta"
	return &deltaObject{ctx: ctx, client: c2, q: q, prefix: u, automatic: automatic, timeout: timeout, strictTimeout: strict, flow: &deltaFlow{}}, nil
}
func checkDeltaObject(ctx context.Context, c *http.Client, q inkSyncRequest) (inkSyncReply, error) {
	obj, e := openDeltaObject(ctx, c, q)
	if e != nil {
		return inkSyncReply{}, e
	}
	p := *obj.prefix
	p.Path += deltaName
	q.Action = "check"
	q.deltaProbe = true
	q.Endpoint = p.String()
	// The legacy probe binds its own provider policy. Pass the original
	// template to avoid wrapping the dynamic transport twice.
	out, e := runInkRemoteContext(ctx, c, q, nil)
	if e != nil && q.Provider == "webdav" && strings.Contains(e.Error(), "404") {
		// A never-published v2 folder does not yet exist. Probe only the parent,
		// without writing or treating the existence of v1 as evidence of v2.
		q.Endpoint = strings.TrimSuffix(obj.prefix.String(), ".v2/")
		out, e = runInkRemoteContext(ctx, c, q, nil)
		if e == nil {
			out.Missing = true
			out.Info = "旧版路径可读取，尚未发现 v2 目录。发布将单独创建，不覆盖旧文件。"
		}
	}
	if e == nil {
		if out.Missing {
			out.Info = "已连接服务，但还没有增量清单。目录可读不代表能安全写入；本次没有上传。"
		} else if out.Revision == "" {
			out.Info = "现有清单可读取，但响应未提供强 ETag。为防止覆盖，只读取；可换用支持条件写入的 WebDAV、S3/R2 或私有 GitHub。"
		} else {
			out.Info = "现有清单可读取，并返回强 ETag。没有上传；实际写入仍需验证服务是否执行条件检查。"
		}
	}
	return out, e
}

const deltaReadOnly = "为防止覆盖，当前目标只允许读取。可换用支持条件写入的 WebDAV、S3/R2 或私有 GitHub。"

func deltaObjectLabel(name string) string {
	switch {
	case name == deltaName:
		return "增量清单"
	case name == "conditions.json":
		return "条件写入探针"
	case strings.HasPrefix(name, "note-"):
		return "笔记修订"
	case strings.HasPrefix(name, "asset-"):
		return "附件原件"
	default:
		return "同步对象"
	}
}

func (d *deltaObject) get(name string, limit int64) ([]byte, string, bool, error) {
	spec := deltaReadSpec{name: name, stage: "读取" + deltaObjectLabel(name), limit: limit, buffer: true}
	if name == "conditions.json" {
		spec.stage = "检查条件写入"
	}
	if id, ok := strings.CutPrefix(name, "asset-"); ok && validAsset.MatchString(id) {
		spec.digest = id[:64]
		spec.exact = true
	}
	if h, ok := strings.CutPrefix(name, "note-"); ok && strings.HasSuffix(h, ".json") && deltaHash(strings.TrimSuffix(h, ".json")) {
		spec.digest = strings.TrimSuffix(h, ".json")
	}
	result, err := d.fetch(spec)
	if err != nil {
		return nil, "", false, err
	}
	if name == deltaName && d.observed == nil {
		// Never hold a live reference to the caller's mutable data.
		first := result
		first.raw = nil
		d.observed = &first
	}
	return result.raw, result.tag, result.missing, nil
}

func (d *deltaObject) send(stage, name string, b deltaSource, version string, attempt int) (int, error) {
	x := deltaExchange{stage: stage, method: "PUT", name: name, body: &b, version: version, attempt: attempt}
	return d.exchange(x, func(r *http.Response, t *deltaHTTPTrace) error {
		switch r.StatusCode {
		case 200, 201, 204:
			// DAV may return an empty body or a short XML receipt. The
			// actual proof of persistence is a separate, full GET, not this
			// response or an ETag on the PUT.
			if _, err := io.Copy(io.Discard, io.LimitReader(r.Body, 16<<10)); err != nil {
				if errors.Is(t.ctx.Err(), context.DeadlineExceeded) {
					return syncTemporary{deltaFault{"read_timeout", "上传回执读取超时，须回读核对结果。", context.DeadlineExceeded}}
				}
				return syncTemporary{deltaFault{"read_interrupted", "上传回执读取中断，须回读核对结果。", nil}}
			}
			return nil
		case 412:
			// Two intentional precondition rejections are common. Read small
			// receipts so the HTTPS connection can be reused, without logging XML.
			if r.ContentLength > 0 && r.ContentLength <= 16<<10 {
				_, _ = io.Copy(io.Discard, io.LimitReader(r.Body, 16<<10))
			}
			t.code = "conflict"
			return nil
		default:
			return d.serviceError(r)
		}
	})
}

func (d *deltaObject) write(name string, b []byte, version string) (int, error) {
	return d.send("检查条件写入", name, deltaBytes(b), version, 0)
}

func (d *deltaObject) createCollection() error {
	var err error
	for attempt := 0; attempt < deltaAttempts; attempt++ {
		if err = d.retry("", attempt); err != nil {
			return err
		}
		_, err = d.exchange(deltaExchange{method: "MKCOL", stage: "创建同步目录", attempt: attempt}, func(r *http.Response, t *deltaHTTPTrace) error {
			switch r.StatusCode {
			case 200, 201, 405:
				return nil
			default:
				return d.serviceError(r)
			}
		})
		if !deltaRetryable(err) {
			break
		}
	}
	return err
}

// Prove both create-only and compare-and-swap semantics against an isolated
// marker. Never probe by deliberately attempting to overwrite a real manifest.
// This runs only on an explicitly confirmed upload. No disposable user data.
var deltaProofA = []byte(`{"kind":"inkstone-delta-precondition","version":2}`)
var deltaProofB = []byte(`{"kind":"inkstone-delta-precondition","version":2,"probe":true}`)

func (d *deltaObject) ensureWritable() error {
	if d.writable {
		return nil
	}
	marker := "conditions.json"
	b, tag, absent, e := d.get(marker, 4096)
	if e != nil {
		return e
	}
	if absent {
		if d.q.Provider == "webdav" {
			if e = d.createCollection(); e != nil {
				return e
			}
		}
		if _, e = d.write(marker, deltaProofA, ""); e != nil && !deltaRetryable(e) {
			return e
		}
		found, err := d.fetch(deltaReadSpec{name: marker, stage: "检查条件写入", limit: 4096, buffer: true, wait: true})
		if err != nil {
			return err
		}
		if found.missing && e != nil {
			return e
		}
		b, tag, absent = found.raw, found.tag, found.missing
	}
	if absent {
		return errors.New("探针提交后仍无法读回。未发布清单，请检查目录是否可写，或稍后重试。")
	}
	if !bytes.Equal(b, deltaProofA) && !bytes.Equal(b, deltaProofB) {
		return errors.New("条件探针不是砚记格式，未覆盖。请检查 v2 目录或使用独立目标。")
	}
	if tag == "" {
		return errors.New("探针读取缺少强 ETag（弱 ETag 不能用于防覆盖）。" + deltaReadOnly)
	}
	// RFC 9110 allows 2xx on If-Match failure if exactly this change was
	// already applied. A different payload distinguishes that from a server
	// which actually ignored the condition. Both bodies are app-owned markers.
	probe := deltaProofB
	if bytes.Equal(b, deltaProofB) {
		probe = deltaProofA
	}
	for _, test := range []struct{ rev, name string }{
		{"", "If-None-Match: *"},
		{"\"never-inkstone-" + deltaCode() + "\"", "If-Match（旧版本）"},
	} {
		status, err := d.write(marker, probe, test.rev)
		if err != nil {
			return fmt.Errorf("验证 %s：%w", test.name, err)
		}
		if status != 412 {
			return fmt.Errorf("服务未拒绝 %s（HTTP %d）。%s", test.name, status, deltaReadOnly)
		}
	}
	found, version, missing, e := d.get(marker, 4096)
	if e != nil {
		return e
	}
	if missing || version != tag || !bytes.Equal(b, found) {
		return errors.New("条件写入被拒绝后探针却发生变化。" + deltaReadOnly)
	}
	d.writable = true
	return nil
}

// A remote ETag is only a conditional-write token, never a content hash.
// A pre-existing object is reusable only after an entire canonical GET.
func (d *deltaObject) verifyExisting(name string, size int64, digest string) error {
	if !deltaHash(digest) || size < -1 {
		return errDeltaInvalid
	}
	spec := deltaReadSpec{name: name, stage: "核验已引用对象", limit: size, digest: digest, exact: size >= 0}
	switch {
	case strings.HasPrefix(name, "asset-"):
		id := strings.TrimPrefix(name, "asset-")
		if !validAsset.MatchString(id) || digest != id[:64] || size > maxAssetSize {
			return errDeltaInvalid
		}
		if size < 0 {
			spec.limit = maxAssetSize
		}
	case name == deltaFile(digest):
		if size < 0 {
			spec.limit = deltaNoteLimit
		}
	default:
		return errDeltaInvalid
	}
	got, err := d.fetch(spec)
	if err != nil {
		return fmt.Errorf("已引用的%s未通过验证，未覆盖：%w", deltaObjectLabel(name), err)
	}
	if got.missing {
		return fmt.Errorf("已发布版本引用的%s缺失，未覆盖：%w", deltaObjectLabel(name), errDeltaInvalid)
	}
	return nil
}

func (d *deltaObject) putFile(name, path string, size int64, digest string) (bool, error) {
	if name != deltaAsset(filepath.Base(path)) {
		return false, errDeltaBlocked
	}
	// Verify local bytes even if a prior attempt left a reusable object.
	if err := verifyDeltaFile(d.ctx, path, size, digest); err != nil {
		return false, err
	}
	src := deltaSource{size, digest, func(ctx context.Context) (io.ReadCloser, error) {
		// Re-check the path, identity, size and hash on every attempt; never
		// follow a swapped path or a junction between network retries.
		return openDeltaFile(ctx, path, size, digest)
	}}
	return d.putSource(name, src)
}
func (d *deltaObject) put(name string, b []byte) (bool, error) {
	return d.putSource(name, deltaBytes(b))
}

func (d *deltaObject) putSource(name string, src deltaSource) (bool, error) {
	if name != deltaFile(src.digest) {
		id := strings.TrimPrefix(name, "asset-")
		if name == id || !validAsset.MatchString(id) || id[:64] != src.digest || src.size > maxAssetSize {
			return false, errDeltaInvalid
		}
	}
	if err := d.ensureWritable(); err != nil {
		return false, err
	}
	s := deltaReadSpec{name: name, stage: "检查已有对象", limit: src.size, digest: src.digest, exact: true}
	prior, err := d.fetch(s)
	version := ""
	if err != nil {
		if !errors.Is(err, errDeltaInvalid) {
			return false, err
		}
		if !d.shortCandidate(name, prior, src) {
			return false, fmt.Errorf("远端已有同标识的%s，但完整性检查未通过，未覆盖：%w", deltaObjectLabel(name), err)
		}
		if err = d.checkRepair(name, prior, src); err != nil {
			return false, err
		}
		version = prior.tag
	} else if !prior.missing {
		return false, nil
	}

	stage := "上传" + deltaObjectLabel(name)
	if version != "" {
		stage = "修复未引用对象"
	}
	s.stage, s.wait = "上传后回读", true
	for attempt := 0; attempt < deltaAttempts; attempt++ {
		if err = d.retry(name, attempt); err != nil {
			return false, err
		}
		status, sendErr := d.send(stage, name, src, version, attempt)
		if sendErr != nil && !deltaRetryable(sendErr) {
			return false, sendErr
		}
		// A repair is a CAS against one specific, proven orphan. A failed
		// condition invalidates that proof; do not reinterpret it as a create.
		if version != "" && status == http.StatusPreconditionFailed {
			return false, errDeltaConflict
		}
		// This GET is mandatory even if the PUT returned 201, or if the
		// connection vanished and we cannot tell whether the write landed.
		got, readErr := d.fetch(s)
		if readErr != nil {
			if errors.Is(readErr, errDeltaInvalid) {
				return false, fmt.Errorf("%s上传后内容校验失败，未发布清单：%w", deltaObjectLabel(name), readErr)
			}
			return false, fmt.Errorf("%s上传后的读取失败，未重新写入：%w", deltaObjectLabel(name), readErr)
		}
		if !got.missing {
			return status != 412, nil
		}
		// Only an absent, create-only object can be sent again. Never
		// repeat a repair CAS or retry blindly after failed readback.
		if version != "" || status == 412 {
			return false, errDeltaConflict
		}
		if sendErr != nil {
			err = sendErr
		} else {
			err = syncTemporary{deltaFault{"missing", deltaObjectLabel(name) + "上传后仍未找到，未发布清单。", nil}}
		}
	}
	return false, err
}

// A truncated *transport* is not a truncated object. Only complete, fixed-
// length, short representations bearing a strong tag can qualify. In
// particular, same-length hash mismatches and unexpected EOF never qualify.
func (d *deltaObject) shortCandidate(name string, got deltaRead, src deltaSource) bool {
	return strings.HasPrefix(name, "asset-") && d.repairCheck != nil && d.repairCheck(name) &&
		d.observed != nil && !got.missing && got.tag != "" && got.declared == got.size &&
		got.size < src.size && deltaHash(got.digest)
}

func (d *deltaObject) checkRepair(name string, prior deltaRead, src deltaSource) error {
	refused := deltaFault{"unverified", "无法确认这是未引用的残缺附件，未覆盖远端对象。", errDeltaInvalid}
	body, err := src.open(d.ctx)
	if err != nil {
		return err
	}
	h := sha256.New()
	n, e := io.CopyN(h, deltaLocalReader{d.ctx, body}, prior.size)
	_ = body.Close()
	if d.ctx.Err() != nil {
		return d.ctx.Err()
	}
	if e != nil || n != prior.size || hex.EncodeToString(h.Sum(nil)) != prior.digest {
		return refused
	}
	// Obtain an independent length and identity, rather than inferring a
	// damaged object from one bad Content-Length. Fail closed if HEAD is
	// unavailable. No DELETE, no unconditional overwrite and no weak ETag.
	for attempt := 0; attempt < deltaAttempts; attempt++ {
		if err = d.retry(name, attempt); err != nil {
			return err
		}
		_, err = d.exchange(deltaExchange{method: "HEAD", stage: "复核残缺对象", name: name, version: prior.tag, attempt: attempt}, func(r *http.Response, t *deltaHTTPTrace) error {
			if r.StatusCode == 412 {
				return errDeltaConflict
			}
			if r.StatusCode != 200 {
				return d.serviceError(r)
			}
			if r.ContentLength != prior.size || deltaStrongTag(r) != prior.tag {
				return refused
			}
			return nil
		})
		if !deltaRetryable(err) {
			break
		}
	}
	if err != nil {
		return err
	}
	again, err := d.fetch(deltaReadSpec{name: name, stage: "复核残缺对象", limit: src.size})
	if err != nil {
		return err
	}
	if again.missing || again.size != prior.size || again.declared != prior.size || again.tag != prior.tag || again.digest != prior.digest {
		return refused
	}
	snap, err := d.fetch(deltaReadSpec{name: deltaName, stage: "复核远端清单", limit: deltaLimit, buffer: true})
	if err != nil {
		return err
	}
	if snap.missing != d.observed.missing || snap.tag != d.observed.tag || snap.digest != d.observed.digest {
		return errDeltaConflict
	}
	if !snap.missing {
		if snap.tag == "" {
			return refused
		}
		m, err := decodeDelta(snap.raw)
		if err != nil {
			return refused
		}
		for _, entry := range m.Notes {
			for _, id := range entry.Assets {
				if deltaAsset(id) == name {
					return refused
				}
			}
		}
	}
	return d.ctx.Err()
}

// The only mutable publish occurs after every immutable object was verified.
// An ambiguous manifest PUT is reconciled only by reading the exact intended
// bytes with a strong ETag. Never reissue a mutable write on network failure.
func (d *deltaObject) publish(raw []byte, version string) (string, error) {
	if version != "" && !validETag(version) {
		return "", errDeltaConflict
	}
	if err := d.ensureWritable(); err != nil {
		return "", err
	}
	status, sendErr := d.send("提交增量清单", deltaName, deltaBytes(raw), version, 0)
	if sendErr != nil && !deltaRetryable(sendErr) {
		return "", sendErr
	}
	if status == 412 {
		return "", errDeltaConflict
	}
	got, err := d.fetch(deltaReadSpec{name: deltaName, stage: "确认增量清单", limit: deltaLimit, buffer: true, wait: true})
	if err != nil {
		return "", fmt.Errorf("提交后未确认远端清单，未推进本机基线；请先拉取核对：%w", err)
	}
	if got.missing || !bytes.Equal(got.raw, raw) {
		if sendErr != nil {
			// Do not automatically schedule another publish when its state
			// is uncertain. Keep the last acknowledged local base.
			return "", deltaFault{"unverified", "清单写入结果未确认，未推进本机基线，请先拉取核对：" + sendErr.Error(), nil}
		}
		return "", errors.New("提交后未读到相同的清单，未推进本机基线；请先拉取核对远端版本。")
	}
	if got.tag == "" {
		return "", errors.New("已读到提交后的清单，但响应缺少强 ETag。未推进本机基线；请先拉取核对。")
	}
	if version != "" && got.tag == version && d.observed != nil && got.digest != d.observed.digest {
		return "", deltaFault{"conflict", "清单内容变更但强 ETag 未更新，未推进本机基线；请先拉取核对。", errDeltaConflict}
	}
	d.publishedTag = got.tag
	return "", nil
}
