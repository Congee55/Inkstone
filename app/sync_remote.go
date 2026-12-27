package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode/utf8"
)

const maxSyncSnapshot = 48 << 20 // 48 MiB, including JSON/Base64 expansion.

type inkSyncRequest struct {
	Unified       json.RawMessage `json:"unified,omitempty"`
	Action        string          `json:"action"`
	VaultID       string          `json:"vaultId,omitempty"`
	DeltaTicket   string          `json:"deltaTicket,omitempty"`
	Lease         string          `json:"lease,omitempty"`
	AutoMinutes   int             `json:"autoMinutes,omitempty"`
	AutoOnOpen    *bool           `json:"autoOnOpen,omitempty"`
	Bidirectional bool            `json:"bidirectional,omitempty"`
	binaryObject  bool
	Provider      string `json:"provider"`
	Endpoint      string `json:"endpoint"`
	Username      string `json:"username"`
	Password      string `json:"password"`
	Region        string `json:"region"`
	AccessKey     string `json:"accessKey"`
	SecretKey     string `json:"secretKey"`
	SessionToken  string `json:"sessionToken"`
	Snapshot      string `json:"snapshot"`
	Revision      string `json:"revision"`
	Message       string `json:"message"`
	Commit        string `json:"commit"`
	Token         string `json:"token"`
	Branch        string `json:"branch"`
	UseStored     bool   `json:"useStored,omitempty"`
	Remember      bool   `json:"remember,omitempty"`
	Split         bool   `json:"split,omitempty"`
	Directory     bool   `json:"directory,omitempty"`
	CacheTicket   string `json:"cacheTicket,omitempty"`

	// Only the host may authorize a conditional read or a stored default branch.
	readETag      string
	defaultBranch bool
	plainProbe    bool
	deltaProbe    bool
	autoWorkspace string
	resumeFrom    int64 // app-owned validated prefix length for an interrupted v2 GET
}

type inkSyncCommit struct {
	History32 *history32Diff `json:"gitDiff32,omitempty"`
	ID      string `json:"id"`
	Message string `json:"message"`
	At      int64  `json:"at"`
}

type inkSyncReply struct {
	ErrorKind   string           `json:"errorKind,omitempty"`
	Unified     any              `json:"unified,omitempty"`
	Delta       *deltaReport     `json:"delta,omitempty"`
	OK          bool             `json:"ok"`
	Error       string           `json:"error,omitempty"`
	Snapshot    string           `json:"snapshot,omitempty"`
	Revision    string           `json:"revision,omitempty"`
	Commits     []inkSyncCommit  `json:"commits,omitempty"`
	Commit      string           `json:"commit,omitempty"`
	Path        string           `json:"path,omitempty"`
	Unchanged   bool             `json:"unchanged,omitempty"`
	Missing     bool             `json:"missing,omitempty"`
	Info        string           `json:"info,omitempty"`
	Branch      string           `json:"branch,omitempty"`
	ElapsedMS   int64            `json:"elapsedMs,omitempty"`
	ReadBytes   int              `json:"readBytes,omitempty"`
	Cached      bool             `json:"cached,omitempty"`
	Profile     *syncProfileView `json:"profile,omitempty"`
	CacheTicket string           `json:"cacheTicket,omitempty"`
}

func validateSyncSnapshot(s string) error {
	if len(s) == 0 || len(s) > maxSyncSnapshot || !utf8.ValidString(s) {
		return errors.New("笔记库快照为空或超过 48 MiB。")
	}
	var head struct {
		Kind    string          `json:"kind"`
		Version int             `json:"version"`
		Notes   json.RawMessage `json:"notes"`
	}
	if err := json.Unmarshal([]byte(s), &head); err != nil ||
		head.Kind != "inkstone-vault" || head.Version != 1 || len(head.Notes) < 2 || head.Notes[0] != '[' {
		return errors.New("文件不是砚记 v1 笔记库快照。")
	}
	return nil
}

