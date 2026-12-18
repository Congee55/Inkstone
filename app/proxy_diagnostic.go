package main

import (
	"context"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"errors"
	"net"
	"net/http"
	"net/http/httptrace"
	"net/url"
	"strings"
	"sync/atomic"
	"time"
)

// Constrained, opt-in checks only. A probe cannot choose an HTTP method,
// payload, headers, arbitrary destination or redirect. A draft can supply
// the proxy settings only for the fixed CONNECT handshake. Neither
// the response body nor a transport error (possibly containing a URL or a
// credential) is returned to the page.
type proxyTarget struct {
	service, module, method string
	url                     *url.URL
}
type proxyComparison struct {
	id      string
	target  proxyTarget
	expires time.Time
}
type proxyProbeResult struct {
	Mode      string `json:"mode"`
	Stage     string `json:"stage"`
	Status    int    `json:"status,omitempty"`
	Latency   int64  `json:"latencyMs"`
	Message   string `json:"message"`
	OK        bool   `json:"ok"`
	Reachable bool   `json:"reachable,omitempty"`
	Reason    string `json:"reason,omitempty"`
}
type proxyDiagnosticJob struct {
	id     string
	done   chan []proxyProbeResult
	cancel context.CancelFunc
}

func (s *networkSettings) destination(q proxySettingsRequest) (proxyTarget, error) {
	t := proxyTarget{service: q.Service, module: q.Service, method: http.MethodHead}
	switch q.Service {
	case "port":
		// The TCP check never contacts or resolves this reserved name; it
		// only selects the proxy used for HTTPS. A GitHub exception must
		// not prevent checking a separately configured local listener.
		t.module = "github"
		t.url, _ = url.Parse("https://proxy-check.invalid/")
	case "handshake", "github":
		t.module = "github"
		t.method = http.MethodGet
		t.url, _ = url.Parse("https://api.github.com/")
	case "gitee":
		t.url, _ = url.Parse("https://gitee.com/")
	case "ai":
		u, err := aiURL(q.AIEndpoint)
		if err != nil {
			return t, errors.New("请先在「AI 与智能体」中保存有效的模型接口。")
		}
		u.Path = strings.TrimSuffix(u.Path, "/chat/completions") + "/models"
		t.url = u
		t.method = http.MethodGet
	case "webdav", "s3":
		// The encrypted profile owns the target. Do not resolve credentials
		// into an inkSyncRequest and do not enqueue a sync job.
		profiles := &syncProfileStore{dir: s.root, unprotect: s.unprotect}
		p, e := profiles.read(q.Service)
		if e != nil || p == nil {
			return t, errors.New("请先在「同步与 Git」中保存此服务的连接地址。")
		}
		t.url, e = resolveInkEndpoint(inkSyncRequest{Provider: q.Service, Endpoint: p.View.Endpoint})
		if e != nil {
			return t, errors.New("已保存的同步地址无效，请在「同步与 Git」中重新配置。")
		}
	case "update":
		source := &releaseService{root: s.root, open: s.unprotect}
		p, e := source.read()
		if e != nil || p.Source.URL == "" && !p.GitHub {
			return t, errors.New("未找到有效更新源。请先在「关于与更新」中导入已核实的更新源。")
		}
		// The probe is intentionally anonymous, even for private GitHub releases.
		if p.GitHub {
			t.url, e = aiWebURL(githubReleaseAPI)
		} else {
			t.url, e = aiWebURL(p.Source.URL)
		}
		if e != nil {
			return t, errors.New("已保存的更新源地址无效。")
		}
	default:
		return t, errors.New("请选择支持的诊断目标。")
	}
	return t, nil
}

func proxyTicket() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return ""
	}
	return hex.EncodeToString(b[:])
}

