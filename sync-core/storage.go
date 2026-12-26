package synccore

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
)

const vaultKey = "meta/vault.json"

func deviceKey(id string) string { return "devices/" + id + ".json" }
func objKey(r ObjectRef) string  { return "objects/" + r.SHA256 }
func (e *Engine) readSmall(ctx context.Context, k string) ([]byte, string, error) {
	rc, info, err := e.backend.Get(ctx, k)
	if err != nil {
		return nil, "", err
	}
	defer rc.Close()
	if info.Size > maxMetadata {
		return nil, "", fmt.Errorf("%w: metadata exceeds limit", ErrIntegrity)
	}
	data, err := io.ReadAll(io.LimitReader(rc, maxMetadata+1))
	if err != nil {
		return nil, "", err
	}
	if len(data) > maxMetadata || info.Size >= 0 && int64(len(data)) != info.Size {
		return nil, "", fmt.Errorf("%w: incorrect metadata size", ErrIntegrity)
	}
	return data, info.Validator, nil
}
func (e *Engine) requireVault(ctx context.Context) error {
	b, _, err := e.readSmall(ctx, vaultKey)
	if err != nil {
		return err
	}
	var vault Vault
	if err = parseCanonical(b, &vault); err != nil {
		return err
	}
	if vault.Version != Protocol {
		return fmt.Errorf("%w: protocol version", ErrUnsupported)
	}
	if vault.ID != e.vault {
		return ErrVaultMismatch
	}
	if vault.Retired != "" {
		if !hashRE.MatchString(vault.Retired) {
			return ErrIntegrity
		}
		if !e.readOnly {
			return ErrMigrated
		}
	}
	return nil
}

// Initialize explicitly provisions an empty remote; Scan and Commit never recreate it.
func (e *Engine) Initialize(ctx context.Context) error {
	if e.readOnly {
		return ErrUnconfirmed
	}
	err := e.requireVault(ctx)
	if err == nil {
		return nil
	}
	if !errors.Is(err, ErrNotFound) {
		return err
	}
	// Never initialize a different vault on a partially copied reserved migration.
	staged, _, stageErr := e.backend.Get(ctx, "meta/migration-resume.json")
	if stageErr == nil {
		staged.Close()
		return ErrRemoteReset
	}
	if !errors.Is(stageErr, ErrNotFound) {
		return stageErr
	}
	keys, err := e.backend.List(ctx, "devices/")
	if err != nil {
		return err
	}
	if len(keys) > 0 {
		return ErrRemoteReset
	}
	data, _ := json.Marshal(Vault{Version: Protocol, ID: e.vault})
	absent := ""
	_, err = e.backend.Put(ctx, vaultKey, bytes.NewReader(data), int64(len(data)), &absent)
	if err != nil && !errors.Is(err, ErrPrecondition) {
		if e.requireVault(ctx) == nil {
			return nil
		}
		return err
	}
	return e.requireVault(ctx)
}

type checkedReader struct {
	io.Reader
	ctx context.Context
}

func (r checkedReader) Read(b []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	return r.Reader.Read(b)
}
func verifyReader(ctx context.Context, dst io.Writer, src io.Reader, ref ObjectRef) error {
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(dst, h), io.LimitReader(checkedReader{src, ctx}, ref.Size+1))
	if err != nil {
		return err
	}
	if err = ctx.Err(); err != nil {
		return err
	}
	if n != ref.Size || hex.EncodeToString(h.Sum(nil)) != ref.SHA256 {
		return fmt.Errorf("%w: original length or hash differs", ErrIntegrity)
	}
	return nil
}

// WriteVerified copies into a caller-owned temporary sink. Discard it on any error.
// A caller must only rename/apply the temporary object after WriteVerified returns nil.
func (e *Engine) WriteVerified(ctx context.Context, dst io.Writer, ref ObjectRef) error {
 e.noteVerified35(ref,"")
	if !validRef(ref) || dst == nil {
		return fmt.Errorf("%w: invalid object request", ErrIntegrity)
	}
	rc, meta, err := e.backend.Get(ctx, objKey(ref))
	if err != nil {
		return err
	}
	defer rc.Close()
	if meta.Size >= 0 && meta.Size != ref.Size {
		return fmt.Errorf("%w: unexpected object size", ErrIntegrity)
	}
	if err=verifyReader(ctx,dst,rc,ref);err==nil{e.noteVerified35(ref,meta.Validator)};return err
}
func (e *Engine) verifiedUpload(ctx context.Context, ref ObjectRef, src Source) error {
	err := e.WriteVerified(ctx, io.Discard, ref)
	if err == nil {
		return nil
	}
	if !errors.Is(err, ErrNotFound) {
		return err
	}
	if src == nil {
		return fmt.Errorf("%w: no source for missing object", ErrNotFound)
	}
	r, err := src(ctx, ref)
	if err != nil {
		return err
	}
	if r == nil {
		return fmt.Errorf("%w: invalid object source", ErrIntegrity)
	}
	// Stage once and upload those same authenticated bytes. A source
	// may change between opens (or while being read); no unchecked
	// replacement may be written under an immutable object key.
	stage, err := os.CreateTemp("", "inkstone-sync-object-*")
	if err != nil {
		return errors.Join(err, r.Close())
	}
	defer os.Remove(stage.Name())
	defer stage.Close()
	err = errors.Join(verifyReader(ctx, stage, r, ref), r.Close())
	if err != nil {
		return err
	}
	if _, err = stage.Seek(0, io.SeekStart); err != nil {
		return err
	}
	absent := ""
	_, putErr := e.backend.Put(ctx, objKey(ref), checkedReader{stage, ctx}, ref.Size, &absent)
	readback := e.WriteVerified(ctx, io.Discard, ref)
	if readback == nil {
		return nil
	}
	if putErr != nil {
		return errors.Join(readback, putErr)
	}
	return readback
}
