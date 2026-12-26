package syncadapters

import (
	"bytes"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"strings"

	core "inkstone/synccore"
)

const MaxObjectSize = int64(1 << 40)
const maxListEntries = 100000
const maxListDirs = 2048

func validSegment(s string) bool {
	if len(s) < 1 || len(s) > 240 || s[0] == '.' || s[len(s)-1] == '.' {
		return false
	}
	for _, c := range s {
		if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-' || c == '_' || c == '.') {
			return false
		}
	}
	stem := strings.SplitN(s, ".", 2)[0]
	switch stem {
	case "con", "nul", "prn", "aux", "com0", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9", "lpt0", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9":
		return false
	}
	return true
}
func validKey(k string) bool {
	if len(k) > 1024 {
		return false
	}
	for _, s := range strings.Split(k, "/") {
		if !validSegment(s) {
			return false
		}
	}
	return true
}
func listDir(prefix string) (string, error) {
	if prefix == "" {
		return "", nil
	}
	d := strings.TrimSuffix(prefix, "/")
	if !validKey(d) {
		return "", fmt.Errorf("invalid synchronization directory")
	}
	return d, nil
}

type conditionalBackend interface {
	Get(context.Context, string) (io.ReadCloser, core.ObjectInfo, error)
	List(context.Context, string) ([]string, error)
	Put(context.Context, string, io.Reader, int64, *string) (core.ObjectInfo, error)
}

// A provider deliberately rejected writable setup for lack of conditional writes.
var ErrWeakStore = fmt.Errorf("provider cannot protect concurrent writes: %w", core.ErrUnsupported)

type probeCleaner interface {
	removeProbe(context.Context, string, string) error
}

type Capability struct {
	Read, Write, StrongValidator, ConditionalWrites, Readback, Enumeration bool
}

