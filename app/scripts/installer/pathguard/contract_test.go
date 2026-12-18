package main

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unsafe"
)

func TestNativeContract(t *testing.T) {
	// Offsets must be the same in NSIS System's fixed-width WCHAR arrays.
	var msg frame
	if unsafe.Sizeof(msg) != 1808 || unsafe.Offsetof(msg.Path) != 16 ||
		unsafe.Offsetof(msg.Version) != 528 || unsafe.Offsetof(msg.Previous) != 656 || unsafe.Offsetof(msg.Message) != 784 {
		t.Fatal("incompatible anonymous mapping layout")
	}
	for _, s := range []string{"", "0.0.0.0", "100.2.3", "100.2.3.x", "-1.1.1.1", "1.2.3.65536", "1..1.2", "1.2.3.4\\other"} {
		if versionOK(s, 4) {
			t.Fatalf("invalid runtime version %q", s)
		}
	}
	if !versionOK("147.0.3912.13", 4) || !versionOK("0.3.0", 3) {
		t.Fatal("valid version rejected")
	}
	for _, s := range []string{"D:\\软件\\砚记 工具", "D:\\软件\\Inkstone", "D:\\软件\\Inkstone\\Inkstone", "D:\\Apps\\" + strings.Repeat("测", 150)} {
		for _, selected := range []string{s, s + "\\"} {
			if got := finalPath(selected); got != s || !filePathOK(got, 200) {
				t.Errorf("%s normalized as %s", selected, got)
			}
		}
	}
	if filePathOK(finalPath("D:\\Apps\\Inkstone\\\\"), 200) {
		t.Fatal("normalized an invalid alias")
	}
	if executeAtFocus(13, 5, 4, 5, true) || executeAtFocus(13, 0, 4, 5, true) || executeAtFocus(13, 3, 4, 5, true) {
		t.Fatal("Enter can remove without explicit focus")
	}
	if !executeAtFocus(13, 4, 4, 5, true) {
		t.Fatal("explicit keyboard confirmation missing")
	}
}

func TestLayoutDimensions(t *testing.T) {
	for _, scale := range []int{100, 125, 150, 200} {
		for _, screen := range [][2]int{{1920, 1040}, {1366, 720}, {1024, 728}, {800, 560}} {
			t.Run(fmt.Sprintf("%d/%dx%d", scale, screen[0], screen[1]), func(t *testing.T) {
				width, height := min(700, screen[0]*100/scale)-8, min(560, screen[1]*100/scale)-42
				for _, kind := range []int{kindInstall, kindUpgrade, kindRepair, kindRemove} {
					g := measure(width, height, kind == kindRemove, kind != kindInstall)
					if g.Header+g.View+g.Footer != height || g.Footer < 64 || g.View < 44 || g.Input < 210 ||
						g.Pad*2+g.Main != width || g.Main < 260 {
						t.Errorf("invalid fixed actions or viewport: %+v", g)
					}
					if kind == kindInstall && g.Input+12+100 != g.Main {
						t.Error("browse button outside row")
					}
					if kind != kindInstall && g.Input != g.Main {
						t.Error("reserved an unused Browse button")
					}
				}
			})
		}
	}
}

func TestProofAndUserFileRetention(t *testing.T) {
	dir := t.TempDir()
	write := func(name, s string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), []byte(s), 0600); err != nil {
			t.Fatal(err)
		}
	}
	digest := func(name string) (string, error) {
		f, e := os.Open(filepath.Join(dir, name))
		if e != nil {
			return "", e
		}
		defer f.Close()
		return streamSHA(f)
	}
	var entries []string
	for _, n := range payload {
		write(n, "owned"+n)
		d, err := digest(n)
		if err != nil {
			t.Fatal(err)
		}
		entries = append(entries, d)
	}
	proof := strings.Join(entries, ",")
	other := []string{"日记.json", "附件.pdf", "备份.zip", ".other-owner", "credentials-test.txt"}
	for _, n := range other {
		write(n, "synthetic-"+n)
	}
	check := func(expected int, all bool, receipt string) {
		t.Helper()
		if got := verifyPayload("1.2.3", receipt, all, digest); got != expected {
			t.Fatalf("validation=%d, want %d", got, expected)
		}
	}
	check(ok, true, proof)
	check(wrongPayload, false, "")
	check(wrongPayload, false, strings.Replace(proof, ",", "", 1))
	check(wrongPayload, true, "bad")
	if code := verifyPayload("1.2.3", proof, true, func(string) (string, error) { return "", fs.ErrPermission }); code != unreadablePayload {
		t.Error(code)
	}
	for _, n := range payload {
		write(n, "foreign")
		check(wrongPayload, false, proof)
		check(wrongPayload, true, proof)
		b, _ := os.ReadFile(filepath.Join(dir, n))
		if string(b) != "foreign" {
			t.Fatal("overwrote unknown content")
		}
		write(n, "owned"+n)
	}
	// Only exercise the allowlist in a synthetic fixture. The actual NSIS
	// removal/registry transaction is covered by smoke.ps1 on Windows.
	for _, n := range payload {
		if err := os.Remove(filepath.Join(dir, n)); err != nil {
			t.Fatal(err)
		}
		check(ok, false, proof)
		check(unreadablePayload, true, proof)
	}
	for _, n := range other {
		b, e := os.ReadFile(filepath.Join(dir, n))
		if e != nil || string(b) != "synthetic-"+n {
			t.Fatalf("unknown file changed: %s", n)
		}
	}
}
func TestHistoricalReceiptAndStage(t *testing.T) {
	for version, candidates := range legacyProofs {
		for _, c := range candidates {
			paths := map[string]string{}
			for i, h := range strings.Split(c, ",") {
				paths[payload[i]] = h
			}
			read := func(n string) (string, error) {
				if s, ok := paths[n]; ok {
					return s, nil
				}
				return "", fs.ErrNotExist
			}
			if got := verifyPayload(version, "", true, read); got != ok {
				t.Errorf("expected historical receipt %s: %d", version, got)
			}
			paths["Uninstall.exe"] = strings.Repeat("f", 64)
			if got := verifyPayload(version, "", false, read); got != wrongPayload {
				t.Errorf("unrecognized remover: %d", got)
			}
		}
	}
	c := account()
	path := "D:\\Programs\\Inkstone"
	f := fake()
	f.mkdir(path)
	f.add(path+"\\"+receiptName, file{data: receipt})
	if code := inspect(f, c, path, post); code != pendingStage {
		t.Fatal(code)
	}
	f.mkdir(path + "\\.inkstone-setup")
	if code := inspect(f, c, path, post); code != ok {
		t.Fatal(code)
	}
	for _, m := range []mode{first, owned, remove} {
		if code := inspect(f, c, path, m); code != pendingStage {
			t.Fatal(code)
		}
	}
	f.add(path+"\\.inkstone-setup", file{attr: attrDir | attrReparse})
	if code := inspect(f, c, path, post); code != reparse {
		t.Fatal(code)
	}
	if code := verifyPayload("2.0.0", legacyProofs["0.2.8"][0], true, func(string) (string, error) { return "", errors.New("io") }); code != unreadablePayload {
		t.Fatal(code)
	}
}