// Call with s.mu held. DNS, TCP, TLS and HTTP never run on the UI thread.
func (s *networkSettings) diagnose(q proxySettingsRequest) proxySettingsReply {
	if q.Action == "cancel" || q.Action == "poll" {
		j := s.job
		if j == nil || j.id != q.ID {
			return proxyFailure("诊断已结束或取消。")
		}
		if q.Action == "cancel" {
			j.cancel()
			s.job = nil
			return proxySettingsReply{}
		}
		select {
		case results := <-j.done:
			s.job = nil
			return proxySettingsReply{Results: results}
		default:
			return proxySettingsReply{Pending: true, ID: j.id}
		}
	}
	if s.blocked {
		return proxyFailure(proxyBlockedText)
	}
	if q.Revision == "" || q.Revision != s.revision {
		return proxyFailure(proxyChangedText)
	}
	if s.job != nil {
		select {
		case <-s.job.done:
			s.job = nil
		default:
			return proxyFailure("已有诊断正在进行，请先取消。")
		}
	}
	var t proxyTarget
	var err error
	compare := q.Action == "compare"
	var cfg ProxyConfig
	if q.Action == "test-proxy" {
		// A draft is not a general-purpose service probe. No destination,
		// direct comparison or profile recovery can be supplied by the page.
		if q.Service != "" || q.AIEndpoint != "" || q.AllowDirect || q.ID != "" || q.ReplaceDamaged {
			return proxyFailure("测试代理只允许固定的代理握手。")
		}
		if _, rev, e := s.stored(); e != nil {
			return proxyFailure(proxyReadText)
		} else if rev != s.revision {
			return proxyFailure(proxyChangedText)
		}
		cfg, err = s.candidate(q)
		if err != nil {
			return proxyFailure(err.Error())
		}
		if cfg.Mode == "direct" {
			usesProxy := false
			for _, policy := range cfg.Policies {
				if policy == "proxy" {
					usesProxy = true
					break
				}
			}
			if !usesProxy {
				return proxyFailure("请先选择代理连接方式或为服务指定独立代理。")
			}
		}
		q.Service = "handshake"
	} else {
		cfg = s.manager.Snapshot()
	}
	if compare {
		// A one-shot confirmation is pinned to the concrete target; the
		// renderer cannot change the address after asking for consent.
		p := s.compare
		s.compare = nil
		if p == nil || q.ID != p.id || !q.AllowDirect || !time.Now().Before(p.expires) {
			return proxyFailure("请重新确认是否允许对同一服务发起一次直连对比。")
		}
		t = p.target
	} else {
		s.compare = nil
		t, err = s.destination(q)
		if err != nil {
			return proxyFailure(err.Error())
		}
	}
	id := proxyTicket()
	if id == "" {
		return proxyFailure("无法创建诊断任务。")
	}
	if q.Action == "prepare" {
		if cfg.Mode == "direct" && (cfg.Host == "" || cfg.Port == 0) {
			return proxyFailure("尚未配置代理。请选择手动代理并保存，或只测试当前连接。")
		}
		if t.service == "port" || t.service == "handshake" {
			return proxyFailure("请先选择要比较的目标服务。")
		}
		s.compare = &proxyComparison{id: id, target: t, expires: time.Now().Add(90 * time.Second)}
		return proxySettingsReply{ID: id, Target: t.url.Host}
	}
	ctx, cancel := context.WithCancel(context.Background())
	j := &proxyDiagnosticJob{id: id, cancel: cancel, done: make(chan []proxyProbeResult, 1)}
	s.job = j
	go func() {
		defer cancel()
		j.done <- runProxyDiagnostic(ctx, cfg, t, compare)
	}()
	return proxySettingsReply{Pending: true, ID: id}
}

func runProxyDiagnostic(ctx context.Context, cfg ProxyConfig, t proxyTarget, compare bool) []proxyProbeResult {
	if !compare {
		policy := ""
		if t.service == "port" || t.service == "handshake" {
			policy = "proxy"
		}
		return []proxyProbeResult{probeConnection(ctx, cfg, t, policy)}
	}
	// This is not a fallback path. The separate, user-confirmed comparison
	// runs a direct measurement first and then an independent proxy request.
	// Never send a loopback/bypassed address through a proxy for comparison.
	first := probeConnection(ctx, cfg, t, "direct")
	if ctx.Err() != nil {
		return []proxyProbeResult{first}
	}
	return []proxyProbeResult{first, probeConnection(ctx, cfg, t, "proxy")}
}

func probeConnection(parent context.Context, cfg ProxyConfig, t proxyTarget, policy string) (r proxyProbeResult) {
	start := time.Now()
	defer func() { r.Latency = time.Since(start).Milliseconds() }()
	ctx, cancel := context.WithTimeout(parent, min(time.Duration(cfg.Timeout+5)*time.Second, 30*time.Second))
	defer cancel()
	r.Stage = "proxy_config"
	n := NewNetworkManager()
	if policy != "" {
		// The snapshot may also be in use by another request. Do not
		// mutate shared policies or disturb the live connection pools.
		cfg.Policies = map[string]string{t.module: policy}
	}
	if err := n.Apply(cfg); err != nil {
		return proxyProbeError(r, err)
	}
	route, err := n.Route(ctx, t.module, t.url)
	r.Mode, r.Reason = route.Mode, route.Reason
	if err != nil {
		return proxyProbeError(r, err)
	}
	if policy == "proxy" && (route.Mode == "direct" || route.URL == nil) {
		r.Message = "此目标须直连或已列入绕过规则，未发起代理请求。"
		return r
	}
	if policy == "direct" && route.Mode != "direct" {
		r.Message = "未能确认直连路径，未发出请求。"
		return r
	}
	switch t.service {
	case "port":
		r.Stage = "proxy_tcp"
		route, err = n.ProxyPortProbe(ctx, t.module, t.url)
		r.Mode, r.Reason = route.Mode, route.Reason
		if err != nil {
			return proxyProbeError(r, err)
		}
		r.OK = true
		r.Message = "代理端口可连接。尚未验证代理协议和目标服务。"
		return r
	case "handshake":
		route, r.Stage, err = n.ProxyProbe(ctx, t.module, t.url)
		r.Mode, r.Reason = route.Mode, route.Reason
		if err != nil {
			return proxyProbeError(r, err)
		}
		r.Stage = "proxy_handshake"
		if route.Mode == "http" {
			r.Status = http.StatusOK // CONNECT accepts only 200.
		}
		r.OK = true
		r.Message = "代理端口及隧道握手成功，未验证目标服务的 TLS 或应用登录。"
		return r
	}
	var client *http.Client
	if t.service == "update" {
		client = guardedPublicClient(n, "update", 30*time.Second)
	} else {
		tr := &http.Transport{
			TLSClientConfig:   &tls.Config{MinVersion: tls.VersionTLS12},
			DisableKeepAlives: true, DisableCompression: true, MaxResponseHeaderBytes: 64 << 10,
		}
		client = n.Client(t.module, &http.Client{Transport: tr})
	}
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	defer client.CloseIdleConnections()
	var actual atomic.Pointer[ProxyRoute]
	ctx = withNetworkRoute(ctx, func(route ProxyRoute) { actual.Store(&route) })
	r = executeServiceProbe(ctx, client, t, r)
	if chosen := actual.Load(); chosen != nil {
		r.Mode, r.Reason = chosen.Mode, chosen.Reason
	}
	return r
}

