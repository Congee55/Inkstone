package main

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

const agentPin = "1.19.6"
const agentRollback = "1.19.5"

type agentRelease struct {
	zipHash, exeHash string
	zipSize, exeSize int64
}

// Verified against GitHub Release API asset digests; executable hashes are
// separately pinned after extracting the single opencode.exe in each release.
// Never accept a checksum supplied by the download or renderer.
var agentWindowsReleases = map[string]agentRelease{
	agentPin: {
		zipHash: "fa31c9ec0bac7611ab12699ef8e2fc4c173fb95ac977b09b189b255b8f559bcc",
		exeHash: "9a735720499bfaed8fc62db6f45123aebff929f33af885038068e8068da51cf5",
		zipSize: 81943749, exeSize: 213026184,
	},
	agentRollback: {
		zipHash: "09a6e693157f0887e504f2cf4357a8cbddc5ead5d0dffb9a269dcc47c48640f5",
		exeHash: "d7b473388cb62555970e400ce54cdfb6d6573608beea6f8fdf382cd1a698a3fa",
		zipSize: 81738227, exeSize: 211564424,
	},
}

func agentManagedPath() string {
	root, err := os.UserCacheDir()
	if err != nil || !filepath.IsAbs(root) {
		return ""
	}
	return filepath.Join(root, "InkstoneNote", "OpenCode", "opencode.exe")
}

var errAgentMissing = errors.New("未找到 OpenCode。可安装兼容版或选择本机程序，普通笔记与对话不受影响。")

// Quiet inspection must not search network shares, run a shell shim or follow
// a junction into another location. Check each ancestor from the drive down
// before touching the next one. The actual file is always hashed separately.
func agentLocalFile(path string) bool {
	if !filepath.IsAbs(path) || checkLocalVaultVolume(path) != nil {
		return false
	}
	var dirs []string
	for dir := filepath.Dir(path); filepath.Dir(dir) != dir; dir = filepath.Dir(dir) {
		dirs = append(dirs, dir)
	}
	for i := len(dirs) - 1; i >= 0; i-- {
		stat, err := os.Lstat(dirs[i])
		if err != nil || !stat.IsDir() || stat.Mode()&os.ModeSymlink != 0 || rejectVaultReparse(dirs[i]) != nil {
			return false
		}
	}
	return guardFile(path, false) == nil
}

func agentFind(path string) (string, error) {
	path = strings.TrimSpace(path)
	if path != "" {
		if !agentLocalFile(filepath.Clean(path)) {
			return "", errors.New("请填写本机 OpenCode 官方程序的完整路径")
		}
		return filepath.Clean(path), nil
	}
	candidates := []string{agentManagedPath()}
	name := "opencode"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	for _, dir := range filepath.SplitList(os.Getenv("PATH")) {
		if filepath.IsAbs(dir) {
			candidates = append(candidates, filepath.Join(dir, name))
		}
	}
	if home, err := os.UserHomeDir(); err == nil {
		candidates = append(candidates, filepath.Join(home, ".opencode", "bin", "opencode.exe"), filepath.Join(home, "scoop", "apps", "opencode", agentPin, "opencode.exe"))
	}
	if appData := os.Getenv("APPDATA"); appData != "" {
		candidates = append(candidates, filepath.Join(appData, "npm", "node_modules", "opencode-ai", "node_modules", "opencode-windows-x64", "bin", "opencode.exe"))
	}
	for _, p := range candidates {
		if agentLocalFile(p) {
			return p, nil
		}
	}
	return "", errAgentMissing
}
func agentDigest(source io.Reader, copyTo io.Writer, limit int64) (string, int64, error) {
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(h, copyTo), io.LimitReader(source, limit+1))
	if err != nil || n > limit {
		return "", 0, errors.New("文件无法读取或超过允许大小")
	}
	return hex.EncodeToString(h.Sum(nil)), n, nil
}

