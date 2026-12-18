package main

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"strings"
	"testing"
)

// Non-Windows runs use an authenticated substitute, not a DPAPI simulation.
// The Windows-only test exercises the same cases with the actual OS codec.
func testSyncStore(t *testing.T) *syncProfileStore {
	t.Helper()
	block, err := aes.NewCipher(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	gcm, err := cipher.NewGCMWithRandomNonce(block)
	if err != nil {
		t.Fatal(err)
	}
	return &syncProfileStore{dir: t.TempDir(),
		protect:   func(b, scope []byte) ([]byte, error) { return gcm.Seal(nil, nil, b, scope), nil },
		unprotect: func(b, scope []byte) ([]byte, error) { return gcm.Open(nil, nil, b, scope) }}
}
func TestInkSyncProfiles(t *testing.T) {
	exerciseSyncStore(t, testSyncStore(t))
}

func exerciseSyncStore(t *testing.T, s *syncProfileStore) {
	t.Helper()
	const secret = "credential-only-for-this-test"
	for _, q := range []inkSyncRequest{
		{Provider: "webdav", Endpoint: "https://fixture.test/notes/", Username: "test-name", Password: secret, Directory: true},
		{Provider: "s3", Endpoint: "https://fixture.test/bucket/notes.json", Region: "test-1", AccessKey: "test-id", SecretKey: secret, SessionToken: "session-only-for-this-test", Split: true},
		{Provider: "github", Endpoint: "owner/repo", Branch: "main", Token: secret},
		{Provider: "gitee", Endpoint: "owner/repo", Branch: "main", Token: secret},
	} {
		t.Run(q.Provider, func(t *testing.T) {
			in := inkSyncRequest{Action: "profile-load", Provider: q.Provider}
			if first, err := s.manage(in); err != nil || first.Profile != nil {
				t.Fatal("non-empty initial profile", err)
			}
			q.Action = "profile-save"
			q.Remember = true
			q.Snapshot = "not-a-credential-or-profile"
			q.Message = "not-for-a-profile-either"
			got, err := s.manage(q)
			if err != nil || got.Profile == nil || !got.Profile.Remember {
				t.Fatal("save failed", err)
			}
			view := *got.Profile
			if view.Provider != q.Provider || view.Directory != q.Directory || view.Split != q.Split || view.Branch != q.Branch || view.Username != q.Username || view.AccessKey != q.AccessKey {
				t.Fatal("bad public profile")
			}
			path, scope, _ := s.target(q.Provider)
			raw, err := os.ReadFile(path)
			if err != nil || len(raw) == 0 || bytes.Contains(raw, []byte(secret)) || bytes.Contains(raw, []byte(q.Endpoint)) {
				t.Fatal("plaintext or missing record")
			}
			plain, err := s.unprotect(raw, scope)
			if err != nil || bytes.Contains(plain, []byte(q.Snapshot)) || bytes.Contains(plain, []byte(q.Message)) {
				t.Fatal("unrelated payload persisted")
			}
			clear(plain)
			reopened := &syncProfileStore{dir: s.dir, protect: s.protect, unprotect: s.unprotect}
			loaded, err := reopened.manage(in)
			if err != nil || loaded.Profile == nil || *loaded.Profile != view {
				t.Fatal("restart did not restore settings", err)
			}
			for _, reply := range []inkSyncReply{got, loaded} {
				b, _ := json.Marshal(reply)
				if bytes.Contains(b, []byte(secret)) || bytes.Contains(b, []byte("session-only-for-this-test")) || !bytes.Contains(b, []byte(view.Endpoint)) {
					t.Fatal("secret leaked or missing public information")
				}
			}
			if _, err := reopened.manage(inkSyncRequest{Action: "get-password", Provider: q.Provider}); err == nil {
				t.Fatal("unexpected plaintext getter")
			}
			request := inkSyncRequest{Action: "pull", Provider: q.Provider, Endpoint: view.Endpoint, Username: view.Username, Region: view.Region, AccessKey: view.AccessKey, Branch: view.Branch, UseStored: true}
			effective, err := reopened.resolve(request)
			if err != nil || effective.Token != q.Token || effective.Password != q.Password || effective.SecretKey != q.SecretKey || effective.SessionToken != q.SessionToken {
				t.Fatal("could not resolve saved credentials", err)
			}
			changed := request
			changed.Endpoint += "other"
			if _, err := reopened.resolve(changed); err == nil {
				t.Fatal("changed target reused saved credentials")
			}
			changed = request
			switch q.Provider {
			case "webdav":
				changed.Username = "another"
			case "s3":
				changed.Region = "test-2"
			default:
				changed.Branch = "other"
			}
			if _, err := reopened.resolve(changed); err == nil {
				t.Fatal("changed scope reused saved credentials")
			}
			changed = request
			changed.SessionToken = "another"
			if _, err := reopened.resolve(changed); err == nil {
				t.Fatal("mixed a manual and a saved secret")
			}
			request.Action = "profile-save"
			request.Remember = true
			if _, err := reopened.manage(request); err != nil {
				t.Fatal("failed to save same identity without plaintext", err)
			}
			q.Remember = false
			if got, err := reopened.manage(q); err != nil || got.Profile == nil || got.Profile.Remember {
				t.Fatal("settings-only save failed", err)
			}
			record, err := reopened.read(q.Provider)
			if err != nil || record == nil || record.Secrets != (syncProfileSecrets{}) {
				t.Fatal("opt-out left secrets")
			}
			if _, err := reopened.resolve(request); err == nil {
				t.Fatal("opt-out did not revoke use")
			}
			in.Action = "profile-forget"
			if _, err := reopened.manage(in); err != nil {
				t.Fatal("forget failed", err)
			}
			if _, err := os.Stat(path); !os.IsNotExist(err) {
				t.Fatal("profile was not removed")
			}
		})
	}
}

func TestInkSyncProfileRejectsTamperAndInvalidInput(t *testing.T) {
	s := testSyncStore(t)
	q := inkSyncRequest{Action: "profile-save", Provider: "webdav", Endpoint: "https://server.test/dav/", Username: "username", Password: "private-test", Remember: true}
	for _, url := range []string{"http://example.test/", "https://test:private@example.test/path/", "https://example.test/notes?token=private", "https://example.test/../notes"} {
		bad := q
		bad.Endpoint = url
		if _, err := s.manage(bad); err == nil || strings.Contains(err.Error(), "private") {
			t.Fatal("accepted invalid endpoint or leaked secret")
		}
	}
	for _, provider := range []string{"../s3", "git", "webdav/notes", ""} {
		bad := q
		bad.Provider = provider
		if _, err := s.manage(bad); err == nil {
			t.Fatal("unexpected provider accepted")
		}
	}
	if _, err := s.manage(q); err != nil {
		t.Fatal(err)
	}
	path, _, _ := s.target("webdav")
	alt, _, _ := s.target("s3")
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(alt, raw, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := s.read("s3"); err == nil {
		t.Fatal("wrong provider decrypted the copied profile")
	}
	raw[len(raw)-1] ^= 1
	if err := os.WriteFile(path, raw, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := s.read("webdav"); err == nil {
		t.Fatal("accepted tampered profile")
	}
	s.protect = func([]byte, []byte) ([]byte, error) { return nil, errors.New("private error") }
	if _, err := s.manage(q); err == nil || strings.Contains(err.Error(), "private") {
		t.Fatal("encryption error ignored or leaked")
	}
	after, err := os.ReadFile(path)
	if err != nil || !bytes.Equal(raw, after) {
		t.Fatal("encryption failure modified the existing record")
	}
}

func TestInkSyncSavedDefaultBranchCannotSwitch(t *testing.T) {
	s := testSyncStore(t)
	q := inkSyncRequest{Action: "profile-save", Provider: "github", Endpoint: "owner/repo", Token: "only-for-testing", Remember: true}
	if _, err := s.manage(q); err != nil {
		t.Fatal(err)
	}
	q.Action, q.Token, q.Branch, q.UseStored = "pull", "", "wrong", true
	effective, err := s.resolve(q)
	if err != nil || !effective.defaultBranch {
		t.Fatal("did not enforce the actual default branch", err)
	}
	reads := 0
	client := &http.Client{Transport: inkTransport(func(req *http.Request) (*http.Response, error) {
		reads++
		if req.Method != "GET" || req.URL.Path != "/repos/owner/repo" {
			t.Fatal("accessed wrong branch")
		}
		return mockedInkResponse(200, `{"private":true,"full_name":"owner/repo","default_branch":"main"}`), nil
	})}
	if _, err := runInkRemote(client, effective); err == nil || reads != 1 || !strings.Contains(err.Error(), "默认分支") {
		t.Fatal("did not reject wrong branch", err)
	}
}
