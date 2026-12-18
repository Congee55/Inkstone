//go:build windows

package main

import "testing"

func TestNetworkSettingsWindowsDPAPI(t *testing.T) {
	s := &networkSettings{root: t.TempDir(), manager: NewNetworkManager(), protect: windowsAIKeyCodec(true), unprotect: windowsAIKeyCodec(false)}
	s.load()
	defer s.close()
	exerciseNetworkSettings(t, s)
}
