// SPDX-License-Identifier: GPL-3.0-only
package client

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	a "inkstone/syncadapters"
	c "inkstone/synccore"
	"io"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"
)

var incID30 = regexp.MustCompile("^inc-[0-9a-f]{64}$")
var hash30 = regexp.MustCompile("^[0-9a-f]{64}$")

type manifest30 struct {
	Format               int
	Vault, State, Parent string
	ParentTime           int64
	OtherParents         []entry30 `json:",omitempty"`
	Devices              map[string]string
}
type latest30 struct {
	Format            int
	Vault, ID, Device string
	At                int64
	State             string `json:"vault_hash,omitempty"`
}

// Public plan facts only. A native grant owns the protected addresses/credentials.
type BackupPlan30 struct {
	Unit, Provider, PlanID       string
	Rotate, Enabled, NeedsReview bool
	Limit, Completed, Failures   int
	LastAt                       int64
}

func BackupHeadsHash30(v string, heads map[string][]c.Revision) string {
	return headHash30(&c.Snapshot{VaultID: v, Heads: heads})
}

type Backup30Info struct {
	ID                           string
	At                           int64
	Unchanged                    bool
	Uploaded, ReusedOriginals    int
	Bytes, VerifiedOriginalBytes int64
}
type entry30 struct {
	ID   string
	Time int64
	Tip  bool `json:",omitempty"`
}

func headHash30(s *c.Snapshot) string {
	// The committed revision IDs include parents and content refs, not the observer's time/device.
	type item struct {
		ID    string
		Heads []string
	}
	var index []item
	for k, v := range s.Heads {
		e := item{ID: k}
		for _, h := range v {
			e.Heads = append(e.Heads, h.ID)
		}
		sort.Strings(e.Heads)
		index = append(index, e)
	}
	sort.Slice(index, func(i, j int) bool { return index[i].ID < index[j].ID })
	raw, _ := json.Marshal(struct {
		Vault string
		Items []item
	}{s.VaultID, index})
	return sum(raw)
}
func small30(ctx context.Context, b c.Backend, k string, limit int64) ([]byte, string, error) {
	r, i, e := b.Get(ctx, k)
	if e != nil {
		return nil, "", e
	}
	defer r.Close()
	if i.Size > limit {
		return nil, "", c.ErrIntegrity
	}
	raw, e := io.ReadAll(io.LimitReader(r, limit+1))
	if e != nil {
		return nil, "", e
	}
	if int64(len(raw)) > limit || i.Size >= 0 && i.Size != int64(len(raw)) {
		return nil, "", c.ErrIntegrity
	}
	return raw, i.Validator, nil
}
func pool30(ctx context.Context, root string, d Request, v string) (c.Backend, func(), error) {
	if !idRE.MatchString(v) || d.Provider != "folder" && d.Provider != "s3" || d.Provider == "s3" && d.Prefix == "" {
		return nil, nil, c.ErrUnsupported
	}
	d.poolID30 = ""
	base, done, e := open(ctx, root, d)
	if e != nil {
		return nil, nil, e
	}
	var b c.Backend = prefix{base, "inkstone-backup-v2/" + v + "/"}
	if d.Key != "" {
		b, e = sealed(b, v, d.Key)
		if e != nil {
			done()
			return nil, nil, e
		}
	}
	return b, done, nil
}
func getLatest30(ctx context.Context, b c.Backend, v string) (l latest30, tag string, err error) {
	r, t, e := small30(ctx, b, "latest_meta.json", 4096)
	if e != nil {
		return l, "", e
	}
	if json.Unmarshal(r, &l) != nil || l.Format != 2 || l.Vault != v || t == "" || l.ID != "" && (!incID30.MatchString(l.ID) || l.At <= 0) || l.ID == "" && (l.Device != "" || l.At != 0) {
		return l, "", c.ErrIntegrity
	}
	return l, t, nil
}
func getManifest30(ctx context.Context, b c.Backend, v, id string) (m manifest30, err error) {
	if !incID30.MatchString(id) {
		return m, c.ErrIntegrity
	}
	r, _, e := small30(ctx, b, "snapshots/"+id[4:]+".json", 1<<20)
	if e != nil {
		return m, e
	}
	if sum(r) != id[4:] || json.Unmarshal(r, &m) != nil || m.Format != 2 || m.Vault != v || !hash30.MatchString(m.State) || len(m.Devices) > 1000 || m.Parent != "" && (!incID30.MatchString(m.Parent) || m.ParentTime <= 0) {
		return m, c.ErrIntegrity
	}
	for id, h := range m.Devices {
		if !idRE.MatchString(id) || !hash30.MatchString(h) {
			return m, c.ErrIntegrity
		}
	}
	for _, p := range m.OtherParents {
		if !incID30.MatchString(p.ID) || p.Time <= 0 || p.ID == id {
			return m, c.ErrIntegrity
		}
	}
	if len(m.OtherParents) > 1000 {
		return m, c.ErrIntegrity
	}
	return m, nil
}

