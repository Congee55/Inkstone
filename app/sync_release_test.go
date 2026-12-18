package main

// Desktop sync regression tests: temporary vaults, a loopback TLS server and
// local Git objects only. No live account, production server or OS credentials.
import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestDelta26CancelledProbe(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	propagated := false
	c := &http.Client{Transport: inkTransport(func(r *http.Request) (*http.Response, error) {
		cancel()
		select {
		case <-r.Context().Done():
			propagated = true
		case <-time.After(150 * time.Millisecond):
		}
		return nil, context.Canceled
	})}
	d := deltaServiceFor(t, c)
	q := deltaQ("webdav")
	q.Action = "delta-check"
	if _, err := d.run(ctx, q); err == nil || !propagated {
		t.Fatalf("停止未传递给只读连接测试：%v", err)
	}
}

func TestDelta26AuthorizationLifetime(t *testing.T) {
	for _, name := range []string{"rotated-password", "rotated-session", "changed-token", "replayed", "superseded"} {
		t.Run(name, func(t *testing.T) {
			provider := "webdav"
			if name == "rotated-session" {
				provider = "s3"
			}
			q := deltaQ(provider)
			if name == "changed-token" {
				q = inkSyncRequest{Provider: "github", Endpoint: "owner/repo", VaultID: "vault-01", Branch: "main", Token: "synthetic-only"}
			}
			if provider == "s3" {
				q.Region = "test"
				q.AccessKey = "test-public"
				q.SecretKey = "test-secret"
				q.SessionToken = "temporary-1"
			}
			calls := 0
			c := &http.Client{Transport: inkTransport(func(*http.Request) (*http.Response, error) {
				calls++
				return nil, errors.New("synthetic offline transport")
			})}
			d := deltaServiceFor(t, c)
			deltaFixture(t, d.store, 1, "示例", false, "")
			q.Action = "delta-prepare"
			r, err := d.run(context.Background(), q)
			if err != nil {
				t.Fatal(err)
			}
			q.DeltaTicket = r.Delta.Ticket
			switch name {
			case "rotated-password":
				q.Password = "rotated"
			case "rotated-session":
				q.SessionToken = "temporary-2"
			case "changed-token":
				q.Token = "replacement-only"
			case "replayed":
				q.Action = "delta-push"
				if _, e := d.run(context.Background(), q); e == nil || calls != 1 {
					t.Fatal("the approved attempt should have reached our offline fixture", e)
				}
				calls = 0
			case "superseded":
				if _, e := d.run(context.Background(), q); e != nil {
					t.Fatal(e)
				}
			}
			q.Action = "delta-push"
			if _, e := d.run(context.Background(), q); !errors.Is(e, errDeltaChanged) || calls != 0 {
				t.Fatalf("旧确认仍访问网络：requests=%d, error=%v", calls, e)
			}
		})
	}
}

func TestDelta26LostManifest(t *testing.T) {
	f, d, q := newDeltaHTTPS(t, "webdav")
	deltaFixture(t, d.store, 1, "已提交", false, "")
	if _, e := deltaSend(d, q); e != nil {
		t.Fatal(e)
	}
	f.reset()
	f.mu.Lock()
	delete(f.objects, deltaName)
	f.mu.Unlock()
	q.Action = "delta-pull"
	if v, e := d.run(context.Background(), q); e == nil {
		t.Fatalf("误报为初次同步：%s", v.Info)
	}
	if _, e := deltaSend(d, q); e == nil {
		t.Fatal("清单丢失后仍允许上传")
	}
	if n, _ := f.totals(); n != 0 {
		t.Fatal("unexpected writes", n)
	}
}

