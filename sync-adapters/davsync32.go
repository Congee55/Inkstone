// SPDX-License-Identifier: GPL-3.0-only
package syncadapters

import (
	"context"
	"encoding/xml"
	c "inkstone/synccore"
	"io"
	"net/url"
	"strings"
)

func dv32(b c.Backend) *WebDAV {
	switch x := b.(type) {
	case *WebDAV:
		return x
	case *davSlots:
		return x.w
	}
	return nil
}
func tokenOK32(t string) bool {
	if len(t) < 3 || len(t) > 2048 || strings.TrimSpace(t) != t || strings.ContainsAny(t, "\x00\r\n<>\"") {
		return false
	}
	u, e := url.Parse(t)
	return e == nil && u.Scheme != "" && u.User == nil
}

// Tokens are opaque server-issued position hints, not device grants. If
// the service exposes an unusual or unbounded shape, use the baseline reader.
type davSyncDoc32 struct {
	XMLName xml.Name `xml:"DAV: multistatus"`
	Token   string   `xml:"DAV: sync-token"`
	Rows    []struct {
		Href  string `xml:"DAV: href"`
		Code  string `xml:"DAV: status"`
		Props []struct {
			Code string `xml:"DAV: status"`
			Prop struct {
				Token string `xml:"DAV: sync-token"`
			} `xml:"DAV: prop"`
		} `xml:"DAV: propstat"`
	} `xml:"DAV: response"`
	Errors []struct{} `xml:"DAV: error"`
}

func syncReq32(ctx context.Context, w *WebDAV, method, depth, body string) (d davSyncDoc32, ok bool, err error) {
	r, e := w.request(ctx, method, "", true, strings.NewReader(body), int64(len(body)), map[string]string{"Depth": depth, "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "no-cache"})
	if e != nil {
		return d, false, e
	}
	defer r.Body.Close()
	if r.StatusCode != 207 {
		if r.StatusCode == 401 {
			return d, false, davStatus(method, 401)
		}
		return d, false, nil
	}
	buf, e := io.ReadAll(io.LimitReader(r.Body, (2<<20)+1))
	if e != nil {
		return d, false, e
	}
	if len(buf) > 2<<20 || xml.Unmarshal(buf, &d) != nil || len(d.Rows) > 4096 || len(d.Errors) > 0 {
		return d, false, nil
	}
	return d, true, nil
}
func href32(w *WebDAV, h string) (string, bool) {
	u, e := url.Parse(strings.TrimSpace(h))
	if e != nil || u.User != nil || u.Fragment != "" || u.RawQuery != "" || strings.Contains(strings.ToLower(u.EscapedPath()), "%2f") {
		return "", false
	}
	for _, s := range strings.Split(u.Path, "/") {
		if s == ".." || s == "." {
			return "", false
		}
	}
	v := w.target("", true)
	p := v.ResolveReference(u)
	if p.Scheme != v.Scheme || !strings.EqualFold(p.Host, v.Host) {
		return "", false
	}
	if strings.TrimSuffix(p.Path, "/") == strings.TrimSuffix(v.Path, "/") {
		return "", true
	}
	if !strings.HasPrefix(p.Path, v.Path) {
		return "", false
	}
	return strings.Trim(strings.TrimPrefix(p.Path, v.Path), "/"), true
}
func SyncToken32(ctx context.Context, b c.Backend) (string, error) {
	w := dv32(b)
	if w == nil {
		return "", nil
	}
	d, ok, e := syncReq32(ctx, w, "PROPFIND", "0", `<D:propfind xmlns:D="DAV:"><D:prop><D:sync-token/></D:prop></D:propfind>`)
	if !ok || e != nil {
		return "", e
	}
	if len(d.Rows) != 1 {
		return "", nil
	}
	p, ok := href32(w, d.Rows[0].Href)
	if !ok || p != "" {
		return "", nil
	}
	for _, v := range d.Rows[0].Props {
		if strings.Contains(v.Code, " 200 ") && tokenOK32(v.Prop.Token) {
			return v.Prop.Token, nil
		}
	}
	return "", nil
}

type SyncDelta32 struct {
	Token         string
	Empty, Proved bool
}

func SyncReport32(ctx context.Context, b c.Backend, t, probeDevice string) (d SyncDelta32, err error) {
	w := dv32(b)
	if w == nil || !tokenOK32(t) {
		return d, nil
	}
	var out strings.Builder
	xml.EscapeText(&out, []byte(t))
	doc, ok, e := syncReq32(ctx, w, "REPORT", "0", `<D:sync-collection xmlns:D="DAV:"><D:sync-token>`+out.String()+`</D:sync-token><D:sync-level>infinite</D:sync-level><D:prop><D:getetag/></D:prop></D:sync-collection>`)
	if !ok || e != nil || !tokenOK32(doc.Token) {
		return d, e
	}
	for _, r := range doc.Rows {
		p, ok := href32(w, r.Href)
		if !ok || strings.Contains(r.Code, " 507 ") {
			return SyncDelta32{}, nil
		}
		for _, ps := range r.Props {
			if strings.Contains(ps.Code, " 507 ") {
				return SyncDelta32{}, nil
			}
		}
		if validSegment(probeDevice) && (strings.HasPrefix(p, "checks/"+probeDevice+"/probes/") || strings.HasPrefix(p, davKey("checks/"+probeDevice+"/probes")+"/")) {
			d.Proved = true
		}
	}
	d.Token = doc.Token
	d.Empty = len(doc.Rows) == 0
	return d, nil
}