type tip30 struct {
	V   latest30
	Tag string
}

// Only a single physical device writes its tip. Hence independently replicated
// OneDrive/Syncthing folders never rely on cross-computer CAS of latest_meta.
var witnessPath30 = regexp.MustCompile("^receipts/([a-z0-9_-]{1,80})/([0-9]{9})-(inc-[a-f0-9]{64})[.]json$")

func writeWitness30(ctx context.Context, b c.Backend, h latest30, rank int) error {
	rk := strconv.Itoa(rank)
	if len(rk) > 9 || rank < 0 {
		return c.ErrIntegrity
	}
	path := "receipts/" + h.Device + "/" + strings.Repeat("0", 9-len(rk)) + rk + "-" + h.ID + ".json"
	raw, _ := json.Marshal(h)
	return sameOrFresh(ctx, b, path, raw)
}
func folderTips30(ctx context.Context, b c.Backend, v string) (map[string]tip30, error) {
	names, e := b.List(ctx, "tips/")
	if e != nil {
		return nil, e
	}
	if len(names) > 1000 {
		return nil, c.ErrUnsupported
	}
	out := map[string]tip30{}
	for _, name := range names {
		dev, ok := strings.CutPrefix(name, "tips/")
		if !ok {
			return nil, c.ErrIntegrity
		}
		dev, ok = strings.CutSuffix(dev, ".json")
		if !ok || !idRE.MatchString(dev) {
			return nil, c.ErrIntegrity
		}
		raw, tag, e := small30(ctx, b, name, 4096)
		if e != nil {
			return nil, e
		}
		var tip latest30
		if json.Unmarshal(raw, &tip) != nil || tip.Format != 2 || tip.Vault != v || tip.Device != dev || tip.At <= 0 || !incID30.MatchString(tip.ID) || tag == "" {
			return nil, c.ErrIntegrity
		}
		out[dev] = tip30{tip, tag}
	}
	receipts, e := b.List(ctx, "receipts/")
	if e != nil {
		return nil, e
	}
	maxRank := map[string]int64{}
	type witness struct {
		key, device, id string
		rank            int64
	}
	var rows []witness
	for _, key := range receipts {
		p := witnessPath30.FindStringSubmatch(key)
		if p == nil {
			return nil, c.ErrIntegrity
		}
		r, e := strconv.ParseInt(p[2], 10, 64)
		if e != nil {
			return nil, c.ErrIntegrity
		}
		if r >= maxRank[p[1]] {
			maxRank[p[1]] = r
			rows = append(rows, witness{key, p[1], p[3], r})
		}
	}
	for _, r := range rows {
		if maxRank[r.device] != r.rank {
			continue
		}
		raw, _, e := small30(ctx, b, r.key, 4096)
		if e != nil {
			return nil, e
		}
		var h latest30
		if json.Unmarshal(raw, &h) != nil || h.Format != 2 || h.Vault != v || h.Device != r.device || h.ID != r.id || h.At <= 0 {
			return nil, c.ErrIntegrity
		}
		out["receipt/"+r.device+"/"+r.id] = tip30{V: h}
	}
	return out, nil
}

type backupView30 struct {
	b c.Backend
	m manifest30
}

