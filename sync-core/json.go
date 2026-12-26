package synccore

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
)

var uuidRE = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
var hashRE = regexp.MustCompile(`^[0-9a-f]{64}$`)

func validUUID(s string) bool {
	return uuidRE.MatchString(s) && s != "00000000-0000-0000-0000-000000000000"
}
func validRef(r ObjectRef) bool { return hashRE.MatchString(r.SHA256) && r.Size >= 0 && r.Size < 1<<62 }
func digest(b []byte) string    { sum := sha256.Sum256(b); return hex.EncodeToString(sum[:]) }
func parseCanonical(data []byte, dst any) error {
	if err := json.Unmarshal(data, dst); err != nil {
		return fmt.Errorf("%w: invalid metadata JSON", ErrIntegrity)
	}
	normalized, err := json.Marshal(dst)
	if err != nil || !bytes.Equal(normalized, data) {
		return fmt.Errorf("%w: metadata is not canonical", ErrIntegrity)
	}
	return nil
}
func MakeRevision(item, kind string, parents []string, snapshot *ObjectRef, objects []ObjectRef, deleted bool) (Revision, error) {
	if snapshot != nil {
		v := *snapshot
		snapshot = &v
	}
	r := Revision{Item: item, Kind: kind, Parents: append([]string{}, parents...), Snapshot: snapshot, Objects: append([]ObjectRef{}, objects...), Deleted: deleted}
	slices.Sort(r.Parents)
	slices.SortFunc(r.Objects, func(a, b ObjectRef) int { return bytes.Compare([]byte(a.SHA256), []byte(b.SHA256)) })
	b, err := json.Marshal(r)
	if err != nil {
		return Revision{}, err
	}
	r.ID = digest(b)
	if err = validateRev(r); err != nil {
		return Revision{}, err
	}
	return r, nil
}
func validateRev(r Revision) error {
	if !validUUID(r.Item) || !hashRE.MatchString(r.ID) || (r.Kind != "note" && r.Kind != "folder" && r.Kind != "attachment") {
		return fmt.Errorf("%w: invalid revision identity", ErrIntegrity)
	}
	if r.Parents == nil || r.Objects == nil || len(r.Parents) > 32 || len(r.Objects) > 65536 {
		return fmt.Errorf("%w: invalid revision reference count", ErrIntegrity)
	}
	if r.Deleted {
		if r.Snapshot != nil || len(r.Objects) > 0 || len(r.Parents) == 0 {
			return fmt.Errorf("%w: invalid deletion revision", ErrIntegrity)
		}
	} else if r.Snapshot == nil || !validRef(*r.Snapshot) {
		return fmt.Errorf("%w: invalid snapshot reference", ErrIntegrity)
	}
	for i, p := range r.Parents {
		if !hashRE.MatchString(p) || i > 0 && r.Parents[i-1] >= p {
			return fmt.Errorf("%w: invalid parent list", ErrIntegrity)
		}
	}
	for i, ob := range r.Objects {
		if !validRef(ob) || i > 0 && r.Objects[i-1].SHA256 >= ob.SHA256 {
			return fmt.Errorf("%w: invalid object list", ErrIntegrity)
		}
	}
	expected := r.ID
	r.ID = ""
	b, err := json.Marshal(r)
	if err != nil || digest(b) != expected {
		return fmt.Errorf("%w: incorrect revision content hash", ErrIntegrity)
	}
	return nil
}
