package synccore

import "context"

// Stage verifies one immutable object without advancing a device manifest.
// Commit independently reads back all of its references before CAS publication.
func (e *Engine) Stage(ctx context.Context, ref ObjectRef, source Source) error {
	if e.readOnly {
		return ErrUnconfirmed
	}
	if !validRef(ref) {
		return ErrIntegrity
	}
	if err := e.requireVault(ctx); err != nil {
		return err
	}
	if err:=e.verifiedUpload(ctx,ref,source);err!=nil{return err}
 if m:=e.verified35;m!=nil {m.Lock();if m.staged==nil{m.staged=map[ObjectRef]bool{}};if len(m.staged)<2048{m.staged[ref]=true};m.Unlock()};return nil
}
// Valid only on this Engine, never reused as a cross-request credential.
func (e *Engine) StagedHere36(r ObjectRef)bool{m:=e.verified35;if m==nil{return false};m.Lock();defer m.Unlock();return m.staged[r]}
func (e *Engine) CheckVault(ctx context.Context) error { return e.requireVault(ctx) }

// Allowed only for independent verified object reads on explicitly opted-in adapters.
func(e *Engine) BoundedReads32() bool {p,ok:=e.backend.(interface{ParallelReads32()bool});return ok&&p.ParallelReads32()}