// Hash the exact bytes which will run; do not execute even --version on an
// untrusted path. The private copy also protects against source replacement.
func agentVerify(path, privateCopy string) (string, error) {
	if guardFile(path, false) != nil {
		return "", errors.New("OpenCode 不是可读取的本机普通文件")
	}
	f, err := os.Open(path)
	if err != nil {
		return "", errors.New("无法读取 OpenCode 程序")
	}
	defer f.Close()
	out := io.Discard
	if privateCopy != "" {
		dst, e := os.OpenFile(privateCopy, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0700)
		if e != nil {
			return "", errors.New("无法建立本次任务的独立运行目录")
		}
		out = dst
		defer dst.Close()
	}
	digest, size, err := agentDigest(f, out, 240<<20)
	if err != nil {
		return "", err
	}
	if runtime.GOARCH == "amd64" {
		if runtime.GOOS == "windows" {
			for version, rel := range agentWindowsReleases {
				if digest == rel.exeHash && size == rel.exeSize {
					return version, nil
				}
			}
		}
		// The test build may only launch the official Linux x64 release.
		if runtime.GOOS == "linux" && digest == "aab0a58cd7fc5a1f17495b76c08e79989d331653d8b63156aca2f6e9e36d1173" {
			return agentPin, nil
		}
	}
	return "", errors.New("OpenCode 版本或 SHA-256 不受信任，未运行。请选择官方 x64 1.19.6 / 1.19.5，或在设置中安装兼容版。")
}

func agentUnpack(raw []byte, rel agentRelease, out io.Writer) error {
	if int64(len(raw)) != rel.zipSize || fmt.Sprintf("%x", sha256.Sum256(raw)) != rel.zipHash {
		return errors.New("下载包 SHA-256 校验失败，原程序未变更")
	}
	z, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil || len(z.File) != 1 || z.File[0].Name != "opencode.exe" || !z.File[0].Mode().IsRegular() || z.File[0].UncompressedSize64 != uint64(rel.exeSize) {
		return errors.New("下载包结构不符合受信版本")
	}
	src, err := z.File[0].Open()
	if err != nil {
		return errors.New("无法读取官方发布包")
	}
	defer src.Close()
	digest, size, err := agentDigest(src, out, rel.exeSize)
	if err != nil || size != rel.exeSize || digest != rel.exeHash {
		return errors.New("程序 SHA-256 校验失败，原程序未变更")
	}
	return nil
}
func agentReleaseRedirect(r *http.Request, via []*http.Request) error {
	host := strings.ToLower(r.URL.Hostname())
	if len(via) > 4 || r.Method != http.MethodGet || r.URL.Scheme != "https" || r.URL.Opaque != "" || r.URL.User != nil || r.URL.Host != r.URL.Hostname() || (host != "github.com" && host != "release-assets.githubusercontent.com" && host != "objects.githubusercontent.com") {
		return errors.New("拒绝非官方发布源")
	}
	// Some signed asset URLs include temporary query credentials. Do not
	// forward the previous URL or any application headers across origins.
	r.Header.Del("Referer")
	r.Header.Del("Authorization")
	r.Header.Del("Proxy-Authorization")
	r.Header.Del("Cookie")
	return nil
}

// Only the fixed GitHub URL below and its HTTPS allowlisted asset hosts are
// accepted. This is the agent module, not the user's Git sync policy. The
// caller still checks the pinned ZIP and executable sizes and SHA-256 hashes.
func agentDownloadClient(n *NetworkManager) *http.Client {
	return n.Client("agent", &http.Client{
		CheckRedirect: agentReleaseRedirect,
		Transport: &http.Transport{
			TLSClientConfig:        &tls.Config{MinVersion: tls.VersionTLS12},
			TLSHandshakeTimeout:    15 * time.Second,
			ResponseHeaderTimeout:  30 * time.Second,
			MaxResponseHeaderBytes: 64 << 10,
			DisableCompression:     true,
			DisableKeepAlives:      true,
		},
	})
}

