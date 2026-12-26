// SPDX-License-Identifier: GPL-3.0-only
package client

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	c "inkstone/synccore"
	"io"
	"net/http"
	"time"
)

// Direct LAN sessions are ephemeral. Mobile has access to the authorized
// replication operations, never to a filesystem API or host credentials.
type peerHost struct {
	root    string
	profile Request
	busy    chan struct{}
}

func (i *invitation) servePeer(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" || r.Host != i.ticket.Address || r.URL.RawQuery != "" || r.Header.Get("X-Inkstone-Session") != i.ticket.Session {
		w.WriteHeader(400)
		return
	}
	proof := sha256.Sum256([]byte(r.Header.Get("X-Inkstone-Proof")))
	i.mu.Lock()
	host, phone, ok := i.peer, i.info.Phone, i.active && subtle.ConstantTimeCompare(proof[:], i.proof[:]) == 1
	i.mu.Unlock()
	if !ok || host == nil || time.Now().Unix() >= i.ticket.Until+grantTailSeconds {
		w.WriteHeader(403)
		return
	}
	select {
	case host.busy <- struct{}{}:
		defer func() { <-host.busy }()
	default:
		w.WriteHeader(429)
		return
	}
	var req Request
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 20<<20)).Decode(&req) != nil || req.Vault != host.profile.Vault {
		w.WriteHeader(400)
		return
	}
	switch req.Op {
	case "join", "scan", "get", "has", "put", "read", "commit", "hint-stage":
	default:
		w.WriteHeader(403)
		return
	}
	// No destination, provider config, identity or pairing flags come from the peer.
	q := host.profile
	q.Op = req.Op
	q.Kind = req.Kind
	q.Item = req.Item
	q.Parents = req.Parents
	q.Rev = req.Rev
	q.Ref = req.Ref
	q.Confirm = req.Confirm
	q.Delete = req.Delete
	q.Body = req.Body
	q.Hint = req.Hint
	q.WantHints = req.WantHints
	q.Data = req.Data
	q.Target = nil
	q.Pair = nil
	q.Local = "peer-" + phone
	q.fixedDevice = phone
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	reply := Run(ctx, host.root, q)
	json.NewEncoder(w).Encode(reply)
}
func relay(ctx context.Context, q Request) (Reply, error) {
	var out Reply
	p := q.Pair
	if p == nil || q.Vault != p.QR.Vault || len(p.Proof) != 64 {
		return out, c.ErrIntegrity
	}
	h, err := pinnedClient(p.QR, true)
	if err != nil {
		return out, err
	}
	defer h.CloseIdleConnections()
	h.Timeout = 95 * time.Second
	data, err := json.Marshal(Request{Hint: q.Hint, WantHints: q.WantHints, Op: q.Op, Kind: q.Kind, Item: q.Item, Parents: q.Parents, Rev: q.Rev, Ref: q.Ref, Confirm: q.Confirm, Delete: q.Delete, Body: q.Body, Data: q.Data, Vault: q.Vault})
	if err != nil {
		return out, err
	}
	req, err := http.NewRequestWithContext(ctx, "POST", "https://"+p.QR.Address+"/sync", bytes.NewReader(data))
	if err != nil {
		return out, err
	}
	req.Header.Set("X-Inkstone-Session", p.QR.Session)
	req.Header.Set("X-Inkstone-Proof", p.Proof)
	response, err := h.Do(req)
	if err != nil {
		return out, err
	}
	defer response.Body.Close()
	if response.StatusCode != 200 || json.NewDecoder(io.LimitReader(response.Body, 20<<20)).Decode(&out) != nil {
		return Reply{}, c.ErrIntegrity
	}
	if out.Error == "" && (out.Device == "" || out.Device != p.Phone) {
		return Reply{}, c.ErrIntegrity
	}
	return out, nil
}
