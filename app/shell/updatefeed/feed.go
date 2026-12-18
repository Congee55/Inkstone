// Package updatefeed defines the small signed, versioned document shared
// between the off-device release tool and the native update client.
package updatefeed

import (
	"bytes"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	Product    = "inkstone/windows-amd64/stable/v1"
	Filename   = "inkstone-stable.json"
	SourceName = "Inkstone.inkchannel"
	// The signed, stable channel identity. The client resolves this exact
	// identity via the GitHub Releases API, never by following /latest links.
	// One build-time owner/repository for the application release channel.
	// Never accept a repository or arbitrary URL from notes or the renderer.
	GitHubRepository  = "Congee55/Inkstone"
	GitHubReleasesURL = "https://github.com/" + GitHubRepository + "/releases"
	GitHubURL         = GitHubReleasesURL + "/latest/download/" + Filename
	MaxSize           = 48 << 20
	MaxManifest       = 16 << 10
)

type Source struct {
	URL string `json:"url"`
	Key string `json:"ed25519"`
}
type Asset struct {
	Bytes      int64  `json:"bytes"`
	SHA        string `json:"sha256"`
	ProgramSHA string `json:"programSHA256"`
}
type Release struct {
	Product  string `json:"product"`
	URL      string `json:"url"`
	Version  string `json:"version"`
	Issued   int64  `json:"issued"`
	Expires  int64  `json:"expires"`
	Setup    Asset  `json:"setup"`
	Portable Asset  `json:"portable"`
	// Omitted on stable manifests to preserve canonical v1 signing bytes.
	Prerelease bool `json:"prerelease,omitempty"`
}
type envelope struct {
	Release   Release `json:"release"`
	Signature string  `json:"signature"`
}

var (
	hexHash   = regexp.MustCompile("^[a-f0-9]{64}$")
	urlPath   = regexp.MustCompile("^/([a-zA-Z0-9_-]+/)*inkstone-stable[.]json$")
	hostLabel = regexp.MustCompile("^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$")
)

func (s Source) Valid() bool {
	key, err := base64.StdEncoding.Strict().DecodeString(s.Key)
	if err != nil || len(key) != ed25519.PublicKeySize || base64.StdEncoding.EncodeToString(key) != s.Key || len(s.URL) > 512 {
		return false
	}
	u, err := url.Parse(s.URL)
	if err != nil || u.Scheme != "https" || len(u.Host) > 253 || !strings.Contains(u.Host, ".") || !urlPath.MatchString(u.Path) || s.URL != "https://"+u.Host+u.Path {
		return false
	}
	for _, label := range strings.Split(u.Host, ".") {
		if !hostLabel.MatchString(label) {
			return false
		}
	}
	return true
}
func (s Source) Fingerprint() string {
	key, _ := base64.StdEncoding.DecodeString(s.Key)
	return fmt.Sprintf("%x", sha256.Sum256(key))
}
func (r Release) Package(installed bool) (name, program string, a Asset) {
	if installed {
		return "Inkstone-" + r.Version + "-Windows-Setup-x64.zip", "Inkstone-" + r.Version + "-Setup-x64.exe", r.Setup
	}
	return "Inkstone-" + r.Version + "-Windows-x64.zip", "Inkstone.exe", r.Portable
}
func Number(s string) (uint64, bool) {
	var result uint64
	v := strings.Split(s, ".")
	if len(v) != 3 {
		return 0, false
	}
	for _, part := range v {
		n, e := strconv.ParseUint(part, 10, 16)
		if e != nil || strconv.FormatUint(n, 10) != part {
			return 0, false
		}
		result = result<<16 | n
	}
	return result, true
}
func validAsset(a Asset) bool {
	return a.Bytes >= 22 && a.Bytes <= MaxSize && hexHash.MatchString(a.SHA) && hexHash.MatchString(a.ProgramSHA)
}
func Digest(bytes []byte) string {
	sum := sha256.Sum256(bytes)
	return hex.EncodeToString(sum[:])
}
func canonical(v any) []byte { b, _ := json.Marshal(v); return b }
func signingInput(r Release) []byte {
	return append([]byte("Inkstone signed release\x00"), canonical(r)...)
}
func Sign(r Release, key ed25519.PrivateKey) []byte {
	return canonical(envelope{r, base64.StdEncoding.EncodeToString(ed25519.Sign(key, signingInput(r)))})
}
func ParseSource(raw []byte) (Source, error) {
	var s Source
	if len(raw) > 4096 || json.Unmarshal(raw, &s) != nil || !bytes.Equal(bytes.TrimSpace(raw), canonical(s)) || !s.Valid() {
		return Source{}, errors.New("更新源文件无效。请使用发布者提供的原始 .inkchannel 文件。")
	}
	return s, nil
}
func Verify(raw []byte, s Source, now time.Time) (Release, error) {
	var v envelope
	if !s.Valid() || len(raw) > MaxManifest || json.Unmarshal(raw, &v) != nil || !bytes.Equal(bytes.TrimSpace(raw), canonical(v)) {
		return Release{}, errors.New("更新清单格式不正确，已停止。")
	}
	sig, err := base64.StdEncoding.Strict().DecodeString(v.Signature)
	key, _ := base64.StdEncoding.DecodeString(s.Key)
	r := v.Release
	if err != nil || !ed25519.Verify(key, signingInput(r), sig) || r.Product != Product || r.URL != s.URL || r.Prerelease && r.URL != GitHubURL {
		return Release{}, errors.New("更新源或清单签名不匹配，未接受此版本。")
	}
	if _, ok := Number(r.Version); !ok || !validAsset(r.Setup) || !validAsset(r.Portable) {
		return Release{}, errors.New("版本号、发布包大小或校验信息无效。")
	}
	if r.Issued <= 0 || r.Issued > now.Unix()+300 || r.Expires <= now.Unix() || r.Expires <= r.Issued || r.Expires-r.Issued > 31*86400 {
		return Release{}, errors.New("更新清单不在有效期内，请检查本机时间或联系发布者更新清单。")
	}
	return r, nil
}
