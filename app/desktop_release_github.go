package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	feed "inkstone/shell/updatefeed"
)

// This is an application update channel, not the user's Git synchronisation
// target. No downloaded metadata, note or UI action can set these hosts.
const githubReleaseAPI = "https://api.github.com/repos/" + feed.GitHubRepository + "/releases"

var errGitHubReleasePrivate = errors.New("GitHub 发布源返回 404：仓库可能仍是私有的，或发布不可见。未确认版本；可以打开发布页手动查看。")

var githubReleaseToken = regexp.MustCompile(`^github_pat_[a-zA-Z0-9_]{20,240}$`)

type githubUpdateOptions struct {
	Token    string `json:"token"`
	Remember bool   `json:"remember"`
	Clear    bool   `json:"clear"`
	Preview  bool   `json:"preview"`
}

type githubReleaseAsset struct {
	ID     int64  `json:"id"`
	Name   string `json:"name"`
	Size   int64  `json:"size"`
	State  string `json:"state"`
	Digest string `json:"digest"`
}
type githubRelease struct {
	Tag        string               `json:"tag_name"`
	Draft      bool                 `json:"draft"`
	Prerelease bool                 `json:"prerelease"`
	Published  string               `json:"published_at"`
	Assets     []githubReleaseAsset `json:"assets"`
}

func validReleasePrefs(p releasePrefs) bool {
	if !p.GitHub {
		return !p.Preview && p.GitHubToken == "" && p.Source.URL != feed.GitHubURL && publicChannel(p.Source)
	}
	if p.GitHubToken != "" && !githubReleaseToken.MatchString(p.GitHubToken) {
		return false
	}
	// No root key = notices ONLY. Do not smuggle a previous verified offer
	// into a reminder-only profile. Downloads require a separate source file.
	if p.Source == (feed.Source{}) {
		return p.Highest == (feed.Release{})
	}
	return p.Source.URL == feed.GitHubURL && publicChannel(p.Source)
}

// Caller confirms the fixed repository in a native dialog before applying.
// A private repository never borrows a token from notebook sync or the OS.
func (s *releaseService) configureGitHub(q githubUpdateOptions) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cancel != nil {
		return errReleaseBusy
	}
	p := s.prefs
	if !p.GitHub && p.Source.URL != "" {
		return errors.New("正在使用独立签名源。若要改用 GitHub，请先移除现有更新源。")
	}
	token := q.Token
	if q.Clear {
		if token != "" || q.Remember {
			return errReleaseConfig
		}
	} else if token == "" {
		token = s.sessionToken
		if token == "" {
			token = p.GitHubToken
		}
	}
	if token != "" && !githubReleaseToken.MatchString(token) {
		return errors.New("请使用仅授权 Congee55/Inkstone、Contents 只读的 GitHub 细粒度令牌（github_pat_…）。")
	}
	if q.Remember && token == "" {
		return errors.New("请先填写令牌，或取消「记住令牌」。")
	}
	if p.Preview != q.Preview || q.Clear {
		p.Checked = 0
	}
	p.GitHub = true
	p.Preview = q.Preview
	p.GitHubToken = ""
	if q.Remember {
		p.GitHubToken = token
		token = ""
	} else if token != "" || q.Clear {
		p.Automatic = false
	}
	if err := s.persist(p); err != nil {
		return err
	}
	s.sessionToken = token
	s.ready = releaseFile{}
	s.status = releaseStatus{State: "idle"}
	return nil
}

func (gh githubRelease) notice(current string) releaseStatus {
	if gh.Tag == "" {
		return releaseStatus{State: "no-release"}
	}
	version := strings.TrimPrefix(gh.Tag, "v")
	n, ok := parseReleaseSemver(version)
	c, valid := parseReleaseSemver(current)
	if !ok || !valid {
		return releaseStatus{State: "idle", Error: "无法比较 GitHub 与本机版本。", CheckFailed: true}
	}
	state := "listed"
	if order := n.compare(c); order > 0 {
		state = "notice"
	} else if order < 0 {
		state = "ahead"
	}
	return releaseStatus{State: state, Version: version, ReleaseTag: gh.Tag, Prerelease: gh.Prerelease || n.pre != ""}
}

