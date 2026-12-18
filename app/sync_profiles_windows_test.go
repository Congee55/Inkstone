//go:build windows

package main

import "testing"

func TestWindowsSyncProfileDPAPI(t *testing.T) {
	exerciseSyncStore(t, &syncProfileStore{dir: t.TempDir(), protect: windowsAIKeyCodec(true), unprotect: windowsAIKeyCodec(false)})
}
