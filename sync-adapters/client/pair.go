// SPDX-License-Identifier: GPL-3.0-only
package client

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	a "inkstone/syncadapters"
	c "inkstone/synccore"
	"io"
	"log"
	"math/big"
	"net"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"
)

// Discovery is deliberately separate from authentication to the storage provider.
// The ticket never includes a secret. A separately opted-in, pinned, native-only handoff can provision a new per-device hub grant.
type Ticket struct {
	Address, Cert, Session, Vault, Desktop string
	Until                                  int64
}
type Descriptor struct {
	Certificate                                               string `json:",omitempty"`
	Provider, Endpoint, Prefix, Region, Vault, Desktop, Phone string
	Encrypted                                                 bool
}
type PairRequest struct {
	EnrollHub, AcceptEnrollment bool
	Discoverable                bool `json:",omitempty"`
	Direct                      bool
	QR                          Ticket
	Phone, Proof, Address       string
}
type PairResult struct {
	CanEnroll          bool        `json:",omitempty"`
	Presence           string      `json:",omitempty"`
	Nearby             []string    `json:",omitempty"`
	QR                 *Ticket     `json:",omitempty"`
	Config             *Descriptor `json:",omitempty"`
	Addresses          []string    `json:",omitempty"`
	Phone, Code, State string
}
type invitation struct {
	issue          func(context.Context, string) (string, error)
	enrolled       *DeviceEnrollment
	endPresence    func()
	peer           *peerHost
	active         bool
	mu             sync.Mutex
	ticket         Ticket
	info           Descriptor
	proof          [32]byte
	code           string
	approved, used bool
	server         *http.Server
	timer          *time.Timer
}

const inviteLifetime = 3 * time.Minute
const grantTailSeconds = int64((time.Hour - inviteLifetime) / time.Second)

