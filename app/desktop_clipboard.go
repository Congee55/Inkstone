package main

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/png"
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

const clipLimit = 15 << 20

func clipText(b []byte) string {
	if len(b) > clipLimit {
		return ""
	}
	units := make([]uint16, 0, len(b)/2)
	for len(b) >= 2 {
		v := binary.LittleEndian.Uint16(b)
		if v == 0 {
			return string(utf16.Decode(units))
		}
		units = append(units, v)
		b = b[2:]
	}
	return ""
}

// CF_HTML offsets count bytes, even when copied text is not ASCII.
func clipFragment(b []byte) string {
	if len(b) > clipLimit {
		return ""
	}
	offset := func(key string) int {
		_, s, found := strings.Cut(string(b[:min(len(b), 1024)]), key+":")
		if !found {
			return -1
		}
		n, err := strconv.Atoi(strings.TrimSpace(strings.SplitN(s, "\n", 2)[0]))
		if err != nil {
			return -1
		}
		return n
	}
	start, end := offset("StartFragment"), offset("EndFragment")
	if start < 0 || end <= start || end > len(b) || !utf8.Valid(b[start:end]) {
		return ""
	}
	return string(b[start:end])
}

// Uncompressed 24/32-bit CF_DIB. Reject indexed, masked, malformed or
// oversized inputs before allocation. A BI_RGB fourth byte is reserved.
func clipDIB(b []byte) []byte {
	if len(b) < 40 || len(b) > clipLimit {
		return nil
	}
	u32 := func(i int) int { return int(int32(binary.LittleEndian.Uint32(b[i:]))) }
	head, w, h := u32(0), u32(4), u32(8)
	bits := binary.LittleEndian.Uint16(b[14:])
	if (head != 40 && head != 108 && head != 124) || head > len(b) || w < 1 || w > 16384 || h == 0 || h > 16384 || h < -16384 ||
		binary.LittleEndian.Uint16(b[12:]) != 1 || (bits != 24 && bits != 32) || u32(16) != 0 || u32(32) != 0 {
		return nil
	}
	topDown := h < 0
	if topDown {
		h = -h
	}
	step := int(bits / 8)
	stride := (w*step + 3) &^ 3
	if h > (len(b)-head)/stride {
		return nil
	}
	im := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		row := h - y - 1
		if topDown {
			row = y
		}
		for x := 0; x < w; x++ {
			src := head + row*stride + x*step
			dst := y*im.Stride + x*4
			im.Pix[dst], im.Pix[dst+1], im.Pix[dst+2], im.Pix[dst+3] = b[src+2], b[src+1], b[src], 255
		}
	}
	var out bytes.Buffer
	if png.Encode(&out, im) != nil || out.Len() > clipLimit {
		return nil
	}
	return out.Bytes()
}
