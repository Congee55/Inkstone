package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

type shareTestTransport func(*http.Request) (*http.Response, error)

func (t shareTestTransport) RoundTrip(r *http.Request) (*http.Response, error) { return t(r) }
func localShareRequest() shareRequest {
	return shareRequest{Server: "https://share.example.org/", Secret: strings.Repeat("e", 64), Confirmed: true, Payload: sharePayload{
		Scope: strings.Repeat("b", 64), Action: "publish", Title: "独立样例", Alias: "sample-note", Markdown: "# 独立样例\n测试正文", Tree: json.RawMessage("[[\"p\",[\"测试正文\"]]]"), Password: "synthetic-reader-only", Days: 7, Brand: true, ShowTime: true,
	}}
}
func shareLocalResponse(code int, body string) *http.Response {
	return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(body)), Header: http.Header{"Content-Type": {"application/json"}}, Status: fmt.Sprint(code)}
}
func TestShareWireBoundaries(t *testing.T) {
	q := localShareRequest()
	if s := fmt.Sprintf("%v %#v", q, q); strings.Contains(s, q.Secret) || strings.Contains(s, q.Payload.Password) || strings.Contains(s, q.Payload.Title) {
		t.Fatal("secret record printed")
	}
	for _, raw := range []string{"http://share.example.org", "https://127.0.0.1/", "https://[::1]", "https://host.internal", "https://a:b@share.example.org", "https://share.example.org:8080", "https://share.example.org/?secret=x", "https://share.example.org/private", "https://share.example.org/#hook"} {
		q.Server = raw
		if _, _, e := shareWire(q); e == nil {
			t.Fatalf("invalid share origin accepted: %s", raw)
		}
	}
	q = localShareRequest()
	for _, action := range []string{"status", "list", "revoke"} {
		q.Payload.Action = action
		q.Payload.Version = strings.Repeat("c", 32)
		_, body, e := shareWire(q)
		if e != nil {
			t.Fatal(e)
		}
		for _, hidden := range []string{q.Secret, q.Payload.Title, q.Payload.Markdown, q.Payload.Password, "测试正文"} {
			if strings.Contains(string(body), hidden) {
				t.Fatal("content in non-publish action")
			}
		}
	}
	for _, apply := range []func(*shareRequest){
		func(q *shareRequest) { q.Confirmed = false },
		func(q *shareRequest) {
			q.Payload.Action = "revoke"
			q.Payload.Version = strings.Repeat("1", 32)
			q.Confirmed = false
		},
		func(q *shareRequest) { q.Payload.Action = "shell" },
		func(q *shareRequest) { q.Payload.Alias = "abc/def" },
		func(q *shareRequest) { q.Payload.Alias = strings.Repeat("a", 32) },
		func(q *shareRequest) { q.Payload.Password = "short" },
		func(q *shareRequest) { q.Payload.Password = q.Secret },
		func(q *shareRequest) { q.Payload.Days = -1 },
		func(q *shareRequest) { q.Payload.Tree = json.RawMessage("{}") },
		func(q *shareRequest) { q.Payload.Markdown = strings.Repeat("a", shareLimit) },
		func(q *shareRequest) { q.Payload.Scope = "raw-note-ID" },
	} {
		q = localShareRequest()
		apply(&q)
		if _, _, e := shareWire(q); e == nil {
			t.Fatal("invalid operation allowed")
		}
	}
}
func TestShareWireSignatureAndReply(t *testing.T) {
	q := localShareRequest()
	now := time.Now().UnixMilli()
	payload := q.Payload
	item := shareItem{ID: strings.Repeat("1", 32), Scope: payload.Scope, Title: payload.Title, Alias: payload.Alias, Version: strings.Repeat("c", 32), Published: now, Until: now + 7*86400000, Locked: true}
	seen := map[string]bool{}
	c := &http.Client{Transport: shareTestTransport(func(r *http.Request) (*http.Response, error) {
		body, e := io.ReadAll(r.Body)
		if e != nil {
			t.Fatal(e)
		}
		if r.URL.String() != "https://share.example.org/api/inkstone/v1/share" || r.Method != "POST" || r.Header.Get("Content-Type") != "application/json" {
			t.Fatal("unexpected share endpoint")
		}
		if strings.Contains(r.URL.String(), payload.Password) || strings.Contains(string(body), q.Secret) {
			t.Fatal("key or reader password in wrong channel")
		}
		pieces := strings.Split(strings.TrimPrefix(r.Header.Get("Authorization"), "Inkstone-v1 "), ":")
		if len(pieces) != 3 || len(pieces[0]) != 13 || !shareID.MatchString(pieces[1]) || seen[pieces[1]] {
			t.Fatal("invalid or reused nonce")
		}
		seen[pieces[1]] = true
		sum := sha256.Sum256(body)
		h := hmac.New(sha256.New, []byte(q.Secret))
		h.Write([]byte(strings.Join([]string{"POST", r.URL.String(), pieces[0], pieces[1], hex.EncodeToString(sum[:])}, "\n")))
		if hex.EncodeToString(h.Sum(nil)) != pieces[2] {
			t.Fatal("invalid publisher signature")
		}
		data, _ := json.Marshal(shareOutcome{Item: &item})
		return shareLocalResponse(200, string(data)), nil
	})}
	for i := 0; i < 2; i++ {
		if out, e := runShare(context.Background(), c, q); e != nil || out.Item.ID != item.ID {
			t.Fatal("publish rejected", e)
		}
	}
	item.Locked = false
	if _, e := runShare(context.Background(), c, q); e == nil {
		t.Fatal("password downgrade accepted")
	}
	item.Locked = true
	item.Scope = strings.Repeat("d", 64)
	if _, e := runShare(context.Background(), c, q); e == nil {
		t.Fatal("wrong scope accepted")
	}
}
func TestShareFailureAndCancellation(t *testing.T) {
	q := localShareRequest()
	for _, tc := range []struct {
		code int
		body string
	}{
		{401, q.Secret}, {409, q.Payload.Password}, {413, q.Payload.Markdown}, {500, q.Secret}, {307, q.Secret}, {200, "{}"}, {200, strings.Repeat("A", 65537)}, {200, "{\"item\":null}"},
	} {
		attempts := 0
		c := &http.Client{Transport: shareTestTransport(func(r *http.Request) (*http.Response, error) {
			attempts++
			resp := shareLocalResponse(tc.code, tc.body)
			resp.Header.Set("Location", "https://elsewhere.example.org/")
			return resp, nil
		})}
		_, e := runShare(context.Background(), c, q)
		if e == nil || strings.Contains(e.Error(), q.Secret) || strings.Contains(e.Error(), q.Payload.Password) || strings.Contains(e.Error(), q.Payload.Markdown) || attempts != 1 {
			t.Fatal("accepted malformed reply, followed redirect or reflected error text")
		}
	}
	c := &http.Client{Transport: shareTestTransport(func(r *http.Request) (*http.Response, error) { return nil, r.Context().Err() })}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, e := runShare(ctx, c, q); e == nil {
		t.Fatal("ignored cancellation")
	}
	j := &shareJobs{}
	if j.cancel("bad") || j.poll("bad").Error == "" {
		t.Fatal("accepted unknown job")
	}
	q.Server = "http://invalid"
	id, e := j.start(q)
	if e != nil {
		t.Fatal(e)
	}
	if _, e = j.start(q); e == nil {
		t.Fatal("started a conflicting request")
	}
	if j.cancel("bad") || !j.cancel(id) || j.poll(id).Error == "" {
		t.Fatal("invalid cancellation lifecycle")
	}
}
func TestShareSystemBrowserScope(t *testing.T) {
	q := localShareRequest()
	item := &shareItem{ID: strings.Repeat("1", 32), Scope: q.Payload.Scope, Title: "测试", Alias: "your-note", Version: strings.Repeat("c", 32), Published: time.Now().UnixMilli()}
	url := sharePage(q.Server, item)
	if url != "https://share.example.org/share/your-note" {
		t.Fatal("unexpected browser link")
	}
	j := &shareJobs{linkID: "ticket", linkURL: url, linkUntil: time.Now().Add(time.Second)}
	if j.page("ticket") != url || j.page("https://other.example.org") != "" {
		t.Fatal("unexpected ticket scope")
	}
	j.linkUntil = time.Now().Add(-time.Second)
	if j.page("ticket") != "" {
		t.Fatal("expired ticket allowed")
	}
	item.Alias = "evil?secret=x"
	if sharePage(q.Server, item) != "" {
		t.Fatal("arbitrary query allowed")
	}
	item.Alias = ""
	if sharePage("https://host.example.org/private", item) != "" {
		t.Fatal("arbitrary path allowed")
	}
	item.Until = time.Now().UnixMilli() - 1
	if sharePage(q.Server, item) != "" {
		t.Fatal("expired publication allowed")
	}
}
