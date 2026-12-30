package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
	"unicode/utf16"
)

func TestAssetPaths(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "中文 空格")
	one, two := "演示 🌅.png", "第 2 篇.txt"
	wide := func(v string) []uint16 { return utf16.Encode([]rune(v)) }
	for _, test := range []struct {
		in   string
		want []string
	}{
		{filepath.Join(dir, one) + "\x00\x00", []string{filepath.Join(dir, one)}},
		{dir + "\x00" + one + "\x00" + two + "\x00\x00", []string{filepath.Join(dir, one), filepath.Join(dir, two)}},
	} {
		got, err := assetPaths(wide(test.in))
		if err != nil || !reflect.DeepEqual(got, test.want) {
			t.Fatalf("%v, %v", got, err)
		}
	}
	for _, bad := range []string{"\x00\x00", "abc", "abc\x00", dir + "\x00..\\escape.txt\x00\x00", dir + "\x00..\x00\x00", dir + "\x00" + strings.Repeat("file\x00", 11) + "\x00"} {
		if _, err := assetPaths(wide(bad)); err == nil {
			t.Fatalf("accepted malformed selection %q", bad)
		}
	}
}

func TestAssetPickerSelection(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "中文 资料.txt")
	payload := bytes.Repeat([]byte("分块读取"), 66000)
	if err := os.WriteFile(target, payload, 0600); err != nil {
		t.Fatal(err)
	}
	p := new(assetPicker)
	var queued func()
	queue := func(f func()) { queued = f }
	chosen := false
	choose := func(kind string) ([]string, error) {
		chosen = true
		if kind != "attachment" {
			t.Fatalf("got kind %q", kind)
		}
		return []string{target}, nil
	}
	if _, err := p.start(target, queue, choose); err == nil || chosen {
		t.Fatal("did not reject renderer-supplied path")
	}
	ticket, err := p.start("attachment", queue, choose)
	if err != nil || ticket == "" || chosen || queued == nil {
		t.Fatalf("picker was not deferred: %v", err)
	}
	if _, err := p.start("attachment", queue, choose); err == nil {
		t.Fatal("second picker accepted")
	}
	if _, err := p.info("not-the-ticket"); err == nil {
		t.Fatal("incorrect ticket accepted")
	}
	if _, err := p.chunk(ticket, 0, 0); err == nil {
		t.Fatal("pending file exposed")
	}
	queued()
	var result assetResult
	for stop := time.Now().Add(5 * time.Second); time.Now().Before(stop); {
		result, err = p.info(ticket)
		if err != nil {
			t.Fatal(err)
		}
		if result.State != "pending" {
			break
		}
		time.Sleep(time.Millisecond)
	}
	if result.State != "ready" || len(result.Files) != 1 || result.Files[0].Size != len(payload) {
		t.Fatalf("unexpected picker info %s", result.State)
	}
	meta, _ := json.Marshal(result)
	if bytes.Contains(meta, []byte(dir)) || len(meta) > 200 || !bytes.Contains(meta, []byte("中文 资料.txt")) {
		t.Fatalf("metadata leaked a path or data: %s", meta[:min(len(meta), 200)])
	}
	for _, bad := range [][2]int{{0, -1}, {-1, 0}, {0, 1}, {1, 0}, {0, len(payload)}} {
		if _, err := p.chunk(ticket, bad[0], bad[1]); err == nil {
			t.Fatal("bad chunk query accepted", bad)
		}
	}
	var all []byte
	for len(all) < len(payload) {
		raw, err := p.chunk(ticket, 0, len(all))
		if err != nil || len(raw) > assetChunkSize {
			t.Fatalf("chunk: %v", err)
		}
		wire, _ := json.Marshal(raw)
		got, err := base64.StdEncoding.DecodeString(strings.Trim(string(wire), "\""))
		if err != nil {
			t.Fatal(err)
		}
		all = append(all, got...)
	}
	if !bytes.Equal(all, payload) {
		t.Fatal("mismatched chunk data")
	}
	p.release(ticket)
	if _, err := p.chunk(ticket, 0, 0); err == nil {
		t.Fatal("read after release")
	}
	if _, err := p.info(ticket); err == nil {
		t.Fatal("info after release")
	}
	for _, state := range []string{"cancelled", "error"} {
		next, err := p.start("image", queue, func(_ string) ([]string, error) {
			if state == "error" {
				return nil, errors.New("模拟系统错误")
			}
			return nil, nil
		})
		if err != nil || next == ticket {
			t.Fatal(err)
		}
		queued()
		p.release(ticket)
		got, err := p.info(next)
		if err != nil || got.State != state || len(got.Files) != 0 {
			t.Fatal(got, err)
		}
		p.release(next)
	}
}

func TestAssetPickerLimits(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "test.bin")
	if err := os.WriteFile(file, nil, 0600); err != nil {
		t.Fatal(err)
	}
	if r := gatherAssets("attachment", []string{file}); r.State != "ready" || len(r.Files) != 1 || r.Files[0].Size != 0 {
		t.Fatal("empty file should be accepted")
	}
	for kind, limit := range map[string]int64{"image": assetImageLimit, "attachment": assetFileLimit} {
		if err := os.Truncate(file, limit+1); err != nil {
			t.Fatal(err)
		}
		for _, paths := range [][]string{{dir}, {file}, {file + ".missing"}, make([]string, 11)} {
			if r := gatherAssets(kind, paths); r.State != "error" || len(r.Files) != 0 {
				t.Error("invalid file result", r.State)
			}
		}
	}
	if err := os.Truncate(file, assetBatchLimit/3+1); err != nil {
		t.Fatal(err)
	}
	if r := gatherAssets("attachment", []string{file, file, file}); r.State != "error" || len(r.Files) != 0 {
		t.Fatal("batch limit not enforced")
	}
}
