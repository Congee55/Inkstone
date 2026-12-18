package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// Real CONNECT and authenticated SOCKS5 handshakes; neither fixture can
// relay to any other destination. Only the local test TLS origin is trusted.
const (
	aiFixtureHost = "model.example.com"
	aiFixtureAPI  = "https://" + aiFixtureHost
	aiFixtureUser = "fixture"
	aiFixturePass = "test-only:#@?/$"
	aiFixtureKey  = "local-api-fixture-key"
	aiFixtureSSE1 = "data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\"第一段\"}}]}\n\n"
	aiFixtureSSE2 = "data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\"第二段\"},\"finish_reason\":\"stop\"}]}\n\ndata: {\"choices\":[],\"usage\":{\"prompt_tokens\":13,\"completion_tokens\":4}}\n\ndata: [DONE]\n\n"
)

func aiTestHandshake(conn net.Conn, kind string) bool {
	if kind == "http" {
		req, err := http.ReadRequest(bufio.NewReader(conn))
		if err != nil || req.Method != "CONNECT" || req.Host != aiFixtureHost+":443" ||
			req.Header.Get("Authorization") != "" {
			return false
		}
		defer req.Body.Close()
		auth := base64.StdEncoding.EncodeToString([]byte(aiFixtureUser + ":" + aiFixturePass))
		if req.Header.Get("Proxy-Authorization") != "Basic "+auth {
			// An untrusted proxy can put secrets in the reason phrase.
			io.WriteString(conn, "HTTP/1.1 407 "+aiFixturePass+"\r\nContent-Length: 0\r\n\r\n")
			return false
		}
		_, err = io.WriteString(conn, "HTTP/1.1 200 Connection established\r\n\r\n")
		return err == nil
	}
	read := func(n int) []byte {
		buf := make([]byte, n)
		if _, err := io.ReadFull(conn, buf); err != nil {
			return nil
		}
		return buf
	}
	sized := func() []byte {
		size := read(1)
		if size == nil {
			return nil
		}
		return read(int(size[0]))
	}
	if !bytes.Equal(read(1), []byte{5}) || !bytes.Contains(sized(), []byte{2}) {
		return false
	}
	if _, err := conn.Write([]byte{5, 2}); err != nil {
		return false
	}
	if !bytes.Equal(read(1), []byte{1}) || string(sized()) != aiFixtureUser || string(sized()) != aiFixturePass {
		conn.Write([]byte{1, 1})
		return false
	}
	if _, err := conn.Write([]byte{1, 0}); err != nil {
		return false
	}
	if !bytes.Equal(read(4), []byte{5, 1, 0, 3}) || string(sized()) != aiFixtureHost || !bytes.Equal(read(2), []byte{1, 187}) {
		return false
	}
	_, err := conn.Write([]byte{5, 0, 0, 1, 127, 0, 0, 1, 0, 1})
	return err == nil
}

type aiTunnelCounts struct {
	attempts, accepted, direct atomic.Int32
}