// Probe writes only a unique scratch object under probes/ in the user-selected sync root.
// No note, vault identity, or device head is touched. Cleanup is conditional and best effort.
func Probe(ctx context.Context, b conditionalBackend) (result Capability, err error) {
	rc, _, vaultErr := b.Get(ctx, "meta/vault.json")
	if vaultErr == nil {
		rc.Close()
		return result, fmt.Errorf("capability probe requires a separate disposable namespace")
	}
	if !errors.Is(vaultErr, core.ErrNotFound) {
		return result, fmt.Errorf("cannot establish an empty probe namespace: %w", vaultErr)
	}
	id := "probes/" + strings.ToLower(rand.Text())
	initial := []byte("inkstone capability probe v1: initial")
	// Same-size edits are common. A validator derived only from size or coarse mtime is unsafe.
	winner := []byte("inkstone capability probe v1: updated")
	absent := ""
	keys, err := b.List(ctx, "probes/")
	if err != nil {
		return result, fmt.Errorf("read probe directory: %w", err)
	}
	for _, k := range keys {
		if k == id {
			return result, core.ErrIntegrity
		}
	}
	result.Read = true
	if _, err = b.Put(ctx, id, bytes.NewReader(initial), int64(len(initial)), &absent); err != nil {
		return result, fmt.Errorf("conditional probe creation: %w", err)
	}
	result.Write = true
	var etag string
	defer func() {
		if clean, ok := b.(probeCleaner); ok && etag != "" {
			if cleanupErr := clean.removeProbe(ctx, id, etag); cleanupErr != nil && err == nil {
				err = fmt.Errorf("clean up scratch probe: %w", cleanupErr)
			}
		}
	}()
	read := func(expect []byte) (string, error) {
		f, info, err := b.Get(ctx, id)
		if err != nil {
			return "", err
		}
		defer f.Close()
		got, err := io.ReadAll(io.LimitReader(f, int64(len(expect)+1)))
		if err != nil {
			return "", err
		}
		if !bytes.Equal(got, expect) {
			return "", core.ErrIntegrity
		}
		if info.Validator == "" {
			return "", ErrWeakStore
		}
		return info.Validator, nil
	}
	etag, err = read(initial)
	if err != nil {
		return result, fmt.Errorf("read back initial probe: %w", err)
	}
	result.StrongValidator = true
	_, err = b.Put(ctx, id, bytes.NewReader(winner), int64(len(winner)), &absent)
	if !errors.Is(err, core.ErrPrecondition) {
		if err != nil {
			return result, fmt.Errorf("exclusive creation probe unavailable: %w", err)
		}
		return result, fmt.Errorf("exclusive creation did not reject existing object: %w", ErrWeakStore)
	}
	stale := etag
	if _, err = b.Put(ctx, id, bytes.NewReader(winner), int64(len(winner)), &stale); err != nil {
		return result, fmt.Errorf("commit probe winner: %w", err)
	}
	etag, err = read(winner)
	if err != nil {
		return result, fmt.Errorf("cannot read committed probe winner: %w", err)
	}
	if etag == stale {
		return result, fmt.Errorf("equal-size replacement did not advance validator: %w", ErrWeakStore)
	}
	_, err = b.Put(ctx, id, bytes.NewReader(initial), int64(len(initial)), &stale)
	if !errors.Is(err, core.ErrPrecondition) {
		if err != nil {
			return result, fmt.Errorf("stale replacement probe unavailable: %w", err)
		}
		return result, fmt.Errorf("stale writer was not rejected: %w", ErrWeakStore)
	}
	result.ConditionalWrites = true
	got, err := read(winner)
	if err != nil || got != etag {
		return result, fmt.Errorf("winning bytes changed after stale write: %w", core.ErrIntegrity)
	}
	// Two simultaneous equal-length replacements, followed by verification of
	// the actual winning bytes. This is a live observation, not a guarantee about
	// an arbitrary upstream sync client or every future server implementation.
	type attempt struct {
		index int
		err   error
	}
	start := make(chan struct{})
	done := make(chan attempt, 2)
	baseTag := etag
	versions := [][]byte{[]byte("inkstone capability probe v1: write-A"), []byte("inkstone capability probe v1: write-B")}
	for i, v := range versions {
		go func() {
			<-start
			_, e := b.Put(ctx, id, bytes.NewReader(v), int64(len(v)), &baseTag)
			done <- attempt{i, e}
		}()
	}
	close(start)
	completed := []attempt{<-done, <-done}
	win := -1
	rejected := 0
	for _, a := range completed {
		if a.err == nil {
			if win != -1 {
				return result, fmt.Errorf("simultaneous commits both acknowledged: %w", ErrWeakStore)
			}
			win = a.index
			continue
		}
		if errors.Is(a.err, core.ErrPrecondition) {
			rejected++
			continue
		}
		if errors.Is(a.err, ErrBusy) {
			// A non-blocking filesystem lock may have rejected the overlapping put.
			// The same client must still be unable to publish the original stale tag after it releases.
			v := versions[a.index]
			_, e := b.Put(ctx, id, bytes.NewReader(v), int64(len(v)), &baseTag)
			if errors.Is(e, core.ErrPrecondition) {
				rejected++
				continue
			}
			if e != nil {
				return result, fmt.Errorf("repeat stale probe: %w", e)
			}
			return result, fmt.Errorf("old version accepted after lock release: %w", ErrWeakStore)
		}
		return result, fmt.Errorf("simultaneous probe unavailable: %w", a.err)
	}
	if win < 0 || rejected != 1 {
		return result, fmt.Errorf("no observable unique winner: %w", ErrWeakStore)
	}
	etag, err = read(versions[win])
	if err != nil {
		return result, err
	}
	if etag == baseTag {
		return result, ErrWeakStore
	}
	result.Readback = true
	keys, err = b.List(ctx, "probes/")
	if err != nil {
		return result, fmt.Errorf("enumerate probe directory: %w", err)
	}
	for _, k := range keys {
		if k == id {
			result.Enumeration = true
			return result, nil
		}
	}
	return result, fmt.Errorf("successful writes not visible to enumeration: %w", ErrWeakStore)
}