func (v backupView30) Put(context.Context, string, io.Reader, int64, *string) (c.ObjectInfo, error) {
	return c.ObjectInfo{}, c.ErrUnsupported
}
func (v backupView30) List(ctx context.Context, k string) ([]string, error) {
	if k != "devices/" {
		return nil, c.ErrUnsupported
	}
	var out []string
	for id := range v.m.Devices {
		out = append(out, "devices/"+id+".json")
	}
	sort.Strings(out)
	return out, nil
}
func (v backupView30) Get(ctx context.Context, k string) (io.ReadCloser, c.ObjectInfo, error) {
	var raw []byte
	switch {
	case k == "meta/vault.json":
		raw, _ = json.Marshal(c.Vault{Version: c.Protocol, ID: v.m.Vault})
	case k == "meta/backup.json":
		raw = []byte(`{"version":1,"readonly":true}`)
	case strings.HasPrefix(k, "devices/") && strings.HasSuffix(k, ".json"):
		h, ok := v.m.Devices[strings.TrimSuffix(strings.TrimPrefix(k, "devices/"), ".json")]
		if !ok {
			return nil, c.ObjectInfo{}, c.ErrNotFound
		}
		r, _, e := small30(ctx, v.b, "manifests/"+h+".json", 32<<20)
		if e != nil {
			return nil, c.ObjectInfo{}, e
		}
		if sum(r) != h {
			return nil, c.ObjectInfo{}, c.ErrIntegrity
		}
		raw = r
	case strings.HasPrefix(k, "objects/") && hash30.MatchString(k[8:]):
		return v.b.Get(ctx, "backup_objects/"+k[8:])
	default:
		return nil, c.ObjectInfo{}, c.ErrNotFound
	}
	return io.NopCloser(bytes.NewReader(raw)), c.ObjectInfo{Size: int64(len(raw)), Validator: sum(raw)}, nil
}
func openSaved30(ctx context.Context, root string, d Request) (c.Backend, func(), error) {
	id := d.poolID30
	d.Key = d.poolKey30
	b, done, e := pool30(ctx, root, d, d.Vault)
	if e != nil {
		return nil, nil, e
	}
	m, e := getManifest30(ctx, b, d.Vault, id)
	if e != nil {
		done()
		return nil, nil, e
	}
	return backupView30{b, m}, done, nil
}

var calendarName30 = regexp.MustCompile("^calendar/([0-9]{13})-(inc-[a-f0-9]{64})[.]json$")

func calendar30(ctx context.Context, b c.Backend, id string, at int64) error {
	if !incID30.MatchString(id) || at < 1000000000000 || at > 9999999999999 {
		return c.ErrIntegrity
	}
	raw, _ := json.Marshal(entry30{id, at, false})
	return sameOrFresh(ctx, b, "calendar/"+strconv.FormatInt(at, 10)+"-"+id+".json", raw)
}

