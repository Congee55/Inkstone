package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	feed "inkstone/shell/updatefeed"
)

// Local loopback TLS only. Route the two hard-coded origins to a private
// server with the test server's certificate. Never use a real GitHub PAT.
type githubUpdateFixture struct {
	*testReleaseServer
	token    string
	muGH     sync.Mutex
	modeGH   string
	countCDN int
	countAPI int
}

func (f *githubUpdateFixture) modeForTest(name string) {
	f.muGH.Lock()
	defer f.muGH.Unlock()
	f.modeGH = name
}
func (f *githubUpdateFixture) counts() (int, int) {
	f.muGH.Lock()
	defer f.muGH.Unlock()
	return f.countAPI, f.countCDN
}
func githubUpdateTest(t *testing.T) *githubUpdateFixture {
	t.Helper()
	x := fixtureRelease(t)
	x.src.URL = feed.GitHubURL
	x.r.URL = feed.GitHubURL
	x.r.Prerelease = true
	f := &githubUpdateFixture{testReleaseServer: x, token: "github_" + "pat_" + strings.Repeat("fixture_", 5)}
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.muGH.Lock()
		mode := f.modeGH
		if r.Host == "api.github.com" {
			f.countAPI++
		} else {
			f.countCDN++
		}
		f.muGH.Unlock()
		if r.Method != "GET" || r.Header.Get("Cookie") != "" || r.Header.Get("Referer") != "" || r.Header.Get("Accept-Encoding") != "identity" || strings.Contains(r.URL.String(), f.token) {
			t.Error("unsafe request envelope")
			w.WriteHeader(400)
			return
		}
		signing := x.r
		if mode == "replay" {
			signing.Issued--
		}
		if mode == "promotion" {
			signing.Prerelease = false
		}
		manifest := feed.Sign(signing, x.key)
		if mode == "tamper" {
			manifest = bytes.Replace(manifest, []byte(x.r.Version), []byte("1.20.11"), 1)
		}
		data := [][]byte{nil, manifest, x.setup, x.portable}
		if r.Host == "release-assets.githubusercontent.com" {
			if r.Header.Get("Authorization") != "" || r.Header.Get("X-GitHub-Api-Version") != "" || r.Header.Get("Proxy-Authorization") != "" {
				t.Error("credential or API header forwarded to CDN")
			}
			if mode == "again" {
				http.Redirect(w, r, "https://evil.invalid/second", 302)
				return
			}
			if mode == "cdn-error" {
				w.WriteHeader(403)
				fmt.Fprint(w, "echo secret")
				return
			}
			if mode == "cdn-delete" {
				w.WriteHeader(404)
				return
			}
			i, _ := strconv.Atoi(strings.TrimPrefix(r.URL.Path, "/asset/"))
			if i < 1 || i > 3 {
				t.Error("bad asset path")
				w.WriteHeader(404)
				return
			}
			buf := bytes.Clone(data[i])
			if mode == "corrupt" && i > 1 {
				buf[0] ^= 1
			}
			if mode == "short" && i > 1 {
				buf = buf[:100]
			}
			if mode == "stream" && i > 1 {
				w.Header().Set("Content-Length", strconv.Itoa(len(buf)))
				mid := len(buf) / 3
				w.Write(buf[:mid])
				w.(http.Flusher).Flush()
				time.Sleep(280 * time.Millisecond)
				w.Write(buf[mid : mid*2])
				w.(http.Flusher).Flush()
				time.Sleep(310 * time.Millisecond)
				w.Write(buf[mid*2:])
				return
			}
			w.Write(buf)
			return
		}
		if mode == "public" && r.Header.Get("Authorization") != "" {
			t.Error("credential reached accessible public GitHub release")
		}
		if r.Host != "api.github.com" || mode != "public" && r.Header.Get("Authorization") != "Bearer "+f.token || r.Header.Get("X-GitHub-Api-Version") == "" {
			w.WriteHeader(404)
			fmt.Fprint(w, "private or missing")
			return
		}
		if mode == "denied" {
			w.WriteHeader(401)
			fmt.Fprint(w, f.token)
			return
		}
		if mode == "wait-list" {
			<-r.Context().Done()
			return
		}
		if r.URL.Path == "/repos/Congee55/Inkstone/releases" {
			if r.Header.Get("Accept") != "application/vnd.github+json" || r.URL.Query().Get("per_page") != "50" {
				t.Error("wrong metadata request")
			}
			if mode == "redirect-list" {
				http.Redirect(w, r, "https://release-assets.githubusercontent.com/asset/3", 302)
				return
			}
			if mode == "list-null" {
				fmt.Fprint(w, "null")
				return
			}
			stable := githubRelease{Tag: "v1.20.9", Published: "2026-12-16T13:00:00Z"}
			pre := githubRelease{Tag: "v" + x.r.Version, Prerelease: true, Published: stable.Published}
			for i, n := range []string{feed.Filename, "Inkstone-" + x.r.Version + "-Windows-Setup-x64.zip", "Inkstone-" + x.r.Version + "-Windows-x64.zip"} {
				v := data[i+1]
				a := githubReleaseAsset{ID: int64(i + 1), Name: n, Size: int64(len(v)), State: "uploaded", Digest: "sha256:" + feed.Digest(v)}
				if mode == "missing" && i == 0 || mode == "missingzip" && i == 1 {
					continue
				}
				if mode == "digest" && i == 0 {
					a.Digest = "sha256:" + strings.Repeat("0", 64)
				}
				if mode == "size" && i == 1 {
					a.Size++
				}
				if mode == "digestzip" && i == 1 {
					a.Digest = "sha256:" + strings.Repeat("0", 64)
				}
				if mode == "duplicate" && i == 0 {
					pre.Assets = append(pre.Assets, a)
				}
				pre.Assets = append(pre.Assets, a)
			}
			if mode == "tag" {
				pre.Tag = "v3.0.4"
			}
			if mode == "preview-bit" || mode == "promotion" {
				pre.Prerelease = false
			}
			data := []githubRelease{stable, pre, {Tag: "v12.0.0", Draft: true}, {Tag: "v1.19.1-rc.1", Published: stable.Published}, {Tag: "v01.2.0"}}
			if mode == "pagination" && r.URL.Query().Get("page") == "1" {
				data = make([]githubRelease, 50)
				for i := range data {
					data[i] = githubRelease{Tag: "v1.19." + strconv.Itoa(i), Published: stable.Published}
				}
			}
			if mode == "empty" {
				data = []githubRelease{}
			}
			if mode == "preview-only" {
				data = []githubRelease{pre}
			}
			if mode == "public" {
				data = []githubRelease{
					{Tag: "v1.20.11", Published: stable.Published},
					{Tag: "v1.21.0-rc.2", Published: stable.Published},
					{Tag: "v1.21.0-rc.10+amd64", Published: stable.Published},
					{Tag: "v1.22.0-rc.01", Published: stable.Published},
					{Tag: "v44.0.0", Draft: true},
				}
			}

			_ = json.NewEncoder(w).Encode(data)
			return
		}
		i, _ := strconv.Atoi(strings.TrimPrefix(r.URL.Path, "/repos/Congee55/Inkstone/releases/assets/"))
		if i < 1 || i > 3 || r.Header.Get("Accept") != "application/octet-stream" {
			t.Error("unexpected API path or Accept")
			w.WriteHeader(404)
			return
		}
		if mode == "direct" {
			w.Write(data[i])
			return
		}
		if mode == "evil" {
			http.Redirect(w, r, "https://release-assets.githubusercontent.com.invalid/asset/1?fake=secret", 302)
			return
		}
		http.Redirect(w, r, fmt.Sprintf("https://release-assets.githubusercontent.com/asset/%d?fake=secret", i), 302)
	}))
	t.Cleanup(server.Close)
	client := server.Client()
	tr := client.Transport.(*http.Transport).Clone()
	tr.TLSClientConfig.ServerName = "example.com"
	tr.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "tcp", server.Listener.Addr().String())
	}
	client.Transport = tr
	f.client = client
	return f
}
func TestGitHubReleasePrivateNotices(t *testing.T) {
	g := githubUpdateTest(t)
	dir := t.TempDir()
	s := g.service(dir, "installed")
	s.load()
	if err := s.configureGitHub(githubUpdateOptions{Token: "classic-looking-token"}); err == nil {
		t.Fatal("accepted classic or malformed token")
	}
	if err := s.configureGitHub(githubUpdateOptions{}); err != nil {
		t.Fatal(err)
	}
	if st := runRelease(t, s, false); !strings.Contains(st.Error, "404") || st.Checked != 0 {
		t.Fatal(st)
	}
	if err := s.configureGitHub(githubUpdateOptions{Token: g.token}); err != nil {
		t.Fatal(err)
	}
	if st := runRelease(t, s, false); st.State != "listed" || st.Version != "1.20.9" || st.Remembered || !st.HasToken || st.Automatic {
		t.Fatal(st)
	}
	if s.automatic(true) == nil {
		t.Fatal("automatic use of temporary token permitted")
	}
	if b, e := os.ReadFile(s.file()); e != nil || bytes.Contains(b, []byte(g.token)) {
		t.Fatal("session-only token written inside test envelope")
	}
	if err := s.configureGitHub(githubUpdateOptions{Remember: true, Preview: true}); err != nil {
		t.Fatal(err)
	}
	if err := s.automatic(true); err != nil {
		t.Fatal(err)
	}
	s = g.service(dir, "installed")
	g.modeForTest("pagination")
	s.load()
	st := releaseWait(t, s)
	if st.State != "notice" || !st.Prerelease || st.Version != "1.20.10" || !st.Automatic || !st.Remembered || !st.HasToken || st.Fingerprint != "" || st.CanInstall || st.Checked == 0 {
		t.Fatal(st)
	}
	if j, _ := json.Marshal(st); bytes.Contains(j, []byte(g.token)) {
		t.Fatal("token leaked via bridge")
	}
	if s.start(true) == nil {
		t.Fatal("unverified metadata authorized download")
	}
	if _, n := g.counts(); n != 0 {
		t.Fatal("binary request in unsigned mode")
	}
	if err := s.configureGitHub(githubUpdateOptions{Clear: true}); err != nil {
		t.Fatal(err)
	}
	if st = s.snapshot(); st.Automatic || st.HasToken || st.Checked != 0 || st.State != "idle" {
		t.Fatal(st)
	}
	if p, e := s.read(); e != nil || p.GitHubToken != "" {
		t.Fatal("forget did not persist")
	}
	if err := s.configureGitHub(githubUpdateOptions{Token: g.token}); err != nil {
		t.Fatal(err)
	}
	g.modeForTest("preview-only")
	if st := runRelease(t, s, false); st.State != "no-release" {
		t.Fatal(st)
	}
	g.modeForTest("wait-list")
	if e := s.start(false); e != nil {
		t.Fatal(e)
	}
	if s.configureGitHub(githubUpdateOptions{Clear: true}) == nil {
		t.Fatal("credential replacement while active")
	}
	s.stop()
	if st := releaseWait(t, s); !strings.Contains(st.Error, "取消") {
		t.Fatal(st)
	}
}
func TestGitHubReleaseVerifiedTransfers(t *testing.T) {
	g := githubUpdateTest(t)
	for _, edition := range []string{"installed", "portable"} {
		for _, mode := range []string{"direct", "cdn"} {
			t.Run(edition+"-"+mode, func(t *testing.T) {
				s := g.service(t.TempDir(), edition)
				g.modeForTest(mode)
				if e := s.configure(g.src); e != nil {
					t.Fatal(e)
				}
				if e := s.configureGitHub(githubUpdateOptions{Token: g.token, Preview: true}); e != nil {
					t.Fatal(e)
				}
				a, b := g.counts()
				if st := runRelease(t, s, false); st.State != "available" || st.Version != "1.20.10" || !st.Prerelease || !st.GitHub || st.Fingerprint == "" {
					t.Fatal(st)
				}
				st := runRelease(t, s, true)
				if st.State != "ready" || st.CanInstall || st.Received != st.Bytes || st.Path == "" {
					t.Fatal(st)
				}
				if edition == "installed" && !strings.Contains(st.Error, "Windows") {
					t.Fatal("Authenticode gate missing")
				}
				data, e := os.ReadFile(st.Path)
				if e != nil || int64(len(data)) != st.Bytes {
					t.Fatal("wrong package length")
				}
				want := g.setup
				if edition == "portable" {
					want = g.portable
				}
				if !bytes.Equal(data, want) {
					t.Fatal("incorrect package")
				}
				after, cdn := g.counts()
				if after-a != 7 || mode == "direct" && cdn != b || mode == "cdn" && cdn-b != 3 {
					t.Fatal("missing manifest recheck or unexpected redirects")
				}
			})
		}
	}
}
func TestGitHubReleaseFailsClosed(t *testing.T) {
	g := githubUpdateTest(t)
	s := g.service(t.TempDir(), "installed")
	if e := s.configureGitHub(githubUpdateOptions{Token: g.token, Preview: true, Remember: true}); e != nil {
		t.Fatal(e)
	}
	if e := s.configure(g.src); e != nil {
		t.Fatal(e)
	}
	if !s.snapshot().HasToken {
		t.Fatal("lost matching repository access")
	}
	for _, mode := range []string{"denied", "redirect-list", "list-null", "empty", "missing", "tamper", "tag", "preview-bit", "missingzip", "size", "digestzip", "duplicate", "digest", "evil", "again", "cdn-error"} {
		g.modeForTest(mode)
		st := runRelease(t, s, false)
		if st.State != "idle" || st.Error == "" || strings.Contains(st.Error, "secret") || strings.Contains(st.Error, g.token) || st.CanInstall || s.start(true) == nil {
			t.Fatalf("%s: %+v", mode, st)
		}
	}
	for _, mode := range []string{"corrupt", "short", "size", "digestzip", "promotion", "replay"} {
		g.modeForTest("ok")
		if st := runRelease(t, s, false); st.State != "available" {
			t.Fatal(st)
		}
		g.modeForTest(mode)
		if st := runRelease(t, s, true); st.State != "idle" || st.Error == "" || st.CanInstall || st.Path != "" {
			t.Fatalf("%s: %+v", mode, st)
		}
		entries, _ := os.ReadDir(filepath.Join(s.root, "Updates"))
		if len(entries) != 0 {
			t.Fatal("partial update left behind")
		}
	}
	// Persisted rollback protection survives a restart and mode changes.
	s = g.service(s.root, "installed")
	s.load()
	g.modeForTest("replay")
	if st := runRelease(t, s, false); !strings.Contains(st.Error, "回退") || st.CanInstall || st.State != "idle" {
		t.Fatal(st)
	}
	src := g.src
	src.URL = "https://example.com/stable/inkstone-stable.json"
	if e := s.configure(src); e != nil {
		t.Fatal(e)
	}
	if st := s.snapshot(); st.HasToken || st.GitHub || st.Preview {
		t.Fatal("credentials crossed origin")
	}
	if s.configureGitHub(githubUpdateOptions{Token: g.token}) == nil {
		t.Fatal("replaced independently confirmed origin")
	}
	if validReleasePrefs(releasePrefs{Source: src, GitHubToken: g.token}) {
		t.Fatal("mixed credentials")
	}
}
func TestGitHubReleaseCDNAllowlist(t *testing.T) {
	for _, u := range []string{"http://release-assets.githubusercontent.com/x", "https://objects.githubusercontent.com:443/x", "https://a@objects.githubusercontent.com/x", "https://api.github.com/x", "https://objects.githubusercontent.com.evil.test/a", "//objects.githubusercontent.com/a", "https://objects.githubusercontent.com/a#fragment"} {
		if githubReleaseCDN(u) {
			t.Fatal("bad redirect allowed", u)
		}
	}
	if !githubReleaseCDN("https://objects.githubusercontent.com/path?temp=1") {
		t.Fatal("valid asset rejected")
	}
	if st := (githubRelease{Tag: "v1.9.9"}).notice("1.10.0"); st.State != "ahead" {
		t.Fatal("not numeric")
	}
}

