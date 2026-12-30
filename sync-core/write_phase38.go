package synccore

import (
	"context"
	"errors"
	"io"
	"net"
	"time"
)

// Static stage metadata for the foreground client. Never serialize raw storage errors.
type WritePhase38 struct {
	Phase string
	Cause error
}

func (e *WritePhase38) Error() string { return e.Cause.Error() }
func (e *WritePhase38) Unwrap() error { return e.Cause }

// Retry *reads* after transport loss or a read-side gateway failure; never retry CAS.
func ReadLost38(err error) bool {
	if err == nil || errors.Is(err, context.Canceled) {
		return false
	}
	var gw interface{ RetryReceiptRead38() bool }
	if errors.As(err, &gw) && gw.RetryReceiptRead38() {
		return true
	}
	var n net.Error
	var op *net.OpError
	return errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) || (errors.As(err, &n) && n.Timeout()) || (errors.As(err, &op) && (op.Op == "read" || op.Op == "write"))
}

// reconcileRead45 rechecks only the exact manifest or the existing vault marker.
// Never detach from the session, re-run a write, or treat not-found as success.
func reconcileRead45(ctx context.Context, err error, read func(context.Context) error) error {
	rx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	for _, delay := range [...]time.Duration{0, 180 * time.Millisecond, 480 * time.Millisecond, 1250 * time.Millisecond, 3 * time.Second, 5 * time.Second} {
		if !ReadLost38(err) {
			break
		}
		if rx.Err() != nil {
			return rx.Err()
		}
		if delay > 0 {
			timer := time.NewTimer(delay)
			select {
			case <-rx.Done():
				timer.Stop()
				return rx.Err()
			case <-timer.C:
			}
		}
		err = read(rx)
	}
	return err
}
