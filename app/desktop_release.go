package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	feed "inkstone/shell/updatefeed"
)

// Nothing in the notebook, imported settings, model tool list or page can set
// an update URL, a public key, a program path or executable arguments.
type releasePrefs struct {
	Source    feed.Source
	Automatic bool
	Highest   feed.Release
	Checked   int64
	GitHub    bool
	Preview   bool
	// Written only inside the per-user DPAPI envelope, never in releaseStatus.
	GitHubToken string `json:",omitempty"`
}
type releaseStatus struct {
	State            string `json:"state"`
	Automatic        bool   `json:"automatic"`
	Source           string `json:"source,omitempty"`
	Fingerprint      string `json:"fingerprint,omitempty"`
	Version          string `json:"version,omitempty"`
	Path             string `json:"path,omitempty"`
	Bytes            int64  `json:"bytes,omitempty"`
	Received         int64  `json:"received,omitempty"`
	BytesRate        int64  `json:"bytesRate,omitempty"`
	ReleaseTag       string `json:"releaseTag,omitempty"`
	ReleasePage      string `json:"releasePage,omitempty"`
	Repository       string `json:"repository,omitempty"`
	CanRetryDownload bool   `json:"canRetryDownload,omitempty"`
	CheckFailed      bool   `json:"checkFailed,omitempty"`
	Checked          int64  `json:"checked,omitempty"`
	Error            string `json:"error,omitempty"`
	CanInstall       bool   `json:"canInstall"`
	GitHub           bool   `json:"github,omitempty"`
	Preview          bool   `json:"preview,omitempty"`
	Prerelease       bool   `json:"prerelease,omitempty"`
	HasToken         bool   `json:"hasToken,omitempty"`
	Remembered       bool   `json:"remembered,omitempty"`
}
type releaseFile struct {
	ZIP, Setup, SHA, Version, Manifest string
	Expires                            int64
}
type releaseService struct {
	mu                     sync.Mutex
	prefs                  releasePrefs
	status                 releaseStatus
	current, edition, root string
	client                 *http.Client
	seal, open             aiKeyCodec
	mark                   func(string) error
	trust                  func(releaseFile) error
	cancel                 context.CancelFunc
	ready                  releaseFile
	sessionToken           string
	meterAt, lastByte      time.Time
	meterFrom              int64
	officialOnly           bool
}

const releaseConfigKey = "Inkstone/signed-updates/v1"

var errReleaseConfig = errors.New("无法验证本机更新源配置。请打开官方发布页手动查看。")
var errReleaseWrite = errors.New("无法保存更新文件，请检查本机权限、磁盘空间和下载区。")
var errReleaseBusy = errors.New("请先完成或取消当前更新任务。")

// A distributor may pin its reviewed public key at build time. The
// official test build deliberately has no key and cannot download/install.
const officialPublisherKey = ""

func (s *releaseService) file() string {
	if s.officialOnly {
		return filepath.Join(s.root, "update-official.bin")
	}
	return filepath.Join(s.root, "update-channel.bin")
}

func officialReleasePrefs(old releasePrefs) releasePrefs {
	out := releasePrefs{GitHub: true}
	if old.GitHub {
		out.Automatic, out.GitHubToken = old.Automatic, old.GitHubToken
	}
	if officialPublisherKey != "" {
		pinned := feed.Source{URL: feed.GitHubURL, Key: officialPublisherKey}
		if publicChannel(pinned) {
			out.Source = pinned
			if old.Source == pinned {
				out.Highest = old.Highest
			}
		}
	}
	return out
}