// The manager clones the standard transport. Supply test-only trust and a
// local resolver so even a direct-policy regression cannot contact a live API.
// The test swaps globals only while the rest of the test suite is serial.
func aiTestNetwork(t *testing.T, kind string, handler http.HandlerFunc) (ProxyConfig, *aiTunnelCounts) {
	t.Helper()
	origin := httptest.NewTLSServer(handler)
	t.Cleanup(origin.Close)
	addr := origin.Listener.Addr().String()
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	counts := new(aiTunnelCounts)
	wg.Add(1)
	go func() {
		defer wg.Done()
		for {
			client, err := ln.Accept()
			if err != nil {
				return
			}
			counts.attempts.Add(1)
			wg.Add(1)
			go func() {
				defer wg.Done()
				defer client.Close()
				client.SetDeadline(time.Now().Add(6 * time.Second))
				if !aiTestHandshake(client, kind) {
					return
				}
				server, err := net.DialTimeout("tcp4", addr, 2*time.Second)
				if err != nil {
					return
				}
				defer server.Close()
				server.SetDeadline(time.Now().Add(6 * time.Second))
				counts.accepted.Add(1)
				done := make(chan struct{})
				go func() {
					io.Copy(server, client)
					server.Close()
					close(done)
				}()
				io.Copy(client, server)
				client.Close()
				<-done
			}()
		}
	}()
	t.Cleanup(func() { ln.Close(); wg.Wait() })
	roots := x509.NewCertPool()
	roots.AddCert(origin.Certificate())
	oldTransport, oldManager := http.DefaultTransport, networkManager
	base := oldTransport.(*http.Transport).Clone()
	base.TLSClientConfig = &tls.Config{RootCAs: roots}
	base.Proxy = nil
	base.DialContext = func(ctx context.Context, network, target string) (net.Conn, error) {
		if target == aiFixtureHost+":443" {
			counts.direct.Add(1)
			target = addr
		}
		host, _, err := net.SplitHostPort(target)
		if err != nil || !net.ParseIP(host).IsLoopback() {
			return nil, errors.New("nonlocal test connection rejected")
		}
		return (&net.Dialer{Timeout: 2 * time.Second}).DialContext(ctx, network, target)
	}
	http.DefaultTransport = base
	networkManager = NewNetworkManager()
	t.Cleanup(func() {
		_ = networkManager.Apply(ProxyConfig{Mode: "direct", Timeout: 2})
		http.DefaultTransport, networkManager = oldTransport, oldManager
		base.CloseIdleConnections()
	})
	return ProxyConfig{Mode: kind, ProxyType: kind, Host: "127.0.0.1", Port: ln.Addr().(*net.TCPAddr).Port,
		Username: aiFixtureUser, Password: aiFixturePass, Timeout: 2}, counts
}

func aiTestGateway(j *agentJob, ctx context.Context) *httptest.ResponseRecorder {
	g := &agentGateway{job: j, addr: "127.0.0.1:33033", mcpToken: "local-mcp-nonce", modelToken: "local-model-nonce"}
	body := `{"model":"yanji-model","stream":true,"messages":[{"role":"user","content":"hello"}],"tools":[{"type":"function","function":{"name":"yanji_get_setting"}}]}`
	req := httptest.NewRequest("POST", "http://"+g.addr+"/v1/chat/completions", strings.NewReader(body)).WithContext(ctx)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+g.modelToken)
	out := httptest.NewRecorder()
	g.ServeHTTP(out, req)
	return out
}

