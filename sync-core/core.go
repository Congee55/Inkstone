package synccore

import (
	"context"
	"errors"
	"fmt"
	"io"
)

var (
	ErrMigrated         = errors.New("sync vault migrated; original retained read-only")
	ErrNotFound         = errors.New("sync object not found")
	ErrPrecondition     = errors.New("sync write precondition failed")
	ErrUnsupported      = errors.New("sync backend capability unsupported")
	ErrIntegrity        = errors.New("sync integrity check failed")
	ErrVaultMismatch    = errors.New("sync vault identity mismatch")
	ErrRemoteReset      = errors.New("sync remote state regressed or disappeared")
	ErrUnconfirmed      = errors.New("sync destructive change is not confirmed")
	ErrRemoteIncomplete = errors.New("remote sync dependencies have not arrived")
)

type ObjectInfo struct {
	Size      int64  // -1 when the backend cannot provide it.
	Validator string // opaque, must never be interpreted as a content digest.
}
type Backend interface {
	Get(context.Context, string) (io.ReadCloser, ObjectInfo, error)
	List(context.Context, string) ([]string, error)
	Put(context.Context, string, io.Reader, int64, *string) (ObjectInfo, error)
}

const Protocol = 1
const maxMetadata = 32 << 20
const maxRevisions = 50000

type Vault struct {
	Version int    `json:"version"`
	ID      string `json:"vault_id"`
	Retired string `json:"migrated,omitempty"`
}
type ObjectRef struct {
	SHA256 string `json:"sha256"`
	Size   int64  `json:"size"`
}
type Revision struct {
	ID       string      `json:"rev"`
	Item     string      `json:"item_id"`
	Kind     string      `json:"kind"`
	Parents  []string    `json:"parents"`
	Snapshot *ObjectRef  `json:"snapshot,omitempty"`
	Objects  []ObjectRef `json:"objects"`
	Deleted  bool        `json:"deleted,omitempty"`
}
type Manifest struct {
	Version   int        `json:"version"`
	VaultID   string     `json:"vault_id"`
	DeviceID  string     `json:"device_id"`
	Seq       uint64     `json:"seq"`
	Revisions []Revision `json:"revisions"`
}
type Snapshot struct {
 StrongTags35 map[string]string `json:"-"`
	VaultID   string
	Devices   map[string]Manifest
	Revisions map[string]Revision
	Heads     map[string][]Revision // Multiple heads mean a conflict; never eligible for auto-apply.
}
type LocalItem struct {
	Base          string
	Dirty         bool
	PendingDelete bool
}
type Decision struct {
	Item    string
	Action  string // apply, trash, conflict, local_dirty, pending_delete, unchanged
	HeadIDs []string
}
type Source func(context.Context, ObjectRef) (io.ReadCloser, error)
type Engine struct {
 verified35 *objectMemo35
	readOnly bool
	backend  Backend
	vault    string
	device   string
}

func New(backend Backend, vaultID, deviceID string) (*Engine, error) {
	if backend == nil || !validUUID(vaultID) || !validUUID(deviceID) {
		return nil, fmt.Errorf("%w: invalid identity", ErrIntegrity)
	}
	return &Engine{verified35:&objectMemo35{tags:make(map[ObjectRef]string)}, backend: backend, vault: vaultID, device: deviceID}, nil
}
