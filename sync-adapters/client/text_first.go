// SPDX-License-Identifier: GPL-3.0-only
package client

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	c "inkstone/synccore"
	"io"
	"regexp"
	"slices"
	"strings"
	"time"
)

// Sidecars are optional presentation data. They are never a revision, a
// restoration source, part of a vault backup or proof that an original exists.
// The canonical devices/ and objects/ layout is unchanged for older clients.
type TextHint struct {
	Item           string
	Base           []string
	Title          string
	Text           string
	Truncated      bool `json:",omitempty"`
	Files          int
	Size, Verified int64
	Until          int64
	Device         string `json:",omitempty"`
}
type hintPage struct {
	V             int
	Vault, Device string
	Rows          []TextHint
}

var hintID = regexp.MustCompile("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
var hintRev = regexp.MustCompile("^[0-9a-f]{64}$")

const hintWindow = 6 * time.Hour
const hintPageMax = 2 << 20

func safeHint(x TextHint) bool {
	if !hintID.MatchString(x.Item) || len(x.Title) > 2048 || len(x.Text) > 128<<10 || x.Files < 1 || x.Files > 8192 || x.Size < 0 || x.Size > 1<<48 || x.Verified < 0 || x.Verified > x.Size || len(x.Base) > 1 || strings.ContainsRune(x.Title, 0) || strings.ContainsRune(x.Text, 0) {
		return false
	}
	for _, r := range x.Base {
		if !hintRev.MatchString(r) {
			return false
		}
	}
	return true
}
func hintMatches(s *c.Snapshot, x TextHint) bool {
	heads := s.Heads[x.Item]
	return len(heads) == len(x.Base) && (len(heads) == 0 || len(heads) == 1 && heads[0].Kind == "note" && !heads[0].Deleted && heads[0].ID == x.Base[0])
}
func getHintPage(ctx context.Context, b c.Backend, vault, device string) (hintPage, string, error) {
	var p hintPage
	f, st, e := b.Get(ctx, "previews/"+device+".json")
	if e != nil {
		return p, "", e
	}
	defer f.Close()
	if st.Size > hintPageMax {
		return p, "", c.ErrIntegrity
	}
	raw, e := io.ReadAll(io.LimitReader(f, hintPageMax+1))
	if e != nil {
		return p, "", e
	}
	if len(raw) > hintPageMax || st.Size >= 0 && st.Size != int64(len(raw)) || json.Unmarshal(raw, &p) != nil || p.V != 1 || p.Vault != vault || p.Device != device || len(p.Rows) > 8 {
		return p, "", c.ErrIntegrity
	}
	seen := map[string]bool{}
	for _, x := range p.Rows {
		if !safeHint(x) || x.Device != "" || seen[x.Item] {
			return p, "", c.ErrIntegrity
		}
		seen[x.Item] = true
	}
	return p, st.Validator, nil
}
func setHint(ctx context.Context, b c.Backend, s *c.Snapshot, device string, q Request, now time.Time) error {
	if !hintID.MatchString(q.Item) || !hintID.MatchString(device) || q.Target != nil || q.Rollback != nil || q.ReadOnly {
		return c.ErrUnsupported
	}
	var incoming *TextHint
	if q.Hint != nil {
		x := *q.Hint
		if x.Item != q.Item || !safeHint(x) || x.Device != "" || x.Until != 0 {
			return c.ErrIntegrity
		}
		if !hintMatches(s, x) {
			return nil
		}
		x.Until = now.Add(hintWindow).Unix()
		incoming = &x
	}
	p, validator, e := getHintPage(ctx, b, s.VaultID, device)
	if errors.Is(e, c.ErrNotFound) {
		if incoming == nil {
			return nil
		}
		p = hintPage{V: 1, Vault: s.VaultID, Device: device}
	} else if e != nil {
		return e
	}
	next := make([]TextHint, 0, 8)
	var changed bool
	for _, x := range p.Rows {
		if x.Item == q.Item {
			if incoming == nil {
				changed = true
				continue
			}
			prior := x
			prior.Until = 0
			same := *incoming
			same.Until = 0
			left, _ := json.Marshal(prior)
			right, _ := json.Marshal(same)
			if bytes.Equal(left, right) && x.Until > now.Add(time.Hour).Unix() {
				return nil
			}
			changed = true
			continue
		}
		if x.Until <= now.Unix() || !hintMatches(s, x) {
			changed = true
			continue
		}
		next = append(next, x)
	}
	if incoming != nil {
		if len(next) >= 8 {
			return nil
		}
		next = append(next, *incoming)
		changed = true
	}
	if !changed {
		return nil
	}
	p.Rows = next
	raw, e := json.Marshal(p)
	if e != nil || len(raw) > hintPageMax {
		return c.ErrIntegrity
	}
	_, e = b.Put(ctx, "previews/"+device+".json", bytes.NewReader(raw), int64(len(raw)), &validator)
	return e
}

const optionalHintBudget = 1500 * time.Millisecond

func liveHints(ctx context.Context, b c.Backend, s *c.Snapshot, me string, now time.Time) ([]TextHint, []string, bool) {
	ctx, cancel := context.WithTimeout(ctx, optionalHintBudget)
	defer cancel()
	complete := true
	keys, e := b.List(ctx, "previews/")
	if e != nil || len(keys) > 64 {
		return nil, nil, errors.Is(e, c.ErrNotFound)
	}
	slices.Sort(keys)
	out := []TextHint{}
	var own []string
	budget := 0
	for _, k := range keys {
		d := strings.TrimSuffix(strings.TrimPrefix(k, "previews/"), ".json")
		if k != "previews/"+d+".json" || !hintID.MatchString(d) {
			continue
		}
		if ctx.Err() != nil {
			return out, own, false
		}
		p, _, e := getHintPage(ctx, b, s.VaultID, d)
		if e != nil {
			complete = false
			continue
		}
		for _, x := range p.Rows {
			if d == me {
				own = append(own, x.Item)
				continue
			}
			if !hintMatches(s, x) || x.Until <= now.Unix() || x.Until > now.Add(2*hintWindow).Unix() {
				continue
			}
			budget += len(x.Text) + len(x.Title)
			if budget > 1<<20 || len(out) >= 48 {
				return out, own, false
			}
			x.Device = d
			out = append(out, x)
		}
	}
	return out, own, complete && ctx.Err() == nil
}
