// SPDX-License-Identifier: GPL-3.0-only
package client

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"net"
	"regexp"
	"strconv"
	"time"
)

// Presence is advisory only. Never advertise the device ID, vault, note titles,
// TLS cert/pin, pairing secret, session or confirmation code. Browsing does not connect.
const DiscoveryType = "_inkstone-sync._tcp"

var discoveryLabel = regexp.MustCompile("^ink-[0-9a-f]{12}$")

func newPresenceLabel() (string, error) {
	var b [6]byte
	_, err := rand.Read(b[:])
	return "ink-" + hex.EncodeToString(b[:]), err
}

type presenceSpec struct {
	Address, Label string
	Until          int64
}

func (s presenceSpec) interfaceAndPort() (net.IP, int, int, error) {
	ipstr, p, err := net.SplitHostPort(s.Address)
	ip := net.ParseIP(ipstr).To4()
	port, e := strconv.Atoi(p)
	if err != nil || e != nil || ip == nil || ip.String() != ipstr || (!ip.IsPrivate() && !ip.IsLoopback()) || !discoveryLabel.MatchString(s.Label) || port < 1 || port > 65535 || p != strconv.Itoa(port) || s.Until <= time.Now().Unix() || s.Until > time.Now().Add(inviteLifetime+time.Second).Unix() {
		return nil, 0, 0, fmt.Errorf("invalid local presence")
	}
	ifaces, e := net.Interfaces()
	if e != nil {
		return nil, 0, 0, e
	}
	for _, in := range ifaces {
		if in.Index <= 0 || in.Flags&net.FlagUp == 0 {
			continue
		}
		addrs, e := in.Addrs()
		if e != nil {
			continue
		}
		for _, v := range addrs {
			a, _, e := net.ParseCIDR(v.String())
			if e == nil && ip.Equal(a) {
				return ip, in.Index, port, nil
			}
		}
	}
	return nil, 0, 0, fmt.Errorf("selected interface unavailable")
}
