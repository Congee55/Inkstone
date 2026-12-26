// SPDX-License-Identifier: GPL-3.0-only
package syncadapters

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	c "inkstone/synccore"
	"io"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

const gapi = "https://www.googleapis.com/drive/v3/files/"

var gSlotID = regexp.MustCompile("^[A-Za-z0-9_-]{8,100}$")

const gFields = "id,name,size,version,trashed,mimeType,spaces,appProperties"

type gRecord struct {
	ID, Name, MimeType string
	Size, Version      json.Number
	Trashed            bool
	Spaces             []string
	AppProperties      map[string]string
}
type GoogleLedger struct {
	*Cloud
	rootID string
}

func NewGoogleLedger(ns, token, root string, ro bool) (*GoogleLedger, error) {
	if !gSlotID.MatchString(root) {
		return nil, c.ErrUnsupported
	}
	b, e := NewCloud("googledrive", ns, token, true)
	if e != nil {
		return nil, e
	}
	b.readOnly = ro
	return &GoogleLedger{b, root}, nil
}
func (b *Cloud) AllocateGoogleRoot(ctx context.Context) (string, error) {
	if b.provider != "googledrive" {
		return "", c.ErrUnsupported
	}
	var r struct {
		Ids   []string
		Space string
	}
	e := b.json(ctx, gapi+"generateIds?"+url.Values{"count": {"1"}, "space": {"appDataFolder"}, "type": {"files"}}.Encode(), nil, &r)
	if e != nil {
		return "", e
	}
	if len(r.Ids) != 1 || !gSlotID.MatchString(r.Ids[0]) || r.Space != "appDataFolder" {
		return "", c.ErrIntegrity
	}
	return r.Ids[0], nil
}

type gState struct {
	head       map[string]gRecord
	next, prev string
}

