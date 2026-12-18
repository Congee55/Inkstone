package main

import "testing"

func TestCaptionHitScaledNegativeMonitor(t *testing.T) {
	for _, v := range []struct {
		x, y int32
		want uintptr
	}{
		{-1200, 95, 0}, {-1100, 100, 13}, {-1050, 103, 12}, {-101, 102, 14},
		{-1100, 160, 10}, {-101, 160, 11}, {-1098, 698, 16}, {-106, 698, 17},
		{-500, 690, 15}, {-800, 145, 0}, {-800, 111, 0},
	} {
		if got := captionHit(v.x, v.y, -1100, 100, -100, 700, 12, 11); got != v.want {
			t.Errorf("(%d,%d) got %d want %d", v.x, v.y, got, v.want)
		}
	}
}