// Only a user-invoked, native settings action can call this, never MCP.
// A single managed destination is used. No PATH/shell/global install.
// byteCounter reports bytes actually read (not the network's estimated progress).
type agentDownloadCounter struct {
	source   io.Reader
	received int64
	notify   func(int64)
}

func (r *agentDownloadCounter) Read(p []byte) (int, error) {
	n, err := r.source.Read(p)
	r.received += int64(n)
	if n > 0 && r.notify != nil {
		r.notify(r.received)
	}
	return n, err
}

func (j *agentJob) install() (string, error) {
	if runtime.GOOS != "windows" || runtime.GOARCH != "amd64" {
		return "", errors.New("自动安装仅适用于 Windows x64 桌面版")
	}
	version := agentPin
	if j.in.Action == "rollback" {
		version = agentRollback
	}
	rel := agentWindowsReleases[version]
	path := agentManagedPath()
	if path == "" {
		return "", errors.New("没有可用的本机安装目录")
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0700); err != nil || guardDir(dir) != nil || guardFile(path, true) != nil {
		return "", errors.New("无法安全访问本机 OpenCode 目录")
	}
	if v, e := agentVerify(path, ""); e == nil && v == version {
		j.mu.Lock()
		j.out.Version = v
		j.out.Path = path
		j.mu.Unlock()
		return "已安装并校验兼容版本 " + v, nil
	}
	j.mu.Lock()
	j.out.TotalBytes = rel.zipSize
	j.mu.Unlock()
	j.progress("从 OpenCode 官方发布页下载 " + version)
	ctx, cancel := context.WithTimeout(j.ctx, 5*time.Minute)
	defer cancel()
	src := "https://github.com/anomalyco/opencode/releases/download/v" + version + "/opencode-windows-x64.zip"
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, src, nil)
	client := agentDownloadClient(networkManager)
	defer client.CloseIdleConnections()
	resp, err := client.Do(req)
	if err != nil {
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return "", errors.New("官方下载超时。可在「程序位置与离线安装」中复制官方 ZIP 地址，下载、解压后选择程序。")
		}
		return "", errors.New(publicNetworkError(err, "未能连接 OpenCode 官方发布页。请检查智能体代理，或在「程序位置与离线安装」中复制官方地址后离线安装。"))
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", fmt.Errorf("官方发布页返回 HTTP %d。可在「程序位置与离线安装」中复制下载地址后重试", resp.StatusCode)
	}
	if resp.ContentLength >= 0 && resp.ContentLength != rel.zipSize {
		return "", errors.New("下载包长度与兼容发布版本不匹配，原程序未变更")
	}
	counter := &agentDownloadCounter{source: io.LimitReader(resp.Body, rel.zipSize+1), notify: func(n int64) {
		j.mu.Lock()
		j.out.ReceivedBytes = min(n, rel.zipSize)
		j.mu.Unlock()
	}}
	raw, err := io.ReadAll(counter)
	if err != nil {
		return "", errors.New("下载中断，原程序未变更")
	}
	j.progress("校验发布包和程序的 SHA-256")
	tmp, err := os.CreateTemp(dir, ".download-*.tmp")
	if err != nil {
		return "", errors.New("无法创建安装临时文件")
	}
	defer os.Remove(tmp.Name())
	err = agentUnpack(raw, rel, tmp)
	if err == nil && tmp.Sync() != nil {
		err = errors.New("无法写入新版本")
	}
	closeErr := tmp.Close()
	if err != nil {
		return "", err
	}
	if closeErr != nil || ctx.Err() != nil || guardFile(path, true) != nil || os.Rename(tmp.Name(), path) != nil {
		return "", errors.New("安装未完成，请检查目录权限或稍后重试")
	}
	j.mu.Lock()
	j.out.Version = version
	j.out.Path = path
	j.mu.Unlock()
	return "已安装并校验 OpenCode " + version + "，未修改系统 PATH 或已有全局安装", nil
}