func TestDelta26LostGitRef(t *testing.T) {
	d := deltaServiceFor(t, nil)
	q := deltaQ("git")
	deltaFixture(t, d.store, 1, "旧提交", false, "")
	r, e := deltaSend(d, q)
	if e != nil {
		t.Fatal(e)
	}
	head := filepath.Join(r.Path, "refs", "heads", "main")
	if e := os.Rename(head, head+".test-backup"); e != nil {
		t.Fatal(e)
	}
	deltaFixture(t, d.store, 2, "新版本", false, "")
	if _, e = deltaSend(d, q); e == nil {
		t.Fatal("本地已知版本库分支丢失，仍创建了没有父提交的新历史")
	}
	if _, e := os.Stat(head); !os.IsNotExist(e) {
		t.Fatal("unexpected ref", e)
	}
}

func TestDelta26DamagedGitObject(t *testing.T) {
	for _, change := range []bool{false, true} {
		d := deltaServiceFor(t, nil)
		q := deltaQ("git")
		deltaFixture(t, d.store, 1, "初稿", false, "")
		r, e := deltaSend(d, q)
		if e != nil {
			t.Fatal(e)
		}
		g, e := openDeltaGit(d.dir, q.VaultID, "", "")
		if e != nil {
			t.Fatal(e)
		}
		sha := g.files[deltaAsset(syncSHA256([]byte("same-content-asset"))+".txt")]
		path := filepath.Join(r.Path, "objects", sha[:2], sha[2:])
		if e = os.WriteFile(path, []byte("truncated"), 0600); e != nil {
			t.Fatal(e)
		}
		if change {
			deltaFixture(t, d.store, 2, "修改正文", false, "")
		}
		if _, e := deltaSend(d, q); e == nil {
			t.Errorf("已损坏的 Git 资源仍被复用，变更正文=%v", change)
		}
		if got, e := g.repo.head(); e != nil || got != r.Commit {
			t.Fatal("提交引用不应前移", e)
		}
	}
}

func TestDelta26CorruptSharedAsset(t *testing.T) {
	f, d, q := newDeltaHTTPS(t, "webdav")
	deltaFixture(t, d.store, 1, "正常", false, "")
	if _, e := deltaSend(d, q); e != nil {
		t.Fatal(e)
	}
	f.reset()
	old := []byte("same-content-asset")
	path := filepath.Join(d.store.root, attachmentDir, syncSHA256(old)+".txt")
	if e := os.WriteFile(path, bytes.Repeat([]byte{'x'}, len(old)), 0600); e != nil {
		t.Fatal(e)
	}
	if out, e := deltaSend(d, q); e == nil {
		t.Fatalf("等长损坏未阻止同步：%s", out.Info)
	}
	if n, _ := f.totals(); n != 0 {
		t.Fatal("unexpected writes", n)
	}
}

func TestDelta26RotationDiscardsProofAndPreview(t *testing.T) {
	f, d, q := newDeltaHTTPS(t, "s3")
	deltaFixture(t, d.store, 1, "正常", false, "")
	if _, e := deltaSend(d, q); e != nil {
		t.Fatal(e)
	}
	q.Action = "delta-pull"
	r, e := d.run(context.Background(), q)
	if e != nil {
		t.Fatal(e)
	}
	q.DeltaTicket = r.Delta.Ticket
	q.SessionToken = "renewed"
	q.Action = "delta-ready"
	if _, e := d.run(context.Background(), q); !errors.Is(e, errDeltaChanged) {
		t.Error("复用了其他授权的拉取预览", e)
	}
	f.setFault(false, false, true)
	old := f.manifest()
	deltaFixture(t, d.store, 2, "改稿", false, "")
	if _, e = deltaSend(d, q); e == nil || !strings.Contains(e.Error(), "只允许读取") {
		t.Error("缓存跨授权复用，未验证条件写入", e)
	}
	if !bytes.Equal(old, f.manifest()) {
		t.Fatal("无条件写入覆盖了清单")
	}
}
func TestDelta26TableAlignment(t *testing.T) {
	for _, kind := range []string{"tableHeader", "tableCell", "paragraph"} {
		for _, align := range []any{nil, "left", "center", "right", 42, "invalid"} {
			child := map[string]any{"type": kind, "attrs": map[string]any{"align": align}}
			n := deltaBody{ID: "table-row", Schema: 2, Doc: map[string]any{"type": "doc", "content": []any{child}}}
			_, _, err := deltaContent(n)
			valid := kind != "paragraph" && align != 42 && align != "invalid"
			if (err == nil) != valid {
				t.Fatalf("kind=%q align=%v: %v", kind, align, err)
			}
		}
	}
}

