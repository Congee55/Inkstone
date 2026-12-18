package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

const inkSnapshotA = `{"kind":"inkstone-vault","version":1,"notes":[{"title":"试验笔记甲"}]}`
const inkSnapshotB = `{"kind":"inkstone-vault","version":1,"notes":[{"title":"试验笔记乙"}]}`

func TestInkSyncWebDAV(t *testing.T) {
	var (
		mu           sync.Mutex
		current, rev string
		writes       int
		simulateRace bool
	)
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		u, p, auth := r.BasicAuth()
		if !auth || u != "tester" || p != "only-fixture" || r.URL.Path != "/remote/砚记.json" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		mu.Lock()
		defer mu.Unlock()
		if r.Method == "HEAD" || r.Method == "GET" {
			if current == "" {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			w.Header().Set("ETag", rev)
			if r.Method == "GET" {
				_, _ = io.WriteString(w, current)
			}
			return
		}
		if r.Method != "PUT" {
			t.Errorf("unexpected method %s", r.Method)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if simulateRace {
			simulateRace = false
			current, rev = inkSnapshotA, `"race"`
		}
		if !(current == "" && r.Header.Get("If-None-Match") == "*") &&
			!(current != "" && r.Header.Get("If-Match") == rev) {
			w.WriteHeader(http.StatusPreconditionFailed)
			return
		}
		body, _ := io.ReadAll(r.Body)
		current = string(body)
		writes++
		rev = `"rev` + string(rune('0'+writes)) + `"`
		w.Header().Set("ETag", rev)
		w.WriteHeader(http.StatusCreated)
	}))
	defer server.Close()

	q := inkSyncRequest{Action: "push", Provider: "webdav", Endpoint: server.URL + "/remote/砚记.json", Username: "tester", Password: "only-fixture", Snapshot: inkSnapshotA}
	client := server.Client()
	first, err := runInkRemote(client, q)
	if err != nil || first.Revision != `"rev1"` {
		t.Fatalf("first push: %+v %v", first, err)
	}
	q.Snapshot = inkSnapshotB
	if _, err := runInkRemote(client, q); err == nil {
		t.Fatal("default unexpectedly replaced remote")
	}
	q.Action = "pull"
	got, err := runInkRemote(client, q)
	if err != nil || got.Snapshot != inkSnapshotA || got.Revision != first.Revision {
		t.Fatalf("pull: %+v %v", got, err)
	}
	q.Action, q.Revision = "push", got.Revision
	if _, err := runInkRemote(client, q); err != nil {
		t.Fatalf("explicit replace: %v", err)
	}
	if _, err := runInkRemote(client, q); err == nil {
		t.Fatal("stale revision unexpectedly accepted")
	}
	q.Revision = `"rev2"`
	mu.Lock()
	simulateRace = true
	mu.Unlock()
	if _, err := runInkRemote(client, q); err == nil || !strings.Contains(err.Error(), "412") {
		t.Fatalf("race: %v", err)
	}
	q.Action = "pull"
	got, err = runInkRemote(client, q)
	if err != nil || got.Revision != `"race"` || got.Snapshot != inkSnapshotA {
		t.Fatalf("remote after race: %+v %v", got, err)
	}
}

func TestInkSyncSigV4AWSTestVector(t *testing.T) {
	r, _ := http.NewRequest("GET", "https://examplebucket.s3.amazonaws.com/test.txt", nil)
	r.Header.Set("Range", "bytes=0-9")
	q := inkSyncRequest{Region: "us-east-1", AccessKey: "AKIAIOSFODNN7EXAMPLE", SecretKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"}
	now := time.Date(2013, 5, 24, 0, 0, 0, 0, time.UTC)
	if err := signInkS3(r, q, nil, now); err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(r.Header.Get("Authorization"), "=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41") {
		t.Fatalf("published AWS test vector mismatch: %s", r.Header.Get("Authorization"))
	}
}

func TestInkSyncS3HTTPSCanonicalPathAndHeader(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.RequestURI != "/bucket/%E7%A0%9A%20%E8%AE%B0%2B.json" || r.Header.Get("X-Amz-Security-Token") != "fixture/session" {
			t.Errorf("bad canonical path or missing session token: %s", r.RequestURI)
		}
		auth := r.Header.Get("Authorization")
		if !strings.Contains(auth, "/test-1/s3/aws4_request") || !strings.Contains(auth, "x-amz-security-token") || strings.Contains(auth, "secret") {
			t.Error("missing signed scope/token or leaked secret")
		}
		if r.Method == "HEAD" {
			w.WriteHeader(404)
			return
		}
		if r.Method != "PUT" || r.Header.Get("If-None-Match") != "*" || !strings.Contains(auth, "if-none-match") {
			t.Error("no signed conditional PUT")
		}
		b, _ := io.ReadAll(r.Body)
		if !bytes.Equal(b, []byte(inkSnapshotA)) || r.Header.Get("X-Amz-Content-Sha256") != syncSHA256(b) {
			t.Error("payload hash incorrect")
		}
		w.WriteHeader(200)
	}))
	defer server.Close()
	q := inkSyncRequest{Action: "push", Provider: "s3", Endpoint: server.URL + "/bucket/砚 记+.json", Region: "test-1", AccessKey: "access", SecretKey: "secret-field", SessionToken: "fixture/session", Snapshot: inkSnapshotA}
	if _, err := runInkRemote(server.Client(), q); err != nil {
		t.Fatal(err)
	}
}

