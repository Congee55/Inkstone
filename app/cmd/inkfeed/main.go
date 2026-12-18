// Command inkfeed runs only on a release maintainer's machine. It never
// generates, uploads, copies into the repository, or prints a signing key.
package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"time"

	"inkstone/shell/updatefeed"
)

func main() {
	key := flag.String("key", "", "Ed25519 PKCS#8 PEM, outside checkout")
	url := flag.String("url", "", "final HTTPS URL ending in /inkstone-stable.json")
	out := flag.String("out", "", "new empty publishing directory (outside checkout)")
	dist := flag.String("dist", "dist", "directory holding the two final release ZIPs")
	days := flag.Int("days", 21, "valid for 1–31 days")
	github := flag.Bool("github", false, "stage signed assets for Congee55/Inkstone GitHub Releases")
	preview := flag.Bool("prerelease", false, "mark a GitHub pre-release; sign the same state as on the release page")
	flag.Parse()
	if (*github && *url != "") || (*preview && !*github) {
		fmt.Fprintln(os.Stderr, "choose -url or -github; -prerelease requires -github")
		os.Exit(2)
	}
	if *github {
		*url = updatefeed.GitHubURL
	}
	if err := run(*key, *url, *out, *dist, *days, *preview); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
func run(pemPath, site, out, dist string, days int, preview bool) error {
	if pemPath == "" || out == "" || site == "" || days < 1 || days > 31 {
		return errors.New("require -key, -url, -out and a lifetime of 1–31 days")
	}
	cwd, e := os.Getwd()
	if e != nil {
		return e
	}
	check := func(p string) bool {
		p, err := filepath.EvalSymlinks(p)
		if err != nil {
			return false
		}
		p, err = filepath.Abs(p)
		if err != nil {
			return false
		}
		rel, err := filepath.Rel(cwd, p)
		return err == nil && !filepath.IsLocal(rel)
	}
	if !check(pemPath) || !check(out) {
		return errors.New("key and existing empty output directory must be outside this checkout")
	}
	st, e := os.Lstat(pemPath)
	if e != nil || !st.Mode().IsRegular() || st.Size() > 8192 || runtime.GOOS != "windows" && st.Mode().Perm()&0077 != 0 {
		return errors.New("use an owner-only regular PEM file")
	}
	files, e := os.ReadDir(out)
	if e != nil || len(files) != 0 {
		return errors.New("output directory must be empty")
	}
	kb, e := os.ReadFile(pemPath)
	if e != nil {
		return e
	}
	defer clear(kb)
	block, rest := pem.Decode(kb)
	if block == nil || block.Type != "PRIVATE KEY" || len(bytes.TrimSpace(rest)) != 0 {
		return errors.New("expected one PKCS#8 private key")
	}
	defer clear(block.Bytes)
	parsed, e := x509.ParsePKCS8PrivateKey(block.Bytes)
	if e != nil {
		return errors.New("invalid PKCS#8 private key")
	}
	priv, ok := parsed.(ed25519.PrivateKey)
	if !ok {
		return errors.New("key is not Ed25519")
	}
	defer clear(priv)
	source := updatefeed.Source{URL: site, Key: base64.StdEncoding.EncodeToString(priv.Public().(ed25519.PublicKey))}
	if !source.Valid() {
		return errors.New("invalid stable feed URL")
	}
	manifest, e := os.ReadFile("package.json")
	if e != nil {
		return e
	}
	var pkg struct {
		Version string `json:"version"`
	}
	if json.Unmarshal(manifest, &pkg) != nil {
		return errors.New("missing package version")
	}
	if _, ok := updatefeed.Number(pkg.Version); !ok {
		return errors.New("invalid package version")
	}
	now := time.Now()
	r := updatefeed.Release{Prerelease: preview, Product: updatefeed.Product, URL: site, Version: pkg.Version, Issued: now.Unix(), Expires: now.Add(time.Duration(days) * 24 * time.Hour).Unix()}
	save := func(name string, b []byte) error {
		f, e := os.OpenFile(filepath.Join(out, name), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0644)
		if e != nil {
			return e
		}
		_, e = f.Write(b)
		closeErr := f.Close()
		return errors.Join(e, closeErr)
	}
	for _, installed := range []bool{true, false} {
		name, _, _ := r.Package(installed)
		f, e := os.Open(filepath.Join(dist, name))
		if e != nil {
			return e
		}
		b, err := io.ReadAll(io.LimitReader(f, updatefeed.MaxSize+1))
		f.Close()
		if err != nil || len(b) > updatefeed.MaxSize {
			return errors.New("invalid release ZIP")
		}
		program, e := updatefeed.Program(bytes.NewReader(b), int64(len(b)), r.Version, installed)
		if e != nil {
			return fmt.Errorf("%s: %w", name, e)
		}
		a := updatefeed.Asset{Bytes: int64(len(b)), SHA: updatefeed.Digest(b), ProgramSHA: updatefeed.Digest(program)}
		if installed {
			r.Setup = a
		} else {
			r.Portable = a
		}
		if e = save(name, b); e != nil {
			return e
		}
	}
	signed := updatefeed.Sign(r, priv)
	if _, err := updatefeed.Verify(signed, source, now); err != nil {
		return err
	}
	rawSource, _ := json.Marshal(source)
	if e = save(updatefeed.SourceName, rawSource); e != nil {
		return e
	}
	if e = save(updatefeed.Filename, signed); e != nil {
		return e
	}
	if site == updatefeed.GitHubURL {
		fmt.Printf("GitHub Congee55/Inkstone: tag v%s, prerelease=%t. Attach both ZIPs and %s. Confirm channel fingerprint separately. No upload performed.\n", r.Version, preview, updatefeed.Filename)
	}
	fmt.Printf("Verified metadata for %s, expires %s\nPublish the immutable ZIPs before the manifest. Channel key SHA-256: %s\n", r.Version, time.Unix(r.Expires, 0).UTC().Format(time.RFC3339), source.Fingerprint())
	return nil
}
