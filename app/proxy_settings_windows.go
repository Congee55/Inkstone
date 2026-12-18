//go:build windows

package main

// Called after the per-user application root is known, before starting
// WebView2, the updater, scheduled sync or external processes.
func initNetworkSettings(root string) *networkSettings {
	s := &networkSettings{root: root, protect: windowsAIKeyCodec(true), unprotect: windowsAIKeyCodec(false), manager: networkManager}
	s.load()
	return s
}

func (s *networkSettings) bind(app *vaultTrustedWebView) error {
	return app.Bind("inkNetwork", s.rpc)
}
