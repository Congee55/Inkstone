package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"os"
	"strings"
	"testing"
)

// Reuse the AES-GCM test codec for storage logic on Linux. The Windows test
// exercises the same checks using the actual current-user DPAPI provider.
func proxySettingsFixture(t *testing.T) *networkSettings {
	t.Helper()
	fixture := testSyncStore(t)
	s := &networkSettings{root: fixture.dir, manager: NewNetworkManager(), protect: fixture.protect, unprotect: fixture.unprotect}
	s.load()
	t.Cleanup(s.close)
	return s
}
func TestNetworkSettingsProtection(t *testing.T) {
	exerciseNetworkSettings(t, proxySettingsFixture(t))
}
func exerciseNetworkSettings(t *testing.T, s *networkSettings) {
	t.Helper()
	const synthetic = "isolated-not-a-real-proxy-password"
	q := proxySettingsRequest{Action: "save", Revision: "new", Config: ProxyConfig{
		Mode: "http", Host: "127.0.0.1", Port: 8118, Timeout: 7, Username: "isolated-proxy-user", Bypass: []string{"<lan>", "*.example.invalid"},
		Policies: map[string]string{"agent": "proxy", "webdav": "direct"},
	}, Password: synthetic, SecretAction: "replace"}
	initial := s.rpc(proxySettingsRequest{Action: "state"})
	if initial.Config == nil || initial.Config.Mode != "direct" || initial.HasPassword || initial.Revision != "new" || initial.Blocked {
		t.Fatal("unexpected clean profile")
	}
	out := s.rpc(q)
	if !out.HasPassword || out.Error != "" || out.Config.Password != "" || out.Revision == "new" {
		t.Fatal("save/credential visibility:", out.Error)
	}
	for _, action := range []string{"state", "reload", "getPassword", "get", "export", "diagnostics-log"} {
		r := s.rpc(proxySettingsRequest{Action: action})
		raw, e := json.Marshal(r)
		if e != nil || bytes.Contains(raw, []byte(synthetic)) || bytes.Contains(raw, []byte(`"password":`)) {
			t.Fatal("credential exposed by RPC", action)
		}
		if action != "state" && action != "reload" && r.Error == "" {
			t.Fatal("undocumented operation allowed")
		}
	}
	raw, e := os.ReadFile(s.file())
	if e != nil || len(raw) == 0 || bytes.Contains(raw, []byte(synthetic)) || bytes.Contains(raw, []byte(q.Config.Username)) || bytes.Contains(raw, []byte("example.invalid")) {
		t.Fatal("profile must be wholly encrypted")
	}
	if _, e = s.unprotect(raw, []byte(releaseConfigKey)); e == nil {
		t.Fatal("credentials not scoped to network settings")
	}
	restarted := &networkSettings{root: s.root, manager: NewNetworkManager(), protect: s.protect, unprotect: s.unprotect}
	restarted.load()
	defer restarted.close()
	got := restarted.manager.Snapshot()
	if got.Password != synthetic || got.Port != 8118 || got.Policies["webdav"] != "direct" || got.Timeout != 7 || len(got.Bypass) != 2 {
		t.Fatal("restart did not restore settings")
	}
	if s.rpc(q).Error == "" {
		t.Fatal("stale revision accepted")
	}
	q.Revision = out.Revision
	q.SecretAction = "keep"
	q.Password = ""
	q.Config = *out.Config
	for _, edit := range []func(*ProxyConfig){
		func(c *ProxyConfig) { c.Host = "127.0.0.2" },
		func(c *ProxyConfig) { c.Port++ },
		func(c *ProxyConfig) { c.Mode = "socks5" }, // stale proxyType must not bypass target binding
		func(c *ProxyConfig) { c.Username = "different-user" },
	} {
		invalid := q
		edit(&invalid.Config)
		if s.rpc(invalid).Error == "" {
			t.Fatal("secret inherited by different endpoint, protocol or username")
		}
	}
	q.Config.Timeout = 10
	retained := s.rpc(q)
	if retained.Error != "" || !retained.HasPassword || s.manager.Snapshot().Password != synthetic {
		t.Fatal("unrelated update did not retain password")
	}
	q.Revision = retained.Revision
	q.SecretAction = "forget"
	q.Config.Username = ""
	if forgotten := s.rpc(q); forgotten.Error != "" || forgotten.HasPassword || s.manager.Snapshot().Password != "" {
		t.Fatal("did not forget account")
	}
	if erased := restarted.rpc(proxySettingsRequest{Action: "reload"}); erased.Error != "" || erased.HasPassword {
		t.Fatal("deleted password resurrected")
	}
	list, e := os.ReadDir(s.root)
	if e != nil || len(list) != 1 || list[0].Name() != "network-v1.bin" {
		t.Fatal("extra plaintext/temporary files")
	}
}
func TestNetworkSettingsFailClosed(t *testing.T) {
	s := proxySettingsFixture(t)
	good := proxySettingsRequest{Action: "save", Revision: "new", Config: ProxyConfig{Mode: "http", Host: "127.0.0.1", Port: 7999}, SecretAction: "keep"}
	out := s.rpc(good)
	if out.Error != "" {
		t.Fatal(out.Error)
	}
	unchanged, e := os.ReadFile(s.file())
	if e != nil {
		t.Fatal(e)
	}
	good.Revision = out.Revision
	old := s.protect
	s.protect = func([]byte, []byte) ([]byte, error) { return nil, errors.New("arbitrary-secret-in-OS-error") }
	if r := s.rpc(good); r.Error == "" || strings.Contains(r.Error, "arbitrary") {
		t.Fatal("failed encryption was treated as success or leaked details")
	}
	s.protect = old
	after, e := os.ReadFile(s.file())
	if e != nil || !bytes.Equal(unchanged, after) {
		t.Fatal("failed save affected existing settings")
	}
	if e = os.WriteFile(s.file(), []byte("corrupt fixture"), 0600); e != nil {
		t.Fatal(e)
	}
	if r := s.rpc(good); r.Error == "" {
		t.Fatal("outside write overwritten")
	}
	state := s.rpc(proxySettingsRequest{Action: "reload"})
	if !state.Blocked || state.Error == "" || state.HasPassword {
		t.Fatal("damaged settings reported active")
	}
	public, _ := url.Parse("https://service.example.invalid")
	loopback, _ := url.Parse("http://[::1]:1234/")
	if _, e := s.manager.Route(context.Background(), "webdav", public); e == nil {
		t.Fatal("corruption downgraded network policy")
	}
	if r, e := s.manager.Route(context.Background(), "ai", loopback); e != nil || r.Mode != "direct" {
		t.Fatal("local model affected by damaged settings")
	}
	if r := s.rpc(proxySettingsRequest{Action: "probe", Service: "github", Revision: state.Revision}); r.Error == "" || r.Pending {
		t.Fatal("diagnostics bypassed block")
	}
	good.Revision = state.Revision
	if r := s.rpc(good); r.Error == "" {
		t.Fatal("damaged data reset without confirmation")
	}
	good.ReplaceDamaged = true
	if r := s.rpc(good); r.Error != "" || r.Blocked {
		t.Fatal("confirmed recovery failed", r.Error)
	}
	if e = os.Remove(s.file()); e != nil {
		t.Fatal(e)
	}
	for range 2 {
		if r := s.rpc(proxySettingsRequest{Action: "reload"}); !r.Blocked {
			t.Fatal("deletion silently downgraded to direct")
		}
	}
}
func TestNetworkSettingsRejectInvalidInput(t *testing.T) {
	s := proxySettingsFixture(t)
	for _, cfg := range []ProxyConfig{
		{Mode: "http", Host: "https://host", Port: 80},
		{Mode: "http", Host: "127.0.0.1", Port: 65536},
		{Mode: "socks5", Host: "127.0.0.1", Port: 1080, Username: "user"},
		{Mode: "direct", Username: "unbound"},
		{Mode: "system", Timeout: 121},
		{Mode: "direct", Bypass: []string{"*"}},
		{Mode: "http", Policies: map[string]string{"router": "global"}},
	} {
		if r := s.rpc(proxySettingsRequest{Action: "save", Config: cfg, SecretAction: "keep", Revision: "new"}); r.Error == "" {
			t.Fatal("invalid candidate accepted")
		}
	}
	if _, e := os.Stat(s.file()); !os.IsNotExist(e) {
		t.Fatal("invalid candidate left a file")
	}
	if c := s.manager.Snapshot(); c.Mode != "direct" || c.Timeout != 15 {
		t.Fatal("active defaults changed")
	}
	s.close()
	if r := s.rpc(proxySettingsRequest{Action: "state"}); r.Error == "" {
		t.Fatal("closed application accepted request")
	}
}
