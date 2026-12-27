package client

import (
	"errors"
	c "inkstone/synccore"
)

func writeDiagnostic38(q Request, r Reply, err error, code string) (phase string, reason string) {
	if q.Provider != "webdav" {
		return "", code
	}

	if q.Op == "commit" {
		phase = "prepare"
		var w *c.WritePhase38
		if errors.As(err, &w) {
			phase = w.Phase
		}
		if r.Rev != "" {
			phase = "checkpoint"
		}
	}
	if q.Op == "put" || q.Op == "put-batch" {
		phase = "parts"
	}
	if phase != "" && code == "" {
		switch {
		case errors.Is(err, c.ErrPrecondition):
			code = "SYNC_STALE"
		case errors.Is(err, c.ErrUnconfirmed):
			code = "SYNC_REVIEW"
		case errors.Is(err, c.ErrNotFound):
			code = "SYNC_MISSING"
		case errors.Is(err, c.ErrIntegrity):
			code = "SYNC_VERIFY"
		case errors.Is(err, c.ErrUnsupported):
			code = "SYNC_UNSUPPORTED"
		case phase == "checkpoint":
			code = "LOCAL_CHECKPOINT"
		}
	}
	return phase, code
}
