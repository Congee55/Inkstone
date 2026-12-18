package main

// A disposable loopback tunnel and HTTPS origin. Test credentials, generated
// documents and Git refs never leave the process's loopback interfaces.
// Nothing here depends on a live provider, a user's proxy or a system CA.
import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

const syncTunnelUser = "proxy-fixture"
const syncTunnelPassword = "private-fixture: #/%@"

type syncTunnel30 struct {
	count, rejected atomic.Int32
	deny            atomic.Bool
	port            int
}

// Terminate only the proxy handshake. TLS negotiates end to end with the
// test origin, which checks the original Host and provider credentials.
func newSyncTunnel30(t *testing.T, typ, host string, origin *httptest.Server) *syncTunnel30 {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	p := &syncTunnel30{port: ln.Addr().(*net.TCPAddr).Port}
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			wg.Add(1)
			go func(conn net.Conn) {
				defer wg.Done()
				defer conn.Close()
				_ = conn.SetDeadline(time.Now().Add(12 * time.Second))
				br := bufio.NewReader(conn)
				switch typ {
				case "http":
					req, e := http.ReadRequest(br)
					if e != nil {
						return
					}
					defer req.Body.Close()
					if req.Method != "CONNECT" || req.Host != host+":443" || req.RequestURI != req.Host || req.Header.Get("Authorization") != "" {
						t.Error("wrong target or origin credentials sent outside TLS")
						return
					}
					expected := "Basic " + base64.StdEncoding.EncodeToString([]byte(syncTunnelUser+":"+syncTunnelPassword))
					if p.deny.Load() || req.Header.Get("Proxy-Authorization") != expected {
						p.rejected.Add(1)
						_, _ = io.WriteString(conn, "HTTP/1.1 407 untrusted-proxy-reason\r\nContent-Length: 0\r\n\r\n")
						return
					}
					_, _ = io.WriteString(conn, "HTTP/1.1 200 Connection Established\r\n\r\n")
				case "socks5":
					read := func(n int) []byte {
						b := make([]byte, n)
						if _, e := io.ReadFull(br, b); e != nil {
							return nil
						}
						return b
					}
					head := read(2)
					if len(head) != 2 || head[0] != 5 || !bytes.Contains(read(int(head[1])), []byte{0}) {
						return
					}
					_, _ = conn.Write([]byte{5, 0})
					want := []byte{5, 1, 0, 3, byte(len(host))}
					if !bytes.Equal(read(5), want) || string(read(len(host))) != host || !bytes.Equal(read(2), []byte{1, 187}) {
						t.Error("wrong SOCKS5 target")
						return
					}
					_, _ = conn.Write([]byte{5, 0, 0, 1, 127, 0, 0, 1, 0, 0})
				default:
					t.Error("unsupported test tunnel")
					return
				}
				// Never dial any address supplied by the client.
				dst, e := net.DialTimeout("tcp", origin.Listener.Addr().String(), 2*time.Second)
				if e != nil {
					return
				}
				defer dst.Close()
				_ = dst.SetDeadline(time.Now().Add(12 * time.Second))
				p.count.Add(1)
				done := make(chan struct{})
				go func() { _, _ = io.Copy(dst, br); _ = dst.Close(); close(done) }()
				_, _ = io.Copy(conn, dst)
				_ = conn.Close()
				<-done
			}(c)
		}
	}()
	t.Cleanup(func() { _ = ln.Close(); wg.Wait() })
	return p
}

func syncProxyClient30(t *testing.T, typ, provider, host string, h http.Handler) (*http.Client, *syncTunnel30, ProxyConfig) {
	t.Helper()
	srv := httptest.NewTLSServer(h)
	t.Cleanup(srv.Close)
	p := newSyncTunnel30(t, typ, host, srv)
	// Keep the app's streaming and redirect policies. Trust only this TLS
	// fixture and pin its certificate name; never use InsecureSkipVerify.
	c := syncHTTPClient()
	tr := c.Transport.(*http.Transport)
	tr.TLSClientConfig.RootCAs = srv.Client().Transport.(*http.Transport).TLSClientConfig.RootCAs
	tr.TLSClientConfig.ServerName = "example.com"
	dial := tr.DialContext
	tr.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		if addr != fmt.Sprintf("127.0.0.1:%d", p.port) {
			t.Error("attempted to bypass test proxy")
			return nil, errors.New("non-fixture address")
		}
		return dial(ctx, network, addr)
	}
	cfg := ProxyConfig{Mode: "direct", ProxyType: typ, Host: "127.0.0.1", Port: p.port, Timeout: 3, Policies: map[string]string{provider: "proxy"}}
	if typ == "http" {
		cfg.Username, cfg.Password = syncTunnelUser, syncTunnelPassword
	}
	old := networkManager.Snapshot()
	t.Cleanup(func() {
		if err := networkManager.Apply(old); err != nil {
			t.Error("restore policy:", err)
		}
	})
	if e := networkManager.Apply(cfg); e != nil {
		t.Fatal(e)
	}
	return c, p, cfg
}

