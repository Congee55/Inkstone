// SPDX-License-Identifier: GPL-3.0-only
package synccore

import (
	"bytes"
	"context"
	"encoding/json"
)

func (e *Engine) ReadOnlyView() *Engine { n := *e; n.readOnly = true; return &n }

// Retire is an explicit CAS on the original identity record. The vault and all
// original revisions remain readable with a ReadOnlyView. No locator/secret is published.
func (e *Engine) Retire(ctx context.Context, mark string) error {
	if e.readOnly || !hashRE.MatchString(mark) {
		return ErrUnconfirmed
	}
	b, tag, err := e.readSmall(ctx, vaultKey)
	if err != nil {
		return err
	}
	var v Vault
	if err = parseCanonical(b, &v); err != nil {
		return err
	}
	if v.Version != Protocol || v.ID != e.vault {
		return ErrVaultMismatch
	}
	if v.Retired == mark {
		return nil
	}
	if v.Retired != "" {
		return ErrMigrated
	}
	if tag == "" {
		return ErrUnsupported
	}
	v.Retired = mark
	desired, err := json.Marshal(v)
	if err != nil {
		return err
	}
	_, puterr := e.backend.Put(ctx, vaultKey, bytes.NewReader(desired), int64(len(desired)), &tag)
	actual, _, readerr := e.readSmall(ctx, vaultKey)
	if readerr == nil && bytes.Equal(actual, desired) {
		return nil
	}
	if puterr != nil {
		return puterr
	}
	if readerr != nil {
		return readerr
	}
	return ErrPrecondition
}
