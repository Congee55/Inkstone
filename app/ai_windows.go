//go:build windows

package main

import (
	"errors"
	"os"
	"path/filepath"
	"unsafe"

	webview "github.com/jchv/go-webview2"
	"golang.org/x/sys/windows"
)

// No CRYPTPROTECT_LOCAL_MACHINE: only the current Windows user can decrypt.
func windowsAIKeyCodec(protect bool) aiKeyCodec {
	return func(payload, scope []byte) ([]byte, error) {
		if len(payload) == 0 || len(scope) == 0 {
			return nil, errors.New("empty credential")
		}
		src := windows.DataBlob{Size: uint32(len(payload)), Data: &payload[0]}
		salt := windows.DataBlob{Size: uint32(len(scope)), Data: &scope[0]}
		var dst windows.DataBlob
		var err error
		if protect {
			err = windows.CryptProtectData(&src, nil, &salt, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &dst)
		} else {
			err = windows.CryptUnprotectData(&src, nil, &salt, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &dst)
		}
		if err != nil {
			return nil, err
		}
		if dst.Data == nil {
			return nil, errors.New("invalid Windows credential")
		}
		defer windows.LocalFree(windows.Handle(unsafe.Pointer(dst.Data)))
		out := unsafe.Slice(dst.Data, int(dst.Size))
		defer clear(out)
		return append([]byte(nil), out...), nil
	}
}

func registerAI(app webview.WebView) error {
	root, err := os.UserCacheDir()
	if err != nil {
		return err
	}
	keys := &aiKeyStore{dir: filepath.Join(root, "InkstoneNote"), protect: windowsAIKeyCodec(true), unprotect: windowsAIKeyCodec(false)}
	q := &aiJobs{}
	if err := app.Bind("inkAICredential", keys.manage); err != nil {
		return err
	}
	if err := app.Bind("inkAI", func(in desktopAIRequest) aiResult {
		req, err := keys.resolve(in)
		if err != nil {
			return aiResult{Error: err.Error()}
		}
		return q.start(req)
	}); err != nil {
		return err
	}
	if err := app.Bind("inkAIPoll", q.poll); err != nil {
		return err
	}
	return app.Bind("inkAICancel", q.cancel)
}
