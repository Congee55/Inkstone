package main

import (
	"context"
	"crypto/tls"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
)

// Only known temporary failures receive automatic retry. Uncertain or
// permanent errors require manual review.
type syncTemporary struct{ error }

func (e syncTemporary) Unwrap() error { return e.error }

// Keep only the manager's locally authored message. In particular a
// *url.Error can carry the Gitee token in its query string, and a proxy's
// reason phrase is untrusted. A failed authentication is never retried.
func syncProxyFault(pe *ProxyError) error {
	f := deltaFault{code: "proxy", text: pe.Error()}
	switch {
	case pe.Stage == "proxy_auth" || pe.Status == http.StatusProxyAuthRequired:
		f.code = "proxy_auth"
		return f
	case pe.Stage == "proxy_config":
		f.code = "proxy_config"
		return f
	case errors.Is(pe, context.DeadlineExceeded):
		f.code, f.cause = "proxy_timeout", context.DeadlineExceeded
	}
	if pe.Permanent {
		return f
	}
	return syncTemporary{f}
}

// Never expose request URLs, server error messages, redirect destinations or
// authorization data to the renderer. Only locally authored hints are returned.
func syncTransportError(err error) error {
	var tlsErr *tls.CertificateVerificationError
	var dnsErr *net.DNSError
	var netErr net.Error
	var pe *ProxyError
	switch {
	case errors.Is(err, context.Canceled):
		return errors.New("已停止同步。如正在提交，请先重新拉取核对结果。")
	case errors.As(err, &tlsErr):
		return errors.New("HTTPS 证书验证失败。请检查域名、证书链和系统时间；未绕过证书校验。")
	case errors.As(err, &pe):
		return syncProxyFault(pe)
	case errors.As(err, &dnsErr):
		if dnsErr.IsNotFound {
			return errors.New("无法解析服务器域名。请核对服务地址和 DNS。")
		}
		return syncTemporary{errors.New("服务器域名暂时无法解析。请检查网络和 DNS。")}
	case errors.Is(err, context.DeadlineExceeded) || errors.As(err, &netErr) && netErr.Timeout():
		return syncTemporary{errors.New("网络请求超时。如正在上传，请先重新拉取以确认结果。")}
	case errors.As(err, &netErr):
		return syncTemporary{errors.New("无法连接服务。请检查网络、代理、防火墙和 HTTPS 端口；如正在上传，请先重新拉取确认结果。")}
	default:
		return errors.New("无法连接服务。请检查网络、代理、防火墙和 HTTPS 端口；如正在上传，请先重新拉取确认结果。")
	}
}

// A slash-terminated WebDAV URL is the user's collection, not an object.
// Preserve explicitly supplied filenames and reject encoded path traversal.
func resolveInkEndpoint(q inkSyncRequest) (*url.URL, error) {
	s := strings.TrimSpace(q.Endpoint)
	if len(s) > 4096 || strings.ContainsAny(s, "\r\n\x00?#\\") {
		return nil, errors.New("地址不能包含查询参数、锚点、反斜杠或换行。请勿在地址中填写密码或令牌。")
	}
	u, err := url.Parse(s)
	if err != nil {
		return nil, errors.New("请检查 HTTPS 服务地址。")
	}
	if q.Provider == "webdav" {
		switch {
		case u.Path == "" || u.Path == "/dav" || u.Path == "/webdav":
			s += "/inkstone.json"
		case strings.HasSuffix(s, "/"):
			s += "inkstone.json"
		}
	} else if q.Provider == "s3" {
		if u.Path == "" || u.Path == "/" {
			return nil, errors.New("请填写对象完整地址，包含存储桶和文件名，例如 https://服务域名/桶名/inkstone.json。")
		}
		if strings.HasSuffix(s, "/") {
			s += "inkstone.json"
		}
		if strings.HasSuffix(strings.ToLower(u.Hostname()), ".r2.cloudflarestorage.com") && !strings.HasSuffix(u.Path, "/") && !strings.Contains(strings.Trim(u.Path, "/"), "/") {
			return nil, errors.New("R2 地址需包含桶名和对象名，例如 https://账户ID.r2.cloudflarestorage.com/桶名/inkstone.json。")
		}
	}
	return endpointForSync(s)
}
func isInkInfini(u *url.URL) bool {
	h := strings.ToLower(u.Hostname())
	return strings.HasSuffix(h, ".teracloud.jp") || strings.HasSuffix(h, ".infini-cloud.net")
}

