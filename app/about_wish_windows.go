//go:build windows

package main

import webview "github.com/jchv/go-webview2"

// The dependency installs generic Bind wrappers and its transport using
// AddScriptToExecuteOnDocumentCreated. Immediately shadow those names in
// children, after the library's registration scripts and before page scripts.
// This is defense in depth: the core event receives only top-level messages,
// while all Inkstone handlers independently require the top-level random token.
func disableAboutFrameBridge(app webview.WebView) {
	app.Init(`(() => {
    if (window.top === window) return;
    const disable = (obj, key) => {
      if (!obj) return;
      try { Object.defineProperty(obj, key, {value:undefined, configurable:false, writable:false}); }
      catch { try { obj[key] = undefined; } catch {} }
    };
    for (const key of Object.getOwnPropertyNames(window))
      if (key.startsWith('__inkstone_rpc_') || key === '_rpc') disable(window,key);
    disable(window, 'external');
    disable(window.chrome, 'webview');
  })();`)
}
