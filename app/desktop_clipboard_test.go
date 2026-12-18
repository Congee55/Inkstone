package main

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"image/png"
	"testing"
)

func TestPasteClipboardFormats(t *testing.T) {
	if clipText([]byte{0x2d, 0x4e, 0, 0, 1, 2}) != "中" || clipText([]byte{1, 2}) != "" {
		t.Fatal("utf16")
	}
	header := "StartFragment:%010d\r\nEndFragment:%010d\r\n"
	n := len(fmt.Sprintf(header, 0, 0))
	html := "<b>砚记</b>"
	if clipFragment([]byte(fmt.Sprintf(header, n, n+len(html))+html+"extra")) != html || clipFragment([]byte(fmt.Sprintf(header, -1, 999))) != "" {
		t.Fatal("HTML offset bounds")
	}
	b := make([]byte, 44)
	b[0] = 40
	b[4] = 1
	b[8] = 1
	b[12] = 1
	b[14] = 24
	b[42] = 255
	im, err := png.Decode(bytes.NewReader(clipDIB(b)))
	if err != nil {
		t.Fatal(err)
	}
	r, g, bl, _ := im.At(0, 0).RGBA()
	if r != 65535 || g != 0 || bl != 0 {
		t.Fatal("DIB color")
	}
	for i := 0; i < len(b); i++ {
		if clipDIB(b[:i]) != nil {
			t.Fatal("truncated DIB")
		}
	}
	binary.LittleEndian.PutUint32(b[4:], 0x7fffffff)
	if clipDIB(b) != nil {
		t.Fatal("oversized DIB")
	}
}
