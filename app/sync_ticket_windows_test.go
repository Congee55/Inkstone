//go:build windows

package main

import (
	u "inkstone/syncadapters/client"
	"testing"
	"time"
)

func TestDesktopSyncReceiptCannotBeDisplaced(t *testing.T) {
	b := takeoverBinder{}
	stop, e := bindInkstoneSync(b, t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	defer stop()
	start := b["inkSyncStart"].(func(inkSyncRequest) inkSyncTicket)
	poll := b["inkSyncPoll"].(func(string) *inkSyncReply)
	q := inkSyncRequest{Action: "unified", VaultID: "fixture", Unified: []byte(`{"Local":"fixture","Op":"persistent-state"}`)}
	j := start(q)
	if j.ID == "" {
		t.Fatal(j.Error)
	}
	// Normally this local-only operation finishes well before the renderer's next poll.
	time.Sleep(150 * time.Millisecond)
	next := start(q)
	if next.ID != "" || next.ErrorKind != "native-busy" {
		t.Fatal("unpolled result displaced")
	}
	var r *inkSyncReply
	for stop := time.Now().Add(time.Second); time.Now().Before(stop) && r == nil; {
		r = poll(j.ID)
		time.Sleep(time.Millisecond)
	}
	if r == nil || !r.OK {
		t.Fatal("receipt lost")
	}
	if old := poll(j.ID); old == nil || old.ErrorKind != "sync-timeout" {
		t.Fatal("consumed receipt must not look like success")
	}
	if final := b.call(t, q); !final.OK {
		t.Fatal("bridge did not reopen")
	}
}
func TestDesktopPauseIsScopedAndDurable(t *testing.T) {
	d := t.TempDir()
	b := takeoverBinder{}
	stop, e := bindInkstoneSync(b, d)
	if e != nil {
		t.Fatal(e)
	}
	pause := b["inkSyncPauseNow"].(func(string, bool) inkSyncReply)
	for _, args := range []struct {
		local   string
		confirm bool
	}{{"fixture", false}, {"../bad", true}, {"", true}} {
		if pause(args.local, args.confirm).OK {
			t.Fatal("invalid control accepted")
		}
	}
	if r := pause("fixture", true); !r.OK || !r.Unified.(u.Reply).Paused {
		t.Fatal("hold failed", r.Error)
	}
	for _, op := range []string{"read", "scan", "get", "has", "watch", "index-preview32"} {
		if !cancellableForegroundRead(op) {
			t.Fatal(op)
		}
	}
	for _, op := range []string{"commit", "put", "put-batch", "backup", "rotate", "create", "join", "persistent-start", "backup-plan30-run"} {
		if cancellableForegroundRead(op) {
			t.Fatal("uncertain write must settle", op)
		}
	}
	stop()
	b = takeoverBinder{}
	stop, e = bindInkstoneSync(b, d)
	if e != nil {
		t.Fatal(e)
	}
	defer stop()
	if r := b.req(t, "persistent-state", "fixture"); !r.OK || !r.Unified.(u.Reply).Paused {
		t.Fatal("not held after restart")
	}
	if r := b.req(t, "persistent-state", "other-fixture"); !r.OK || r.Unified.(u.Reply).Paused {
		t.Fatal("wrong scope held")
	}
}
