package main

import "math"

// Small top-down BGRX tiles in device pixels. Only decoration (not text,
// input, or a whole dialog) is generated. Nothing is loaded over the
// network. Each pixel is 0x00RRGGBB on the supported little-endian target.
type raster struct {
	width, height int
	pixels        []uint32
}

func tile(width, height int) raster {
	if width < 1 || height < 1 || width > 8192 || height > 4096 || width*height > 8<<20 {
		return raster{}
	}
	return raster{width, height, make([]uint32, width*height)}
}
func ratio(t float64) float64 { return max(0., min(1., t)) }
func mix(a, b uint32, t float64) uint32 {
	if t <= 0 {
		return a
	}
	if t >= 1 {
		return b
	}
	u := uint32(t*256 + .5)
	v := 256 - u
	// Blend R/B together; the zero byte separates their carries.
	rb := (((a&0xff00ff)*v + (b&0xff00ff)*u + 0x800080) >> 8) & 0xff00ff
	green := (((a&0xff00)*v + (b&0xff00)*u + 0x8000) >> 8) & 0xff00
	return rb | green
}

// Three curved leaves meet at the lower left of the decorative motif.
// The upper and lower edges are quadratic curves, not bitmaps. Gradients
// and a fine highlight make the crease visible at every monitor scale.
func headerArt(width, height int, pages bool) raster {
	r := tile(width, height)
	if len(r.pixels) == 0 {
		return r
	}
	for j := 0; j < height; j++ {
		y := (float64(j) + .5) * 190 / float64(height)
		wash := mix(0xeee4fc, 0xf8f4fe, y/153)
		wash = mix(wash, 0xffffff, (y-153)/36)
		row := r.pixels[j*width : (j+1)*width]
		for i := range row {
			row[i] = wash
		}
		if !pages || y < 52 || y >= 184 {
			continue
		}
		for i := width * 42 / 70; i < width; i++ {
			x := (float64(i) + .5) * 700 / float64(width)
			under := 176 - .444*(x-430) + .0002*(x-430)*(x-430)
			grey := mix(wash, 0xe0cdfb, ratio((x-435)/119)*ratio((182-y)/48)*ratio(y-under+.5))
			if x < 510 {
				row[i] = grey
				continue
			}
			base := grey
			t := x - 510
			middle := max(180-.63*t-.0096*t*t, 87+.12*(x-581))
			top := max(180-.4*t-.0041*t*t, 54+.24*(x-643))
			fold := 180 - .608*t + .00079*t*t
			bottom := 180 - .502*t + .00179*t*t
			face := mix(0xeee4ff, 0xf6f1ff, (y-middle)/51)
			grey = mix(grey, face, y-middle+.5)
			shade := mix(0xbba0f1, 0xe4d4ff, math.Sqrt(ratio((y-fold)/max(1., bottom-fold))))
			grey = mix(grey, shade, ratio(y-fold+.5)*ratio(bottom-y+.5))
			a := ratio((y - top) / max(1., fold-top))
			face = mix(0xdec9fc, 0xf4eeff, a*a*.85)
			grey = mix(grey, face, ratio(y-top+.5)*ratio(fold-y+.5))
			if x < 643 {
				grey = mix(grey, 0xffffff, 1.1-math.Abs(top-y))
			}
			if x < 581 {
				grey = mix(grey, 0xffffff, 1.1-math.Abs(middle-y))
			}
			row[i] = mix(base, grey, ratio((x-508)/46)*ratio((183-y)/29))
		}
	}
	return r
}

func (r raster) fill(c uint32) {
	for i := range r.pixels {
		r.pixels[i] = c
	}
}