// Consume at most a small bounded XML error body; never reflect its message.
// HEAD often provides only a status code. The read-only GET fallback below
// can distinguish a missing S3 bucket from a missing object.
func syncServiceCode(resp *http.Response) string {
	var v struct{ Code string }
	if resp.Body != nil {
		_ = xml.NewDecoder(io.LimitReader(resp.Body, 16<<10)).Decode(&v)
	}
	return v.Code
}
func syncServiceError(q inkSyncRequest, u *url.URL, status int, code string) error {
	hint := ""
	if q.Provider == "webdav" {
		switch status {
		case 401:
			hint = "WebDAV 身份验证失败。请核对用户名和应用专用密码，不要用网页登录页地址。"
			if isInkInfini(u) {
				hint = "InfiniCLOUD 身份验证失败。请在 My Page 开启 Apps Connection，填写 User ID、Apps Password 和该页的 WebDAV Connection URL；不要用网页登录密码。"
			}
		case 403:
			hint = "WebDAV 拒绝访问。请检查应用连接开关及目标目录的读写权限。"
		case 404, 409:
			hint = "WebDAV 目标目录不存在或无法写入。请确认上级目录已在网盘创建。"
		case 405, 501:
			hint = "服务不允许此 WebDAV 操作。请使用 WebDAV 连接地址而非分享页，检查读写权限。"
		case 423:
			hint = "文件被锁定，请关闭其他客户端后重试。"
		case 507:
			hint = "网盘空间不足，请释放空间。"
		}
	} else if q.Provider == "s3" {
		switch code {
		case "NoSuchBucket":
			hint = "NoSuchBucket：没有找到存储桶。请核对 S3 服务域名、账户和桶名，不会自动建桶。"
		case "InvalidAccessKeyId", "InvalidAccessKey":
			hint = "Access Key ID 无效。R2 请填写 S3 API 的访问密钥 ID，不是 Cloudflare API 令牌。"
		case "SignatureDoesNotMatch":
			hint = "SignatureDoesNotMatch：签名不匹配。请核对秘密访问密钥、区域、对象路径和系统时间。R2 的区域填 auto。"
		case "AuthorizationHeaderMalformed", "IncorrectEndpoint", "PermanentRedirect", "IllegalLocationConstraintException":
			hint = "请核对存储桶对应的 S3 API 域名和区域。R2 的区域填 auto。"
		case "RequestTimeTooSkewed", "RequestExpired":
			hint = "请求时间不正确。请同步 Windows 系统时间后重试。"
		case "ExpiredToken", "InvalidToken", "TokenRefreshRequired":
			hint = "会话令牌失效，请重新获取临时凭据；长期密钥无需填会话令牌。"
		case "NoSuchKey":
			hint = "NoSuchKey：此对象不存在。请先拉取确认路径，再创建快照。"
		case "PreconditionFailed", "ConditionalRequestConflict":
			hint = "远端已变化，未覆盖。请重新拉取。"
		default:
			switch status {
			case 401, 403:
				hint = "S3 拒绝访问。请检查桶与对象的读写权限、密钥对、区域和时间。首次访问不存在的对象可能还需要列举桶的权限。"
			case 404:
				hint = "请检查存储桶和对象路径，远端未确认存在这个对象。"
			case 405, 501:
				hint = "服务不支持当前 S3 操作，请核对 S3 API 端点以及条件写入支持。"
			}
		}
	}
	switch status {
	case 413:
		hint = "服务端拒绝了过大的快照。请减少附件或提高服务端上传限制。"
	case 429:
		hint = "请求过于频繁，请稍后再试。"
	}
	var e error
	if hint != "" {
		e = fmt.Errorf("%s（HTTP %d）", hint, status)
	} else {
		e = describeSyncHTTP(status)
	}
	if status == 429 || status == 502 || status == 503 || status == 504 {
		return syncTemporary{e}
	}
	return e
}

func missingInkSnapshot(ctx context.Context, client *http.Client, q inkSyncRequest, u *url.URL, code string) (inkSyncReply, error) {
	if q.Provider == "s3" {
		if code != "" && code != "NoSuchKey" && code != "NotFound" {
			return inkSyncReply{}, syncServiceError(q, u, 404, code)
		}
		msg := "未找到目标对象（HTTP 404）。请核对桶名和对象路径；如是首次使用，可点「准备上传」创建快照。"
		if code == "NoSuchKey" {
			msg = "服务已响应，目标对象尚不存在（NoSuchKey）。首次使用请点「准备上传」创建快照；不会自动写入。"
		}
		return inkSyncReply{Missing: true, Info: msg}, nil
	}
	// Depth 0 checks only the selected parent collection. No listing, MKCOL or
	// temporary test upload, even if the user supplied a new or mistyped path.
	parent := *u
	parent.Path = u.Path[:strings.LastIndex(u.Path, "/")+1]
	parent.RawPath = ""
	resp, err := remoteSyncRequest(ctx, client, &parent, q, "PROPFIND", nil)
	if err != nil {
		return inkSyncReply{}, err
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusMultiStatus, http.StatusOK:
		if strings.Contains(strings.ToLower(resp.Header.Get("Content-Type")), "text/html") {
			return inkSyncReply{}, errors.New("返回的是网页。请使用 WebDAV 连接地址，不要填写登录页或分享页。")
		}
		return inkSyncReply{Missing: true, Info: "WebDAV 目录可访问，尚无快照。首次使用请点「准备上传」；测试未写入文件。"}, nil
	case http.StatusMethodNotAllowed, http.StatusNotImplemented:
		return inkSyncReply{Missing: true, Info: "未找到快照（HTTP 404），此服务不支持目录探测。请先确认上级目录存在，再点「准备上传」。"}, nil
	default:
		return inkSyncReply{}, syncServiceError(q, u, resp.StatusCode, "")
	}
}