func publicChannel(source feed.Source) bool {
	u, err := aiWebURL(source.URL)
	return err == nil && u.String() == source.URL && source.Valid()
}
func (s *releaseService) read() (releasePrefs, error) {
	raw, e := readChecked(s.file(), 64<<10)
	if os.IsNotExist(e) {
		if !s.officialOnly {
			return releasePrefs{GitHub: true}, nil
		}
		legacy := releaseService{root: s.root, open: s.open}
		if _, err := os.Lstat(legacy.file()); os.IsNotExist(err) {
			// New profiles check for version information only. A saved legacy
			// or current preference is still authoritative, including opt-out.
			return officialReleasePrefs(releasePrefs{GitHub: true, Automatic: true}), nil
		}
		old, err := legacy.read()
		if err != nil {
			return releasePrefs{}, err
		}
		// Old channel file remains byte-for-byte unchanged. In particular an
		// opt-in for an unrelated source never opts into contacting GitHub.
		return officialReleasePrefs(old), nil
	}
	if e != nil || len(raw) == 0 {
		return releasePrefs{}, errReleaseConfig
	}
	cleartext, e := s.open(raw, []byte(releaseConfigKey))
	defer clear(cleartext)
	var p releasePrefs
	if e != nil || json.Unmarshal(cleartext, &p) != nil || !validReleasePrefs(p) {
		return releasePrefs{}, errReleaseConfig
	}
	if s.officialOnly {
		official := officialReleasePrefs(p)
		official.Checked = p.Checked
		if official != p {
			return releasePrefs{}, errReleaseConfig
		}
	}
	return p, nil
}
func (s *releaseService) persist(p releasePrefs) error {
	raw, e := json.Marshal(p)
	defer clear(raw)
	if e != nil || !validReleasePrefs(p) {
		return errReleaseConfig
	}
	sealed, e := s.seal(raw, []byte(releaseConfigKey))
	if e != nil || len(sealed) == 0 || saveAtomic(s.file(), sealed) != nil {
		return errReleaseWrite
	}
	got, e := s.read()
	if e != nil || got != p {
		return errReleaseConfig
	}
	s.prefs = p
	return nil
}
func (s *releaseService) load() {
	s.status.State = "idle"
	p, e := s.read()
	if e != nil {
		s.status.Error = e.Error()
		if s.officialOnly {
			s.prefs = officialReleasePrefs(releasePrefs{})
		}
		return
	}
	s.prefs = p
	if p.Automatic {
		_ = s.start(false)
	}
}
func (s *releaseService) snapshot() releaseStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	r := s.status
	r.ReleasePage = releasePage(r.ReleaseTag)
	r.Repository = feed.GitHubRepository
	if time.Since(s.lastByte) > 2*time.Second || r.State != "downloading" {
		r.BytesRate = 0
	}
	r.Source = s.prefs.Source.URL
	r.Automatic = s.prefs.Automatic
	r.GitHub, r.Preview = s.prefs.GitHub, s.prefs.Preview
	r.Remembered = s.prefs.GitHubToken != ""
	r.HasToken = r.Remembered || s.sessionToken != ""
	r.Checked = s.prefs.Checked
	if r.Source != "" {
		r.Fingerprint = s.prefs.Source.Fingerprint()
	}
	return r
}
func (s *releaseService) configure(src feed.Source) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cancel != nil {
		return errReleaseBusy
	}
	if src == (feed.Source{}) {
		p := s.file()
		if guardFile(p, true) != nil {
			return errReleaseWrite
		}
		if e := os.Remove(p); e != nil && !os.IsNotExist(e) {
			return errReleaseWrite
		}
		if _, e := os.Lstat(p); !os.IsNotExist(e) {
			return errReleaseWrite
		}
		s.prefs = releasePrefs{GitHub: true}
	} else {
		next := releasePrefs{Source: src, GitHub: src.URL == feed.GitHubURL}
		if next.GitHub && s.prefs.GitHub {
			next.Preview, next.GitHubToken = s.prefs.Preview, s.prefs.GitHubToken
		}
		if src == s.prefs.Source {
			next = s.prefs
		}
		if e := s.persist(next); e != nil {
			return e
		}
	}
	if !s.prefs.GitHub {
		s.sessionToken = ""
	}
	s.status = releaseStatus{State: "idle"}
	s.ready = releaseFile{}
	return nil
}
func (s *releaseService) automatic(enabled bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cancel != nil {
		return errReleaseBusy
	}
	if enabled && s.sessionToken != "" {
		return errors.New("仅本次使用的令牌不会跨重启保存。要自动检查私有发布，请先在本机记住令牌。")
	}
	next := s.prefs
	next.Automatic = enabled
	return s.persist(next)
}

