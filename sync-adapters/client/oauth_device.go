// SPDX-License-Identifier: GPL-3.0-only
package client

import (
	"context"
	"errors"
	"golang.org/x/oauth2"
	"net/http"
	"regexp"
	"strings"
	"time"
)

// A host-only value. Never embed it in Reply, render it, log it, transfer it
// in a pairing ticket, or include it in a vault/backup.
type DeviceGrant struct{ Provider, Local, Namespace, ClientID, Refresh string }

var grantNamespace = regexp.MustCompile("^[a-z][a-z0-9-]{2,47}$")

func (g DeviceGrant) Valid() bool {
	return (g.Provider == "onedrive" || g.Provider == "googledrive" || g.Provider == "dropbox") && idRE.MatchString(g.Local) && grantNamespace.MatchString(g.Namespace) && publicID.MatchString(g.ClientID) && g.Refresh != "" && len(g.Refresh) <= 16384 && !strings.ContainsAny(g.Refresh, "\n\r\x00")
}
func grantContext(ctx context.Context) (context.Context, func()) {
	c := &http.Client{Transport: &http.Transport{}, Timeout: 25 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return context.WithValue(ctx, oauth2.HTTPClient, c), c.CloseIdleConnections
}
func grantReply(tok *oauth2.Token) Reply {
	bad := Reply{Error: "网盘授权未完成，请重新登录。"}
	if tok == nil || !tok.Valid() || !strings.EqualFold(tok.Type(), "Bearer") || len(tok.AccessToken) > 16384 || strings.ContainsAny(tok.AccessToken, "\r\n\x00") {
		return bad
	}
	ttl := int64(3600)
	if !tok.Expiry.IsZero() {
		ttl = min(ttl, int64(time.Until(tok.Expiry).Seconds())-10)
	}
	if ttl <= 0 {
		return bad
	}
	return Reply{Access: tok.AccessToken, Lifetime: ttl}
}
func AuthorizeForDevice(ctx context.Context, q Request, open func(string) error) (Reply, *DeviceGrant) {
	if !q.OfflineConsent {
		return Authorize(ctx, q, open), nil
	}
	bad := Reply{Error: "本机续期未获授权，请核对独立目录、客户端编号和浏览器同意选项。"}
	if q.Op != "authorize" || !q.Confirm || !idRE.MatchString(q.Local) || !grantNamespace.MatchString(q.Endpoint) || q.Pair != nil || q.Target != nil || q.Rollback != nil {
		return bad, nil
	}
	cfg, e := cloudConfig(q.Provider, q.User)
	if e != nil {
		return bad, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 110*time.Second)
	defer cancel()
	ctx, close := grantContext(ctx)
	defer close()
	tok, e := exchangeMode(ctx, cfg, open, q.Provider, true)
	if e != nil {
		return bad, nil
	}
	result := grantReply(tok)
	if result.Error != "" {
		return result, nil
	}
	g := &DeviceGrant{q.Provider, q.Local, q.Endpoint, q.User, tok.RefreshToken}
	if !g.Valid() {
		return result, nil
	}
	return result, g
}
func renewWith(ctx context.Context, cfg oauth2.Config, g DeviceGrant) (r Reply, next DeviceGrant, revoked bool) {
	r = Reply{Error: "网盘续期暂未完成，请检查网络后重试。", ErrorKind: "temporary"}
	if !g.Valid() || cfg.ClientID != g.ClientID {
		return Reply{Error: "本机授权无效，请重新登录。", ErrorKind: "attention"}, next, true
	}
	tok, e := cfg.TokenSource(ctx, &oauth2.Token{RefreshToken: g.Refresh}).Token()
	if e != nil {
		var re *oauth2.RetrieveError
		if errors.As(e, &re) && re.ErrorCode == "invalid_grant" {
			return Reply{Error: "网盘授权已到期或取消，请重新登录。", ErrorKind: "attention"}, next, true
		}
		return
	}
	result := grantReply(tok)
	if result.Error != "" {
		return r, next, false
	}
	next = g
	if tok.RefreshToken != "" {
		next.Refresh = tok.RefreshToken
	}
	if !next.Valid() {
		return r, DeviceGrant{}, false
	}
	return result, next, false
}
func RenewForDevice(ctx context.Context, g DeviceGrant) (Reply, DeviceGrant, bool) {
	cfg, e := cloudConfig(g.Provider, g.ClientID)
	if e != nil {
		return Reply{Error: "此设备不能续期该授权。", ErrorKind: "attention"}, DeviceGrant{}, true
	}
	ctx, close := grantContext(ctx)
	defer close()
	return renewWith(ctx, cfg, g)
}
