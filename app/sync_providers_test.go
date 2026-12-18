package main

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"
)

type inkTransport func(*http.Request) (*http.Response, error)

func (fn inkTransport) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }
func mockedInkResponse(status int, body string) *http.Response {
	return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body)), Header: make(http.Header), ContentLength: int64(len(body))}
}
func TestInkSyncInfiniDirectoryAndAuth(t *testing.T) {
	q := inkSyncRequest{Provider: "webdav", Action: "check", Endpoint: "https://fixture.teracloud.jp/dav/", Username: "test-id", Password: "test-app-secret"}
	auth := false
	seen := ""
	client := &http.Client{Transport: inkTransport(func(r *http.Request) (*http.Response, error) {
		seen += r.Method + " "
		id, pass, ok := r.BasicAuth()
		if !ok || id != q.Username || pass != q.Password {
			t.Fatal("WebDAV incorrect Basic credentials")
		}
		if r.Method == "PROPFIND" {
			if r.URL.Path != "/dav/" || r.Header.Get("Depth") != "0" {
				t.Fatal("must not enumerate folder contents")
			}
			return mockedInkResponse(207, "<multistatus/>"), nil
		}
		if r.URL.Path != "/dav/inkstone.json" {
			t.Fatal("missing snapshot filename")
		}
		if !auth {
			return mockedInkResponse(401, "server-text-and-test-app-secret"), nil
		}
		switch r.Method {
		case "GET":
			return mockedInkResponse(404, ""), nil
		case "HEAD":
			return mockedInkResponse(405, ""), nil
		case "PUT":
			if r.Header.Get("If-None-Match") != "*" {
				t.Fatal("unguarded create")
			}
			return mockedInkResponse(201, ""), nil
		default:
			t.Fatal("unexpected operation")
		}
		return nil, nil
	})}
	if _, err := runInkRemote(client, q); err == nil || !strings.Contains(err.Error(), "Apps Password") || !strings.Contains(err.Error(), "401") || strings.Contains(err.Error(), "test-app-secret") {
		t.Fatalf("bad 401 hint: %v", err)
	}
	auth = true
	seen = ""
	got, err := runInkRemote(client, q)
	if err != nil || !got.Missing || seen != "GET PROPFIND " || got.Snapshot != "" {
		t.Fatalf("unsafe check %+v / %v / %s", got, err, seen)
	}
	q.Action = "push"
	q.Snapshot = inkSnapshotA
	seen = ""
	if _, err = runInkRemote(client, q); err != nil || seen != "HEAD GET PUT " {
		t.Fatalf("failed HEAD fallback %v %s", err, seen)
	}
}
func TestInkSyncS3ObjectDiagnostics(t *testing.T) {
	q := inkSyncRequest{Provider: "s3", Action: "pull", Endpoint: "https://fixture.r2.cloudflarestorage.com/my-bucket/folder/inkstone.json", AccessKey: "access", SecretKey: "test-secret"}
	for _, tc := range []struct {
		status     int
		code, want string
		missing    bool
	}{
		{404, "NoSuchKey", "NoSuchKey", true}, {404, "NoSuchBucket", "NoSuchBucket", false},
		{403, "SignatureDoesNotMatch", "签名", false}, {403, "AccessDenied", "权限", false},
		{403, "RequestTimeTooSkewed", "系统时间", false}, {400, "InvalidAccessKeyId", "Access Key ID", false},
	} {
		client := &http.Client{Transport: inkTransport(func(r *http.Request) (*http.Response, error) {
			if r.Method != "GET" || !strings.Contains(r.Header.Get("Authorization"), "/auto/s3/aws4_request") {
				t.Fatal("R2 region or read request invalid")
			}
			return mockedInkResponse(tc.status, "<Error><Code>"+tc.code+"</Code><Message>test-secret</Message></Error>"), nil
		})}
		got, err := runInkRemote(client, q)
		message := got.Info
		if err != nil {
			message = err.Error()
		}
		if !strings.Contains(message, tc.want) || strings.Contains(message, "test-secret") || got.Missing != tc.missing || (err == nil) != tc.missing {
			t.Errorf("%s: %+v / %v", tc.code, got, err)
		}
	}
}
func TestInkSyncHostedPrivateOnly(t *testing.T) {
	for _, p := range []string{"github", "gitee"} {
		t.Run(p, func(t *testing.T) {
			var stored string
			private := false
			writes := 0
			reads := 0
			blobReads := 0
			redirect := false
			token := "private-fixture-token"
			q := inkSyncRequest{Action: "push", Provider: p, Endpoint: "https://" + p + ".com/owner/repo.git", Snapshot: inkSnapshotA, Token: token}
			client := &http.Client{Transport: inkTransport(func(r *http.Request) (*http.Response, error) {
				reads++
				if r.URL.Scheme != "https" {
					t.Fatal("no plaintext")
				}
				prefix := "/repos/owner/repo"
				if p == "github" {
					if r.URL.Host != "api.github.com" || r.Header.Get("Authorization") != "Bearer "+token || strings.Contains(r.URL.String(), token) {
						t.Fatal("GitHub secret or origin")
					}
				} else {
					prefix = "/api/v5" + prefix
					if r.URL.Host != "gitee.com" || r.Method == "GET" && r.URL.Query().Get("access_token") != token {
						t.Fatal("Gitee secret or origin")
					}
				}
				path := strings.TrimPrefix(r.URL.Path, prefix)
				if redirect {
					resp := mockedInkResponse(302, "secret error: "+token)
					resp.Header.Set("Location", "https://untrusted.example/?token="+token)
					return resp, nil
				}
				if path == "" {
					return mockedInkResponse(200, fmt.Sprintf("{\"private\":%v,\"full_name\":\"owner/repo\",\"default_branch\":\"main\"}", private)), nil
				}
				if !private {
					t.Fatal("access beyond repository metadata denied")
				}
				if path == "/branches/main" {
					return mockedInkResponse(200, "{\"name\":\"main\"}"), nil
				}
				sha := hostedBlobID([]byte(stored))
				encoded := base64.StdEncoding.EncodeToString([]byte(stored))
				if path == "/git/blobs/"+sha && r.Method == "GET" {
					blobReads++
					return mockedInkResponse(200, fmt.Sprintf("{\"sha\":%q,\"encoding\":\"base64\",\"content\":%q}", sha, encoded)), nil
				}
				if path != "/contents/inkstone-vault.json" {
					t.Fatalf("unexpected target: %s", path)
				}
				if r.Method == "GET" {
					if r.URL.Query().Get("ref") != "main" {
						t.Fatal("unexpected branch")
					}
					if stored == "" {
						return mockedInkResponse(404, ""), nil
					}
					mode := "base64"
					if p == "github" {
						if r.Header.Get("Accept") != "application/vnd.github.object+json" {
							t.Fatal("large-file metadata header missing")
						}
						mode = "none"
						encoded = ""
					}
					return mockedInkResponse(200, fmt.Sprintf("{\"type\":\"file\",\"path\":\"inkstone-vault.json\",\"sha\":%q,\"encoding\":%q,\"content\":%q,\"size\":%d}", sha, mode, encoded, len(stored))), nil
				}
				var args map[string]string
				if err := json.NewDecoder(r.Body).Decode(&args); err != nil {
					t.Fatal(err)
				}
				method := "PUT"
				if stored == "" && p == "gitee" {
					method = "POST"
				}
				if r.Method != method || stored != "" && args["sha"] != sha || stored == "" && args["sha"] != "" || args["branch"] != "main" {
					t.Fatal("wrong create/update method or missing SHA guard")
				}
				if p == "gitee" && args["access_token"] != token {
					t.Fatal("missing Gitee write credential")
				}
				data, err := base64.StdEncoding.DecodeString(args["content"])
				if err != nil || strings.Contains(string(data), token) {
					t.Fatal("unexpected credential in snapshot or bad encoding")
				}
				stored = string(data)
				writes++
				return mockedInkResponse(201, fmt.Sprintf("{\"content\":{\"sha\":%q},\"commit\":{\"sha\":%q}}", hostedBlobID(data), strings.Repeat("1", 40))), nil
			})}
			if _, err := runInkRemote(client, q); err == nil || !strings.Contains(err.Error(), "私有") || reads != 1 || writes != 0 {
				t.Fatal("public-repository push not rejected")
			}
			private = true
			q.Action = "check"
			q.Snapshot = ""
			resp, err := runInkRemote(client, q)
			if err != nil || !resp.Missing || resp.Branch != "main" || writes != 0 {
				t.Fatalf("test should not write: %+v / %v", resp, err)
			}
			q.Action = "push"
			q.Snapshot = inkSnapshotA
			first, err := runInkRemote(client, q)
			if err != nil || first.Commit == "" || writes != 1 || stored != inkSnapshotA {
				t.Fatalf("unexpected initial commit %+v / %v", first, err)
			}
			q.Snapshot = inkSnapshotB
			if _, err := runInkRemote(client, q); err == nil || writes != 1 {
				t.Fatal("unguarded overwrite accepted")
			}
			q.Action = "pull"
			q.Snapshot = ""
			got, err := runInkRemote(client, q)
			if err != nil || got.Snapshot != inkSnapshotA || got.Revision != first.Revision || p == "github" && blobReads != 1 {
				t.Fatalf("unexpected pull %+v / %v", got, err)
			}
			q.Action = "push"
			q.Revision = got.Revision
			q.Snapshot = inkSnapshotA
			same, err := runInkRemote(client, q)
			if err != nil || !same.Unchanged || writes != 1 {
				t.Fatal("duplicate hosted commit")
			}
			q.Snapshot = inkSnapshotB
			if _, err = runInkRemote(client, q); err != nil || stored != inkSnapshotB || writes != 2 {
				t.Fatalf("update failed: %v", err)
			}
			if _, err = runInkRemote(client, q); err == nil || writes != 2 {
				t.Fatal("stale SHA accepted")
			}
			redirect = true
			if _, err = runInkRemote(client, q); err == nil || strings.Contains(err.Error(), token) || !strings.Contains(err.Error(), "302") {
				t.Fatal("redirect was followed or credentials leaked")
			}
		})
	}
}
func TestInkSyncHostedURLAndRedaction(t *testing.T) {
	for _, input := range []string{"https://github.com.evil/owner/repo", "../a", "owner/repo?key=secret", "https://secret@github.com/owner/repo", "https://github.com/owner/repo/foo", "owner/%2e", "file://owner/repo"} {
		if _, _, err := parseHostedRepo("github", input); err == nil {
			t.Fatalf("accepted %q", input)
		}
	}
	e := syncTransportError(&url.Error{Op: "GET", URL: "https://example.test/?access_token=secret", Err: io.ErrUnexpectedEOF})
	if strings.Contains(e.Error(), "secret") {
		t.Error("network error reflected credential")
	}
}