func TestDelta26InconsistentTransfer(t *testing.T) {
	for _, mode := range []string{"wrong-size", "manifest-changed-during-download"} {
		t.Run(mode, func(t *testing.T) {
			remote, a, q := newDeltaHTTPS(t, "webdav")
			deltaFixture(t, a.store, 1, "校验附件", false, "")
			if _, e := deltaSend(a, q); e != nil {
				t.Fatal(e)
			}
			m, e := decodeDelta(remote.manifest())
			if e != nil {
				t.Fatal(e)
			}
			c := *a.client
			if mode == "wrong-size" {
				remote.mu.Lock()
				for id, entry := range m.Notes {
					raw := remote.objects[deltaFile(entry.Hash)]
					newRaw := bytes.ReplaceAll(raw, []byte(`"size":18`), []byte(`"size":19`))
					if bytes.Equal(newRaw, raw) {
						remote.mu.Unlock()
						t.Fatal("expected fixture size changed")
					}
					entry.Hash = syncSHA256(newRaw)
					remote.objects[deltaFile(entry.Hash)] = newRaw
					m.Notes[id] = entry
				}
				remote.objects[deltaName] = deltaJSON(m)
				remote.mu.Unlock()
			} else {
				orig := c.Transport
				c.Transport = inkTransport(func(r *http.Request) (*http.Response, error) {
					v, e := orig.RoundTrip(r)
					if strings.Contains(r.URL.Path, "asset-") {
						remote.mu.Lock()
						m.Generation++
						remote.objects[deltaName] = deltaJSON(m)
						remote.mu.Unlock()
					}
					return v, e
				})
			}
			b := deltaServiceFor(t, &c)
			if e := b.store.writeVault(vaultPatch{Meta: []byte(`{"vaultId":"vault-02","serial":1,"folders":["测试"]}`), Notes: []json.RawMessage{[]byte(`{"id":"other","schemaVersion":2,"doc":{"type":"doc","content":[]}}`)}}); e != nil {
				t.Fatal(e)
			}
			q.VaultID = "vault-02"
			q.Action = "delta-pull"
			result, e := b.run(context.Background(), q)
			if e != nil {
				t.Fatal(e)
			}
			q.DeltaTicket = result.Delta.Ticket
			q.Action = "delta-ready"
			_, err := b.run(context.Background(), q)
			if err == nil || b.preview != nil && b.preview.ready {
				t.Fatalf("invalid transfer was declared ready: %s", mode)
			}
		})
	}
}

func TestDelta26CancelledLegacyReads(t *testing.T) {
	for _, provider := range []string{"webdav", "s3", "github", "gitee"} {
		t.Run(provider, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			seen := false
			c := &http.Client{Transport: inkTransport(func(r *http.Request) (*http.Response, error) {
				cancel()
				select {
				case <-r.Context().Done():
					seen = true
				case <-time.After(200 * time.Millisecond):
				}
				return nil, context.Canceled
			})}
			q := deltaQ(provider)
			q.Action = "pull"
			if provider == "s3" {
				q.AccessKey = "test"
				q.SecretKey = "fixture"
				q.Region = "test-1"
			}
			if provider == "github" || provider == "gitee" {
				q.Endpoint = "owner/repo"
				q.Token = "fixture-only"
			}
			_, e := runInkRemoteContext(ctx, c, q, nil)
			if e == nil || !seen || !strings.Contains(e.Error(), "停止") {
				t.Fatal("cancelled read", seen, e)
			}
		})
	}
}