func TestAINetworkPoliciesAndAgentSSE(t *testing.T) {
	for _, kind := range []string{"http", "socks5"} {
		t.Run(kind, func(t *testing.T) {
			var seen atomic.Int32
			started, resume := make(chan struct{}, 1), make(chan struct{})
			cfg, c := aiTestNetwork(t, kind, func(w http.ResponseWriter, r *http.Request) {
				seen.Add(1)
				raw, _ := io.ReadAll(r.Body)
				if r.TLS == nil || r.TLS.ServerName != aiFixtureHost || r.Header.Get("Authorization") != "Bearer "+aiFixtureKey ||
					r.Header.Get("Proxy-Authorization") != "" || bytes.Contains(raw, []byte(aiFixtureKey)) ||
					bytes.Contains(raw, []byte(aiFixturePass)) || bytes.Contains(raw, []byte("local-model-nonce")) {
					t.Error("misrouted credentials or missing TLS")
					w.WriteHeader(400)
					return
				}
				if r.Method == "GET" && r.URL.Path == "/v1/models" && len(raw) == 0 {
					io.WriteString(w, `{"data":[{"id":"fixture-model"}]}`)
					return
				}
				if r.Method != "POST" || r.URL.Path != "/v1/chat/completions" {
					t.Error("wrong AI path")
					w.WriteHeader(404)
					return
				}
				if r.Header.Get("Accept") == "text/event-stream" {
					if !bytes.Contains(raw, []byte(`"stream":true`)) || !bytes.Contains(raw, []byte("yanji_get_setting")) {
						t.Error("streaming or tool request lost")
					}
					w.Header().Set("Content-Type", "text/event-stream")
					io.WriteString(w, aiFixtureSSE1)
					w.(http.Flusher).Flush()
					started <- struct{}{}
					select {
					case <-resume:
					case <-r.Context().Done():
						t.Error("policy change broke in-flight SSE")
						return
					case <-time.After(4 * time.Second):
						t.Error("pending request blocked policy hot reload")
						return
					}
					io.WriteString(w, aiFixtureSSE2)
					return
				}
				var model aiRequest
				if json.Unmarshal(raw, &model) != nil || len(model.Messages) != 1 || model.Messages[0].Content != "Reply only with OK." && model.Messages[0].Content != "中文测试" {
					t.Error("wrong chat or test payload")
				}
				io.WriteString(w, `{"choices":[{"message":{"content":"测试成功"},"finish_reason":"stop"}]}`)
			})
			cfg.Mode = "direct"
			cfg.Policies = map[string]string{"ai": "proxy", "agent": "direct"}
			if err := networkManager.Apply(cfg); err != nil {
				t.Fatal(err)
			}
			in := aiRequest{Endpoint: aiFixtureAPI, Action: "models", Model: "fixture-model", Key: aiFixtureKey, Messages: []aiMessage{{Role: "user", Content: "中文测试"}}}
			if r := runAI(in); !r.OK || len(r.Models) != 1 || r.Models[0] != "fixture-model" {
				t.Fatalf("listing: %s", r.Error)
			}
			in.Action = "test"
			if r := runAI(in); !r.OK || r.Text != "" {
				t.Fatalf("probe: %s", r.Error)
			}
			in.Action = "chat"
			if r := runAI(in); !r.OK || r.Text != "测试成功" {
				t.Fatalf("chat: %s", r.Error)
			}
			before := c.accepted.Load()
			if before == 0 || c.direct.Load() != 0 || seen.Load() != 3 {
				t.Fatal("AI proxy was not used")
			}
			cfg.Policies = map[string]string{"agent": "proxy", "ai": "direct"}
			if err := networkManager.Apply(cfg); err != nil {
				t.Fatal(err)
			}
			j := agentFixture(t, "ask")
			j.in.Endpoint, j.in.Key = aiFixtureAPI+"/v1/chat/completions", aiFixtureKey
			done := make(chan *httptest.ResponseRecorder, 1)
			go func() { done <- aiTestGateway(j, j.ctx) }()
			select {
			case <-started:
			case reply := <-done:
				t.Fatalf("SSE stopped too soon: %d %s", reply.Code, j.modelError)
			case <-time.After(3 * time.Second):
				t.Fatal("no SSE response")
			}
			if c.accepted.Load() <= before || c.direct.Load() != 0 || seen.Load() != 4 {
				t.Fatal("agent used AI policy or replayed a turn")
			}
			// Installing new policy must not invalidate an already billed turn.
			cfg.Policies = map[string]string{"agent": "direct", "ai": "direct"}
			if err := networkManager.Apply(cfg); err != nil {
				t.Fatal(err)
			}
			if r := runAI(in); !r.OK || c.direct.Load() != 1 || seen.Load() != 5 {
				t.Fatalf("hot reload did not apply direct AI policy: %s", r.Error)
			}
			close(resume)
			select {
			case reply := <-done:
				if reply.Code != 200 || reply.Header().Get("Content-Type") != "text/event-stream" || reply.Body.String() != aiFixtureSSE1+aiFixtureSSE2 ||
					j.out.Tokens != 17 || j.out.Estimated || j.modelRequests != 1 || !strings.Contains(j.out.Status, "接收模型响应") {
					t.Fatalf("agent SSE, progress or usage lost: %d %s", reply.Code, j.modelError)
				}
			case <-time.After(2 * time.Second):
				t.Fatal("SSE did not resume on original route")
			}
		})
	}
}

func TestAINetworkRejectsBadProxyCredentials(t *testing.T) {
	for _, kind := range []string{"http", "socks5"} {
		t.Run(kind, func(t *testing.T) {
			cfg, c := aiTestNetwork(t, kind, func(w http.ResponseWriter, r *http.Request) { t.Error("failed proxy fell back to direct") })
			cfg.Password = "deliberately-wrong-password"
			if err := networkManager.Apply(cfg); err != nil {
				t.Fatal(err)
			}
			in := aiRequest{Endpoint: aiFixtureAPI, Action: "test", Model: "fixture-model", Key: aiFixtureKey}
			out := runAI(in)
			j := agentFixture(t, "ask")
			j.in.Endpoint, j.in.Key = aiFixtureAPI+"/v1/chat/completions", aiFixtureKey
			reply := aiTestGateway(j, j.ctx)
			all := out.Error + j.modelError + reply.Body.String() + strings.Join(j.out.Logs, " ")
			if out.OK || !strings.Contains(out.Error, "代理认证") || reply.Code != 400 || !strings.Contains(j.modelError, "代理认证") || c.accepted.Load() != 0 ||
				c.direct.Load() != 0 || c.attempts.Load() != 2 || strings.Contains(all, cfg.Password) || strings.Contains(all, aiFixturePass) ||
				strings.Contains(all, aiFixtureKey) || strings.Contains(all, aiFixtureAPI) {
				t.Fatal("unsafe proxy failure, credential leak, fallback or replay")
			}
		})
	}
}

