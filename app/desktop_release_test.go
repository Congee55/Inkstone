package main

// Isolated, inert PE headers only. The TLS fixture has a test-only dialer;
// production enforces the shared public-IP and pinned-destination policy.
import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"hash/crc32"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf16"

	feed "inkstone/shell/updatefeed"
)

func testReleaseZip(t *testing.T, version string, installed bool, extra string) ([]byte, feed.Asset) {
	t.Helper()
	// PE32+, RT_VERSION with no executable code.
	b := make([]byte, 1024)
	w := func(i int, v int) { binary.LittleEndian.PutUint16(b[i:], uint16(v)) }
	u := func(i int, v int) { binary.LittleEndian.PutUint32(b[i:], uint32(v)) }
	text := func(i int, s string) {
		for j, v := range utf16.Encode([]rune(s)) {
			w(i+2*j, int(v))
		}
	}
	w(0, 0x5a4d)
	u(60, 128)
	u(128, 0x4550)
	w(132, 0x8664)
	w(134, 1)
	w(148, 240)
	w(152, 0x20b)
	w(220, 2)
	u(260, 16)
	u(280, 4096)
	u(284, 512)
	u(404, 4096)
	u(408, 512)
	u(412, 512)
	for i, id := range []int{16, 1, 2052} {
		p := 512 + 24*i
		w(p+14, 1)
		u(p+16, id)
		d := 24 * (i + 1)
		if i < 2 {
			d |= 0x80000000
		}
		u(p+20, d)
	}
	u(584, 4096+600-512)
	u(588, 208)
	w(600, 208)
	w(602, 52)
	text(606, "VS_VERSION_INFO\x00")
	u(640, 0xfeef04bd)
	n, _ := feed.Number(version)
	for _, k := range []int{648, 656} {
		u(k, int(n>>16))
		u(k+4, int(n<<16))
	}
	label := "Inkstone.exe\x00"
	if installed {
		label = "砚记 · Windows 安装向导\x00"
	}
	text(692, label)
	_, program, _ := (feed.Release{Version: version}).Package(installed)
	files := map[string][]byte{program: b, "使用说明.txt": []byte("帮助")}
	if !installed {
		for _, name := range []string{"index.html", "SHA256SUMS.txt", "THIRD-PARTY-NOTICES.txt"} {
			files[name] = []byte("fixture")
		}
	}
	if extra != "" {
		files[extra] = []byte("extra")
	}
	var dst bytes.Buffer
	zw := zip.NewWriter(&dst)
	for name, data := range files {
		h := &zip.FileHeader{Name: name, Method: zip.Store, CRC32: crc32.ChecksumIEEE(data), CompressedSize64: uint64(len(data)), UncompressedSize64: uint64(len(data))}
		f, e := zw.CreateRaw(h)
		if e != nil {
			t.Fatal(e)
		}
		if _, e = f.Write(data); e != nil {
			t.Fatal(e)
		}
	}
	if e := zw.Close(); e != nil {
		t.Fatal(e)
	}
	return dst.Bytes(), feed.Asset{Bytes: int64(dst.Len()), SHA: feed.Digest(dst.Bytes()), ProgramSHA: feed.Digest(b)}
}

type testReleaseServer struct {
	mu              sync.Mutex
	src             feed.Source
	r               feed.Release
	key             ed25519.PrivateKey
	setup, portable []byte
	mode            string
	got             []string
	client          *http.Client
}

