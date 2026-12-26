// SPDX-License-Identifier: GPL-3.0-only
package client

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"errors"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"runtime"
	"strings"
	"sync/atomic"
	"time"

	"golang.org/x/oauth2"
)

const CallbackURI = "http://127.0.0.1:39877/inkstone/oauth"

var publicID = regexp.MustCompile("^[a-zA-Z0-9._-]{4,256}$")
var errOAuth = errors.New("authorization failed")

func cloudConfig(provider, id string) (oauth2.Config, error) {
	cfg := oauth2.Config{ClientID: id, RedirectURL: CallbackURI}
	if !publicID.MatchString(id) {
		return cfg, errOAuth
	}
	cfg.Endpoint.AuthStyle = oauth2.AuthStyleInParams
	switch provider {
	case "dropbox":
		cfg.Endpoint.AuthURL = "https://www.dropbox.com/oauth2/authorize"
		cfg.Endpoint.TokenURL = "https://api.dropboxapi.com/oauth2/token"
		cfg.Scopes = []string{"files.metadata.read", "files.content.read", "files.content.write"}
	case "onedrive":
		cfg.Endpoint.AuthURL = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize"
		cfg.Endpoint.TokenURL = "https://login.microsoftonline.com/common/oauth2/v2.0/token"
		cfg.Scopes = []string{"Files.ReadWrite.AppFolder"}
	case "googledrive":
		if runtime.GOOS == "android" {
			return cfg, errOAuth
		}
		cfg.Endpoint.AuthURL = "https://accounts.google.com/o/oauth2/v2/auth"
		cfg.Endpoint.TokenURL = "https://oauth2.googleapis.com/token"
		cfg.Scopes = []string{"https://www.googleapis.com/auth/drive.appdata"}
	default:
		return cfg, errOAuth
	}
	return cfg, nil
}

// Native system browser only. A single callback is accepted per authorization.
// Verifier and state live in this process until the exchange completes.
func exchange(ctx context.Context, cfg oauth2.Config, open func(string) error) (*oauth2.Token, error) {
	return exchangeMode(ctx, cfg, open, "", false)
}
func exchangeMode(ctx context.Context, cfg oauth2.Config, open func(string) error, provider string, offline bool) (*oauth2.Token, error) {
	var opts []oauth2.AuthCodeOption
	if offline {
		switch provider {
		case "onedrive":
			cfg.Scopes = append(append([]string(nil), cfg.Scopes...), "offline_access")
		case "dropbox":
			opts = append(opts, oauth2.SetAuthURLParam("token_access_type", "offline"))
		case "googledrive":
			opts = append(opts, oauth2.AccessTypeOffline, oauth2.SetAuthURLParam("prompt", "consent"))
		default:
			return nil, errOAuth
		}
	}
	cb, e := url.Parse(cfg.RedirectURL)
	if e != nil || cb.Hostname() != "127.0.0.1" || cb.Scheme != "http" || cb.Path != "/inkstone/oauth" || cb.User != nil || cb.RawQuery != "" || cb.Fragment != "" {
		return nil, errOAuth
	}
	ln, e := net.Listen("tcp4", cb.Host)
	if e != nil {
		return nil, errOAuth
	}
	defer ln.Close()
	state, verifier := rand.Text(), oauth2.GenerateVerifier()
	code := make(chan string, 1)
	var accepted atomic.Bool
	s := http.Server{ReadHeaderTimeout: 4 * time.Second, IdleTimeout: 2 * time.Second, MaxHeaderBytes: 8192}
	s.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy", "default-src 'none'")
		q, err := url.ParseQuery(r.URL.RawQuery)
		if err != nil || r.Method != "GET" || r.Host != cb.Host || r.URL.Path != cb.Path || r.URL.RawPath != "" || len(q["state"]) != 1 || subtle.ConstantTimeCompare([]byte(state), []byte(q.Get("state"))) != 1 {
			w.WriteHeader(400)
			return
		}
		if !accepted.CompareAndSwap(false, true) {
			w.WriteHeader(409)
			return
		}
		v := q.Get("code")
		if len(q["code"]) != 1 || q.Has("error") || len(v) > 4096 {
			v = ""
		}
		select {
		case code <- v:
			w.Write([]byte("请返回砚记查看登录结果。"))
		default:
			w.WriteHeader(409)
		}
	})
	go s.Serve(ln)
	defer s.Close()
	if open(cfg.AuthCodeURL(state, append(opts, oauth2.S256ChallengeOption(verifier))...)) != nil {
		return nil, errOAuth
	}
	select {
	case <-ctx.Done():
		return nil, errOAuth
	case v := <-code:
		if v == "" {
			return nil, errOAuth
		}
		token, e := cfg.Exchange(ctx, v, oauth2.VerifierOption(verifier))
		if e != nil || !token.Valid() || !strings.EqualFold(token.Type(), "Bearer") || len(token.AccessToken) > 16384 {
			return nil, errOAuth
		}
		if !offline {
			token.RefreshToken = ""
		}
		return token, nil
	}
}

func Authorize(ctx context.Context, q Request, open func(string) error) Reply {
	denied := Reply{Error: "登录未完成，请检查客户端编号、回调地址与浏览器授权。"}
	if len(q.Endpoint) < 3 || len(q.Endpoint) > 48 || q.Op != "authorize" || !q.Confirm || !idRE.MatchString(q.Local) || q.Target != nil || q.Pair != nil {
		return denied
	}
	cfg, e := cloudConfig(q.Provider, q.User)
	if e != nil {
		return denied
	}
	ctx, stop := context.WithTimeout(ctx, 110*time.Second)
	defer stop()
	cli := &http.Client{Transport: &http.Transport{}, Timeout: 25 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	defer cli.CloseIdleConnections()
	token, e := exchange(context.WithValue(ctx, oauth2.HTTPClient, cli), cfg, open)
	if e != nil {
		return denied
	}
	ttl := int64(3600)
	if !token.Expiry.IsZero() {
		ttl = min(ttl, int64(time.Until(token.Expiry).Seconds())-10)
	}
	if ttl <= 0 {
		return denied
	}
	return Reply{Access: token.AccessToken, Lifetime: ttl}
}
