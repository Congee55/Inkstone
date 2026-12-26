// SPDX-License-Identifier: GPL-3.0-only
package syncadapters

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	c "inkstone/synccore"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

const maxCloudObject = 32 << 20

var cloudNamespace = regexp.MustCompile("^[a-z][a-z0-9-]{2,47}$")
var dropRev = regexp.MustCompile("^[a-zA-Z0-9_-]{4,128}$")

type Cloud struct {
	provider, token, namespace string
	readOnly                   bool
	api                        *http.Client
}

func NewCloud(provider, namespace, access string, readOnly bool) (*Cloud, error) {
	if !cloudNamespace.MatchString(namespace) || len(access) < 8 || len(access) > 16384 || strings.ContainsAny(access, " \r\n\t") {
		return nil, c.ErrUnsupported
	}
	switch provider {
	case "dropbox", "onedrive":
	case "googledrive":
		if !readOnly {
			return nil, c.ErrUnsupported
		}
	default:
		return nil, c.ErrUnsupported
	}
	cli := &http.Client{Timeout: 55 * time.Second, Transport: &http.Transport{DisableCompression: true}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return &Cloud{provider, access, namespace, readOnly, cli}, nil
}
func (b *Cloud) Close() { b.api.CloseIdleConnections() }
func (b *Cloud) do(ctx context.Context, method, endpoint string, body io.Reader, arg any) (*http.Response, error) {
	req, e := http.NewRequestWithContext(ctx, method, endpoint, body)
	if e != nil {
		return nil, e
	}
	if req.URL.Scheme != "https" || req.URL.User != nil {
		return nil, c.ErrIntegrity
	}
	switch req.URL.Host {
	case "api.dropboxapi.com", "content.dropboxapi.com", "graph.microsoft.com", "www.googleapis.com":
	default:
		return nil, c.ErrIntegrity
	}
	req.Header.Set("Authorization", "Bearer "+b.token)
	req.Header.Set("Cache-Control", "no-cache")
	if arg != nil {
		data, e := json.Marshal(arg)
		if e != nil {
			return nil, e
		}
		req.Header.Set("Dropbox-API-Arg", string(data))
		if body != nil {
			req.Header.Set("Content-Type", "application/octet-stream")
		}
	} else if method == "POST" {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, e := b.api.Do(req)
	if e != nil {
		return nil, e
	}
	switch resp.StatusCode {
	case 200:
		return resp, nil
	case 401, 403:
		e = ErrAccess
	case 404:
		e = c.ErrNotFound
	case 409:
		var issue struct {
			Summary string `json:"error_summary"`
		}
		json.NewDecoder(io.LimitReader(resp.Body, 8192)).Decode(&issue)
		switch {
		case strings.HasPrefix(issue.Summary, "path/not_found/"):
			e = c.ErrNotFound
		case strings.HasPrefix(issue.Summary, "path/conflict/"):
			e = c.ErrPrecondition
		default:
			e = c.ErrUnsupported
		}
	default:
		e = errors.New("storage unavailable")
	}
	resp.Body.Close()
	return nil, e
}
func (b *Cloud) json(ctx context.Context, path string, arg, result any) error {
	method := "GET"
	var data io.Reader
	if arg != nil {
		v, e := json.Marshal(arg)
		if e != nil {
			return e
		}
		data = bytes.NewReader(v)
		method = "POST"
	}
	resp, e := b.do(ctx, method, path, data, nil)
	if e != nil {
		return e
	}
	defer resp.Body.Close()
	return json.NewDecoder(io.LimitReader(resp.Body, 10<<20)).Decode(result)
}

type dropEntry struct {
	Tag  string `json:".tag"`
	Path string `json:"path_lower"`
	Rev  string
	Size int64
}

func (b *Cloud) dropPath(k string) string { return strings.TrimSuffix("/"+b.namespace+"/"+k, "/") }
func (b *Cloud) List(ctx context.Context, prefix string) ([]string, error) {
	if _, e := listDir(prefix); e != nil {
		return nil, e
	}
	if b.provider != "dropbox" {
		if b.provider == "onedrive" {
			keys, e := b.oneList(ctx, prefix)
			if !b.readOnly || !errors.Is(e, c.ErrUnsupported) {
				return keys, e
			}
		}
		return b.driveList(ctx, prefix)
	}
	path := b.dropPath(prefix)
	route := "https://api.dropboxapi.com/2/files/list_folder"
	arg := map[string]any{"path": path, "limit": 1000}
	seen := map[string]bool{}
	keys := []string{}
	for page := 0; page < 200; page++ {
		var out struct {
			Entries []dropEntry
			Cursor  string
			More    bool `json:"has_more"`
		}
		e := b.json(ctx, route, arg, &out)
		if errors.Is(e, c.ErrNotFound) && page == 0 {
			return keys, nil
		}
		if e != nil {
			return nil, e
		}
		if out.Entries == nil {
			return nil, c.ErrIntegrity
		}
		for _, v := range out.Entries {
			name := strings.TrimPrefix(v.Path, path+"/")
			if name == v.Path || !validSegment(name) || v.Tag != "file" && !(prefix == "" && v.Tag == "folder") || seen[name] || len(keys) >= maxListEntries {
				return nil, c.ErrIntegrity
			}
			seen[name] = true
			keys = append(keys, prefix+name)
		}
		if !out.More {
			return keys, nil
		}
		if out.Cursor == "" || out.Cursor == arg["cursor"] {
			return nil, c.ErrIntegrity
		}
		route = "https://api.dropboxapi.com/2/files/list_folder/continue"
		arg = map[string]any{"cursor": out.Cursor}
	}
	return nil, c.ErrIntegrity
}
func (b *Cloud) Get(ctx context.Context, k string) (io.ReadCloser, c.ObjectInfo, error) {
	var zero c.ObjectInfo
	if !validKey(k) {
		return nil, zero, c.ErrIntegrity
	}
	if b.provider != "dropbox" {
		if b.provider == "onedrive" {
			r, i, e := b.oneGet(ctx, k)
			if !b.readOnly || !errors.Is(e, c.ErrUnsupported) {
				return r, i, e
			}
		}
		return b.driveGet(ctx, k)
	}
	path := b.dropPath(k)
	res, e := b.do(ctx, "POST", "https://content.dropboxapi.com/2/files/download", nil, map[string]string{"path": path})
	if e != nil {
		return nil, zero, e
	}
	var out dropEntry
	if json.Unmarshal([]byte(res.Header.Get("Dropbox-API-Result")), &out) != nil || out.Path != path || !dropRev.MatchString(out.Rev) || out.Size < 0 || out.Size > maxCloudObject || res.ContentLength >= 0 && res.ContentLength != out.Size {
		res.Body.Close()
		return nil, zero, c.ErrIntegrity
	}
	return res.Body, c.ObjectInfo{Validator: out.Rev, Size: out.Size}, nil
}
func (b *Cloud) Put(ctx context.Context, k string, r io.Reader, n int64, t *string) (c.ObjectInfo, error) {
	var zero c.ObjectInfo
	if b.provider == "onedrive" {
		return b.onePut(ctx, k, r, n, t)
	}
	if b.provider != "dropbox" || b.readOnly || !validKey(k) || t == nil || n < 0 || n > maxCloudObject {
		return zero, c.ErrUnsupported
	}
	path := b.dropPath(k)
	var mode any = "add"
	if *t != "" {
		if !dropRev.MatchString(*t) {
			return zero, c.ErrIntegrity
		}
		mode = map[string]string{".tag": "update", "update": *t}
	}
	data, e := io.ReadAll(io.LimitReader(r, n+1))
	if e != nil || int64(len(data)) != n {
		return zero, c.ErrIntegrity
	}
	arg := map[string]any{"path": path, "mode": mode, "autorename": false, "strict_conflict": true, "mute": true}
	res, e := b.do(ctx, "POST", "https://content.dropboxapi.com/2/files/upload", bytes.NewReader(data), arg)
	if e != nil {
		return zero, e
	}
	defer res.Body.Close()
	var out dropEntry
	if json.NewDecoder(io.LimitReader(res.Body, 65536)).Decode(&out) != nil || out.Size != n || out.Path != path || !dropRev.MatchString(out.Rev) {
		return zero, c.ErrIntegrity
	}
	return c.ObjectInfo{Validator: out.Rev, Size: n}, nil
}

type driveEntry struct {
	ID, Name, ETag     string
	Size, Version      json.Number
	MimeType           string
	Folder, RemoteItem json.RawMessage
	Download           string `json:"@microsoft.graph.downloadUrl"`
}

func (b *Cloud) children(ctx context.Context, parent string) (map[string]driveEntry, error) {
	var path string
	google := b.provider == "googledrive"
	if google {
		if !driveID.MatchString(parent) {
			return nil, c.ErrIntegrity
		}
		path = "https://www.googleapis.com/drive/v3/files?" + url.Values{"spaces": {"appDataFolder"}, "q": {"'" + parent + "' in parents and trashed = false"}, "fields": {"nextPageToken,incompleteSearch,files(id,name,mimeType,size,version)"}, "pageSize": {"1000"}}.Encode()
	} else {
		if parent == "" {
			path = "https://graph.microsoft.com/v1.0/me/drive/special/approot/children"
		} else {
			path = "https://graph.microsoft.com/v1.0/me/drive/items/" + url.PathEscape(parent) + "/children"
		}
	}
	result := map[string]driveEntry{}
	initial := path
	visited := map[string]bool{}
	for page := 0; page < 200; page++ {
		var out struct {
			Files, Value     []driveEntry
			NextPageToken    string
			IncompleteSearch bool
			Next             string `json:"@odata.nextLink"`
		}
		if visited[path] {
			return nil, c.ErrIntegrity
		}
		visited[path] = true
		if e := b.json(ctx, path, nil, &out); e != nil {
			return nil, e
		}
		entries := out.Value
		path = out.Next
		if google {
			entries = out.Files
			path = ""
			if out.NextPageToken != "" {
				path = initial + "&pageToken=" + url.QueryEscape(out.NextPageToken)
			}
		} else if path != "" && !strings.HasPrefix(path, initial+"?") {
			return nil, c.ErrIntegrity
		}
		if entries == nil || out.IncompleteSearch {
			return nil, c.ErrIntegrity
		}
		for _, v := range entries {
			if _, ok := result[v.Name]; ok || v.Name == "" || len(v.RemoteItem) > 0 || !driveID.MatchString(v.ID) || len(result) >= maxListEntries {
				return nil, c.ErrIntegrity
			}
			result[v.Name] = v
		}
		if path == "" {
			return result, nil
		}
	}
	return nil, c.ErrIntegrity
}

var driveID = regexp.MustCompile("^[a-zA-Z0-9_!-]{1,256}$")

func (d driveEntry) folder() bool {
	return len(d.Folder) > 0 || d.MimeType == "application/vnd.google-apps.folder"
}
func (b *Cloud) driveDir(ctx context.Context, prefix string) (map[string]driveEntry, error) {
	parent := ""
	if b.provider == "googledrive" {
		parent = "appDataFolder"
	}
	for _, p := range strings.Split(strings.TrimSuffix(b.namespace+"/"+prefix, "/"), "/") {
		m, e := b.children(ctx, parent)
		if e != nil {
			return nil, e
		}
		v, ok := m[p]
		if !ok {
			return nil, c.ErrNotFound
		}
		if !v.folder() {
			return nil, c.ErrIntegrity
		}
		parent = v.ID
	}
	return b.children(ctx, parent)
}
func (b *Cloud) driveList(ctx context.Context, prefix string) ([]string, error) {
	entries, e := b.driveDir(ctx, prefix)
	if errors.Is(e, c.ErrNotFound) {
		return []string{}, nil
	}
	if e != nil {
		return nil, e
	}
	var keys []string
	for name, v := range entries {
		if !validSegment(name) || prefix != "" && v.folder() {
			return nil, c.ErrIntegrity
		}
		keys = append(keys, prefix+name)
	}
	return keys, nil
}
func (b *Cloud) driveGet(ctx context.Context, k string) (io.ReadCloser, c.ObjectInfo, error) {
	var zero c.ObjectInfo
	i := strings.LastIndexByte(k, '/') + 1
	entries, e := b.driveDir(ctx, k[:i])
	if e != nil {
		return nil, zero, e
	}
	v, ok := entries[k[i:]]
	if !ok {
		return nil, zero, c.ErrNotFound
	}
	return b.driveRead(ctx, v)
}
func (b *Cloud) driveRead(ctx context.Context, v driveEntry) (io.ReadCloser, c.ObjectInfo, error) {
	var zero c.ObjectInfo
	size, e := v.Size.Int64()
	if e != nil || v.folder() || size < 0 || size > maxCloudObject {
		return nil, zero, c.ErrIntegrity
	}
	var resp *http.Response
	validator := v.ETag
	if b.provider == "googledrive" {
		validator = v.Version.String()
		resp, e = b.do(ctx, "GET", "https://www.googleapis.com/drive/v3/files/"+url.PathEscape(v.ID)+"?alt=media", nil, nil)
	} else {
		for retry := 0; retry < 2; retry++ {
			if v.Download == "" || retry == 1 {
				var fresh driveEntry
				if err := b.json(ctx, "https://graph.microsoft.com/v1.0/me/drive/items/"+url.PathEscape(v.ID), nil, &fresh); err != nil {
					return nil, zero, err
				}
				if fresh.ID != v.ID || fresh.Name != v.Name || fresh.ETag != validator || fresh.Size != v.Size || fresh.folder() || len(fresh.RemoteItem) != 0 {
					return nil, zero, c.ErrIntegrity
				}
				v.Download = fresh.Download
				retry = 1
			}
			u, err := url.Parse(v.Download)
			if err != nil || u.Scheme != "https" || u.User != nil || u.Port() != "" || (!strings.HasSuffix(u.Hostname(), ".sharepoint.com") && !strings.HasSuffix(u.Hostname(), ".1drv.com") && !strings.HasSuffix(u.Hostname(), ".files.1drv.com")) {
				return nil, zero, c.ErrIntegrity
			}
			// Short-lived preauthorized URL must never receive the Graph bearer token.
			req, err := http.NewRequestWithContext(ctx, "GET", u.String(), nil)
			if err != nil {
				return nil, zero, c.ErrIntegrity
			}
			resp, e = b.api.Do(req)
			if e != nil {
				return nil, zero, e
			}
			if retry == 1 || resp.StatusCode != 401 && resp.StatusCode != 403 && resp.StatusCode != 404 {
				break
			}
			resp.Body.Close()
		}
	}
	if e != nil {
		return nil, zero, e
	}
	if validator == "" || resp.StatusCode != 200 || resp.ContentLength >= 0 && resp.ContentLength != size {
		resp.Body.Close()
		return nil, zero, c.ErrIntegrity
	}
	return resp.Body, c.ObjectInfo{Validator: validator, Size: size}, nil
}