func syncPDF30() []byte {
	// One-page PDF with a real content stream and xref table. Padding makes
	// the transfer span many transport buffers without shipping binary data.
	var b bytes.Buffer
	b.WriteString("%PDF-1.4\n")
	stream := strings.Repeat(" ", 1<<20) + "0.3 0.2 0.7 rg 25 25 150 150 re f\n"
	var refs []int
	for i, body := range []string{
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> /Contents 4 0 R >>",
		fmt.Sprintf("<< /Length %d >>\nstream\n%sendstream", len(stream), stream),
	} {
		refs = append(refs, b.Len())
		fmt.Fprintf(&b, "%d 0 obj\n%s\nendobj\n", i+1, body)
	}
	xref := b.Len()
	b.WriteString("xref\n0 5\n0000000000 65535 f \n")
	for _, off := range refs {
		fmt.Fprintf(&b, "%010d 00000 n \n", off)
	}
	fmt.Fprintf(&b, "trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", xref)
	return b.Bytes()
}

func TestInkSync30ProxyPDF(t *testing.T) {
	for _, tc := range []struct{ provider, host, region, proxy string }{
		{"webdav", "fixture.test", "", "http"},
		{"s3", "fixture.test", "us-east-1", "http"},
		{"s3", "fixture.r2.cloudflarestorage.com", "auto", "socks5"},
	} {
		t.Run(tc.provider+"-"+tc.region+"-"+tc.proxy, func(t *testing.T) {
			q := deltaQ(tc.provider)
			q.Endpoint = "https://" + tc.host + "/bucket/砚记 工作.json"
			if q.Provider == "s3" {
				q.AccessKey, q.SecretKey, q.Region = "test-public", deltaPrivate, tc.region
			}
			f := &deltaTLS{t: t, q: q, objects: map[string][]byte{}}
			if q.Region == "auto" {
				q.Region = ""
			} // Require R2 detection before signing.
			raw := syncPDF30()
			hash := syncSHA256(raw)
			id := hash + ".pdf"
			var uploaded, readback atomic.Int32
			client, p, _ := syncProxyClient30(t, tc.proxy, q.Provider, tc.host, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.TLS == nil || r.Host != tc.host || r.Header.Get("Proxy-Authorization") != "" {
					t.Error("bad origin headers or TLS")
				}
				if strings.HasSuffix(r.URL.Path, "/"+deltaAsset(id)) {
					if r.Method == "PUT" {
						uploaded.Add(1)
						if r.Header.Get("If-None-Match") != "*" || r.ContentLength != int64(len(raw)) || r.Header.Get("Content-Type") != "application/octet-stream" {
							t.Error("lost conditional or streaming headers")
						}
						if tc.provider == "s3" && r.Header.Get("X-Amz-Content-Sha256") != hash {
							t.Error("lost SigV4 payload hash")
						}
					}
					if r.Method == "GET" && uploaded.Load() > 0 {
						readback.Add(1)
					}
				}
				f.ServeHTTP(w, r)
			}))
			d := deltaServiceFor(t, client)
			d.store.mu.Lock()
			err := d.store.putAsset(id, raw)
			d.store.mu.Unlock()
			if err != nil {
				t.Fatal(err)
			}
			writeNote := func(serial int) {
				content := []any{
					map[string]any{"type": "paragraph", "content": []any{map[string]any{"type": "text", "text": fmt.Sprint(serial)}}},
					map[string]any{"type": "attachment", "attrs": map[string]any{"assetId": id, "size": len(raw), "mime": "application/pdf", "name": "synthetic.pdf", "open": false}},
				}
				note := deltaJSON(map[string]any{"id": "demo01", "doc": map[string]any{"type": "doc", "content": content}, "title": "PDF", "schemaVersion": 2, "revision": serial, "folder": "fixture"})
				patch := vaultPatch{Meta: deltaJSON(map[string]any{"vaultId": q.VaultID, "folders": []string{"fixture"}, "serial": serial}), Notes: []json.RawMessage{note}}
				if err := d.store.writeVault(patch); err != nil {
					t.Fatal(err)
				}
			}
			writeNote(1)
			first, err := deltaSend(d, q)
			if err != nil || first.Delta == nil || first.Delta.Assets != 1 || uploaded.Load() != 1 || readback.Load() < 1 || p.count.Load() == 0 {
				t.Fatal("failed PDF upload or missing integrity check", err)
			}
			if _, err := checkDeltaObject(context.Background(), client, q); err != nil {
				t.Fatal("delta-check:", err)
			}
			if _, err := deltaSend(d, q); err != nil {
				t.Fatal("repeat:", err)
			}
			// The timer gets the same unbound client template as manual sync.
			profiles := testSyncStore(t)
			profiles.dir = d.dir
			s := openSyncSchedule(d.dir, profiles, func() *vaultStore { return d.store }, &syncGate{}, client)
			now := time.Now()
			if err := s.configure(context.Background(), autoTestProfile(t, profiles, q), now); err != nil {
				t.Fatal(err)
			}
			before := f.manifest()
			writeNote(2)
			if err := s.tick(context.Background(), now.Add(6*time.Minute), false, ""); err != nil {
				t.Fatal(err)
			}
			if bytes.Equal(before, f.manifest()) || uploaded.Load() != 1 {
				t.Fatal("scheduled incremental sync failed or sent duplicate PDF")
			}
			f.mu.Lock()
			same := bytes.Equal(raw, f.objects[deltaAsset(id)])
			f.mu.Unlock()
			if !same {
				t.Fatal("PDF content changed in transit")
			}
			t.Logf("bytes=%d sha256=%s uploads=%d readbacks=%d tunnels=%d; repeated and scheduled publication verified", len(raw), hash, uploaded.Load(), readback.Load(), p.count.Load())
		})
	}
}

