package main

// WM_NCHITTEST resize zones for the App's retained Win32 frame.
func captionHit(x, y, left, top, right, bottom, bx, by int32) uintptr {
	if x < left || y < top || x >= right || y >= bottom {
		return 0
	}
	a, b, c, d := x < left+bx, x >= right-bx, y < top+by, y >= bottom-by
	switch {
	case a && c:
		return 13 // HTTOPLEFT
	case b && c:
		return 14
	case a && d:
		return 16
	case b && d:
		return 17
	case a:
		return 10
	case b:
		return 11
	case c:
		return 12
	case d:
		return 15
	}
	return 0
}