func TestGitHub216AnonymousFirstAndSemver(t *testing.T) {
	g := githubUpdateTest(t)
	s := g.service(t.TempDir(), "installed")
	s.load()
	g.modeForTest("public")
	if st := runRelease(t, s, false); st.State != "notice" || st.Version != "1.20.11" || st.Prerelease || st.ReleaseTag != "v1.20.11" || st.CanInstall {
		t.Fatal(st)
	}
	if releasePage("v1.20.11") != feed.GitHubReleasesURL+"/tag/v1.20.11" || releasePage("v1/../../evil") != feed.GitHubReleasesURL {
		t.Fatal("release URL escaped the fixed path")
	}
	if e := s.configureGitHub(githubUpdateOptions{Token: g.token, Remember: true, Preview: true}); e != nil {
		t.Fatal(e)
	}
	a, b := g.counts()
	if st := runRelease(t, s, false); st.State != "notice" || st.Version != "1.21.0-rc.10+amd64" || !st.Prerelease || !st.Remembered {
		t.Fatal(st)
	}
	n, m := g.counts()
	if n-a != 1 || m != b {
		t.Fatal("public check unexpectedly used the old token or downloaded")
	}
	if s.start(true) == nil {
		t.Fatal("GitHub digest/listing must not authorize a download")
	}
	if e := s.setPreview(false); e != nil {
		t.Fatal(e)
	}
	if st := runRelease(t, s, false); st.Version != "1.20.11" || st.Prerelease {
		t.Fatal("preference did not select the stable published version", st)
	}
	g.modeForTest("private")
	if e := s.configureGitHub(githubUpdateOptions{Clear: true}); e != nil {
		t.Fatal(e)
	}
	if st := runRelease(t, s, false); st.State != "idle" || !strings.Contains(st.Error, "404") || st.CanInstall {
		t.Fatal("private release mistaken for up-to-date", st)
	}
}