var offer *invitation // accessed by the serialized native dispatcher
func ClosePairing()   { pairMu32.Lock(); defer pairMu32.Unlock(); stopPair() }
func stopPair() {
	if offer != nil {
		offer.mu.Lock()
		offer.active = false
		offer.stopPresence()
		offer.timer.Stop()
		offer.mu.Unlock()
		offer.server.Close()
		offer = nil
	}
}
func (i *invitation) stopPresence() {
	if i.endPresence != nil {
		i.endPresence()
		i.endPresence = nil
	}
}
func privateAddresses() []string {
	var result []string
	addrs, _ := net.InterfaceAddrs()
	for _, a := range addrs {
		ip, _, e := net.ParseCIDR(a.String())
		if e == nil && ip.To4() != nil && ip.IsPrivate() {
			result = append(result, ip.String())
		}
	}
	return result
}
func hasAddress(ip string) bool {
	for _, x := range privateAddresses32() {
		if x == ip {
			return true
		}
	}
	return false
}
func newInvitation(address string, info Descriptor) (*invitation, error) {
	ip := net.ParseIP(address)
	if ip == nil || ip.To4() == nil || (!ip.IsLoopback() && !ip.IsPrivate()) {
		return nil, c.ErrUnsupported
	}
	key, e := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if e != nil {
		return nil, e
	}
	now := time.Now()
	serial, e := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 126))
	if e != nil {
		return nil, e
	}
	cert := &x509.Certificate{SerialNumber: serial, IPAddresses: []net.IP{ip}, NotBefore: now.Add(-time.Minute), NotAfter: now.Add(time.Hour), KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}
	der, e := x509.CreateCertificate(rand.Reader, cert, cert, &key.PublicKey, key)
	if e != nil {
		return nil, e
	}
	listener, e := net.Listen("tcp4", net.JoinHostPort(address, "0"))
	if e != nil {
		return nil, e
	}
	inv := &invitation{ticket: Ticket{listener.Addr().String(), base64.RawURLEncoding.EncodeToString(der), rand.Text(), info.Vault, info.Desktop, now.Add(inviteLifetime).Unix()}, info: info}
	inv.server = &http.Server{Handler: inv, ReadTimeout: 6 * time.Second, WriteTimeout: 100 * time.Second, IdleTimeout: 4 * time.Second, MaxHeaderBytes: 4096, ErrorLog: log.New(io.Discard, "", 0)}
	secure := tls.NewListener(listener, &tls.Config{MinVersion: tls.VersionTLS13, Certificates: []tls.Certificate{{Certificate: [][]byte{der}, PrivateKey: key}}, SessionTicketsDisabled: true})
	inv.timer = time.AfterFunc(inviteLifetime, func() { inv.server.Close() })
	go inv.server.Serve(secure)
	return inv, nil
}
func (i *invitation) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.URL.Path == "/sync" {
		i.servePeer(w, r)
		return
	}
	var peer struct {
		Session, Phone, Proof, Action string
		AcceptEnrollment              bool
	}
	if r.Method != "POST" || r.URL.Path != "/pair" || r.URL.RawQuery != "" || r.Host != i.ticket.Address ||
		json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048)).Decode(&peer) != nil ||
		peer.Session != i.ticket.Session || len(peer.Proof) != 64 || len(peer.Phone) != 36 || !idRE.MatchString(peer.Phone) || peer.Phone == i.info.Desktop {
		w.WriteHeader(400)
		return
	}
	i.mu.Lock()
	defer i.mu.Unlock()
	if time.Now().Unix() >= i.ticket.Until {
		w.WriteHeader(410)
		return
	}
	hash := sha256.Sum256([]byte(peer.Proof))
	if peer.Action == "hello" && i.info.Phone == "" {
		n, e := rand.Int(rand.Reader, big.NewInt(1000000))
		if e != nil {
			w.WriteHeader(500)
			return
		}
		i.info.Phone = peer.Phone
		i.proof = hash
		i.code = fmt.Sprintf("%06d", n)
	}
	if peer.Phone != i.info.Phone || subtle.ConstantTimeCompare(hash[:], i.proof[:]) != 1 {
		w.WriteHeader(403)
		return
	}
	result := PairResult{State: "waiting", Phone: peer.Phone, Code: i.code, CanEnroll: i.issue != nil}
	// A failed local save can retry the exact same confirmed session; never issue a second phone credential.
	if i.used {
		if i.approved && i.enrolled != nil && peer.Action == "claim" && peer.AcceptEnrollment {
			result.State = "done"
			result.Config = &i.info
			json.NewEncoder(w).Encode(pairFrame{result, i.enrolled})
			return
		}
		w.WriteHeader(410)
		return
	}
	switch peer.Action {
	case "hello":
	case "cancel":
		i.stopPresence()
		i.used = true
		result.State = "cancelled"
	case "claim":
		if i.approved {
			if peer.AcceptEnrollment && i.issue != nil {
				credential, e := i.issue(r.Context(), peer.Phone)
				if e != nil {
					w.WriteHeader(503)
					return
				}
				i.enrolled = &DeviceEnrollment{Local: "", Provider: "hub", Endpoint: i.info.Endpoint, Region: i.info.Region, Prefix: i.info.Prefix, Vault: i.info.Vault, Phone: peer.Phone, Secret: credential}
			}
			i.stopPresence()
			i.used = true
			if i.peer != nil {
				if !i.timer.Stop() {
					w.WriteHeader(410)
					return
				}
				i.active = true
				i.timer = time.AfterFunc(time.Until(time.Unix(i.ticket.Until+grantTailSeconds, 0)), func() { i.server.Close() })
			}
			result.Config = &i.info
			result.State = "done"
		}
	default:
		w.WriteHeader(400)
		return
	}
	json.NewEncoder(w).Encode(pairFrame{result, i.enrolled})
}
func pinnedClient(t Ticket, direct bool) (*http.Client, error) {
	ip, port, e := net.SplitHostPort(t.Address)
	now := time.Now().Unix()
	if e != nil || net.ParseIP(ip) == nil || net.ParseIP(ip).To4() == nil || (!net.ParseIP(ip).IsPrivate() && !net.ParseIP(ip).IsLoopback()) || net.JoinHostPort(net.ParseIP(ip).String(), port) != t.Address || len(t.Session) < 24 || len(t.Session) > 80 || len(t.Cert) > 2048 || (!direct && now >= t.Until) || now >= t.Until+3480 || t.Until > now+int64(inviteLifetime/time.Second) {
		return nil, c.ErrIntegrity
	}
	if _, e := net.LookupPort("tcp", port); e != nil {
		return nil, c.ErrIntegrity
	}
	der, e := base64.RawURLEncoding.DecodeString(t.Cert)
	if e != nil {
		return nil, c.ErrIntegrity
	}
	cert, e := x509.ParseCertificate(der)
	if e != nil || (cert.NotAfter.Unix() != t.Until+grantTailSeconds && cert.NotAfter.Unix() != t.Until+3480) || now >= cert.NotAfter.Unix() || cert.VerifyHostname(ip) != nil {
		return nil, c.ErrIntegrity
	}
	roots := x509.NewCertPool()
	roots.AddCert(cert)
	tr := &http.Transport{TLSClientConfig: &tls.Config{RootCAs: roots, MinVersion: tls.VersionTLS13, VerifyConnection: func(cs tls.ConnectionState) error {
		if len(cs.PeerCertificates) != 1 || !bytes.Equal(cs.PeerCertificates[0].Raw, der) {
			return c.ErrIntegrity
		}
		return nil
	}}}

	httpClient := &http.Client{Transport: tr, Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return httpClient, nil
}
func fetchInvitation(ctx context.Context, request PairRequest, action string) (*PairResult, error) {
	return fetchPair(ctx, request, action, nil)
}

type DeviceEnrollment struct{ Local, Provider, Endpoint, Region, Prefix, Vault, Phone, Secret string }
type pairFrame struct {
	PairResult
	Enrollment *DeviceEnrollment `json:",omitempty"`
}

func fetchPair(ctx context.Context, request PairRequest, action string, enrollment **DeviceEnrollment) (*PairResult, error) {
	t := request.QR
	httpClient, e := pinnedClient(t, false)
	if e != nil {
		return nil, e
	}
	defer httpClient.CloseIdleConnections()
	data, _ := json.Marshal(map[string]any{"Action": action, "Phone": request.Phone, "Proof": request.Proof, "Session": t.Session, "AcceptEnrollment": enrollment != nil && request.AcceptEnrollment && action == "claim"})
	req, e := http.NewRequestWithContext(ctx, "POST", "https://"+t.Address+"/pair", bytes.NewReader(data))
	if e != nil {
		return nil, e
	}
	resp, e := httpClient.Do(req)
	if e != nil {
		return nil, e
	}
	defer resp.Body.Close()
	var fr pairFrame
	if resp.StatusCode != 200 || json.NewDecoder(io.LimitReader(resp.Body, 10000)).Decode(&fr) != nil || fr.Phone != request.Phone || len(fr.Code) != 6 {
		return nil, c.ErrIntegrity
	}
	result := fr.PairResult
	if d := result.Config; d != nil {
		if d.Vault != t.Vault || d.Desktop != t.Desktop || d.Phone != request.Phone || action != "claim" || !publicEndpoint(*d) {
			return nil, c.ErrIntegrity
		}
	}
	if g := fr.Enrollment; g != nil {
		d := result.Config
		if enrollment == nil || !request.AcceptEnrollment || action != "claim" || result.State != "done" || d == nil || d.Provider != "hub" || g.Provider != d.Provider || g.Phone != d.Phone || g.Vault != d.Vault || g.Endpoint != d.Endpoint || g.Prefix != d.Prefix || g.Region != d.Region || g.Local != "" || !pairSecret.MatchString(g.Secret) {
			return nil, c.ErrIntegrity
		}
		*enrollment = g
	}
	return &result, nil
}

// Called only by the private host process. The default renderer Run path cannot request or receive a secret.
func ClaimPairedDevice(ctx context.Context, root string, q Request) (Reply, *DeviceEnrollment) {
	var fail = Reply{Error: "设备配对未完成，请重新核对两端安全码和授权。"}
	if q.Op != "pair-claim" || !idRE.MatchString(q.Local) || q.Pair == nil || !q.Pair.AcceptEnrollment || !idRE.MatchString(q.Pair.QR.Vault) || q.Target != nil {
		return fail, nil
	}
	p := *q.Pair
	device, err := deviceID(root, q.Local, p.QR.Vault)
	if err != nil {
		return fail, nil
	}
	p.Phone = device
	var g *DeviceEnrollment
	v, err := fetchPair(ctx, p, "claim", &g)
	if err != nil {
		return fail, nil
	}
	if g != nil {
		g.Local = q.Local
	}
	return Reply{Pair: v}, g
}

var pairSecret = regexp.MustCompile("^[a-f0-9]{64}$")
var pairNamespace = regexp.MustCompile("^[a-z][a-z0-9-]{2,47}$")
var pairGoogleRoot = regexp.MustCompile("^[A-Za-z0-9_-]{8,100}$")

func pairDescriptor(q Request, device string) Descriptor {
	d := Descriptor{Provider: q.Provider, Endpoint: q.Endpoint, Vault: q.Vault, Desktop: device, Encrypted: q.Key != ""}
	// Provider-specific allowlist: never serialize inactive form fields, usernames, OAuth handles, credentials or private keys.
	switch q.Provider {
	case "googledrive":
		d.Prefix = q.Prefix
	case "sftp":
		d.Region = q.Region
	case "s3", "hub":
		d.Certificate = q.Certificate
		d.Prefix = q.Prefix
		d.Region = q.Region
	case "gitea", "forgejo":
		d.Region = q.Region
		d.Certificate = q.Certificate
	case "webdav", "github":
		d.Certificate = q.Certificate
	}
	return d
}
func publicEndpoint(d Descriptor) bool {
	if d.Provider == "onedrive" || d.Provider == "dropbox" || d.Provider == "googledrive" {
		return pairNamespace.MatchString(d.Endpoint) && d.Region == "" && d.Certificate == "" && (d.Prefix == "" || d.Provider == "googledrive" && pairGoogleRoot.MatchString(d.Prefix))
	}
	if d.Provider == "sftp" {
		u, e := url.Parse(d.Endpoint)
		raw, e2 := base64.RawStdEncoding.DecodeString(strings.TrimPrefix(d.Region, "SHA256:"))
		return e == nil && u.Scheme == "sftp" && u.Hostname() != "" && u.User == nil && u.RawQuery == "" && !u.ForceQuery && u.Fragment == "" && len(d.Endpoint) <= 2048 && u.Path != "" && u.Path != "/" && path.Clean(u.Path) == strings.TrimSuffix(u.Path, "/") && !strings.ContainsAny(u.Path, "\\\x00") && strings.HasPrefix(d.Region, "SHA256:") && e2 == nil && len(raw) == 32 && d.Prefix == "" && d.Certificate == ""
	}
	if d.Provider == "peer" {
		return d.Endpoint == ""
	}
	u, e := url.Parse(d.Endpoint)
	return e == nil && u.Scheme == "https" && u.Hostname() != "" && u.User == nil && u.RawQuery == "" && u.Fragment == "" && len(d.Endpoint) <= 2048 && (d.Provider == "webdav" || d.Provider == "s3" || d.Provider == "hub" || d.Provider == "github" || d.Provider == "gitea" || d.Provider == "forgejo")
}
func deviceID(root, local, vault string) (string, error) {
	if e := os.MkdirAll(root, 0700); e != nil {
		return "", e
	}
	p := filepath.Join(root, "identity-"+sum([]byte(local+"/"+vault)))
	b, e := os.ReadFile(p)
	if errors.Is(e, os.ErrNotExist) {
		f, e := os.OpenFile(p, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0600)
		if e != nil {
			return "", e
		}
		id := uuid()
		_, e = f.WriteString(id)
		return id, errors.Join(e, f.Sync(), f.Close())
	}
	if e != nil || len(b) != 36 || !idRE.Match(b) {
		return "", c.ErrIntegrity
	}
	return string(b), nil
}
func pairAction(ctx context.Context, root string, q Request) (*PairResult, error) {
	p := q.Pair
	if !idRE.MatchString(q.Local) || p == nil {
		return nil, c.ErrIntegrity
	}
	switch q.Op {
	case "pair-hello", "pair-claim", "pair-cancel":
		if len(p.QR.Vault) != 36 || !idRE.MatchString(p.QR.Vault) {
			return nil, c.ErrIntegrity
		}
		device, e := deviceID(root, q.Local, p.QR.Vault)
		if e != nil {
			return nil, e
		}
		p.Phone = device
		return fetchInvitation(ctx, *p, strings.TrimPrefix(q.Op, "pair-"))
	}
	if runtime.GOOS != "windows" {
		return nil, c.ErrUnsupported
	}
	switch q.Op {
	case "pair-addresses":
		return &PairResult{Addresses: privateAddresses32()}, nil
	case "pair-stop":
		stopPair()
		return &PairResult{State: "stopped"}, nil
	case "pair-start":
		if !hasAddress(p.Address) || len(q.Vault) != 36 || !idRE.MatchString(q.Vault) {
			return nil, c.ErrUnsupported
		}
		device, e := deviceID(root, q.Local, q.Vault)
		if e != nil {
			return nil, e
		}
		d := pairDescriptor(q, device)
		if p.Direct {
			if q.ReadOnly || (q.Provider != "folder" && q.Provider != "s3" && q.Provider != "webdav") {
				return nil, c.ErrUnsupported
			}
			d = Descriptor{Provider: "peer", Vault: q.Vault, Desktop: device}
		}
		if !publicEndpoint(d) {
			return nil, c.ErrUnsupported
		}
		stopPair()
		inv, e := newInvitation(p.Address, d)
		if e != nil {
			return nil, e
		}
		if p.EnrollHub {
			if p.Direct || q.Provider != "hub" || q.ReadOnly {
				inv.timer.Stop()
				inv.server.Close()
				return nil, c.ErrUnsupported
			}
			endpoint, password, region, prefix := q.Endpoint, q.Password, q.Region, q.Prefix
			inv.mu.Lock()
			inv.issue = func(ctx context.Context, phone string) (string, error) {
				h, e := a.NewHubRoute(endpoint, password, region, prefix)
				if e != nil {
					return "", e
				}
				defer h.Close()
				ev, e := h.Control(ctx, "issue-device", phone)
				return ev.Secret, e
			}
			inv.mu.Unlock()
		}
		if p.Direct {
			inv.mu.Lock()
			inv.peer = &peerHost{root, q, make(chan struct{}, 1)}
			inv.mu.Unlock()
		}
		offer = inv
		go verifyInvite32(inv,p.Address)
		reply := &PairResult{QR: &inv.ticket, State: "ready"}
		if p.Discoverable {
			if label, err := newPresenceLabel(); err == nil {
				inv.mu.Lock()
				if !inv.used {
					if stop, ok := beginPresence(presenceSpec{Address: inv.ticket.Address, Label: label, Until: inv.ticket.Until}); ok {
						inv.endPresence = stop
						reply.Presence = label
					}
				}
				inv.mu.Unlock()
			}
		}
		return reply, nil
	case "pair-status", "pair-approve":
		if offer == nil || offer.ticket.Session != p.QR.Session {
			return nil, c.ErrIntegrity
		}
		i := offer
		i.mu.Lock()
		defer i.mu.Unlock()
		if i.active && time.Now().Unix() < i.ticket.Until+grantTailSeconds {
			return &PairResult{State: "active", Phone: i.info.Phone}, nil
		}
		if i.used || time.Now().Unix() >= i.ticket.Until {
			return &PairResult{State: "closed"}, nil
		}
		if q.Op == "pair-approve" {
			if p.Phone == "" || p.Phone != i.info.Phone || !q.Confirm {
				return nil, c.ErrUnconfirmed
			}
			i.approved = true
		}
		return &PairResult{State: "waiting", Code: i.code, Phone: i.info.Phone}, nil
	}
	return nil, c.ErrUnsupported
}
