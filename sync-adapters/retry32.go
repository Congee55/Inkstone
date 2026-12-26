// SPDX-License-Identifier: GPL-3.0-only
package syncadapters

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
)

type limited32 struct{ wait time.Duration }

func (l limited32) Error() string { return ErrStoreLimit.Error() }
func (l limited32) Unwrap() error { return ErrStoreLimit }
func retryHeader32(v string, now time.Time) error {
	v = strings.TrimSpace(v)
	var d time.Duration
	if n, e := strconv.ParseUint(v, 10, 32); e == nil {
		d = time.Duration(min(n, 86400)) * time.Second
	} else if t, e := http.ParseTime(v); e == nil {
		d = t.Sub(now)
	}
	if d <= 0 {
		return ErrStoreLimit
	}
	return limited32{min(d, 24*time.Hour)}
}
func Cooldown32(d time.Duration) error { return limited32{min(d, 24*time.Hour)} }
func RetryAfter32(err error) time.Duration {
	var v limited32
	if errors.As(err, &v) {
		return v.wait
	}
	return 0
}