func githubReleaseError(code int, api bool) error {
	if code == http.StatusForbidden {
		return errors.New("GitHub 拒绝访问（403），请稍后重试。")
	}
	if !api {
		return fmt.Errorf("GitHub 下载节点返回 HTTP %d，请重新检查版本后重试。", code)
	}
	switch code {
	case 401:
		return errors.New("GitHub 拒绝了令牌（401），请检查是否已过期或被撤销。")
	case 404:
		return errGitHubReleasePrivate
	case 429:
		return errors.New("GitHub 请求过于频繁（429），请稍后再试。")
	}
	return fmt.Errorf("GitHub 更新服务返回 HTTP %d，未接受错误页或跳转。", code)
}

// Allow one documented 302 for binary assets only. Generate a clean second
// GET; never forward a PAT, cookies, referer or proxy credentials to the CDN.
func githubReleaseCDN(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || len(raw) > 16384 || u.Scheme != "https" || u.Opaque != "" || u.User != nil || u.Fragment != "" || u.Path == "" {
		return false
	}
	return u.Host == "release-assets.githubusercontent.com" || u.Host == "objects.githubusercontent.com"
}

func (s *releaseService) githubRequest(ctx context.Context, token string, page int, assetID, limit int64, dst io.Writer) error {
	isAsset := assetID > 0
	if isAsset && page != 0 || !isAsset && (assetID != 0 || page < 1 || page > 5) || token != "" && !githubReleaseToken.MatchString(token) {
		return errReleaseConfig
	}
	address := githubReleaseAPI + fmt.Sprintf("?per_page=50&page=%d", page)
	accept := "application/vnd.github+json"
	if isAsset {
		address = githubReleaseAPI + fmt.Sprintf("/assets/%d", assetID)
		accept = "application/octet-stream"
	}
	c := *s.client
	c.Jar = nil
	c.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	api := true
	for {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
		if err != nil {
			return errReleaseConfig
		}
		req.Header.Set("Accept-Encoding", "identity")
		req.Header.Set("Cache-Control", "no-cache")
		req.Header.Set("Accept", accept)
		req.Header.Set("User-Agent", "Inkstone-Update/1")
		if api {
			req.Header.Set("X-GitHub-Api-Version", "2026-03-10")
			if token != "" {
				req.Header.Set("Authorization", "Bearer "+token)
			}
		}
		res, err := c.Do(req)
		if err != nil {
			return errors.New(publicNetworkError(err, "无法连接 GitHub 更新服务。请检查「网络与代理 → 软件更新」和 HTTPS 证书。"))
		}
		if api && isAsset && res.StatusCode == http.StatusFound {
			address = res.Header.Get("Location")
			res.Body.Close()
			if !githubReleaseCDN(address) {
				return errors.New("已阻止 GitHub 资产跳转到未知地址。")
			}
			api = false
			continue
		}
		defer res.Body.Close()
		if res.StatusCode != http.StatusOK {
			return githubReleaseError(res.StatusCode, api)
		}
		return copyUpdateBody(res, limit, isAsset, dst)
	}
}

// /latest excludes prereleases and GitHub may associate "latest" with a
// different version than the largest numeric version. Use bounded pagination
// and fail closed instead of claiming a complete check on a truncated list.
func (s *releaseService) githubLatest(ctx context.Context, token string, preview bool) (githubRelease, error) {
	var best githubRelease
	var highest releaseSemver
	for page := 1; page <= 5; page++ {
		var b bytes.Buffer
		if err := s.githubRequest(ctx, token, page, 0, 4<<20, &b); err != nil {
			if page > 1 && errors.Is(err, errGitHubReleasePrivate) {
				return githubRelease{}, errors.New("GitHub 后续页面无法核对。请重试或打开发布页。")
			}
			return githubRelease{}, err
		}
		var list []githubRelease
		if json.Unmarshal(b.Bytes(), &list) != nil || list == nil || len(list) > 50 {
			return githubRelease{}, errors.New("GitHub 版本列表格式不正确，未采用此响应。")
		}
		for _, r := range list {
			if r.Draft || !strings.HasPrefix(r.Tag, "v") || r.Prerelease && !preview {
				continue
			}
			n, ok := parseReleaseSemver(strings.TrimPrefix(r.Tag, "v"))
			if !ok || n.pre != "" && !preview {
				continue
			}
			r.Prerelease = r.Prerelease || n.pre != ""
			if _, err := time.Parse(time.RFC3339, r.Published); err != nil {
				return githubRelease{}, errors.New("GitHub 版本缺少有效发布时间。")
			}
			order := n.compare(highest)
			if best.Tag == "" || order > 0 {
				best, highest = r, n
			} else if order == 0 {
				return githubRelease{}, errors.New("GitHub 出现重复版本，请重新检查。")
			}
		}
		if len(list) < 50 {
			return best, nil
		}
	}
	return githubRelease{}, errors.New("GitHub 发布列表过长，未能完整核对，请查看发布页。")
}