func syncHTTPClient() *http.Client {
	t := http.DefaultTransport.(*http.Transport).Clone()
	// This is a template, shared by interactive and scheduled work. Ambient
	// HTTP(S)_PROXY must not override the user's explicit per-service policy.
	t.Proxy = nil
	t.MaxIdleConnsPerHost = 4
	// Bound setup separately from the body. Delta requests retain their own
	// deadline through the final read, and may be cancelled by the job at any time.
	// NetworkManager bounds TCP and proxy setup using the current setting.
	t.DialContext = (&net.Dialer{KeepAlive: 30 * time.Second}).DialContext
	t.TLSHandshakeTimeout = 10 * time.Second
	t.ResponseHeaderTimeout = 20 * time.Second
	t.TLSClientConfig = &tls.Config{MinVersion: tls.VersionTLS12}
	return &http.Client{
		Transport: t,
		Timeout:   60 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
}

// Bind the policy by provider, not by looking at a host name: WebDAV and
// S3-compatible endpoints can share an origin. R2 is signed as S3. Reuse
// NetworkManager's pools; never mutate a client held by another transfer.
// Both authenticated v1 imports and v2 writes reject all redirects.
func syncProviderClient(base *http.Client, provider string) *http.Client {
	c := *networkManager.Client(provider, base)
	c.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return &c
}

func endpointForSync(input string) (*url.URL, error) {
	u, err := url.Parse(strings.TrimSpace(input))
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.Opaque != "" ||
		u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || u.RawFragment != "" ||
		len(input) > 4096 || u.Path == "" || u.Path == "/" || strings.HasSuffix(u.Path, "/") || strings.Contains(u.Path, "\\") ||
		strings.Contains(strings.ToLower(u.EscapedPath()), "%2f") {
		return nil, errors.New("请输入完整 HTTPS 文件地址（包含文件名，不含用户名、查询参数、锚点或预签名参数）。")
	}
	for _, p := range strings.Split(u.Path, "/")[1:] {
		if p == "." || p == ".." || p == "" {
			return nil, errors.New("文件地址不得包含重复斜杠或相对路径。")
		}
	}
	if strings.ContainsAny(u.Path, "\r\n\x00") {
		return nil, errors.New("文件地址包含无效字符。")
	}
	return u, nil
}

func validETag(s string) bool {
	if len(s) < 3 || len(s) > 256 || s[0] != '"' || s[len(s)-1] != '"' {
		return false
	}
	for _, c := range []byte(s[1 : len(s)-1]) {
		if c < 0x21 || c > 0x7e || c == '"' {
			return false
		}
	}
	return true
}

var safeAWSRegion = regexp.MustCompile("^[a-z0-9-]{1,48}$")
var safeAWSKey = regexp.MustCompile("^[A-Za-z0-9_+=,.@-]{1,256}$")

// AWS Signature Version 4 encodes each path segment using the RFC3986
// unreserved characters. The path is not subsequently cleaned by the signer.
func s3Path(path string) string {
	const hexup = "0123456789ABCDEF"
	var b strings.Builder
	for _, c := range []byte(path) {
		if c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' ||
			c >= '0' && c <= '9' || c == '-' || c == '_' || c == '.' || c == '~' || c == '/' {
			b.WriteByte(c)
		} else {
			b.WriteByte('%')
			b.WriteByte(hexup[c>>4])
			b.WriteByte(hexup[c&15])
		}
	}
	return b.String()
}

func syncSHA256(body []byte) string {
	sum := sha256.Sum256(body)
	return hex.EncodeToString(sum[:])
}

func syncHMAC(key []byte, message string) []byte {
	h := hmac.New(sha256.New, key)
	_, _ = h.Write([]byte(message))
	return h.Sum(nil)
}

func signInkS3(r *http.Request, q inkSyncRequest, payload []byte, now time.Time) error {
	return signInkS3Hash(r, q, syncSHA256(payload), now)
}

// Attachment uploads use the separately verified local hash. Do not buffer
// the file, sign an empty payload or weaken authentication to UNSIGNED-PAYLOAD.
func signInkS3Hash(r *http.Request, q inkSyncRequest, h string, now time.Time) error {
	if !deltaHash(h) {
		return errDeltaInvalid
	}
	if !safeAWSRegion.MatchString(q.Region) || !safeAWSKey.MatchString(q.AccessKey) ||
		q.SecretKey == "" || len(q.SecretKey) > 512 || len(q.SessionToken) > 8192 ||
		strings.ContainsAny(q.SessionToken, "\r\n\x00") {
		return errors.New("请输入有效的 S3 区域、访问密钥和秘密密钥。")
	}
	canonicalPath := s3Path(r.URL.Path)
	r.URL.RawPath = canonicalPath
	ts := now.UTC().Format("20060102T150405Z")
	stamp := ts[:8]
	r.Header.Set("X-Amz-Content-Sha256", h)
	r.Header.Set("X-Amz-Date", ts)
	if q.SessionToken != "" {
		r.Header.Set("X-Amz-Security-Token", strings.TrimSpace(q.SessionToken))
	}
	list := map[string]string{"host": r.URL.Host, "x-amz-date": ts, "x-amz-content-sha256": h}
	for _, name := range []string{"x-amz-security-token", "if-match", "if-none-match", "content-type", "range"} {
		if v := r.Header.Get(name); v != "" {
			list[name] = strings.Join(strings.Fields(v), " ")
		}
	}
	keys := make([]string, 0, len(list))
	for n := range list {
		keys = append(keys, n)
	}
	sort.Strings(keys)
	signedHeaders := strings.Join(keys, ";")
	var canonical strings.Builder
	for _, n := range keys {
		fmt.Fprintf(&canonical, "%s:%s\n", n, list[n])
	}
	canon := strings.Join([]string{r.Method, canonicalPath, "", canonical.String(), signedHeaders, h}, "\n")
	scope := stamp + "/" + q.Region + "/s3/aws4_request"
	toSign := strings.Join([]string{"AWS4-HMAC-SHA256", ts, scope, syncSHA256([]byte(canon))}, "\n")
	k := syncHMAC([]byte("AWS4"+q.SecretKey), stamp)
	k = syncHMAC(k, q.Region)
	k = syncHMAC(k, "s3")
	k = syncHMAC(k, "aws4_request")
	sig := hex.EncodeToString(syncHMAC(k, toSign))
	r.Header.Set("Authorization", "AWS4-HMAC-SHA256 Credential="+q.AccessKey+"/"+scope+", SignedHeaders="+signedHeaders+", Signature="+sig)
	return nil
}

func remoteSyncRequest(ctx context.Context, client *http.Client, u *url.URL, q inkSyncRequest, method string, payload []byte) (*http.Response, error) {
	req, err := prepareSyncRequest(ctx, u, q, method, bytes.NewReader(payload), int64(len(payload)), syncSHA256(payload))
	if err != nil {
		return nil, err
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, syncTransportError(err)
	}
	return resp, nil
}

// Keep one canonical WebDAV/SigV4 request builder for both in-memory legacy
// calls and replayable-by-reopening v2 streams. Only the caller owns the body.
func prepareSyncRequest(ctx context.Context, u *url.URL, q inkSyncRequest, method string, body io.Reader, length int64, digest string) (*http.Request, error) {
	req, err := http.NewRequestWithContext(ctx, method, u.String(), body)
	if err != nil {
		return nil, errors.New("无法读取远端文件地址。")
	}
	if method == http.MethodPut {
		req.ContentLength = length
		// No implicit redirect or transport replay of an uncertain write.
		req.GetBody = nil
	}
	if method == "PROPFIND" {
		req.Header.Set("Depth", "0")
	}
	if method == http.MethodHead && q.Action == "delta" {
		req.Header.Set("Cache-Control", "no-cache")
		req.Header.Set("Accept-Encoding", "identity")
		if validETag(q.Revision) {
			req.Header.Set("If-Match", q.Revision)
		}
	}
	if method == http.MethodGet {
		// Range probes still test GET permission, and preserve the XML response
		// needed to distinguish missing objects from missing buckets on S3.
		req.Header.Set("Cache-Control", "no-cache")
		// Canonical bytes and a stable ETag are needed for readback and CAS.
		// Automatic gzip can select another representation with a weak ETag.
		if q.Action == "delta" || q.deltaProbe {
			req.Header.Set("Accept-Encoding", "identity")
		}
		if q.Action == "delta" && q.resumeFrom > 0 {
			if !q.binaryObject || !validETag(q.Revision) || q.resumeFrom >= maxAssetSize {
				return nil, errDeltaInvalid
			}
			req.Header.Set("Range", fmt.Sprintf("bytes=%d-", q.resumeFrom))
			if q.Provider == "s3" {
				// Both fields are included in the existing SigV4 signature.
				req.Header.Set("If-Match", q.Revision)
			} else {
				req.Header.Set("If-Range", q.Revision)
			}
		}
		if q.Action == "check" && !q.plainProbe {
			req.Header.Set("Range", "bytes=0-0")
		}
		if q.Action == "pull" && validETag(q.readETag) {
			req.Header.Set("If-None-Match", q.readETag)
		}
	}
	if method == http.MethodPut {
		req.Header.Set("Content-Type", "application/json")
		if q.binaryObject {
			req.Header.Set("Content-Type", "application/octet-stream")
		}
		if q.Revision == "" {
			req.Header.Set("If-None-Match", "*")
		} else {
			req.Header.Set("If-Match", q.Revision)
		}
	}
	switch q.Provider {
	case "webdav":
		if len(q.Username) > 512 || len(q.Password) > 4096 || strings.Contains(q.Username, ":") ||
			strings.ContainsAny(q.Username+q.Password, "\r\n\x00") {
			return nil, errors.New("WebDAV 登录信息格式无效。")
		}
		if q.Username != "" || q.Password != "" {
			req.SetBasicAuth(q.Username, q.Password)
		}
	case "s3":
		if err := signInkS3Hash(req, q, digest, time.Now()); err != nil {
			return nil, err
		}
	default:
		return nil, errors.New("请选择 WebDAV 或 S3 兼容对象存储。")
	}
	return req, nil
}

func describeSyncHTTP(status int) error {
	switch status {
	case 401, 403:
		return fmt.Errorf("远端拒绝访问 (HTTP %d)。请检查权限、凭据、区域和本机时间。", status)
	case 404:
		return errors.New("远端快照不存在 (HTTP 404)。检查路径；首次可以发布新快照。")
	case 409, 412:
		return fmt.Errorf("远端已经变化或存在同名文件 (HTTP %d)，没有覆盖。请重新拉取查看。", status)
	}
	if status >= 300 && status < 400 {
		return fmt.Errorf("服务返回跳转 (HTTP %d)。为保护凭据，请直接填写最终 HTTPS 文件地址。", status)
	}
	return fmt.Errorf("远端请求未成功 (HTTP %d)。笔记库没有导入任何内容。", status)
}

func runInkRemote(client *http.Client, q inkSyncRequest) (inkSyncReply, error) {
	return runInkRemoteCached(client, q, nil)
}

func runInkRemoteCached(client *http.Client, q inkSyncRequest, cache *inkPullCache) (inkSyncReply, error) {
	return runInkRemoteContext(context.Background(), client, q, cache)
}

// The actual job context must reach the request, including v1 imports, DAV
// directory probes and hosted Git. A UI-only cancellation cannot stop I/O.
func runInkRemoteContext(parent context.Context, client *http.Client, q inkSyncRequest, cache *inkPullCache) (out inkSyncReply, runErr error) {
	if err := parent.Err(); err != nil {
		return out, syncTransportError(err)
	}
	if q.Action == "check" || q.Action == "pull" {
		start := time.Now()
		defer func() {
			out.ElapsedMS = max(1, time.Since(start).Milliseconds())
			if !out.Cached && out.Snapshot != "" {
				out.ReadBytes = len(out.Snapshot)
			}
		}()
	}
	if q.Provider == "github" || q.Provider == "gitee" {
		return runInkHostedGit(parent, client, q)
	}
	u, err := resolveInkEndpoint(q)
	if err != nil {
		return inkSyncReply{}, err
	}
	client = syncProviderClient(client, q.Provider)
	timeout := 75 * time.Second
	if q.Action == "check" {
		timeout = 15 * time.Second
	}
	ctx, cancel := context.WithTimeout(parent, timeout)
	defer cancel()
	if q.Provider == "s3" && q.Region == "" && strings.HasSuffix(strings.ToLower(u.Hostname()), ".r2.cloudflarestorage.com") {
		q.Region = "auto"
	}
	if q.Action == "pull" || q.Action == "check" {
		var cached inkCachedSnapshot
		if q.Action == "pull" {
			cached = cache.lookup(q, u.String())
			q.readETag = cached.etag
		}
		resp, err := remoteSyncRequest(ctx, client, u, q, http.MethodGet, nil)
		if err != nil {
			return inkSyncReply{}, err
		}
		// Some DAV implementations reject Range instead of ignoring it.
		// Retry only an explicitly rejected, read-only probe; never retry a PUT.
		if q.Action == "check" && (resp.StatusCode == 416 || (q.Provider == "webdav" && resp.StatusCode == 400)) {
			_ = resp.Body.Close()
			q.plainProbe = true
			resp, err = remoteSyncRequest(ctx, client, u, q, http.MethodGet, nil)
			if err != nil {
				return inkSyncReply{}, err
			}
		}
		defer resp.Body.Close()
		noStore := strings.Contains(strings.ToLower(strings.Join(resp.Header.Values("Cache-Control"), ",")), "no-store")
		if resp.StatusCode == http.StatusNotModified {
			tag := resp.Header.Get("ETag")
			if q.Action != "pull" || cached.ticket == "" || noStore || (tag != "" && tag != cached.etag) {
				cache.clear()
				return inkSyncReply{}, errors.New("未能确认缓存版本可用，请重新拉取。")
			}
			return inkSyncReply{CacheTicket: cached.ticket, Revision: cached.etag, Cached: true, Info: "远端未变化，已复用本次运行中验证过的快照，并重新比较本机笔记。"}, nil
		}
		if q.Action == "pull" {
			cache.clear()
		}
		if resp.StatusCode == 404 {
			return missingInkSnapshot(ctx, client, q, u, syncServiceCode(resp))
		}
		if resp.StatusCode != http.StatusOK && !(q.Action == "check" && resp.StatusCode == http.StatusPartialContent) {
			return inkSyncReply{}, syncServiceError(q, u, resp.StatusCode, syncServiceCode(resp))
		}
		if strings.Contains(strings.ToLower(resp.Header.Get("Content-Type")), "text/html") {
			return inkSyncReply{}, errors.New("服务返回了网页而不是快照。请检查是否使用了登录页、分享链接或错误的 API 地址。")
		}
		if resp.ContentLength > maxSyncSnapshot {
			return inkSyncReply{}, errors.New("远端快照超过 48 MiB。")
		}
		if q.Action == "check" {
			return checkInkProbe(resp)
		}
		payload, err := io.ReadAll(io.LimitReader(resp.Body, maxSyncSnapshot+1))
		if err != nil {
			return inkSyncReply{}, errors.New("未完整读取远端快照。请重试。")
		}
		snapshot := string(payload)
		if err := validateSyncSnapshot(snapshot); err != nil {
			return inkSyncReply{}, err
		}
		revision := resp.Header.Get("ETag")
		if !validETag(revision) {
			revision = ""
		}
		info := "已拉取。尚未修改你的笔记。"
		ticket := ""
		if revision == "" {
			info = "快照可读取，但服务未返回强 ETag，不能安全覆盖。请改用新的文件名，或启用强 ETag。"
		} else if !noStore {
			ticket = cache.save(q, u.String(), revision)
		}
		return inkSyncReply{Snapshot: snapshot, Revision: revision, Info: info, CacheTicket: ticket}, nil
	}

	if q.Action != "push" {
		return inkSyncReply{}, errors.New("不支持此同步操作。")
	}
	cache.clear()
	if q.Revision != "" && !validETag(q.Revision) {
		return inkSyncReply{}, errors.New("远端版本标记无效。请重新拉取，或者使用一个新地址。")
	}
	if err := validateSyncSnapshot(q.Snapshot); err != nil {
		return inkSyncReply{}, err
	}
	// Read the version before PUT as a conservative preflight. The conditional
	// header remains attached to PUT itself to close the race on compliant servers.
	head, err := remoteSyncRequest(ctx, client, u, q, http.MethodHead, nil)
	if err != nil {
		return inkSyncReply{}, err
	}
	if head.StatusCode == 405 || head.StatusCode == 501 || head.StatusCode == 403 ||
		(q.Provider == "s3" && head.StatusCode == 400) ||
		(q.Revision != "" && head.StatusCode == 200 && !validETag(head.Header.Get("ETag"))) {
		_ = head.Body.Close()
		head, err = remoteSyncRequest(ctx, client, u, q, http.MethodGet, nil)
		if err != nil {
			return inkSyncReply{}, err
		}
	}
	defer head.Body.Close()
	if q.Revision == "" {
		if head.StatusCode == http.StatusOK {
			return inkSyncReply{}, errors.New("远端已有文件，未覆盖。请先拉取预览。")
		}
		if head.StatusCode != http.StatusNotFound {
			return inkSyncReply{}, syncServiceError(q, u, head.StatusCode, syncServiceCode(head))
		}
	} else {
		if head.StatusCode != http.StatusOK {
			if head.StatusCode == 404 {
				return inkSyncReply{}, errors.New("远端文件已移走，无法替换。请重新拉取并核对地址。")
			}
			return inkSyncReply{}, syncServiceError(q, u, head.StatusCode, syncServiceCode(head))
		}
		if head.Header.Get("ETag") != q.Revision {
			return inkSyncReply{}, errors.New("远端版本已改变，未覆盖。请重新拉取预览。")
		}
	}

	_ = head.Body.Close()
	resp, err := remoteSyncRequest(ctx, client, u, q, http.MethodPut, []byte(q.Snapshot))
	if err != nil {
		return inkSyncReply{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusCreated && resp.StatusCode != http.StatusNoContent {
		return inkSyncReply{}, syncServiceError(q, u, resp.StatusCode, syncServiceCode(resp))
	}
	if strings.Contains(strings.ToLower(resp.Header.Get("Content-Type")), "text/html") && resp.StatusCode == 200 && resp.Header.Get("ETag") == "" {
		return inkSyncReply{}, errors.New("上传返回的是网页，不能确认已保存。请检查地址并重新拉取确认。")
	}
	revision := resp.Header.Get("ETag")
	if !validETag(revision) {
		revision = ""
	}
	return inkSyncReply{Revision: revision}, nil
}