func TestGitHub216MeasuredProgressAndCancelRetry(t *testing.T) {
	g := githubUpdateTest(t)
	g.modeForTest("stream")
	s := g.service(t.TempDir(), "installed")
	s.load()
	if e := s.configure(g.src); e != nil {
		t.Fatal(e)
	}
	if e := s.configureGitHub(githubUpdateOptions{Token: g.token, Preview: true}); e != nil {
		t.Fatal(e)
	}
	if st := runRelease(t, s, false); st.State != "available" {
		t.Fatal(st)
	}
	if e := s.start(true); e != nil {
		t.Fatal(e)
	}
	deadline := time.Now().Add(4 * time.Second)
	got := false
	for time.Now().Before(deadline) {
		st := s.snapshot()
		if st.State == "downloading" && st.Received > 0 && st.Received < st.Bytes && st.BytesRate > 0 {
			got = true
			break
		}
		if st.State == "ready" || st.Error != "" {
			t.Fatal("stream did not show measured progress", st)
		}
		time.Sleep(10 * time.Millisecond)
	}
	if !got {
		t.Fatal("never observed an actual partial transfer with a rate")
	}
	s.stop()
	if st := releaseWait(t, s); !strings.Contains(st.Error, "取消") || !st.CanRetryDownload || st.CanInstall || st.ReleaseTag != "v"+g.r.Version {
		t.Fatal(st)
	}
	entries, e := os.ReadDir(filepath.Join(s.root, "Updates"))
	if e != nil || len(entries) != 0 {
		t.Fatal("cancel did not remove staging", len(entries), e)
	}
	g.modeForTest("direct")
	// Inert fixture: exercise the success branch without pretending that
	// running Linux can perform WinVerifyTrust. Other tests keep it failing.
	s.trust = func(file releaseFile) error {
		b, e := os.ReadFile(file.Setup)
		if e != nil || feed.Digest(b) != g.r.Setup.ProgramSHA {
			return errors.New("fixture program not authenticated")
		}
		return nil
	}
	if st := runRelease(t, s, true); st.State != "ready" || st.Received != st.Bytes || !st.CanInstall {
		t.Fatal(st)
	}
}

func TestGitHubReleaseForbiddenMessage(t *testing.T) {
	const want = "GitHub 拒绝访问（403），请稍后重试。"
	for _, api := range []bool{true, false} {
		if got := githubReleaseError(403, api).Error(); got != want {
			t.Fatalf("403 wording: %q", got)
		}
	}
}