func (gh githubRelease) asset(name string, limit int64) (githubReleaseAsset, error) {
	var found githubReleaseAsset
	for _, a := range gh.Assets {
		if a.Name != name {
			continue
		}
		if found.ID != 0 || a.ID <= 0 || a.Size <= 0 || a.Size > limit || a.State != "uploaded" {
			return githubReleaseAsset{}, errors.New("GitHub 发布附件重复、未上传完成或大小无效。")
		}
		found = a
	}
	if found.ID == 0 {
		if name == feed.Filename {
			return found, errors.New("该 GitHub 版本未提供签名清单，已阻止应用内下载。请联系发布者或查看发布页。")
		}
		return found, errors.New("GitHub 发布中缺少当前安装类型的 ZIP。")
	}
	return found, nil
}

func (s *releaseService) githubManifest(ctx context.Context, gh githubRelease, token string, b *bytes.Buffer) error {
	if gh.Tag == "" {
		return errors.New("当前通道尚无 GitHub 发布，可检查是否需要包含预发行版。")
	}
	a, err := gh.asset(feed.Filename, feed.MaxManifest)
	if err != nil {
		return err
	}
	if err := s.githubRequest(ctx, token, 0, a.ID, a.Size, b); err != nil {
		return err
	}
	if a.Digest != "" && a.Digest != "sha256:"+feed.Digest(b.Bytes()) {
		return errors.New("GitHub 清单摘要不匹配，已停止。")
	}
	return nil
}

// Check the asset before offering a download and again against the freshly
// fetched metadata. A verified manifest alone does not make a ZIP available.
func (gh githubRelease) packageAsset(name string, signed feed.Asset) (githubReleaseAsset, error) {
	a, err := gh.asset(name, feed.MaxSize)
	if err != nil {
		return githubReleaseAsset{}, err
	}
	if a.Size != signed.Bytes || a.Digest != "" && a.Digest != "sha256:"+signed.SHA {
		return githubReleaseAsset{}, errors.New("GitHub 发布包信息与签名清单不一致，未下载。")
	}
	return a, nil
}
func (s *releaseService) githubPackage(ctx context.Context, gh githubRelease, token, name string, signed feed.Asset, dst io.Writer) error {
	a, err := gh.packageAsset(name, signed)
	if err != nil {
		return err
	}
	return s.githubRequest(ctx, token, 0, a.ID, a.Size, dst)
}

// The public route never sends a PAT. A legacy private profile is used
// only after GitHub reports that the anonymous endpoint is not visible.
func (s *releaseService) githubOrigin(ctx context.Context, token string, preview bool) (githubRelease, string, error) {
	gh, err := s.githubLatest(ctx, "", preview)
	if !errors.Is(err, errGitHubReleasePrivate) || token == "" {
		return gh, "", err
	}
	gh, err = s.githubLatest(ctx, token, preview)
	return gh, token, err
}

func releasePage(tag string) string {
	if strings.HasPrefix(tag, "v") {
		if _, ok := parseReleaseSemver(tag[1:]); ok {
			return feed.GitHubReleasesURL + "/tag/" + url.PathEscape(tag)
		}
	}
	return feed.GitHubReleasesURL
}