// Rounded fill and one-device-pixel antialiasing without requiring GDI+,
// a browser or an additional graphics runtime.
func (r raster) rounded(left, top, width, height, radius, edge float64, stroke, fill uint32) {
	cx, cy := left+width/2, top+height/2
	for y := max(0, int(top)); y < min(r.height, int(math.Ceil(top+height))); y++ {
		dy := math.Abs(float64(y)+.5-cy) - (height/2 - radius)
		for x := max(0, int(left)); x < min(r.width, int(math.Ceil(left+width))); x++ {
			dx := math.Abs(float64(x)+.5-cx) - (width/2 - radius)
			d := radius - math.Hypot(max(dx, 0.), max(dy, 0.)) - min(max(dx, dy), 0.)
			i := y*r.width + x
			r.pixels[i] = mix(r.pixels[i], mix(stroke, fill, d-edge+.5), d+.5)
		}
	}
}

type xy struct{ x, y float64 }
type pen struct {
	tile       raster
	x, y, unit float64 // the glyph uses a 24×24 coordinate system
}

func (r raster) glyph(x, y, size int) pen { return pen{r, float64(x), float64(y), float64(size) / 24} }
func (p pen) path(ink uint32, width float64, points ...xy) {
	if p.unit <= 0 {
		return
	}
	rad := width * p.unit / 2
	for i := 1; i < len(points); i++ {
		a, b := points[i-1], points[i]
		x, y := p.x+a.x*p.unit, p.y+a.y*p.unit
		u, v := p.x+b.x*p.unit, p.y+b.y*p.unit
		dx, dy := u-x, v-y
		length := dx*dx + dy*dy
		if length == 0 {
			continue
		}
		for j := max(0, int(min(y, v)-rad-1)); j < min(p.tile.height, int(max(y, v)+rad+1)); j++ {
			for k := max(0, int(min(x, u)-rad-1)); k < min(p.tile.width, int(max(x, u)+rad+1)); k++ {
				rx, ry := float64(k)+.5-x, float64(j)+.5-y
				t := ratio((rx*dx + ry*dy) / length)
				coverage := rad + .5 - math.Hypot(rx-t*dx, ry-t*dy)
				index := j*p.tile.width + k
				p.tile.pixels[index] = mix(p.tile.pixels[index], ink, coverage)
			}
		}
	}
}
func (p pen) tick(c uint32) {
	p.path(c, 2.8, xy{6.4, 12.1}, xy{10.4, 16.1}, xy{17.8, 8.6})
}
func (p pen) folder(c uint32) {
	p.path(c, 1.55, xy{2, 6}, xy{2.5, 4.3}, xy{4, 3.7}, xy{9, 3.7}, xy{11.6, 6.3}, xy{20, 6.3}, xy{21.6, 7}, xy{22, 8.5}, xy{22, 18.2}, xy{21.5, 19.7}, xy{20, 20.3}, xy{4, 20.3}, xy{2.5, 19.7}, xy{2, 18}, xy{2, 6})
	p.path(c, 1.4, xy{2, 9.2}, xy{22, 9.2})
}
func (p pen) bin(c uint32) {
	p.path(c, 1.55, xy{2.8, 5}, xy{21.2, 5})
	p.path(c, 1.55, xy{8, 5}, xy{9, 2}, xy{15, 2}, xy{16, 5})
	p.path(c, 1.55, xy{4.4, 5}, xy{5.4, 21.4}, xy{6.3, 22.4}, xy{17.7, 22.4}, xy{18.6, 21.4}, xy{19.6, 5})
	p.path(c, 1.45, xy{9.4, 9.5}, xy{9.65, 17.5})
	p.path(c, 1.45, xy{14.6, 9.5}, xy{14.35, 17.5})
}
func (p pen) shield(c, fg uint32) {
	if p.unit <= 0 {
		return
	}
	for i := max(0, int(p.y)); i < min(p.tile.height, int(p.y+24*p.unit)); i++ {
		for j := max(0, int(p.x)); j < min(p.tile.width, int(p.x+24*p.unit)); j++ {
			x := math.Abs((float64(j)+.5-p.x)/p.unit - 12)
			y := (float64(i) + .5 - p.y) / p.unit
			d := min(10-x, y-.6-.51*x+.011*x*x, 23.5-y-.46*x-.072*x*x)
			pos := i*p.tile.width + j
			p.tile.pixels[pos] = mix(p.tile.pixels[pos], c, d*p.unit+.5)
		}
	}
	p.tick(fg)
}