// Retention here is a list projection, never physical deletion. The compact
// calendar index keeps month-level recovery points visible even after thousands
// of hourly snapshots; priority/freshness still comes from causal histories.
func calendarRows30(names []string, now time.Time) ([]entry30, error) {
	all := map[string]entry30{}
	for _, name := range names {
		m := calendarName30.FindStringSubmatch(name)
		if m == nil {
			return nil, c.ErrIntegrity
		}
		at, e := strconv.ParseInt(m[1], 10, 64)
		if e != nil {
			return nil, c.ErrIntegrity
		}
		if v, ok := all[m[2]]; !ok || v.Time < at {
			all[m[2]] = entry30{m[2], at, false}
		}
	}
	rows := make([]entry30, 0, len(all))
	for _, v := range all {
		rows = append(rows, v)
	}
	sort.Slice(rows, func(i, j int) bool {
		if rows[i].Time == rows[j].Time {
			return rows[i].ID < rows[j].ID
		}
		return rows[i].Time > rows[j].Time
	})
	days, weeks, months := map[string]bool{}, map[string]bool{}, map[string]bool{}
	out := []entry30{}
	n := now.UTC()
	for i, x := range rows {
		t := time.UnixMilli(x.Time).UTC()
		d := t.Format("2006-01-02")
		y, w := t.ISOWeek()
		wk := strconv.Itoa(y) + "/" + strconv.Itoa(w)
		m := t.Format("2006-01")
		keep := i < 32
		if !days[d] && t.After(n.AddDate(0, 0, -7)) {
			keep = true
			days[d] = true
		}
		if !weeks[wk] && t.After(n.AddDate(0, 0, -28)) {
			keep = true
			weeks[wk] = true
		}
		if !months[m] && t.After(n.AddDate(0, -12, 0)) {
			keep = true
			months[m] = true
		}
		if keep {
			out = append(out, x)
		}
	}
	return out, nil
}
func catalog30(ctx context.Context, root string, q Request) ([]entry30, error) {
	if !q.Confirm || q.Target == nil || q.Target.Target != nil {
		return nil, c.ErrUnconfirmed
	}
	b, done, e := pool30(ctx, root, *q.Target, q.Vault)
	if e != nil {
		return nil, e
	}
	defer done()
	h, _, e := getLatest30(ctx, b, q.Vault)
	if e != nil && !errors.Is(e, c.ErrNotFound) {
		return nil, e
	}
	frontier := map[string]entry30{}
	if h.ID != "" {
		frontier[h.ID] = entry30{h.ID, h.At, true}
	}
	if q.Target.Provider == "folder" {
		tips, e := folderTips30(ctx, b, q.Vault)
		if e != nil {
			return nil, e
		}
		for _, t := range tips {
			frontier[t.V.ID] = entry30{t.V.ID, t.V.At, true}
		}
	}
	// Enumerate all visible branch heads first (then walk the verified DAG);
	// never select a single winner merely because an external client replaced latest_meta.json.
	queue := []entry30{}
	for _, a := range frontier {
		queue = append(queue, a)
	}
	sort.Slice(queue, func(i, j int) bool { return queue[i].ID < queue[j].ID })
	out := []entry30{}
	seen := map[string]bool{}
	for len(queue) > 0 && len(out) < max(512, len(frontier)) {
		a := queue[0]
		queue = queue[1:]
		if seen[a.ID] {
			continue
		}
		seen[a.ID] = true
		m, e := getManifest30(ctx, b, q.Vault, a.ID)
		if e != nil {
			return nil, e
		}
		out = append(out, a)
		if m.Parent != "" {
			queue = append(queue, entry30{m.Parent, m.ParentTime, false})
		}
		for _, p := range m.OtherParents {
			p.Tip = false
			queue = append(queue, p)
		}
	}
	names, e := b.List(ctx, "calendar/")
	if e != nil {
		return nil, e
	}
	history, e := calendarRows30(names, time.Now())
	if e != nil {
		return nil, e
	}
	for _, row := range history {
		if seen[row.ID] {
			continue
		}
		if _, e = getManifest30(ctx, b, q.Vault, row.ID); e != nil {
			return nil, e
		}
		name := "calendar/" + strconv.FormatInt(row.Time, 10) + "-" + row.ID + ".json"
		raw, _, e := small30(ctx, b, name, 1024)
		if e != nil {
			return nil, e
		}
		var receipt entry30
		if json.Unmarshal(raw, &receipt) != nil || receipt != row {
			return nil, c.ErrIntegrity
		}
		seen[row.ID] = true
		out = append(out, row)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Time == out[j].Time {
			return out[i].ID < out[j].ID
		}
		return out[i].Time > out[j].Time
	})
	return out, nil
}
func snapshot30(ctx context.Context, root string, q Request, device string, src *c.Engine, s *c.Snapshot) (res Backup30Info, err error) {
	if q.ExpectedBackupHeads30 != "" && (!hash30.MatchString(q.ExpectedBackupHeads30) || headHash30(s) != q.ExpectedBackupHeads30) {
		return res, c.ErrPrecondition
	}
	if !q.Confirm || q.Target == nil || q.Target.Target != nil || q.Target.ReadOnly || q.Key != "" && q.Target.Key == "" || !independentTarget(q, *q.Target) {
		return res, c.ErrUnconfirmed
	}
	b, done, e := pool30(ctx, root, *q.Target, q.Vault)
	if e != nil {
		return res, e
	}
	defer done()
	folder := q.Target.Provider == "folder"
	tips := map[string]tip30{}
	if folder {
		tips, e = folderTips30(ctx, b, q.Vault)
		if e != nil {
			return res, e
		}
	}
	old, tag, e := getLatest30(ctx, b, q.Vault)
	prev := &c.Snapshot{VaultID: q.Vault}
	if errors.Is(e, c.ErrNotFound) {
		// Sentinel precedes even the first upload, so a crash while publishing the
		// first snapshot can be retried without treating an orphan as a committed tip.
		names, le := b.List(ctx, "snapshots/")
		if le != nil {
			return res, le
		}
		if len(names) != 0 && len(tips) == 0 {
			return res, c.ErrRemoteReset
		}
		if _, e = a.Probe(ctx, prefix{b, "checks/" + uuid() + "/"}); e != nil {
			return res, e
		}
		init, _ := json.Marshal(latest30{Format: 2, Vault: q.Vault})
		absent := ""
		_, pe := b.Put(ctx, "latest_meta.json", bytes.NewReader(init), int64(len(init)), &absent)
		old, tag, e = getLatest30(ctx, b, q.Vault)
		if e != nil {
			if pe != nil {
				return res, pe
			}
			return res, e
		}
	} else if e != nil {
		return res, e
	}
	parents := map[string]int64{}
	if old.ID != "" {
		parents[old.ID] = old.At
	}
	for _, t := range tips {
		parents[t.V.ID] = t.V.At
	}
	roots := make([]string, 0, len(parents))
	for k := range parents {
		roots = append(roots, k)
	}
	sort.Strings(roots)
	var same *Backup30Info
	for _, rid := range roots {
		m, e := getManifest30(ctx, b, q.Vault, rid)
		if e != nil {
			return res, e
		}
		en, e := c.New(backupView30{b, m}, q.Vault, device)
		if e != nil {
			return res, e
		}
		prior, e := en.ReadOnlyView().Scan(ctx, nil)
		if e != nil {
			return res, e
		}
		if headHash30(prior) != m.State {
			return res, c.ErrIntegrity
		}
		for id := range prior.Revisions {
			if _, ok := s.Revisions[id]; !ok {
				return res, c.ErrRemoteReset
			}
		}
		if len(prior.Revisions) >= len(prev.Revisions) {
			prev = prior
		}
		if m.State == headHash30(s) && len(prior.Revisions) == len(s.Revisions) {
			same = &Backup30Info{ID: rid, At: parents[rid], Unchanged: true}
		}
	}
	if same != nil {
		if e = calendar30(ctx, b, same.ID, same.At); e != nil {
			return res, e
		}
		return *same, nil
	}
	m := manifest30{Format: 2, Vault: q.Vault, State: headHash30(s), Parent: old.ID, ParentTime: old.At, Devices: map[string]string{}}
	for _, rid := range roots {
		if rid != m.Parent {
			m.OtherParents = append(m.OtherParents, entry30{rid, parents[rid], false})
		}
	}
	for id, man := range s.Devices {
		raw, _ := json.Marshal(man)
		h := sum(raw)
		if e = sameOrFresh(ctx, b, "manifests/"+h+".json", raw); e != nil {
			return res, e
		}
		m.Devices[id] = h
	}
	dst, e := c.New(backupView30{b, m}, q.Vault, device)
	if e != nil {
		return res, e
	}
	known := map[c.ObjectRef]bool{}
	for _, v := range prev.Revisions {
		if v.Snapshot != nil {
			known[*v.Snapshot] = true
		}
		for _, p := range v.Objects {
			known[p] = true
		}
	}
	materialize := func(ref c.ObjectRef) ([]byte, error) {
		if ref.Size < 0 || ref.Size > 8<<20 {
			return nil, c.ErrIntegrity
		}
		var buf bytes.Buffer
		if e := dst.WriteVerified(ctx, &buf, ref); e == nil {
			return buf.Bytes(), nil
		} else if !errors.Is(e, c.ErrNotFound) {
			return nil, e
		}
		buf.Reset()
		if e := src.WriteVerified(ctx, &buf, ref); e != nil {
			return nil, e
		}
		if e := sameOrFresh(ctx, b, "backup_objects/"+ref.SHA256, buf.Bytes()); e != nil {
			return nil, e
		}
		res.Uploaded++
		res.Bytes += ref.Size
		return buf.Bytes(), nil
	}
	for id, r := range s.Revisions {
		if _, ok := prev.Revisions[id]; ok || r.Deleted {
			continue
		}
		if r.Snapshot == nil {
			return res, c.ErrIntegrity
		}
		raw, e := materialize(*r.Snapshot)
		if e != nil {
			return res, e
		}
		var body Body
		if json.Unmarshal(raw, &body) != nil || !body.matches(r.Kind, q.Vault, r.Item) {
			return res, c.ErrIntegrity
		}
		refs, e := body.check(ctx, nil)
		if e != nil || !slices.Equal(refs, r.Objects) {
			return res, c.ErrIntegrity
		}
		for _, p := range refs {
			if !known[p] {
				if _, e := materialize(p); e != nil {
					return res, e
				}
				known[p] = true
			}
		}
		// Immutable pool: an edit to the note title or rich text does not require
		// downloading the old PDF again. Trust previously verified originals only if
		// a previously published parent of THIS note has the identical full recipe.
		// An explicit recovery preview still verifies every byte, including old files.
		sameRecipe := false
		for _, pid := range r.Parents {
			pr, ok := prev.Revisions[pid]
			if !ok || pr.Deleted || pr.Snapshot == nil || pr.Item != r.Item || !slices.Equal(pr.Objects, r.Objects) {
				continue
			}
			var buf bytes.Buffer
			if e = dst.WriteVerified(ctx, &buf, *pr.Snapshot); e != nil {
				return res, e
			}
			var prior Body
			if json.Unmarshal(buf.Bytes(), &prior) != nil {
				return res, c.ErrIntegrity
			}
			oldRecipe, _ := json.Marshal(prior.Files)
			newRecipe, _ := json.Marshal(body.Files)
			if bytes.Equal(oldRecipe, newRecipe) {
				sameRecipe = true
				break
			}
		}
		if sameRecipe {
			res.ReusedOriginals += len(body.Files)
		} else {
			if _, e = body.check(ctx, dst); e != nil {
				return res, e
			}
			for _, f := range body.Files {
				res.VerifiedOriginalBytes += f.Size
			}
		}
	}
	back, e := dst.ReadOnlyView().Scan(ctx, prev)
	if e != nil {
		return res, e
	}
	if headHash30(back) != m.State || len(back.Revisions) != len(s.Revisions) {
		return res, c.ErrIntegrity
	}
	fresh, e := src.Scan(ctx, s)
	if e != nil {
		return res, e
	}
	if headHash30(fresh) != m.State || len(fresh.Revisions) != len(s.Revisions) {
		return res, c.ErrPrecondition
	}
	raw, _ := json.Marshal(m)
	id := "inc-" + sum(raw)
	if e = sameOrFresh(ctx, b, "snapshots/"+id[4:]+".json", raw); e != nil {
		return res, e
	}
	l := latest30{2, q.Vault, id, device, time.Now().UnixMilli(), m.State}
	data, _ := json.Marshal(l)
	if folder {
		slot := "tips/" + device + ".json"
		prior := tips[device].Tag
		_, pe := b.Put(ctx, slot, bytes.NewReader(data), int64(len(data)), &prior)
		raw, _, e := small30(ctx, b, slot, 4096)
		var t latest30
		if e != nil {
			return res, e
		}
		if json.Unmarshal(raw, &t) != nil || t.Vault != q.Vault || t.Device != device || t.ID != id || t.At <= 0 {
			if pe != nil {
				return res, pe
			}
			return res, c.ErrPrecondition
		}
		res.ID = id
		res.At = t.At
		if e = writeWitness30(ctx, b, t, len(s.Revisions)); e != nil {
			return res, e
		}
		// Best-effort display cache. If an external client races this hint, the
		// verified device tip above remains discoverable and is the actual commit.
		_, _ = b.Put(ctx, "latest_meta.json", bytes.NewReader(data), int64(len(data)), &tag)
		if e = calendar30(ctx, b, res.ID, res.At); e != nil {
			return res, e
		}
		return res, nil
	}
	_, pe := b.Put(ctx, "latest_meta.json", bytes.NewReader(data), int64(len(data)), &tag)
	winner, _, e := getLatest30(ctx, b, q.Vault)
	if e != nil {
		return res, e
	}
	if winner.ID != id {
		if pe != nil {
			return res, pe
		}
		return res, c.ErrPrecondition
	}
	res.ID = id
	// A competing conditional writer can publish this same content-addressed
	// generation first. A failed precondition, or a readback owned by the
	// other device, is a verified no-op; do not consume another retained slot.
	// On an ambiguous network failure with our own verified receipt, preserve
	// the original outcome (it may have committed before the response failed).
	if pe != nil && (errors.Is(pe, c.ErrPrecondition) || winner.Device != device) {
		res.Unchanged = true
	}
	res.At = winner.At
	if e = calendar30(ctx, b, res.ID, res.At); e != nil {
		return res, e
	}
	return res, nil
}
func backupNow30() int64 { return time.Now().UnixMilli() }

// Full, explicit restore preview is intentionally slower than frequent reconciliation.
// Verify *all* historical original bytes, declared assembly IDs and note relationships;
// no target vault is opened for writing, and no recovery point is created here.
func verifyBackupOriginals30(ctx context.Context, e *c.Engine, s *c.Snapshot) error {
	for _, r := range s.Revisions {
		if r.Deleted {
			continue
		}
		if r.Snapshot == nil {
			return c.ErrIntegrity
		}
		var buf bytes.Buffer
		if err := e.WriteVerified(ctx, &buf, *r.Snapshot); err != nil {
			return err
		}
		var body Body
		if json.Unmarshal(buf.Bytes(), &body) != nil || !body.matches(r.Kind, s.VaultID, r.Item) {
			return c.ErrIntegrity
		}
		refs, err := body.check(ctx, e)
		if err != nil {
			return err
		}
		if !slices.Equal(refs, r.Objects) {
			return c.ErrIntegrity
		}
	}
	return nil
}
