package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
)

// These preferences deliberately do not go through the notebook settings
// registry. The vault, imports, MCP and sync can neither set nor export them.
// Only the authenticated desktop document gets the narrow RPC below.
const proxyPrefsScope = "Inkstone/Network/current-user/v1"
const proxyPrefsMax = 256 << 10

type networkSettings struct {
	mu                 sync.Mutex
	root               string
	protect, unprotect aiKeyCodec
	manager            *NetworkManager
	revision           string
	blocked, closed    bool
	compare            *proxyComparison
	job                *proxyDiagnosticJob
}

// Never send this type to WebView2. The complete envelope (including username,
// bypass entries and credential binding) is protected by Windows DPAPI before
// it reaches even a temporary file. ProxyConfig.Password has json:"-".
type proxyEnvelope struct {
	Version int
	Config  ProxyConfig
	Secret  string
}
type proxySettingsRequest struct {
	Action         string      `json:"action"`
	Revision       string      `json:"revision"`
	Config         ProxyConfig `json:"config"`
	Password       string      `json:"password"`
	SecretAction   string      `json:"secretAction"`
	ReplaceDamaged bool        `json:"replaceDamaged"`
	Service        string      `json:"service"`
	AIEndpoint     string      `json:"aiEndpoint"`
	ID             string      `json:"id"`
	AllowDirect    bool        `json:"allowDirect"`
}
type proxySettingsReply struct {
	Config      *ProxyConfig       `json:"config,omitempty"`
	Revision    string             `json:"revision,omitempty"`
	HasPassword bool               `json:"hasPassword,omitempty"`
	Blocked     bool               `json:"blocked,omitempty"`
	Reload      bool               `json:"reload,omitempty"`
	ID          string             `json:"id,omitempty"`
	Target      string             `json:"target,omitempty"`
	Pending     bool               `json:"pending,omitempty"`
	Results     []proxyProbeResult `json:"results,omitempty"`
	Error       string             `json:"error,omitempty"`
}

const proxyBlockedText = "无法验证本机网络设置。已暂停外部连接，请检查 Windows 账户或重新配置。"
const proxyChangedText = "本机网络设置已变化，请点击「重试读取」。"
const proxyReadText = "无法安全读取本机网络设置，请检查文件权限后重试。"

func (s *networkSettings) file() string {
	return filepath.Join(s.root, "network-v1.bin")
}
func proxyFailure(message string) proxySettingsReply {
	return proxySettingsReply{Error: message, Reload: message == proxyChangedText || message == proxyReadText}
}

func (s *networkSettings) stored() ([]byte, string, error) {
	b, err := readChecked(s.file(), proxyPrefsMax)
	if os.IsNotExist(err) {
		return nil, "new", nil
	}
	if err != nil {
		return nil, "", errors.New(proxyReadText)
	}
	hash := sha256.Sum256(b)
	return b, hex.EncodeToString(hash[:]), nil
}

func (s *networkSettings) decode(b []byte) (ProxyConfig, error) {
	var p proxyEnvelope
	raw, err := s.unprotect(b, []byte(proxyPrefsScope))
	defer clear(raw)
	if err != nil || len(raw) > proxyPrefsMax || json.Unmarshal(raw, &p) != nil || p.Version != 1 {
		return ProxyConfig{}, errors.New(proxyBlockedText)
	}
	p.Config.Password = p.Secret
	return p.Config, nil
}

func (s *networkSettings) block(revision string) {
	s.manager.Block()
	s.blocked = true
	s.revision = revision
	s.compare = nil
	if s.job != nil {
		s.job.cancel()
	}
}

func (s *networkSettings) load() {
	b, rev, err := s.stored()
	if err == nil && rev == "new" {
		// Do not silently downgrade a live session to direct on file removal.
		if !s.blocked && (s.revision == "" || s.revision == "new") {
			if s.manager.Apply(NewNetworkManager().Snapshot()) == nil {
				s.revision = rev
				return
			}
		}
	} else if err == nil && len(b) > 0 {
		if cfg, e := s.decode(b); e == nil && s.manager.Apply(cfg) == nil {
			s.blocked = false
			s.revision = rev
			return
		}
	}
	s.block(rev)
}

func (s *networkSettings) state() proxySettingsReply {
	cfg := s.manager.Snapshot()
	if s.blocked {
		// Offer a clean form for an explicit reset, never a claim that a
		// damaged profile was successfully loaded or is using direct mode.
		cfg = NewNetworkManager().Snapshot()
	}
	has := cfg.Password != ""
	cfg.Password = ""
	reply := proxySettingsReply{Config: &cfg, HasPassword: has, Revision: s.revision, Blocked: s.blocked}
	if s.blocked {
		reply.Error = proxyBlockedText
		if s.revision == "" {
			reply.Error = proxyReadText
		}
	}
	return reply
}

