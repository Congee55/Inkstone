//go:build windows

package main

import (
	"bytes"
	"context"
	"encoding/json"
	u "inkstone/syncadapters/client"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Capture the exact native callbacks exposed to the shipping WebView, not an
// alternative migration API. All paths, remote objects and DPAPI records are fixtures.
type takeoverBinder map[string]any

func (b takeoverBinder) Bind(n string, f any) error { b[n] = f; return nil }
func (b takeoverBinder) Init(string)                {}
func (b takeoverBinder) call(t *testing.T, q inkSyncRequest) inkSyncReply {
	t.Helper()
	j := b["inkSyncStart"].(func(inkSyncRequest) inkSyncTicket)(q)
	if j.ID == "" {
		t.Fatal(j.Error)
	}
	for end := time.Now().Add(10 * time.Second); time.Now().Before(end); {
		if r := b["inkSyncPoll"].(func(string) *inkSyncReply)(j.ID); r != nil {
			return *r
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("no native result")
	return inkSyncReply{}
}
func (b takeoverBinder) req(t *testing.T, op, local string) inkSyncReply {
	raw, _ := json.Marshal(u.Request{Local: local, Op: op})
	return b.call(t, inkSyncRequest{Action: "unified", VaultID: local, Unified: raw})
}
func mustReadTakeover(t *testing.T, path string) []byte {
	t.Helper()
	v, e := os.ReadFile(path)
	if e != nil {
		t.Fatal(e)
	}
	return v
}
func TestTakeoverEntryUpgrade(t *testing.T) {
	for _, interrupted := range []bool{false, true} {
		_, d, q, _, _ := autoTestOpen(t, "webdav")
		ps := &syncProfileStore{dir: d.dir, protect: windowsAIKeyCodec(true), unprotect: windowsAIKeyCodec(false)}
		old := openSyncSchedule(d.dir, ps, func() *vaultStore { return d.store }, &syncGate{}, d.client)
		approved := autoTestProfile(t, ps, q)
		if e := old.configure(context.Background(), approved, time.Now()); e != nil {
			t.Fatal(e)
		}
		if !old.current().Enabled || !old.current().OnOpen {
			t.Fatal("fixture not active")
		}
		old.policy.InFlight = interrupted
		if e := old.save(old.policy); e != nil {
			t.Fatal(e)
		}
		original := mustReadTakeover(t, old.path())
		creds, _, _ := ps.target("webdav")
		secret := mustReadTakeover(t, creds)
		vault := filepath.Join(d.dir, "unchanged-note.txt")
		if e := os.WriteFile(vault, []byte("fixture only"), 0600); e != nil {
			t.Fatal(e)
		}
		for round := 0; round < 2; round++ {
			b := takeoverBinder{}
			stop, e := bindInkstoneSync(b, d.dir)
			if e != nil {
				t.Fatal(e)
			}
			if r := b.req(t, "backup-plan30-state", "fixture"); !r.OK {
				t.Fatal("backup dispatch blocked")
			} else if o, ok := r.Unified.(u.Reply); !ok || o.Enabled || !strings.Contains(o.Error, "未授权此备份计划") {
				t.Fatal("fresh backup must remain unenrolled")
			}
			if st := b["inkSyncTakeover"].(func(bool) takeoverState)(false); !st.Archived || st.Pending {
				t.Fatal(st)
			}
			b["inkSyncVaultReady"].(func() bool)()
			if st := b["inkSyncScheduleState"].(func() syncAutoStatus)(); st.Enabled || st.OffPending || st.Busy {
				t.Fatal(st)
			}
			for _, op := range []string{"schedule-enable", "schedule-run", "pair-pull", "pair-ready", "pair-ack"} {
				if got := b.call(t, inkSyncRequest{Action: op}); got.OK || !strings.Contains(got.Error, "旧版自动同步已停用") {
					t.Fatal(op, got.Error)
				}
			}
			for _, op := range []string{"persistent-state", "draft-info", "resume-on-open"} {
				r := b.req(t, op, "fixture")
				if !r.OK {
					t.Fatal(op, r.Error)
				}
				if o, ok := r.Unified.(u.Reply); !ok || o.Error != "" || o.Enabled {
					t.Fatal(op, "unexpected enrollment", o.Error)
				}
			}
			stop()
			if !bytes.Equal(original, mustReadTakeover(t, old.path()+".retired")) || !bytes.Equal(secret, mustReadTakeover(t, creds)) || string(mustReadTakeover(t, vault)) != "fixture only" {
				t.Fatal("loss")
			}
			if _, e = os.Stat(old.path()); !os.IsNotExist(e) {
				t.Fatal("active policy remains")
			}
		}
	}
}
func TestTakeoverRetryFailClosed(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, syncAutoFilename)
	if e := os.Mkdir(p, 0700); e != nil {
		t.Fatal(e)
	}
	b := takeoverBinder{}
	stop, e := bindInkstoneSync(b, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer stop()
	if !b["inkSyncTakeover"].(func(bool) takeoverState)(false).Pending {
		t.Fatal("unsafe directory accepted")
	}
	if got := b.req(t, "create", "fixture"); got.OK || got.Error != errTakeover.Error() {
		t.Fatal(got.Error)
	}
	if got := b.req(t, "backup-plan30-state", "fixture"); !got.OK {
		t.Fatal(got.Error)
	}
	if e = os.Remove(p); e != nil {
		t.Fatal(e)
	}
	// A corrupt, undecryptable policy must never be interpreted, discarded or replayed.
	for _, s := range []string{"bad-one", "bad-two", "bad-two", "bad-two"} {
		if e = os.WriteFile(p, []byte(s), 0600); e != nil {
			t.Fatal(e)
		}
		if st := b["inkSyncTakeover"].(func(bool) takeoverState)(true); st.Pending || !st.Archived {
			t.Fatal(st)
		}
	}
	if string(mustReadTakeover(t, p+".retired")) != "bad-one" {
		t.Fatal("original receipt lost")
	}
	files, _ := filepath.Glob(p + ".retired-*")
	if len(files) != 1 || string(mustReadTakeover(t, files[0])) != "bad-two" {
		t.Fatal("second receipt lost")
	}
	if got := b.req(t, "draft-info", "fixture"); !got.OK {
		t.Fatal(got.Error)
	}
}
func TestTakeoverKeepsVerifiedConnection(t *testing.T) {
	dir := t.TempDir()
	wp := &winResumeStore{dir: filepath.Join(dir, "unified-connections-v1"), protect: windowsAIKeyCodec(true), unprotect: windowsAIKeyCodec(false)}
	cfg := u.Request{Op: "join", Local: "fixture", Vault: "fixture-new-vault", Provider: "webdav", Endpoint: "https://example.invalid/fixture/", User: "fixture", Password: "fixture-only"}
	wp.verified = fromResumeRequest(cfg).hash()
	wp.verifiedUntil = time.Now().Add(time.Minute)
	cfg.Op = "persistent-start"
	cfg.Confirm = true
	cfg.ResumeOnOpen = true
	if r, _, _ := wp.scopeFor(&cfg); r.Error != "" || !r.Enabled {
		t.Fatal("seed verified connection", r.Error)
	}
	path := wp.name(cfg.Local)
	before := mustReadTakeover(t, path)
	if e := os.WriteFile(filepath.Join(dir, syncAutoFilename), []byte("legacy schedule"), 0600); e != nil {
		t.Fatal(e)
	}
	b := takeoverBinder{}
	stop, e := bindInkstoneSync(b, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer stop()
	for _, op := range []string{"persistent-state", "resume-on-open"} {
		r := b.req(t, op, cfg.Local)
		o, ok := r.Unified.(u.Reply)
		if !r.OK || !ok || o.Error != "" || !o.Enabled {
			t.Fatal(op, r.Error, o.Error)
		}
		if op == "resume-on-open" && (o.Config["ResumeHandle"] == "" || o.Config["Password"] != "") {
			t.Fatal("unexpected reconnect result")
		}
	}
	if !bytes.Equal(before, mustReadTakeover(t, path)) {
		t.Fatal("stored connection changed")
	}
}