func TestInkSync30ProxyHostedGit(t *testing.T) {
	for _, tc := range []struct{ provider, host, prefix string }{
		{"github", "api.github.com", "/repos/synthetic/private"},
		{"gitee", "gitee.com", "/api/v5/repos/synthetic/private"},
	} {
		t.Run(tc.provider, func(t *testing.T) {
			head, tree := strings.Repeat("a", 40), strings.Repeat("b", 40)
			var checks, writes atomic.Int32
			client, p, cfg := syncProxyClient30(t, "http", tc.provider, tc.host, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				path, ok := strings.CutPrefix(r.URL.Path, tc.prefix)
				if !ok || r.TLS == nil || r.Host != tc.host || r.Header.Get("Proxy-Authorization") != "" {
					t.Error("bad private Git API origin")
					w.WriteHeader(400)
					return
				}
				if tc.provider == "github" {
					if r.Header.Get("Authorization") != "Bearer "+deltaPrivate || r.URL.RawQuery != "" && path != "/contents/"+hostedSnapshotFile {
						t.Error("GitHub token or query")
					}
				} else if r.URL.Query().Get("access_token") != deltaPrivate || r.Header.Get("Authorization") != "" {
					t.Error("Gitee token misplaced")
				}
				send := func(v any) { _ = json.NewEncoder(w).Encode(v) }
				switch r.Method + " " + path {
				case "GET ":
					checks.Add(1)
					send(map[string]any{"full_name": "synthetic/private", "private": true, "default_branch": "main"})
				case "GET /branches/main":
					send(map[string]any{"name": "main", "commit": map[string]any{"sha": head}})
				case "GET /contents/" + hostedSnapshotFile:
					w.WriteHeader(404)
				case "GET /git/commits/" + head:
					send(map[string]any{"sha": head, "tree": map[string]any{"sha": tree}})
				case "GET /git/trees/" + tree:
					send(map[string]any{"sha": tree, "tree": []any{}, "truncated": false})
				case "POST /git/blobs":
					var got struct{ Content, Encoding string }
					if e := json.NewDecoder(r.Body).Decode(&got); e != nil || got.Encoding != "base64" || got.Content != base64.StdEncoding.EncodeToString([]byte("synthetic blob")) {
						t.Error("wrong posted content")
					}
					writes.Add(1)
					send(map[string]string{"sha": hostedBlobID([]byte("synthetic blob"))})
				default:
					t.Error("unexpected hosted Git operation")
					w.WriteHeader(400)
				}
			}))
			q := inkSyncRequest{Action: "check", Provider: tc.provider, Endpoint: "synthetic/private", Token: deltaPrivate}
			out, err := runInkRemoteContext(context.Background(), client, q, nil)
			if err != nil || !out.Missing || out.Branch != "main" || checks.Load() != 1 || p.count.Load() == 0 {
				t.Fatal("legacy hosted check", err)
			}
			if tc.provider == "github" {
				h, e := openDeltaHub(context.Background(), client, q)
				if e != nil {
					t.Fatal("GitHub v2:", e)
				}
				b := []byte("synthetic blob")
				if created, e := h.put(deltaFile(syncSHA256(b)), b); e != nil || !created || writes.Load() != 1 {
					t.Fatal("GitHub v2 blob over proxy", e)
				}
			}
			// A failed proxy handshake must not leak the Gitee query token,
			// proxy credentials, an upstream reason phrase, or retry direct.
			before := checks.Load()
			p.deny.Store(true)
			cfg.Password = "rotated-fixture"
			if err := networkManager.Apply(cfg); err != nil {
				t.Fatal(err)
			}
			_, err = runInkRemoteContext(context.Background(), client, q, nil)
			if err == nil || deltaRetryable(err) || checks.Load() != before || p.rejected.Load() != 1 {
				t.Fatal("hosted failure not isolated", err)
			}
			assertSafeSync30(t, err.Error())
		})
	}
}

