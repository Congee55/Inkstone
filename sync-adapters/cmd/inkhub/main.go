// SPDX-License-Identifier: GPL-3.0-only
package main

import (
	"crypto/tls"
	"flag"
	"fmt"
	a "inkstone/syncadapters"
	"log"
	"net/http"
	"time"
)

func main() {
	initOnly := flag.Bool("init", false, "create a new dedicated service directory and print its one-time owner token")
	root := flag.String("dir", "", "dedicated directory")
	addr := flag.String("listen", "127.0.0.1:8443", "HTTPS listener")
	cert := flag.String("cert", "", "server certificate chain")
	key := flag.String("tls-key", "", "server TLS key path")
	flag.Parse()
	if *root == "" {
		log.Fatal("missing -dir")
	}
	if *initOnly {
		token, e := a.InitHub(*root)
		if e != nil {
			log.Fatal(e)
		}
		fmt.Println(token)
		return
	}
	if *cert == "" || *key == "" {
		log.Fatal("HTTPS certificate and TLS key required")
	}
	h, e := a.OpenHub(*root)
	if e != nil {
		log.Fatal(e)
	}
	defer h.Close()
	s := &http.Server{Handler: h, Addr: *addr, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 60 * time.Second, WriteTimeout: 70 * time.Second, IdleTimeout: 35 * time.Second, MaxHeaderBytes: 16384, TLSConfig: &tls.Config{MinVersion: tls.VersionTLS13}}
	if e = s.ListenAndServeTLS(*cert, *key); e != nil {
		log.Fatal(e)
	}
}