// Switching channels never clears a trusted source or silently changes
// credentials. Clear stale offers so an old preview cannot be downloaded.
func (s *releaseService) setPreview(enabled bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cancel != nil {
		return errReleaseBusy
	}
	if !s.prefs.GitHub {
		return errors.New("独立签名源使用它自己的发布策略。")
	}
	p := s.prefs
	if p.Preview == enabled {
		return nil
	}
	p.Preview, p.Checked = enabled, 0
	if err := s.persist(p); err != nil {
		return err
	}
	s.ready = releaseFile{}
	s.status = releaseStatus{State: "idle"}
	return nil
}
func (s *releaseService) stop() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cancel != nil {
		s.cancel()
	}
}
func (s *releaseService) start(download bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cancel != nil {
		return errReleaseBusy
	}
	if s.edition != "installed" && s.edition != "portable" {
		return errors.New("无法确认安装类型，请使用离线核对。")
	}
	if !validReleasePrefs(s.prefs) || download && !publicChannel(s.prefs.Source) {
		return errReleaseConfig
	}
	state := "checking"
	wait := 20 * time.Second
	if download {
		if s.status.State != "available" && !s.status.CanRetryDownload || s.status.Version != s.prefs.Highest.Version || s.prefs.Highest.Expires <= time.Now().Unix() {
			return errors.New("更新信息已过期或尚未核实，请重新检查。")
		}
		state = "downloading"
		wait = 5 * time.Minute
	}
	ctx, cancel := context.WithTimeout(context.Background(), wait)
	s.cancel = cancel
	s.ready = releaseFile{}
	tag := s.status.ReleaseTag
	s.status = releaseStatus{State: state}
	s.meterAt, s.lastByte, s.meterFrom = time.Now(), time.Time{}, 0
	if download {
		s.status.ReleaseTag = tag
	}
	p := s.prefs
	token := p.GitHubToken
	if s.sessionToken != "" {
		token = s.sessionToken
	}
	if download {
		_, _, a := p.Highest.Package(s.edition == "installed")
		s.status.Version = p.Highest.Version
		s.status.Bytes = a.Bytes
	}
	go func() {
		var r feed.Release
		var file releaseFile
		var err error
		var gh githubRelease
		var manifest string
		onlyNotice := p.GitHub && p.Source.URL == ""
		if p.GitHub {
			gh, token, err = s.githubOrigin(ctx, token, p.Preview)
		}
		if err == nil && !onlyNotice {
			r, err = s.check(ctx, p, gh, token, &manifest)
		}
		if download {
			// Recheck the signed manifest. A newer release or a changed package
			// invalidates the original offer; never substitute it under one click.
			if err == nil && (r.Version != p.Highest.Version || r.Prerelease != p.Highest.Prerelease || r.Setup != p.Highest.Setup || r.Portable != p.Highest.Portable) {
				err = errors.New("已发布其他版本，请重新检查后再选择。")
			}
			if err == nil {
				file, err = s.download(ctx, r, gh, token)
				if err == nil {
					file.Manifest = manifest
				}
			}
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		defer cancel()
		s.cancel = nil
		if ctx.Err() != nil {
			if file.ZIP != "" {
				removeRelease(file)
			}
			err = ctx.Err()
		}
		if err == nil && !download {
			p.Highest = r
			p.Checked = time.Now().Unix()
			err = s.persist(p)
		}
		if err != nil {
			msg := err.Error()
			if errors.Is(err, context.Canceled) {
				msg = "已取消，未安装任何更新。"
			}
			if errors.Is(err, context.DeadlineExceeded) {
				msg = "连接或下载超时，请检查网络后重试。"
			}
			s.status = releaseStatus{State: "idle", Error: msg, CheckFailed: !download}
			if download {
				s.status.Version, s.status.ReleaseTag = p.Highest.Version, tag
				s.status.CanRetryDownload = p.Highest.Expires > time.Now().Unix()
			} else if gh.Tag != "" {
				s.status.ReleaseTag = gh.Tag
			} else if strings.HasPrefix(tag, "v") {
				s.status.ReleaseTag = tag
			}
			return
		}
		if onlyNotice {
			s.status = gh.notice(s.current)
			return
		}
		_, _, a := r.Package(s.edition == "installed")
		s.status = releaseStatus{State: "available", Version: r.Version, ReleaseTag: gh.Tag, Bytes: a.Bytes, Prerelease: r.Prerelease}
		if download {
			s.ready = file
			s.status.Path = file.ZIP
			s.status.State = "ready"
			s.status.Received = a.Bytes
			s.status.CanInstall = file.Setup != ""
			if s.edition == "installed" && !s.status.CanInstall {
				s.status.Error = "发布包校验通过，但 Windows 未能验证安装程序签名。已阻止应用内启动，请向发布者获取可信签名版本。"
			}
		} else if r.Version == s.current {
			s.status.State = "current"
		}
	}()
	return nil
}

func (s *releaseService) fetch(ctx context.Context, site string, limit int64, exact bool, dst io.Writer) error {
	req, e := http.NewRequestWithContext(ctx, http.MethodGet, site, nil)
	if e != nil {
		return errReleaseConfig
	}
	req.Header.Set("Accept-Encoding", "identity")
	req.Header.Set("Cache-Control", "no-cache")
	req.Header.Set("User-Agent", "Inkstone-Update/1")
	res, e := s.client.Do(req)
	if e != nil {
		return errors.New(publicNetworkError(e, "无法连接已确认的更新源，请检查网络、代理与 HTTPS 证书。"))
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("更新源返回 HTTP %d，未使用跳转、缓存或错误页。", res.StatusCode)
	}
	return copyUpdateBody(res, limit, exact, dst)
}
func copyUpdateBody(res *http.Response, limit int64, exact bool, dst io.Writer) error {
	if enc := res.Header.Get("Content-Encoding"); enc != "" && enc != "identity" {
		return errors.New("更新源返回了非原始文件，请联系发布者。")
	}
	if res.ContentLength > limit || exact && res.ContentLength >= 0 && res.ContentLength != limit {
		return errors.New("更新文件声明大小不符，已停止。")
	}
	n, e := io.Copy(dst, io.LimitReader(res.Body, limit+1))
	if e != nil || n > limit || exact && n != limit || res.ContentLength >= 0 && n != res.ContentLength {
		return errors.New("更新文件未完整接收或长度不符，请重试。")
	}
	return nil
}
func (s *releaseService) check(ctx context.Context, p releasePrefs, gh githubRelease, token string, manifest *string) (feed.Release, error) {
	var b bytes.Buffer
	var e error
	if p.GitHub {
		e = s.githubManifest(ctx, gh, token, &b)
	} else {
		e = s.fetch(ctx, p.Source.URL, feed.MaxManifest, false, &b)
	}
	if e != nil {
		return feed.Release{}, e
	}
	r, e := feed.Verify(b.Bytes(), p.Source, time.Now())
	if e != nil {
		return feed.Release{}, e
	}
	if p.GitHub && (gh.Tag != "v"+r.Version || gh.Prerelease != r.Prerelease || r.Prerelease && !p.Preview) {
		return feed.Release{}, errors.New("GitHub 标签或预发行标记与签名清单不一致，已停止。")
	}
	current, ok := feed.Number(s.current)
	previous, _ := feed.Number(p.Highest.Version)
	n, _ := feed.Number(r.Version)
	if !ok || n < current || n < previous || n == previous && p.Highest.Version != "" && (r.Setup != p.Highest.Setup || r.Portable != p.Highest.Portable || r.Issued < p.Highest.Issued) {
		return feed.Release{}, errors.New("更新源版本回退或同版本内容发生变化，已停止。")
	}
	if p.GitHub && n > current {
		name, _, a := r.Package(s.edition == "installed")
		if _, e := gh.packageAsset(name, a); e != nil {
			return feed.Release{}, e
		}
	}
	if manifest != nil {
		*manifest = b.String()
	}
	return r, nil
}

type updateMeter struct{ s *releaseService }

func (m updateMeter) Write(b []byte) (int, error) {
	m.s.mu.Lock()
	defer m.s.mu.Unlock()
	s := m.s
	s.status.Received += int64(len(b))
	now := time.Now()
	s.lastByte = now
	if gap := now.Sub(s.meterAt); gap >= 200*time.Millisecond {
		s.status.BytesRate = int64(float64(s.status.Received-s.meterFrom) / gap.Seconds())
		s.meterFrom, s.meterAt = s.status.Received, now
	}
	return len(b), nil
}

// Every request gets an exclusive random directory under the application
// profile, never a path from a feed, a note, a ZIP entry or the renderer.
func (s *releaseService) download(ctx context.Context, r feed.Release, gh githubRelease, token string) (releaseFile, error) {
	installed := s.edition == "installed"
	name, program, a := r.Package(installed)
	base := filepath.Join(s.root, "Updates")
	if ensureDesktopDirectory(base) != nil {
		return releaseFile{}, errReleaseWrite
	}
	dir, e := os.MkdirTemp(base, "release-")
	if e != nil || guardDir(dir) != nil {
		return releaseFile{}, errReleaseWrite
	}
	zipPath := filepath.Join(dir, name)
	entry := releaseFile{SHA: a.ProgramSHA, Version: r.Version, Expires: r.Expires}
	complete := false
	defer func() {
		if !complete {
			removeRelease(entry)
			if entry.ZIP == "" && guardDir(dir) == nil {
				os.Remove(dir)
			}
		}
	}()
	path := zipPath + ".part"
	f, e := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0600)
	if e != nil {
		return releaseFile{}, errReleaseWrite
	}
	defer func() {
		f.Close()
		if guardFile(path, false) == nil {
			os.Remove(path)
		}
	}()
	h := sha256.New()
	out := io.MultiWriter(f, h, updateMeter{s})
	if r.URL == feed.GitHubURL {
		e = s.githubPackage(ctx, gh, token, name, a, out)
	} else {
		e = s.fetch(ctx, strings.TrimSuffix(r.URL, feed.Filename)+name, a.Bytes, true, out)
	}
	if e != nil {
		return releaseFile{}, e
	}
	s.mu.Lock()
	s.status.State, s.status.BytesRate = "verifying", 0
	s.mu.Unlock()
	if e := ctx.Err(); e != nil {
		return releaseFile{}, e
	}
	if hex.EncodeToString(h.Sum(nil)) != a.SHA {
		return releaseFile{}, errors.New("发布包 SHA-256 不符，已丢弃此下载。")
	}
	if f.Sync() != nil {
		return releaseFile{}, errReleaseWrite
	}
	exe, e := feed.Program(f, a.Bytes, r.Version, installed)
	if e != nil {
		return releaseFile{}, e
	}
	if feed.Digest(exe) != a.ProgramSHA {
		return releaseFile{}, errors.New("更新程序 SHA-256 不符，已丢弃此下载。")
	}
	if e := ctx.Err(); e != nil {
		return releaseFile{}, e
	}
	if f.Close() != nil || s.mark(path) != nil || os.Link(path, zipPath) != nil {
		return releaseFile{}, errReleaseWrite
	}
	// Create the final ZIP without ever replacing an existing file. NTFS
	// preserves the Internet zone stream when the temporary name is removed.
	entry.ZIP = zipPath
	if installed {
		target := filepath.Join(dir, program)
		// The trusted digest is necessary but insufficient: only an OS-trusted
		// Authenticode installer may be handed to Windows after explicit consent.
		ex, e := os.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
		if e != nil {
			return releaseFile{}, errReleaseWrite
		}
		entry.Setup = target
		_, e = ex.Write(exe)
		if errors.Join(e, ex.Sync(), ex.Close()) != nil || s.mark(entry.Setup) != nil {
			return releaseFile{}, errReleaseWrite
		}
		if s.trust(entry) != nil {
			if guardFile(entry.Setup, false) != nil || os.Remove(entry.Setup) != nil {
				return releaseFile{}, errReleaseWrite
			}
			entry.Setup = ""
		}
	}
	if time.Now().Unix() >= r.Expires {
		return releaseFile{}, errors.New("下载期间更新清单已过期，请重新检查。")
	}
	complete = true
	return entry, nil
}
func removeRelease(file releaseFile) {
	for _, p := range []string{file.Setup, file.ZIP} {
		if p != "" && guardFile(p, false) == nil {
			os.Remove(p)
		}
	}
	if file.ZIP != "" && guardDir(filepath.Dir(file.ZIP)) == nil {
		os.Remove(filepath.Dir(file.ZIP))
	}
}
func (s *releaseService) readyFile() (releaseFile, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.status.State != "ready" || s.ready.ZIP == "" || s.ready.Expires <= time.Now().Unix() {
		return releaseFile{}, errors.New("请先重新检查并下载更新。")
	}
	return s.ready, nil
}

// Arm exactly one ordinary exit. A save failure, forced exit, timeout, or
// later unrelated quit cannot transfer this authorization.
type releaseHandoff struct {
	request  releaseFile
	approved releaseFile
	sequence uint32
}

func (h *releaseHandoff) complete(id uint32, saved bool) {
	if h.sequence == id && saved {
		h.approved = h.request
	}
	h.sequence = 0
	h.request = releaseFile{}
}

// The exit sequence can authorize one process. Never restart if the
// installer did not actually start or if its outcome could not be verified.
func (h *releaseHandoff) runApproved(start func(releaseFile) (func() error, error), restart func(string) error) error {
	f := h.approved
	h.approved = releaseFile{}
	if f.Setup == "" {
		return nil
	}
	wait, e := start(f)
	if e != nil {
		return e
	}
	if wait == nil {
		return errors.New("未确认安装程序已启动，未自动重开。")
	}
	if e = wait(); e != nil {
		return e
	}
	return restart(f.Version)
}