func assertSafeSync30(t *testing.T, s string) {
	t.Helper()
	for _, secret := range []string{deltaPrivate, syncTunnelUser, syncTunnelPassword, "rotated-fixture", "untrusted-proxy-reason", "access_token", "Authorization", "fixture.test", "synthetic/private"} {
		if strings.Contains(s, secret) {
			t.Fatal("private data in sync error or diagnostics")
		}
	}
}

func TestInkSync30ProxyHotReload(t *testing.T) {
	var calls atomic.Int32
	client, p, cfg := syncProxyClient30(t, "http", "webdav", "fixture.test", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Method != "GET" {
			t.Error("unexpected write")
		}
		if strings.HasSuffix(r.URL.Path, "/redirect") {
			w.Header().Set("Location", "https://fixture.test/should-not-be-called")
			w.WriteHeader(307)
			return
		}
		if strings.Contains(r.URL.Path, "should-not-be-called") {
			t.Error("followed redirect")
		}
		w.Header().Set("ETag", `"rev"`)
		_, _ = w.Write([]byte("verified"))
	}))
	q := deltaQ("webdav")
	m := newSyncMeter(false)
	d, err := openDeltaObject(m.context(context.Background()), client, q)
	if err != nil {
		t.Fatal(err)
	}
	read := func() error {
		b, _, missing, e := d.get("fixture", 100)
		if e == nil && (missing || string(b) != "verified") {
			t.Fatal("proxy returned wrong content")
		}
		return e
	}
	if e := read(); e != nil {
		t.Fatal(e)
	}
	p.deny.Store(true)
	cfg.Password = "rotated-fixture"
	if err = networkManager.Apply(cfg); err != nil {
		t.Fatal(err)
	}
	// Reuse this existing client. Its old keepalive connection MUST NOT
	// survive as an alternate route once policy changes.
	err = read()
	if err == nil || deltaFaultCode(err) != "proxy_auth" || deltaRetryable(err) || calls.Load() != 1 || p.rejected.Load() != 1 {
		t.Fatal("bad 407 isolation", err)
	}
	state := m.snapshot(true)
	if len(state.History) != 2 || state.History[1].Status != 407 || state.History[1].Code != "proxy_auth" || state.Retries != 0 {
		t.Fatal("unexpected proxy diagnostic")
	}
	assertSafeSync30(t, err.Error()+string(deltaJSON(state.History)))
	cfg.Password = syncTunnelPassword
	p.deny.Store(false)
	if e := networkManager.Apply(cfg); e != nil {
		t.Fatal(e)
	}
	if err := read(); err != nil || calls.Load() != 2 || p.count.Load() != 2 {
		t.Fatal("failed to recover on same client", err)
	}
	if _, _, _, e := d.get("redirect", 100); e == nil || calls.Load() != 3 {
		t.Fatal("credential-bearing redirect not blocked", e)
	}
}

func TestInkSync30ProxyCancellation(t *testing.T) {
	started := make(chan struct{})
	stopped := make(chan struct{})
	client, _, _ := syncProxyClient30(t, "http", "webdav", "fixture.test", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(started)
		select {
		case <-r.Context().Done():
			close(stopped)
		case <-time.After(5 * time.Second):
			t.Error("server did not receive cancellation")
		}
	}))
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	d, e := openDeltaObject(ctx, client, deltaQ("webdav"))
	if e != nil {
		t.Fatal(e)
	}
	done := make(chan error, 1)
	go func() { _, _, _, err := d.get("fixture", 100); done <- err }()
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("request did not reach fixture")
	}
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatal("lost cancellation", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("client did not stop")
	}
	select {
	case <-stopped:
	case <-time.After(3 * time.Second):
		t.Fatal("upstream request still running")
	}
}