func TestInkSyncURLAndSnapshotRejections(t *testing.T) {
	for _, u := range []string{"http://example.invalid/vault.json", "https://user@example.invalid/vault.json", "https://example.invalid/", "https://example.invalid/%2E%2e/vault.json", "https://example.invalid/x%2Fy.json", "https://example.invalid/vault.json?a=secret"} {
		if _, err := endpointForSync(u); err == nil {
			t.Fatalf("unexpected endpoint acceptance: %s", u)
		}
	}
	for _, tag := range []string{"W/\"weak\"", "*", "\"other\",\"value\"", "\"a\r\nb\""} {
		if validETag(tag) {
			t.Fatalf("invalid ETag accepted: %q", tag)
		}
	}
	for _, s := range []string{"{}", `{"kind":"inkstone-vault","version":1,"notes":null}`, `{"kind":"inkstone-vault","version":1,"notes":[]} aside`} {
		if validateSyncSnapshot(s) == nil {
			t.Fatalf("accepted invalid snapshot %s", s)
		}
	}
	if !errors.Is(syncHTTPClient().CheckRedirect(nil, nil), http.ErrUseLastResponse) {
		t.Fatal("production redirect not refused")
	}
}

func TestInkSyncRealGitLooseRepo(t *testing.T) {
	root := t.TempDir()
	first, err := runInkGit(root, inkSyncRequest{Action: "git-save", Snapshot: inkSnapshotA, Message: "版本甲"})
	if err != nil || first.Commit == "" {
		t.Fatalf("first commit: %+v %v", first, err)
	}
	same := strings.TrimSuffix(inkSnapshotA, "}") + `,"exportedAt":"different timestamp"}`
	next, err := runInkGit(root, inkSyncRequest{Action: "git-save", Snapshot: same, Message: "unchanged"})
	if err != nil || !next.Unchanged || next.Commit != first.Commit {
		t.Fatalf("identical commit detection: %+v %v", next, err)
	}
	second, err := runInkGit(root, inkSyncRequest{Action: "git-save", Snapshot: inkSnapshotB, Message: "第二次修改"})
	if err != nil || second.Commit == first.Commit {
		t.Fatalf("second commit: %+v %v", second, err)
	}
	l, err := runInkGit(root, inkSyncRequest{Action: "git-log"})
	if err != nil || len(l.Commits) != 2 || l.Commits[1].ID != first.Commit || l.Commits[0].Message != "第二次修改" {
		t.Fatalf("git-log: %+v %v", l, err)
	}
	p, err := runInkGit(root, inkSyncRequest{Action: "git-read", Commit: first.Commit})
	if err != nil || !json.Valid([]byte(p.Snapshot)) || !strings.Contains(p.Snapshot, "试验笔记甲") {
		t.Fatalf("git-read: %+v %v", p, err)
	}
	if _, err := runInkGit(root, inkSyncRequest{Action: "git-read", Commit: "../../not-an-object"}); err == nil {
		t.Fatal("invalid commit accepted")
	}
	git, err := exec.LookPath("git")
	if err != nil {
		t.Log("git unavailable; object validation above passed")
		return
	}
	for _, args := range [][]string{{"fsck", "--full", "--strict"}, {"show", "main:vault.json"}} {
		cmd := exec.Command(git, append([]string{"--git-dir", first.Path}, args...)...)
		cmd.Env = append(os.Environ(), "GIT_CONFIG_NOSYSTEM=1")
		b, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("native git %v: %v %s", args, err, b)
		}
		if args[0] == "show" && !bytes.Contains(b, []byte("试验笔记乙")) {
			t.Fatalf("wrong Git version: %s", b)
		}
	}
	lock := filepath.Join(first.Path, "refs", "heads", "main.lock")
	if err := os.WriteFile(lock, []byte("fixture"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := runInkGit(root, inkSyncRequest{Action: "git-save", Snapshot: inkSnapshotA}); err == nil {
		t.Fatal("ignored concurrent lock")
	}
}