func fixtureRelease(t *testing.T) *testReleaseServer {
	t.Helper()
	pub, priv, e := ed25519.GenerateKey(rand.Reader)
	if e != nil {
		t.Fatal(e)
	}
	x := &testReleaseServer{src: feed.Source{URL: "https://example.com/stable/inkstone-stable.json", Key: base64.StdEncoding.EncodeToString(pub)}, key: priv}
	t.Cleanup(func() { clear(priv) })
	x.r = feed.Release{Version: "1.20.10", Product: feed.Product, URL: x.src.URL, Issued: time.Now().Unix(), Expires: time.Now().Add(24 * time.Hour).Unix()}
	x.setup, x.r.Setup = testReleaseZip(t, x.r.Version, true, "")
	x.portable, x.r.Portable = testReleaseZip(t, x.r.Version, false, "")
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		x.mu.Lock()
		x.got = append(x.got, r.URL.Path)
		mode := x.mode
		release := x.r
		setup := x.setup
		x.mu.Unlock()
		if r.Host != "example.com" || r.Method != "GET" || r.URL.RawQuery != "" || r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" || r.Header.Get("Accept-Encoding") != "identity" {
			t.Error("unexpected update request")
			w.WriteHeader(400)
			return
		}
		if mode == "redirect" {
			http.Redirect(w, r, "https://example.com/elsewhere", 302)
			return
		}
		if mode == "wait" {
			<-r.Context().Done()
			return
		}
		if mode == "unavailable" {
			w.WriteHeader(503)
			w.Write([]byte("not-user-facing"))
			return
		}
		var data []byte
		switch r.URL.Path {
		case "/stable/inkstone-stable.json":
			data = feed.Sign(release, x.key)
			if mode == "tamper" {
				data = bytes.Replace(data, []byte("1.20.10"), []byte("1.20.11"), 1)
			}
			if mode == "oversize" {
				data = make([]byte, feed.MaxManifest+1)
			}
		case "/stable/Inkstone-1.20.10-Windows-Setup-x64.zip":
			data = bytes.Clone(setup)
			if mode == "bad-sha" {
				data[0] ^= 1
			}
			if mode == "short" {
				w.Header().Set("Content-Length", strconv.Itoa(len(data)))
				data = data[:len(data)/2]
			}
			if mode == "size" {
				data = append(data, 1)
			}
		case "/stable/Inkstone-1.20.10-Windows-x64.zip":
			data = x.portable
		default:
			t.Error("unexpected path", r.URL.Path)
			w.WriteHeader(404)
			return
		}
		w.Write(data)
	}))
	t.Cleanup(server.Close)
	c := server.Client()
	tr := c.Transport.(*http.Transport).Clone()
	tr.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "tcp", server.Listener.Addr().String())
	}
	c.Transport = tr
	c.CheckRedirect = aiWebClient().CheckRedirect
	x.client = c
	return x
}
func (x *testReleaseServer) service(dir, edition string) *releaseService {
	codec := func(b, salt []byte) ([]byte, error) {
		if string(salt) != releaseConfigKey {
			return nil, errors.New("wrong scope")
		}
		return b, nil
	}
	return &releaseService{root: dir, edition: edition, current: "1.20.9", client: x.client, seal: codec, open: codec, trust: func(releaseFile) error { return errors.New("unsigned") }, mark: func(string) error { return nil }}
}
func (x *testReleaseServer) set(mode string) { x.mu.Lock(); defer x.mu.Unlock(); x.mode = mode }
func (x *testReleaseServer) requests() int   { x.mu.Lock(); defer x.mu.Unlock(); return len(x.got) }
func releaseWait(t *testing.T, s *releaseService) releaseStatus {
	t.Helper()
	deadline := time.Now().Add(6 * time.Second)
	for time.Now().Before(deadline) {
		st := s.snapshot()
		if st.State != "checking" && st.State != "downloading" && st.State != "verifying" {
			return st
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("release task stalled")
	return releaseStatus{}
}
func runRelease(t *testing.T, s *releaseService, download bool) releaseStatus {
	t.Helper()
	if e := s.start(download); e != nil {
		t.Fatal(e)
	}
	return releaseWait(t, s)
}

func TestSignedReleaseOptInAndDownloads(t *testing.T) {
	x := fixtureRelease(t)
	for _, edition := range []string{"installed", "portable"} {
		t.Run(edition, func(t *testing.T) {
			dir := t.TempDir()
			s := x.service(dir, edition)
			s.load()
			before := x.requests()
			if s.snapshot().Source != "" || !s.snapshot().GitHub || s.snapshot().Automatic || s.start(true) == nil || x.requests() != before {
				t.Fatal("the default anonymous channel must make no startup request and may not download")
			}
			if e := s.configure(x.src); e != nil {
				t.Fatal(e)
			}
			if s.start(true) == nil || x.requests() != before {
				t.Fatal("import must not trigger any request")
			}
			if st := runRelease(t, s, false); st.State != "available" || st.Version != "1.20.10" || st.Automatic || st.Checked == 0 {
				t.Fatalf("check %+v", st)
			}
			if e := s.automatic(true); e != nil {
				t.Fatal(e)
			}
			s = x.service(dir, edition)
			s.load()
			if st := releaseWait(t, s); !st.Automatic || st.State != "available" || x.requests() != before+2 {
				t.Fatalf("auto-check should only request manifest: %+v", st)
			}
			st := runRelease(t, s, true)
			if st.State != "ready" || st.CanInstall || st.Path == "" || st.Received != st.Bytes || x.requests() != before+4 {
				t.Fatalf("download %+v", st)
			}
			got, e := os.ReadFile(st.Path)
			if e != nil {
				t.Fatal(e)
			}
			want := x.setup
			if edition == "portable" {
				want = x.portable
			}
			if !bytes.Equal(got, want) {
				t.Fatal("wrong package")
			}
			entries, _ := os.ReadDir(filepath.Dir(st.Path))
			if len(entries) != 1 || !strings.HasSuffix(entries[0].Name(), ".zip") {
				t.Fatal("only verified ZIP may remain when no trust", entries)
			}
			if edition == "installed" && !strings.Contains(st.Error, "Windows") {
				t.Fatal("missing signature warning")
			}
			if e := s.automatic(false); e != nil {
				t.Fatal(e)
			}
			s = x.service(dir, edition)
			s.load()
			if s.snapshot().Automatic || x.requests() != before+4 {
				t.Fatal("disabled auto check")
			}
			if e := s.configure(feed.Source{}); e != nil {
				t.Fatal(e)
			}
			if _, e := os.Stat(st.Path); e != nil {
				t.Fatal("forget must leave downloads")
			}
		})
	}
}
func TestSignedReleaseSafety(t *testing.T) {
	x := fixtureRelease(t)
	dir := t.TempDir()
	s := x.service(dir, "installed")
	s.load()
	if e := s.configure(x.src); e != nil {
		t.Fatal(e)
	}
	for _, mode := range []string{"tamper", "redirect", "oversize", "unavailable"} {
		x.set(mode)
		n := x.requests()
		if st := runRelease(t, s, false); st.State != "idle" || st.Error == "" || strings.Contains(st.Error, "not-user-facing") || x.requests() != n+1 {
			t.Fatalf("%s: %+v", mode, st)
		}
	}
	for _, mode := range []string{"short", "size", "bad-sha"} {
		x.set(mode)
		if runRelease(t, s, false).State != "available" {
			t.Fatal(mode)
		}
		if st := runRelease(t, s, true); st.State != "idle" || st.Error == "" || st.CanInstall || st.Path != "" {
			t.Fatalf("%s: %+v", mode, st)
		}
		files, _ := os.ReadDir(filepath.Join(dir, "Updates"))
		if len(files) > 0 {
			t.Fatal("partial download left behind", files)
		}
	}
	x.set("wait")
	if e := s.start(false); e != nil {
		t.Fatal(e)
	}
	if s.start(false) == nil || s.configure(feed.Source{}) == nil || s.automatic(true) == nil {
		t.Fatal("parallel operation admitted")
	}
	s.stop()
	if st := releaseWait(t, s); !strings.Contains(st.Error, "取消") {
		t.Fatal(st)
	}
	x.set("ok")
	if runRelease(t, s, false).State != "available" {
		t.Fatal("resume")
	}
	x.mu.Lock()
	x.r.Setup.SHA = feed.Digest([]byte("substitution"))
	x.mu.Unlock()
	if st := runRelease(t, s, true); st.State != "idle" || !strings.Contains(st.Error, "变化") {
		t.Fatalf("replaced same version %+v", st)
	}
	x.mu.Lock()
	x.r.Version = "1.20.8"
	x.mu.Unlock()
	if st := runRelease(t, s, false); st.State != "idle" || !strings.Contains(st.Error, "回退") {
		t.Fatal(st)
	}
}
func TestSignedReleaseTrustAndHandoff(t *testing.T) {
	x := fixtureRelease(t)
	s := x.service(t.TempDir(), "installed")
	s.load()
	if e := s.configure(x.src); e != nil {
		t.Fatal(e)
	}
	s.trust = func(f releaseFile) error {
		b, e := os.ReadFile(f.Setup)
		if e != nil || feed.Digest(b) != f.SHA {
			return errors.New("mismatch")
		}
		return nil
	}
	if runRelease(t, s, false).State != "available" {
		t.Fatal("check")
	}
	if st := runRelease(t, s, true); st.State != "ready" || !st.CanInstall {
		t.Fatal(st)
	}
	f, e := s.readyFile()
	if e != nil {
		t.Fatal(e)
	}
	for _, tc := range []struct {
		id          uint32
		saved, want bool
	}{{1, false, false}, {2, true, false}, {1, true, true}} {
		h := releaseHandoff{request: f, sequence: 1}
		h.complete(tc.id, tc.saved)
		if (h.approved.Setup != "") != tc.want || h.request.Setup != "" || h.sequence != 0 {
			t.Fatal("bad handoff state")
		}
		if !tc.want {
			h.complete(1, true)
			if h.approved.Setup != "" {
				t.Fatal("stale save authorized")
			}
		}
	}
	s.ready.Expires = time.Now().Unix() - 1
	if _, e = s.readyFile(); e == nil {
		t.Fatal("expired launch")
	}
}
func TestSignedReleaseSourceAndArchive(t *testing.T) {
	x := fixtureRelease(t)
	raw, _ := json.Marshal(x.src)
	if src, e := feed.ParseSource(raw); e != nil || src != x.src {
		t.Fatal(e)
	}
	for _, url := range []string{"http://example.com/inkstone-stable.json", "https://127.0.0.1/inkstone-stable.json", "https://example.com:8888/inkstone-stable.json", "https://a.local/inkstone-stable.json", "https://example.com/../inkstone-stable.json", "https://example.com/feed.json", "https://example.com/inkstone-stable.json?secret=1", "https://a@a.com/inkstone-stable.json"} {
		s := x.src
		s.URL = url
		if publicChannel(s) {
			t.Fatal("admitted", url)
		}
	}
	now := time.Now()
	for _, kind := range []string{"wrong-key", "wrong-product", "wrong-channel", "expired", "future", "improper-version"} {
		r := x.r
		s := x.src
		switch kind {
		case "wrong-key":
			other, _, _ := ed25519.GenerateKey(rand.Reader)
			s.Key = base64.StdEncoding.EncodeToString(other)
		case "wrong-product":
			r.Product = "other"
		case "wrong-channel":
			r.URL = "https://example.com/other/inkstone-stable.json"
		case "expired":
			r.Expires = now.Unix()
		case "future":
			r.Issued = now.Add(time.Hour).Unix()
		case "improper-version":
			r.Version = "01.20.10"
		}
		if _, e := feed.Verify(feed.Sign(r, x.key), s, now); e == nil {
			t.Fatal(kind)
		}
	}
	confused := bytes.Clone(x.setup)
	confused[30] ^= 1
	if _, e := feed.Program(bytes.NewReader(confused), int64(len(confused)), x.r.Version, true); e == nil {
		t.Fatal("mismatched local entry")
	}
	bad, _ := testReleaseZip(t, x.r.Version, true, "../unrelated.txt")
	if _, e := feed.Program(bytes.NewReader(bad), int64(len(bad)), x.r.Version, true); e == nil {
		t.Fatal("unexpected entry")
	}
	if _, e := feed.Program(bytes.NewReader(x.setup), int64(len(x.setup)), "1.20.11", true); e == nil {
		t.Fatal("unexpected version")
	}
	if _, e := feed.Program(bytes.NewReader(x.portable), int64(len(x.portable)), "1.20.11", false); e == nil {
		t.Fatal("embedded version ignored")
	}
}

func TestRelease216StartWaitAndRestartOnlyAfterSave(t *testing.T) {
	f := releaseFile{Setup: "trusted-fixture", Version: "1.20.10"}
	var calls []string
	start := func(releaseFile) (func() error, error) {
		calls = append(calls, "start")
		return func() error { calls = append(calls, "wait"); return nil }, nil
	}
	restart := func(v string) error { calls = append(calls, "restart "+v); return nil }
	h := releaseHandoff{request: f, sequence: 12}
	h.complete(12, false)
	if e := h.runApproved(start, restart); e != nil || len(calls) != 0 {
		t.Fatal("failed save starts a program", calls, e)
	}
	h = releaseHandoff{request: f, sequence: 13}
	h.complete(13, true)
	if e := h.runApproved(start, restart); e != nil || strings.Join(calls, ",") != "start,wait,restart 1.20.10" {
		t.Fatal(calls, e)
	}
	if e := h.runApproved(start, restart); e != nil || len(calls) != 3 {
		t.Fatal("upgrade authorization was reusable")
	}
	for _, wait := range []func() error{nil, func() error { return errors.New("incomplete fixture") }} {
		h = releaseHandoff{approved: f}
		if e := h.runApproved(func(releaseFile) (func() error, error) { return wait, nil }, restart); e == nil || len(calls) != 3 {
			t.Fatal("uncertain child result caused restart", e, calls)
		}
	}
}

func TestRelease216InertInstallerChild(t *testing.T) {
	code := os.Getenv("INKSTONE_TEST_INERT_CHILD_216")
	if code == "success" {
		os.Exit(0)
	}
	if code == "failure" {
		os.Exit(17)
	}
}
func TestRelease216RealChildHandoffFixture(t *testing.T) {
	for _, code := range []string{"success", "failure"} {
		t.Run(code, func(t *testing.T) {
			restarted := false
			h := releaseHandoff{request: releaseFile{Setup: "test only", Version: "1.20.10"}, sequence: 1}
			h.complete(1, true)
			e := h.runApproved(func(releaseFile) (func() error, error) {
				c := exec.Command(os.Args[0], "-test.run=^TestRelease216InertInstallerChild$")
				c.Env = append(os.Environ(), "INKSTONE_TEST_INERT_CHILD_216="+code)
				if e := c.Start(); e != nil {
					return nil, e
				}
				return c.Wait, nil
			}, func(v string) error {
				restarted = true
				if v != "1.20.10" {
					t.Fatal(v)
				}
				return nil
			})
			if (e == nil) != restarted || restarted != (code == "success") {
				t.Fatal(code, restarted, e)
			}
		})
	}
}