func executeServiceProbe(ctx context.Context, c *http.Client, t proxyTarget, r proxyProbeResult) proxyProbeResult {
	var stage atomic.Value
	stage.Store("connect")
	trace := &httptrace.ClientTrace{
		DNSStart:          func(httptrace.DNSStartInfo) { stage.Store("dns") },
		ConnectStart:      func(string, string) { stage.Store("connect") },
		TLSHandshakeStart: func() { stage.Store("tls") },
		GotConn:           func(httptrace.GotConnInfo) { stage.Store("send") },
		WroteRequest:      func(httptrace.WroteRequestInfo) { stage.Store("headers") },
	}
	req, err := http.NewRequestWithContext(httptrace.WithClientTrace(ctx, trace), t.method, t.url.String(), nil)
	if err != nil {
		r.Message = "已保存的目标地址无效。"
		return r
	}
	req.Header.Set("User-Agent", "Inkstone-Network-Check")
	resp, err := c.Do(req)
	if err != nil {
		r.Stage = stage.Load().(string)
		return proxyProbeError(r, err)
	}
	// Deliberately never echo a remote response body or Location header.
	_ = resp.Body.Close()
	r.Stage = "http"
	r.Status = resp.StatusCode
	r.Reachable = true
	switch {
	case r.Status >= 200 && r.Status < 300:
		r.OK = true
		r.Message = "服务已响应。未验证账户或业务权限。"
	case r.Status >= 300 && r.Status < 400:
		r.Message = "服务要求跳转。诊断不会跟随重定向，请核对服务地址。"
	case r.Status == 401 || r.Status == 403:
		r.Message = "服务可达，但未授权。本次未发送服务凭据。"
	case r.Status == 404:
		r.Message = "服务可达，未找到目标资源。请核对服务地址。"
	case r.Status == 405 || r.Status == 501:
		r.Message = "服务可达，但不支持此只读诊断方式。"
	case r.Status == 407:
		r.Stage = "proxy_handshake"
		r.Reachable = false
		r.Message = "代理要求身份验证，请检查代理账户或密码。"
	case r.Status == 429:
		r.Message = "服务请求过于频繁，请稍后再试。"
	default:
		r.Message = "服务返回错误状态，请检查目标服务。"
	}
	return r
}

func proxyProbeError(r proxyProbeResult, err error) proxyProbeResult {
	var pe *ProxyError
	var cert *tls.CertificateVerificationError
	var ca x509.UnknownAuthorityError
	var dns *net.DNSError
	var ne net.Error
	switch {
	case errors.Is(err, context.Canceled):
		r.Message = "测试已取消。"
	case errors.As(err, &pe):
		r.Stage = pe.Stage
		r.Status = pe.Status
		r.Message = pe.Error()
	case errors.Is(err, errPublicDNS) || errors.Is(err, errNonPublicDNS):
		r.Stage = "dns"
		r.Message = publicNetworkError(err, "无法安全解析更新源地址。")
	case errors.As(err, &cert) || errors.As(err, &ca):
		r.Stage = "tls"
		r.Message = "TLS 证书验证失败。请检查系统时间和证书信任链。"
	case errors.Is(err, context.DeadlineExceeded) || errors.As(err, &ne) && ne.Timeout():
		r.Message = "连接超时，请检查代理、服务地址和网络。"
	case errors.As(err, &dns):
		r.Stage = "dns"
		r.Message = "无法解析目标主机名。"
	default:
		r.Message = networkUserError(err)
	}
	return r
}