func (b *GoogleLedger) scan(ctx context.Context) (gState, error) {
	s := gState{map[string]gRecord{}, b.rootID, "origin"}
	seen := map[string]bool{}
	// A single paginated metadata query replaces a round trip for every historic revision.
	// Drive search is eventually consistent; when an id is absent from the index,
	// look it up directly. An incomplete listing is never interpreted as a missing head.
	cache := map[string]gRecord{}
	token := ""
	pages := map[string]bool{}
	for {
		query := url.Values{"spaces": {"appDataFolder"}, "q": {"trashed = false and appProperties has { key='inkRoot' and value='" + b.rootID + "' }"}, "fields": {"nextPageToken,incompleteSearch,files(" + gFields + ")"}, "pageSize": {"1000"}}
		if token != "" {
			if pages[token] {
				return s, c.ErrIntegrity
			}
			pages[token] = true
			query.Set("pageToken", token)
		}
		var results struct {
			Files            []gRecord
			NextPageToken    string
			IncompleteSearch bool
		}
		if e := b.json(ctx, strings.TrimSuffix(gapi, "/")+"?"+query.Encode(), nil, &results); e != nil {
			return s, e
		}
		if results.IncompleteSearch || results.Files == nil {
			return s, c.ErrIntegrity
		}
		for _, r := range results.Files {
			if !gSlotID.MatchString(r.ID) || r.AppProperties["inkRoot"] != b.rootID {
				return s, c.ErrIntegrity
			}
			if _, ok := cache[r.ID]; ok {
				return s, c.ErrIntegrity
			}
			cache[r.ID] = r
		}
		if len(cache) > maxListEntries || len(pages) > 500 {
			return s, c.ErrIntegrity
		}
		token = results.NextPageToken
		if token == "" {
			break
		}
	}

	for {
		if seen[s.next] || len(seen) >= maxListEntries {
			return s, c.ErrIntegrity
		}
		seen[s.next] = true
		f, ok := cache[s.next]
		if !ok {
			e := b.json(ctx, gapi+url.PathEscape(s.next)+"?fields="+url.QueryEscape(gFields), nil, &f)
			if errors.Is(e, c.ErrNotFound) {
				if len(cache) != 0 {
					return s, c.ErrIntegrity
				}
				return s, nil
			}
			if e != nil {
				return s, e
			}
		} else {
			delete(cache, s.next)
		}

		p := f.AppProperties
		raw, e := base64.RawURLEncoding.DecodeString(strings.TrimPrefix(f.Name, "ink1-"))
		k := string(raw)
		size, errSize := f.Size.Int64()
		if e != nil || f.Name != "ink1-"+base64.RawURLEncoding.EncodeToString(raw) || !validKey(k) || f.Trashed || f.ID != s.next || p["inkRoot"] != b.rootID || p["inkNamespace"] != b.namespace || p["inkPrev"] != s.prev || !gSlotID.MatchString(p["inkNext"]) || !hashHex(p["inkHash"]) || errSize != nil || size < 0 || size > maxCloudObject || f.MimeType != "application/octet-stream" || len(f.Spaces) != 1 || f.Spaces[0] != "appDataFolder" || f.Version.String() == "" {
			return s, c.ErrIntegrity
		}
		s.head[k] = f
		s.prev, s.next = f.ID, p["inkNext"]
	}
}
func hashHex(v string) bool {
	if len(v) != 64 {
		return false
	}
	for _, c := range v {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f') {
			return false
		}
	}
	return true
}
func (b *GoogleLedger) bytesAt(ctx context.Context, f gRecord) ([]byte, error) {
	n, e := f.Size.Int64()
	if e != nil || n < 0 || n > maxCloudObject {
		return nil, c.ErrIntegrity
	}
	r, e := b.do(ctx, "GET", gapi+url.PathEscape(f.ID)+"?alt=media", nil, nil)
	if e != nil {
		return nil, e
	}
	defer r.Body.Close()
	data, e := io.ReadAll(io.LimitReader(r.Body, n+1))
	if e != nil {
		return nil, e
	}
	if int64(len(data)) != n || fmt.Sprintf("%x", sha256.Sum256(data)) != f.AppProperties["inkHash"] {
		return nil, c.ErrIntegrity
	}
	return data, nil
}
func (b *GoogleLedger) List(ctx context.Context, prefix string) ([]string, error) {
	if _, e := listDir(prefix); e != nil {
		return nil, e
	}
	s, e := b.scan(ctx)
	if e != nil {
		return nil, e
	}
	m := map[string]bool{}
	for k := range s.head {
		if suffix, ok := strings.CutPrefix(k, prefix); ok {
			first, _, _ := strings.Cut(suffix, "/")
			m[prefix+first] = true
		}
	}
	out := []string{}
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out, nil
}
func (b *GoogleLedger) Get(ctx context.Context, k string) (io.ReadCloser, c.ObjectInfo, error) {
	var z c.ObjectInfo
	if !validKey(k) {
		return nil, z, c.ErrIntegrity
	}
	s, e := b.scan(ctx)
	if e != nil {
		return nil, z, e
	}
	f, ok := s.head[k]
	if !ok {
		return nil, z, c.ErrNotFound
	}
	data, e := b.bytesAt(ctx, f)
	if e != nil {
		return nil, z, e
	}
	return io.NopCloser(bytes.NewReader(data)), c.ObjectInfo{Validator: f.ID, Size: int64(len(data))}, nil
}
func (b *GoogleLedger) Put(ctx context.Context, k string, r io.Reader, n int64, t *string) (c.ObjectInfo, error) {
	var z c.ObjectInfo
	if b.readOnly || t == nil || !validKey(k) || n < 0 || n > maxCloudObject {
		return z, c.ErrUnsupported
	}
	data, e := io.ReadAll(io.LimitReader(r, n+1))
	if e != nil {
		return z, e
	}
	if n != int64(len(data)) {
		return z, c.ErrIntegrity
	}
	for tries := 0; tries < 4; tries++ {
		s, e := b.scan(ctx)
		if e != nil {
			return z, e
		}
		if f := s.head[k]; f.ID != *t {
			return z, c.ErrPrecondition
		}
		next, e := b.AllocateGoogleRoot(ctx)
		if e != nil {
			return z, e
		}
		if next == s.next || next == s.prev {
			return z, c.ErrIntegrity
		}
		props := map[string]string{"inkRoot": b.rootID, "inkPrev": s.prev, "inkNext": next, "inkNamespace": b.namespace, "inkHash": fmt.Sprintf("%x", sha256.Sum256(data))}
		name := "ink1-" + base64.RawURLEncoding.EncodeToString([]byte(k))
		info := map[string]any{"id": s.next, "name": name, "mimeType": "application/octet-stream", "parents": []string{"appDataFolder"}, "appProperties": props}
		var raw bytes.Buffer
		mw := multipart.NewWriter(&raw)
		h := textproto.MIMEHeader{}
		h.Set("Content-Type", "application/json; charset=UTF-8")
		part, e := mw.CreatePart(h)
		if e != nil {
			return z, e
		}
		if e = json.NewEncoder(part).Encode(info); e != nil {
			return z, e
		}
		h.Set("Content-Type", "application/octet-stream")
		part, e = mw.CreatePart(h)
		if e != nil {
			return z, e
		}
		part.Write(data)
		mw.Close()
		req, e := http.NewRequestWithContext(ctx, "POST", "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields="+url.QueryEscape(gFields), &raw)
		if e != nil {
			return z, e
		}
		req.Header.Set("Content-Type", "multipart/related; boundary="+mw.Boundary())
		req.Header.Set("Authorization", "Bearer "+b.token)
		resp, e := b.api.Do(req)
		if e != nil {
			return z, e
		}
		if resp.StatusCode == 409 {
			resp.Body.Close()
			continue
		}
		if resp.StatusCode != 200 && resp.StatusCode != 201 {
			resp.Body.Close()
			if resp.StatusCode == 401 || resp.StatusCode == 403 {
				return z, ErrAccess
			}
			return z, c.ErrUnsupported
		}
		var f gRecord
		e = json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&f)
		resp.Body.Close()
		if e != nil || f.ID != s.next || f.Name != name || f.Size.String() != strconv.FormatInt(n, 10) || f.AppProperties["inkHash"] != props["inkHash"] || f.AppProperties["inkNext"] != next || f.AppProperties["inkPrev"] != s.prev || f.AppProperties["inkRoot"] != b.rootID || f.AppProperties["inkNamespace"] != b.namespace {
			return z, c.ErrIntegrity
		}
		back, e := b.bytesAt(ctx, f)
		if e != nil {
			return z, e
		}
		if !bytes.Equal(back, data) {
			return z, c.ErrIntegrity
		}
		return c.ObjectInfo{Validator: s.next, Size: n}, nil
	}
	return z, c.ErrPrecondition
}