func TestAINetworkTLSAndRedirectSafety(t *testing.T) {
	var seen atomic.Int32
	cfg, c := aiTestNetwork(t, "http", func(w http.ResponseWriter, r *http.Request) {
		seen.Add(1)
		if r.URL.Path != "/v1/chat/completions" {
			t.Error("prompt or credentials were redirected")
		}
		http.Redirect(w, r, "/unexpected?leak="+aiFixtureKey, http.StatusTemporaryRedirect)
	})
	if err := networkManager.Apply(cfg); err != nil {
		t.Fatal(err)
	}
	in := aiRequest{Endpoint: aiFixtureAPI, Action: "test", Key: aiFixtureKey, Model: "fixture"}
	result := runAI(in)
	if result.OK || !strings.Contains(result.Error, "307") || strings.Contains(result.Error, aiFixtureKey) || seen.Load() != 1 {
		t.Fatal("redirect followed or target echoed")
	}
	j := agentFixture(t, "ask")
	j.in.Endpoint = aiFixtureAPI + "/v1/chat/completions"
	if r := aiTestGateway(j, j.ctx); r.Code != 400 || !strings.Contains(j.modelError, "307") || strings.Contains(j.modelError, aiFixtureKey) || seen.Load() != 2 {
		t.Fatal("agent followed redirect or echoed target")
	}
	// Removing trust must terminate the TLS handshake before any new request.
	untrusted := http.DefaultTransport.(*http.Transport).Clone()
	untrusted.TLSClientConfig.RootCAs = x509.NewCertPool()
	http.DefaultTransport = untrusted
	t.Cleanup(untrusted.CloseIdleConnections)
	if err := networkManager.Apply(cfg); err != nil {
		t.Fatal(err)
	}
	if r := runAI(in); r.OK || !strings.Contains(r.Error, "证书") || seen.Load() != 2 || c.accepted.Load() < 2 || c.direct.Load() != 0 {
		t.Fatal("TLS certificate verification bypassed or tunnel not used")
	}
}

func TestAINetworkSSECancelAndLoopback(t *testing.T) {
	entered, stopped := make(chan struct{}), make(chan struct{})
	cfg, c := aiTestNetwork(t, "http", func(w http.ResponseWriter, r *http.Request) {
		defer close(stopped)
		io.Copy(io.Discard, r.Body)
		w.Header().Set("Content-Type", "text/event-stream")
		io.WriteString(w, aiFixtureSSE1)
		w.(http.Flusher).Flush()
		close(entered)
		select {
		case <-r.Context().Done():
		case <-time.After(4 * time.Second):
			t.Error("origin didn't observe stream cancellation")
		}
	})
	if err := networkManager.Apply(cfg); err != nil {
		t.Fatal(err)
	}
	local := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Proxy-Authorization") != "" {
			t.Error("credentials sent to local model")
		}
		io.WriteString(w, `{"data":[{"id":"on-device"}]}`)
	}))
	defer local.Close()
	if result := runAI(aiRequest{Action: "models", Endpoint: local.URL}); !result.OK || c.attempts.Load() != 0 {
		t.Fatalf("loopback was proxied or unavailable: %s", result.Error)
	}
	j := agentFixture(t, "agent")
	j.in.Endpoint = aiFixtureAPI + "/v1/chat/completions"
	ctx, cancel := context.WithCancel(j.ctx)
	defer cancel()
	done := make(chan *httptest.ResponseRecorder, 1)
	go func() { done <- aiTestGateway(j, ctx) }()
	select {
	case <-entered:
	case <-time.After(3 * time.Second):
		t.Fatal("stream did not start")
	}
	cancel()
	select {
	case reply := <-done:
		if reply.Code != 400 || !strings.Contains(j.modelError, "取消") || strings.Contains(reply.Body.String(), "第一段") || j.out.Tokens != 0 {
			t.Fatal("cancellation did not block the partial response")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("agent did not stop")
	}
	select {
	case <-stopped:
	case <-time.After(2 * time.Second):
		t.Fatal("tunnel not closed on cancellation")
	}
}