func proxySameAccount(a, b ProxyConfig) bool {
	return a.Host == b.Host && a.Port == b.Port && a.ProxyType == b.ProxyType && a.Username == b.Username
}

// candidate builds a private, validated snapshot for either the one-off
// handshake or Save. Never install it into the live manager here: a draft
// must not change routes, close connection pools or persist credentials.
func (s *networkSettings) candidate(q proxySettingsRequest) (ProxyConfig, error) {
	if q.Revision == "" || q.Revision != s.revision {
		return ProxyConfig{}, errors.New(proxyChangedText)
	}
	if s.blocked && (q.Action != "save" || !q.ReplaceDamaged) {
		return ProxyConfig{}, errors.New("本机网络设置不可用，请明确确认重新配置。")
	}
	cfg := q.Config
	cfg.Password = ""
	if cfg.Mode == "http" || cfg.Mode == "socks5" {
		cfg.ProxyType = cfg.Mode
	}
	switch q.SecretAction {
	case "keep":
		if q.Password != "" {
			return ProxyConfig{}, errors.New("请选择替换密码。")
		}
		if !s.blocked {
			prev := s.manager.Snapshot()
			if prev.Password != "" {
				if !proxySameAccount(prev, cfg) {
					return ProxyConfig{}, errors.New("代理协议、地址、端口或账户已改变。请重新输入密码，或选择清除原密码。")
				}
				cfg.Password = prev.Password
			}
		}
	case "replace":
		if q.Password == "" {
			return ProxyConfig{}, errors.New("请输入新的代理密码。")
		}
		cfg.Password = q.Password
	case "forget":
		if q.Password != "" {
			return ProxyConfig{}, errors.New("请先清空新密码。")
		}
	default:
		return ProxyConfig{}, errors.New("请选择保留、替换或清除密码。")
	}
	cfg, err := validateProxyConfig(cfg)
	if err != nil {
		return ProxyConfig{}, errors.New(networkUserError(err))
	}
	if (cfg.Username != "" || cfg.Password != "") && (cfg.Host == "" || cfg.Port == 0) {
		return ProxyConfig{}, errors.New("请先填写与此账户对应的代理地址和端口。")
	}
	return cfg, nil
}

func (s *networkSettings) save(q proxySettingsRequest) proxySettingsReply {
	cfg, err := s.candidate(q)
	if err != nil {
		return proxyFailure(err.Error())
	}
	raw, err := json.Marshal(proxyEnvelope{Version: 1, Config: cfg, Secret: cfg.Password})
	defer clear(raw)
	if err != nil || len(raw) > proxyPrefsMax {
		return proxyFailure("网络设置过长，请精简绕过规则。")
	}
	sealed, err := s.protect(raw, []byte(proxyPrefsScope))
	if err != nil || len(sealed) == 0 || len(sealed) > proxyPrefsMax {
		return proxyFailure("Windows 加密失败，未保存或应用网络设置。")
	}
	if _, err = s.decode(sealed); err != nil {
		return proxyFailure("Windows 无法验证新设置，未覆盖原配置。")
	}
	var changed bool
	err = replaceChecked(s.file(), sealed, func() error {
		_, rev, e := s.stored()
		if e != nil || rev != s.revision {
			changed = true
			return errors.New(proxyChangedText)
		}
		return nil
	})
	if changed {
		s.block("")
		r := s.state()
		r.Error = proxyChangedText
		return r
	}
	if err != nil {
		return proxyFailure("写入失败，未应用新设置。请检查本机目录权限和可用空间。")
	}
	disk, rev, readErr := s.stored()
	check := sha256.Sum256(sealed)
	if readErr != nil || rev != hex.EncodeToString(check[:]) {
		s.block(rev)
		return s.state()
	}
	actual, err := s.decode(disk)
	if err != nil || s.manager.Apply(actual) != nil {
		s.block(rev)
		return s.state()
	}
	if s.job != nil {
		s.job.cancel()
	}
	s.compare = nil
	s.revision = rev
	s.blocked = false
	return s.state()
}

func (s *networkSettings) rpc(q proxySettingsRequest) proxySettingsReply {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return proxyFailure("应用正在退出。")
	}
	switch q.Action {
	case "state":
		return s.state()
	case "reload":
		if s.job != nil {
			s.job.cancel()
		}
		s.compare = nil
		s.load()
		return s.state()
	case "save":
		return s.save(q)
	case "test-proxy", "probe", "prepare", "compare", "poll", "cancel":
		return s.diagnose(q)
	default:
		return proxyFailure("不支持此网络操作。")
	}
}
func (s *networkSettings) close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.closed = true
	s.compare = nil
	if s.job != nil {
		s.job.cancel()
	}
}
