//go:build sync_fixture

package main

// Opt-in bridge for tests/sync-native-e2e.mjs only. It connects two temporary
// desktop vaults to one loopback TLS service. Address, synthetic credentials,
// actions and available fixture operations are fixed; never a live account.
import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

// The network and the response object are real. Truncate one confirmed
// attachment GET at the transport boundary, then block its readback retry
// until the test observes a live progress event in the actual renderer.
type fixtureInterruptedBody struct {
	io.Reader
	io.Closer
}
type fixtureEarlyEOF struct{}

func (fixtureEarlyEOF) Read([]byte) (int, error) { return 0, io.ErrUnexpectedEOF }

func TestSyncRendererFixture(t *testing.T) {
	if os.Getenv("INKSTONE_SYNC_FIXTURE") != "synthetic" {
		t.Skip("run tests/sync-native-e2e.mjs")
	}
	dav, a, remote := newDeltaHTTPS(t, "webdav")
	b := deltaServiceFor(t, a.client)
	var faultMu sync.Mutex
	armed := false
	interrupted := ""
	release := make(chan struct{})
	var released sync.Once
	transport := a.client.Transport
	a.client.Transport = inkTransport(func(r *http.Request) (*http.Response, error) {
		response, e := transport.RoundTrip(r)
		if e != nil || r.Method != "GET" || response.StatusCode != 200 || response.ContentLength <= 1 || !strings.Contains(r.URL.Path, "/asset-") {
			return response, e
		}
		faultMu.Lock()
		first := armed && interrupted == ""
		if first {
			interrupted = r.URL.Path
			armed = false
		}
		retry := !first && interrupted == r.URL.Path
		faultMu.Unlock()
		if first {
			response.Body = fixtureInterruptedBody{io.MultiReader(io.LimitReader(response.Body, response.ContentLength/2), fixtureEarlyEOF{}), response.Body}
		} else if retry {
			select {
			case <-release:
			case <-r.Context().Done():
				_ = response.Body.Close()
				return nil, r.Context().Err()
			}
		}
		return response, e
	})
	devices := map[string]*deltaService{"a": a, "b": b}
	assets := map[string]*assetBridge{"a": {}, "b": {}}
	profiles := map[string]*syncProfileStore{}
	schedules := map[string]*syncSchedule{}
	for device, d := range devices {
		p := testSyncStore(t)
		p.dir = d.dir
		profiles[device] = p
		id := device
		schedules[id] = openSyncSchedule(d.dir, p, func() *vaultStore { return devices[id].store }, &syncGate{}, d.client)
	}

	input := bufio.NewScanner(os.Stdin)
	input.Buffer(make([]byte, 4096), 8<<20)
	output := json.NewEncoder(os.Stdout)
	var pending sync.WaitGroup
	var outputMu sync.Mutex
	defer pending.Wait()
	defer released.Do(func() { close(release) })
	for input.Scan() {
		var q struct {
			Name, Device string
			Key          int
			Value        json.RawMessage
		}
		if err := json.Unmarshal(input.Bytes(), &q); err != nil {
			t.Fatal(err)
		}
		// The renderer polls schedule status even while the test holds a
		// response for EOF retry inspection. Blocking the scanner on that
		// read prevents syncReleaseRead ever reaching the worker. As on
		// Windows, both read-only snapshots are independently locked.
		if q.Name != "syncProgress" && q.Name != "syncScheduleStatus" && q.Name != "syncReleaseRead" && q.Name != "stop" {
			pending.Wait()
		}
		if q.Name == "stop" {
			return
		}
		d := devices[q.Device]
		if d == nil {
			t.Fatal("unknown device")
		}
		store := d.store
		schedule := schedules[q.Device]
		run := func() (any, error) {
			var id string
			_ = json.Unmarshal(q.Value, &id)
			switch q.Name {
			case "inkVaultIndex":
				return store.index()
			case "inkVaultWrite":
				var v vaultPatch
				if e := json.Unmarshal(q.Value, &v); e != nil {
					return nil, e
				}
				return store.writeVerified(v)
			case "inkVaultReadRefs":
				store.mu.Lock()
				defer store.mu.Unlock()
				b, e := store.readNoteBytes(id)
				if e != nil {
					return nil, e
				}
				return store.materializeNote(b)
			case "inkVaultFingerprint":
				return store.fingerprint(id)
			case "inkVaultObservedHashes":
				return maps.Clone(store.observed.Hashes), nil
			case "inkVaultAsset":
				var v assetRequest
				if e := json.Unmarshal(q.Value, &v); e != nil {
					return nil, e
				}
				return assets[q.Device].call(store, v)
			case "inkVaultHealth":
				return store.health()
			case "syncInject":
				faultMu.Lock()
				armed = true
				faultMu.Unlock()
				return true, nil
			case "syncReleaseRead":
				released.Do(func() { close(release) })
				return true, nil
			case "syncProgress":
				var logs bool
				_ = json.Unmarshal(q.Value, &logs)
				return schedule.progress(logs), nil
			case "syncReserve":
				return schedule.gate.reserve(time.Now())
			case "syncRelease":
				schedule.gate.release(id)
				return true, nil
			case "seedDavProfile":
				// Keep the known loopback origin and synthetic password on the
				// native side; the renderer receives only the stored public view.
				seed := remote
				seed.Action, seed.Remember = "profile-save", true
				_, err := profiles[q.Device].manage(seed)
				return err == nil, err
			case "syncScheduleStatus":
				return schedule.current(), nil
			case "syncScheduleOff":
				return true, schedule.disable()
			case "objects":
				n, size := dav.totals()
				return []int{n, size}, nil
			case "reopen":
				next := reopenFaultVault(t, store)
				id := q.Device
				devices[id] = &deltaService{store: next, dir: next.configHome, client: d.client}
				schedules[id] = openSyncSchedule(d.dir, profiles[id], func() *vaultStore { return devices[id].store }, &syncGate{}, d.client)
				assets[id] = &assetBridge{}
				return true, nil
			case "inkSync":
				var v inkSyncRequest
				if e := json.Unmarshal(q.Value, &v); e != nil {
					return nil, e
				}
				if v.Action == "profile-load" && (v.Provider == "webdav" || v.Provider == "gitee") {
					reply, err := profiles[q.Device].manage(v)
					reply.OK = err == nil
					return reply, err
				}
				if v.Action == "schedule-run" {
					if e := schedule.tick(context.Background(), time.Now(), true, v.Lease); e != nil {
						return inkSyncReply{Error: e.Error()}, nil
					}
					return inkSyncReply{OK: true}, nil
				}
				leave, e := schedule.gate.enter(v.Lease, time.Now())
				if e != nil {
					return inkSyncReply{Error: e.Error()}, nil
				}
				defer leave()
				if v.Action == "schedule-enable" {
					origin, err := url.Parse(remote.Endpoint)
					savedDAV := err == nil && v.Provider == "webdav" && v.UseStored &&
						v.Endpoint == origin.String() && v.Username == remote.Username && v.Password == ""
					if v.Provider != "git" && !savedDAV {
						return nil, errors.New("scheduler fixture only supports Git or the saved loopback DAV target")
					}
					if e := schedule.configure(context.Background(), v, time.Now()); e != nil {
						return inkSyncReply{Error: e.Error()}, nil
					}
					return inkSyncReply{OK: true}, nil
				}
				switch v.Provider {
				case "git":
				case "webdav":
					u, e := url.Parse(v.Endpoint)
					if e != nil || u.Scheme != "https" || u.Host != "fixture.test" || u.Path != "/bucket/砚记 工作.json" || v.Username != "demo" || v.Password != deltaPrivate {
						return nil, errors.New("fixture endpoint mismatch")
					}
					v.Endpoint = remote.Endpoint
				default:
					return nil, errors.New("unknown fixture provider")
				}
				ctx := context.Background()
				switch v.Action {
				case "delta-push", "delta-pull", "delta-check", "delta-prepare", "delta-ready":
					var finish func()
					ctx, finish = schedule.beginTransfer(ctx, v.Provider)
					defer finish()
				}
				reply, e := d.run(ctx, v)
				if e != nil {
					return inkSyncReply{Error: e.Error()}, nil
				}
				reply.OK = true
				return reply, nil
			}
			return nil, errors.New("non-fixture operation")
		}
		answer := func() {
			value, e := run()
			msg := ""
			if e != nil {
				msg = e.Error()
			}
			outputMu.Lock()
			defer outputMu.Unlock()
			if e := output.Encode(map[string]any{"key": q.Key, "value": value, "error": msg}); e != nil {
				t.Error(e)
			}
		}
		// During transfers allow only read-only meter/schedule status and
		// synthetic release. Keep all vault/profile calls serialized.
		if q.Name == "inkSync" {
			pending.Add(1)
			go func() { defer pending.Done(); answer() }()
		} else {
			answer()
		}
	}
	if e := input.Err(); e != nil {
		t.Fatal(e)
	}
}
