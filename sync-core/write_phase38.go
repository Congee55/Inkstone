package synccore

import (
	"context"
	"errors"
	"io"
	"net"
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
