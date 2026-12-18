//go:build proxy_fixture

package main

import (
	"bufio"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"sync/atomic"
	"testing"
)

// Real settings service, real encrypted persistence with a test-only codec,
// and a real local network listener. The browser's WebView IPC and the
// Windows DPAPI codec are the only substitutes.
func TestProxyRendererFixture(t *testing.T) {
	if os.Getenv("INKSTONE_PROXY_FIXTURE") != "synthetic" {
		t.Skip("explicit isolated fixture only")
	}
	root := t.TempDir()
	block, err := aes.NewCipher(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	codec, err := cipher.NewGCM(block)
	if err != nil {
		t.Fatal(err)
	}
	seal := func(data, entropy []byte) ([]byte, error) {
		nonce := make([]byte, codec.NonceSize())
		if _, e := rand.Read(nonce); e != nil {
			return nil, e
		}
		return codec.Seal(nonce, nonce, data, entropy), nil
	}
	open := func(data, entropy []byte) ([]byte, error) {
		if len(data) < codec.NonceSize() {
			return nil, fmt.Errorf("short fixture data")
		}
		return codec.Open(nil, data[:codec.NonceSize()], data[codec.NonceSize():], entropy)
	}
	var connect, authenticated atomic.Int32
	p := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodConnect {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		connect.Add(1)
		if r.Header.Get("Proxy-Authorization") == "Basic YWxpY2U6Zml4dHVyZS1leGFjdC1wYXNz" {
			authenticated.Add(1)
		}
		// This local proxy is intentionally unavailable upstream. A real 407
		// from its own TCP listener must never become a UI success nor trigger
		// direct traffic from this suite to a third party.
		w.Header().Set("Proxy-Authenticate", `Basic realm="local fixture"`)
		w.WriteHeader(http.StatusProxyAuthRequired)
	}))
	defer p.Close()
	port := p.Listener.Addr().(*net.TCPAddr).Port
	mk := func() *networkSettings {
		s := &networkSettings{root: root, manager: NewNetworkManager(), protect: seal, unprotect: open}
		s.load()
		return s
	}
	s := mk()
	defer func() { s.close() }()
	scan := bufio.NewScanner(os.Stdin)
	scan.Buffer(make([]byte, 2048), 512<<10)
	enc := json.NewEncoder(os.Stdout)
	for scan.Scan() {
		var q struct {
			Nonce     int                  `json:"nonce"`
			Operation string               `json:"operation"`
			Settings  proxySettingsRequest `json:"settings"`
		}
		if err = json.Unmarshal(scan.Bytes(), &q); err != nil {
			t.Fatal(err)
		}
		out := map[string]any{"nonce": q.Nonce}
		switch q.Operation {
		case "stop":
			return
		case "fixture":
			out["data"] = map[string]any{"port": port, "connect": connect.Load(), "auth": authenticated.Load()}
		case "restart":
			s.close()
			s = mk()
			out["data"] = s.rpc(proxySettingsRequest{Action: "state"})
		default:
			out["data"] = s.rpc(q.Settings)
		}
		if err = enc.Encode(out); err != nil {
			t.Fatal(err)
		}
	}
	if err = scan.Err(); err != nil {
		t.Fatal(err)
	}
}