// Optional test with the actual pinned OpenCode executable. Neither a model
// account nor a user's notebook is used: the model and setting reply are
// deliberately deterministic, while the process, tunnels, MCP and tool
// permission checks are real.
func TestAINetworkOpenCodeEndToEnd(t *testing.T) {
	exe := os.Getenv("YANJI_AGENT_TEST_BINARY")
	if exe == "" {
		t.Skip("set YANJI_AGENT_TEST_BINARY to a verified OpenCode executable")
	}
	for _, kind := range []string{"http", "socks5"} {
		t.Run(kind, func(t *testing.T) {
			var turns atomic.Int32
			cfg, c := aiTestNetwork(t, kind, func(w http.ResponseWriter, r *http.Request) {
				raw, _ := io.ReadAll(r.Body)
				if r.URL.Path != "/v1/chat/completions" || r.Header.Get("Authorization") != "Bearer "+aiFixtureKey ||
					r.Header.Get("Proxy-Authorization") != "" || bytes.Contains(raw, []byte(aiFixturePass)) ||
					bytes.Contains(raw, []byte(aiFixtureKey)) || !bytes.Contains(raw, []byte("yanji_get_setting")) ||
					bytes.Contains(raw, []byte("yanji_switch_theme")) {
					t.Error("proxy credentials or unauthorized tool leaked to upstream")
					w.WriteHeader(400)
					return
				}
				w.Header().Set("Content-Type", "text/event-stream")
				switch turns.Add(1) {
				case 1:
					io.WriteString(w, `data: {"id":"chatcmpl-fixture","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"role":"assistant","tool_calls":[{"index":0,"type":"function","id":"call_a","function":{"name":"yanji_get_setting","arguments":"{\"id\":\"theme\"}"}}]}}]}`+"\n\n")
					w.(http.Flusher).Flush()
					io.WriteString(w, `data: {"id":"chatcmpl-fixture","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}`+"\n\ndata: [DONE]\n\n")
				case 2:
					if !bytes.Contains(raw, []byte("fixture-light")) {
						t.Error("MCP reply did not reach the second request")
					}
					io.WriteString(w, aiFixtureSSE1)
					w.(http.Flusher).Flush()
					io.WriteString(w, aiFixtureSSE2)
				default:
					t.Error("unexpected model request replay")
				}
			})
			cfg.Mode = "direct"
			cfg.Policies = map[string]string{"agent": "proxy", "ai": "direct"}
			if err := networkManager.Apply(cfg); err != nil {
				t.Fatal(err)
			}
			q := new(agentJobs)
			defer q.close()
			in := agentTestInput("ask")
			in.Path, in.Endpoint, in.Key, in.Prompt = exe, aiFixtureAPI, aiFixtureKey, "只读取当前主题。"
			ticket := q.start(in)
			if ticket.Error != "" {
				t.Fatal(ticket.Error)
			}
			result := agentAwait(t, q, ticket.ID, func(call *agentCall) {
				if !call.ReadOnly || call.Name != "get_setting" || call.Arguments["id"] != "theme" {
					t.Fatal("invalid tool")
				}
				if a := q.reply(ticket.ID, call.ID, map[string]any{"ok": true, "theme": "fixture-light"}); !a.OK {
					t.Fatal(a.Error)
				}
			})
			if result.State != "done" || result.Completed != 1 || turns.Load() != 2 || c.direct.Load() != 0 ||
				c.accepted.Load() < 1 || c.attempts.Load() != c.accepted.Load() || !strings.Contains(result.Text, "第一段第二段") ||
				strings.Contains(strings.Join(result.Logs, " "), aiFixturePass) {
				t.Fatalf("OpenCode → %s → local TLS fixture → MCP: %s; %s", kind, result.State, result.Error)
			}
			t.Logf("OpenCode %s, %s: %d verified tunnel(s), %d SSE turns, %d read-only MCP call; model and setting are test fixtures", result.Version, kind, c.accepted.Load(), turns.Load(), result.Completed)
		})
	}
}
