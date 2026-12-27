//go:build windows

package main

import (
	u "inkstone/syncadapters/client"
	"testing"
)

func TestWriteHoldScope38(t *testing.T) {
	base := u.Request{Op: "commit", Provider: "webdav", Local: "fixture-safe"}
	r := u.Reply{WritePhase38: "manifest", Error: "fixture"}
	for _, phase := range []string{"manifest", "confirm", "checkpoint", "check", "body", "parts", "prepare", ""} {
		rr := r
		rr.WritePhase38 = phase
		if needsWriteHold38(base, rr) != (phase == "confirm" || phase == "manifest" || phase == "checkpoint") {
			t.Fatal(phase)
		}
	}
	for _, mod := range []func(*u.Request){func(q *u.Request) { q.Local = "../x" }, func(q *u.Request) { q.ReviewID = "outside" }, func(q *u.Request) { q.BackupID = "outside" }, func(q *u.Request) { q.Target = &u.Request{} }, func(q *u.Request) { q.Rollback = &u.Request{} }, func(q *u.Request) { q.Op = "scan" }, func(q *u.Request) { q.ReadOnly = true }, func(q *u.Request) { q.Provider = "s3" }} {
		q := base
		mod(&q)
		if needsWriteHold38(q, r) {
			t.Fatal("hold escaped scope")
		}
	}
	r.ErrorKind = "stale-position"
	if needsWriteHold38(base, r) {
		t.Fatal("normal CAS recheck held")
	}
	r.ErrorKind = ""
	r.Error = ""
	if needsWriteHold38(base, r) {
		t.Fatal("success held")
	}
}
