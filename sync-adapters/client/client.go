// SPDX-License-Identifier: GPL-3.0-only
// The Windows binder and the Android process call the same protocol entry point.
package client

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	a "inkstone/syncadapters"
	c "inkstone/synccore"
	"io"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf16"
	"unicode/utf8"
)

type BatchPart struct {
	Ref  c.ObjectRef
	Data []byte
}
type Request struct {
 ReviewMode44 string `json:",omitempty"`
 ReviewHeads44 string `json:",omitempty"`
 lane35 string
 release35 func()
 ControlDraft33 string `json:",omitempty"`
 StrictHeads32 bool `json:",omitempty"`
 layout32 string
	poolID30, poolKey30                                                              string
	BackupPlan30                                                                     *BackupPlan30 `json:",omitempty"`
	ExpectedBackupHeads30                                                            string        `json:",omitempty"`
	DraftHandle                                                                      string        `json:",omitempty"`
	Batch                                                                            []BatchPart   `json:",omitempty"`
	Hint                                                                             *TextHint     `json:",omitempty"`
	WantHints                                                                        bool          `json:",omitempty"`
	OfflineConsent                                                                   bool          `json:",omitempty"`
	migrationNonce                                                                   string        // trusted local migration checkpoint only
	Rollback                                                                         *Request      `json:",omitempty"`
	ReviewID                                                                         string        `json:",omitempty"`
	BackupID                                                                         string        `json:",omitempty"`
	ResumeHandle                                                                     string        `json:",omitempty"`
	ResumeOnOpen                                                                     bool          `json:",omitempty"`
	SFTPKey                                                                          string        `json:",omitempty"`
	Certificate                                                                      string
	Kind                                                                             string
	fixedDevice                                                                      string
	Pair                                                                             *PairRequest
	Tree                                                                             c.Backend `json:"-"`
	Target                                                                           *Request
	Op, Local, Vault, Provider, Endpoint, User, Password, Region, Token, Key, Prefix string
	Ref                                                                              c.ObjectRef
	Data                                                                             []byte
	Body                                                                             *Body
	Item, Rev                                                                        string
	Parents                                                                          []string
	Confirm, Delete, ReadOnly                                                        bool
}
type File struct {
	ID      string
	Size    int64
	Parts   []c.ObjectRef
	Preview *c.ObjectRef `json:",omitempty"` // optional, best-effort derived JPEG, never an original
}
type Body struct {
	Attachments []AttachmentIdentity `json:",omitempty"`
	FolderID    string               `json:",omitempty"`
	Folder      string               `json:",omitempty"`
	Note        json.RawMessage
	Files       []File
}
type Reply struct {
	WritePhase38                                    string                  `json:",omitempty"`
	IndexPending35                                  bool                    `json:",omitempty"`
	VaultFound33                                    string                  `json:",omitempty"`
	PairAddresses32                                 []string                `json:",omitempty"`
	JoinIndex32                                     []IndexRow32            `json:",omitempty"`
	Peer32                                          *PeerInfo32             `json:",omitempty"`
	RetryAfterMs32                                  int64                   `json:",omitempty"`
	FastUnchanged32, CapabilityCached32             bool                    `json:",omitempty"`
	Deferred30                                      string                  `json:",omitempty"`
	RateLimited                                     bool                    `json:",omitempty"`
	Backup30                                        *Backup30Info           `json:",omitempty"`
	BackupEntries30                                 []entry30               `json:",omitempty"`
	BackupPlan30                                    *BackupPlan30           `json:",omitempty"`
	BackupHeads30                                   string                  `json:",omitempty"`
	PendingRemote                                   int                     `json:",omitempty"`
	HintScanComplete                                bool                    `json:",omitempty"`
	OwnHintIDs                                      []string                `json:",omitempty"`
	Hints                                           []TextHint              `json:",omitempty"`
	OfflineEnabled                                  bool                    `json:",omitempty"`
	Migration                                       *MigrationReview        `json:",omitempty"`
	Preview                                         *BackupPreview          `json:",omitempty"`
	Enabled, ResumeOnOpen, Stopped, Paused, Resumed bool                    `json:",omitempty"`
	Config                                          map[string]string       `json:",omitempty"`
	Diagnostic                                      string                  `json:",omitempty"`
	ErrorKind                                       string                  `json:",omitempty"`
	Capability                                      *a.Capability           `json:",omitempty"`
	PreviewSafe                                     bool                    `json:",omitempty"`
	Generation                                      string                  `json:",omitempty"`
	Lifetime                                        int64                   `json:",omitempty"`
	Access                                          string                  `json:",omitempty"`
	Hub                                             *a.HubEvent             `json:",omitempty"`
	Pair                                            *PairResult             `json:",omitempty"`
	Error                                           string                  `json:",omitempty"`
	Device                                          string                  `json:",omitempty"`
	Heads                                           map[string][]c.Revision `json:",omitempty"`
	Body                                            *Body                   `json:",omitempty"`
	Rev                                             string                  `json:",omitempty"`
	Data                                            []byte                  `json:",omitempty"`
	Missing                                         bool                    `json:",omitempty"`
}
type checkpoint struct {
 PendingIndex35 map[string]string `json:",omitempty"`
 Net32 netState32 `json:",omitempty"`
 CooldownUntil32 int64 `json:",omitempty"`
	BackupBase, RollbackID, RollbackTag, PreparedMigration, StartedMigration, MigrationNonce string `json:",omitempty"`
	Device, Scope                                                                            string
	Writable                                                                                 bool
	Devices                                                                                  map[string]c.Manifest
}

var mutex sync.RWMutex
var idRE = regexp.MustCompile("^[a-z0-9][a-z0-9_-]{0,79}$")
var assetRE = regexp.MustCompile("^[0-9a-f]{64}[.][a-z0-9]{2,6}$")

const PartSize = 2 << 20

func uuid() string {
	var b [16]byte
	rand.Read(b[:])
	b[6] = b[6]&15 | 64
	b[8] = b[8]&63 | 128
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
}
func sum(b []byte) string { return fmt.Sprintf("%x", sha256.Sum256(b)) }
func write(path string, st checkpoint) error {
	f, err := os.CreateTemp(filepath.Dir(path), "checkpoint-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	err = json.NewEncoder(f).Encode(st)
	if err = errors.Join(err, f.Sync(), f.Close()); err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}
func Run(ctx context.Context, root string, q Request) Reply {
 if q.Op=="index-preview32"{if !q.ReadOnly||q.Target!=nil||q.Rollback!=nil||q.Provider=="peer"{return Reply{Error:"只读目录预览不可用。"}};limited,stop:=context.WithTimeout(ctx,1800*time.Millisecond);defer stop();ctx=limited}
	if q.Provider == "peer" {
		out, e := relay(ctx, q)
		if e != nil {
			return Reply{Error: "局域网直连不可用或授权已撤销。请重新配对。"}
		}
		return out
	}
	// Multi-target admin/pair operations retain exclusive access. Ordinary data
 // operations share that gate but serialize the same local vault checkpoint,
 // including identity allocation across provider/endpoint changes.
 switch q.Op {
 case "index-flush35","scan","read","commit","get","has","put","put-batch","index-preview32","hint-stage","join","create":
  mutex.RLock();defer mutex.RUnlock()
  blob:= (q.Provider=="webdav"||q.Provider=="s3")&&(q.Op=="get"||q.Op=="has"||q.Op=="put"||q.Op=="put-batch")&&q.Target==nil&&q.Rollback==nil&&q.BackupID==""
  if q.Op=="read"&&(q.Provider=="s3"||q.Provider=="webdav")&&q.Target==nil&&q.Rollback==nil&&q.BackupID==""{select{case bodies35<-struct{}{}:defer func(){<-bodies35}();case <-ctx.Done():return Reply{Error:"等待正文读取已取消。",ErrorKind:"temporary"}};q.lane35="body"}
  if blob{select{case immutable35<-struct{}{}:defer func(){<-immutable35}();case <-ctx.Done():return Reply{Error:"等待原件传输已取消。",ErrorKind:"temporary"}};q.lane35="original"}
  unlock,e:=acquire35(ctx,digest35([]string{root,q.Local,q.Vault}));if e!=nil{return Reply{Error:"同步等待已取消。",ErrorKind:"temporary"}};var once sync.Once; q.release35=func(){once.Do(unlock)};defer q.release35()
 default:mutex.Lock();defer mutex.Unlock()
 }
 if strings.HasPrefix(q.Op,"pair-"){pairMu32.Lock();defer pairMu32.Unlock()}
 r, err := execute(ctx, root, q)
	if err == nil {
		return r
	}
	msg := "连接或本机读写失败。保留原版本，稍后重试。"
	switch {
	case errors.Is(err, c.ErrMigrated):
		msg = "此同步库已迁移。请切换到新服务；原库仍可只读核对，已暂停。"
	case errors.Is(err, errBackupRequired):
		msg = "请先为当前版本创建独立的迁移前备份，再核对目标。"
	case errors.Is(err, errTargetPopulated):
		msg = "目标不是新的空位置，未写入。请另选独立目录或前缀。"
	case errors.Is(err, a.ErrStoreClock):
		msg = "设备时间与存储服务不一致。请开启自动日期与时间，再重试。"
	case errors.Is(err, a.ErrStoreLogin):
		msg = "存储服务拒绝认证。请核对该桶的访问密钥、区域和权限，再重试。"
	case errors.Is(err, a.ErrStoreLimit):
		msg = "存储服务暂时限流。稍后自动重试，原有版本未更改。"
	case errors.Is(err, a.ErrAccess):
		msg = "设备授权无效、已撤销或权限不足，已暂停。"
	case errors.Is(err, c.ErrIntegrity):
		msg = "正文、分块或密钥未通过校验，已暂停。"
	case errors.Is(err, c.ErrVaultMismatch), errors.Is(err, c.ErrRemoteReset):
		msg = "库标识、目标或历史不一致，已暂停。"
	case errors.Is(err, c.ErrUnconfirmed):
		msg = "移除原件或删除笔记需要逐条确认。"
	case errors.Is(err, c.ErrPrecondition):
		msg = "对端已更改，请重新核对。"
	case errors.Is(err, c.ErrUnsupported):
		msg = "当前存储不能证明安全写入，请用只读模式。"
	case errors.Is(err, c.ErrNotFound):
		msg = "远端缺少库、正文或原件，未提交更改。"
	}
	code := ""
	if q.Provider == "webdav" {
		if fixed, hint := davDiagnostic(err); fixed != "" {
			code, msg = fixed, hint
		}
	}
	phase, code := writeDiagnostic38(q, r, err, code)
	return Reply{WritePhase38: phase, RetryAfterMs32: a.RetryAfter32(err).Milliseconds(), RateLimited: errors.Is(err, a.ErrStoreLimit), Error: msg, Diagnostic: code, ErrorKind: failureKind(err), PreviewSafe: previewSafe(q, err)}
}
func failureKind(err error) string {
	if err == nil {
		return ""
	}
	if errors.Is(err, errReview44) {return "item-review44"}
	if errors.Is(err, c.ErrPrecondition) {
		return "stale-position"
	}
	var verify *tls.CertificateVerificationError
	var unknown x509.UnknownAuthorityError
	var invalid x509.CertificateInvalidError
	var host x509.HostnameError
	switch {
	case errors.Is(err, c.ErrMigrated), errors.Is(err, c.ErrVaultMismatch), errors.Is(err, c.ErrRemoteReset), errors.Is(err, c.ErrIntegrity), errors.Is(err, a.ErrAccess), errors.As(err, &verify), errors.As(err, &unknown), errors.As(err, &invalid), errors.As(err, &host):
		return "attention"
	case errors.Is(err, a.ErrStoreLimit), errors.Is(err, context.DeadlineExceeded), errors.Is(err, io.EOF), errors.Is(err, io.ErrUnexpectedEOF):
		return "temporary"
	}
	var netop *net.OpError
	var dns *net.DNSError
	if errors.As(err, &netop) || errors.As(err, &dns) {
		return "temporary"
	}
	return ""
}
func previewSafe(q Request, err error) bool {
	return q.Op == "join" && !q.ReadOnly && errors.Is(err, a.ErrWeakStore) && !errors.Is(err, a.ErrAccess) && !errors.Is(err, c.ErrIntegrity) && !errors.Is(err, c.ErrRemoteReset) && !errors.Is(err, c.ErrVaultMismatch)
}
func execute(ctx context.Context, root string, q Request) (r Reply, err error) {
 if q.ControlDraft33!=""{return r,c.ErrUnconfirmed}
	if q.Op == "hint-stage" {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, optionalHintBudget)
		defer cancel()
	}
	if q.Op=="vault-identify33" { return discover33(ctx,root,q) }; archive := q.BackupID != ""
	if archive {
		if !q.ReadOnly || q.Target != nil || q.ResumeHandle != "" || (q.Op != "join" && q.Op != "scan" && q.Op != "read" && q.Op != "get") {
			return r, c.ErrUnconfirmed
		}
		q, err = resolveArchive(q, q.BackupID)
		if err != nil {
			return r, err
		}
	}

	if q.Op == "backup-inspect" && q.Item == "catalog30" {
		r.BackupEntries30, err = catalog30(ctx, root, q)
		return r, err
	}
	if q.Op == "backup-inspect" {
		return inspectSavedGeneration(ctx, root, q)
	}
	if q.Op == "allocate-google-root" {
		if !idRE.MatchString(q.Local) || q.Provider != "googledrive" || !q.Confirm || q.Prefix != "" {
			return r, c.ErrUnconfirmed
		}
		b, e := a.NewCloud(q.Provider, q.Endpoint, q.Token, true)
		if e != nil {
			return r, e
		}
		defer b.Close()
		r.Generation, e = b.AllocateGoogleRoot(ctx)
		return r, e
	}
	if strings.HasPrefix(q.Op, "pair-") {
		r.Pair, err = pairAction(ctx, root, q)
		return
	}
	if !idRE.MatchString(q.Local) || !idRE.MatchString(q.Vault) || len(q.Endpoint) > 2048 {
		return r, c.ErrIntegrity
	}
	ns := q.Prefix
	if q.Provider == "hub" {
		ns = ""
	}
	scopeFor32:=func(ep string)string{return sum([]byte(strings.Join([]string{q.Local,q.Vault,q.Provider,ep,q.Region,ns},"\x00")))}
 scope:=scopeFor32(q.Endpoint);normScope:=scopeFor32(endpoint32(q));if normScope!=scope&&q.poolID30==""{if _,e:=os.Stat(filepath.Join(root,scope+".json"));os.IsNotExist(e){scope=normScope}}
	if err = os.MkdirAll(root, 0700); err != nil {
		return
	}
	if q.poolID30 != "" {
		scope = sum([]byte(scope + ":" + q.poolID30))
	}
	path := filepath.Join(root, scope+".json")
	raw, err := os.ReadFile(path)
	var st checkpoint
	setup := q.Op == "create" || q.Op == "join"
	if os.IsNotExist(err) && q.Op=="index-preview32" { st=checkpoint{Device:"40000000-0000-4000-8000-000000000032",Scope:scope} } else if os.IsNotExist(err) && setup {
		id := q.fixedDevice
		var e error
		if id == "" {
			id, e = deviceID(root, q.Local, q.Vault)
		}
		if e != nil {
			return r, e
		}
		st = checkpoint{Device: id, Scope: scope}
	} else if err != nil || json.Unmarshal(raw, &st) != nil || st.Scope != scope {
		return r, c.ErrRemoteReset
	}
	if q.fixedDevice != "" && st.Device != q.fixedDevice {
		return r, c.ErrIntegrity
	}
	if st.CooldownUntil32>0{if wait:=time.Until(time.UnixMilli(st.CooldownUntil32));wait>0{return r,a.Cooldown32(wait)};st.CooldownUntil32=0}
 released35:=false
 // Only immutable object I/O may overlap. Never write a stale checkpoint
 // captured before an overlapping commit. Reacquire the same admission gate
 // on errors and merge only the denial/cooldown into the latest matching state.
 defer func(){if released35&&err!=nil{
  undo,e:=acquire35(context.Background(),digest35([]string{root,q.Local,q.Vault}));if e!=nil{return};defer undo()
  raw,e:=os.ReadFile(path);var latest checkpoint;if e!=nil||json.Unmarshal(raw,&latest)!=nil||latest.Scope!=st.Scope||latest.Device!=st.Device||latest.Net32.Binding!=bind32(q){return}
  changed:=false
  if invalidates32(err,q.Op){latest.Net32=netState32{};latest.Writable=false;changed=true}
  if wait:=a.RetryAfter32(err);wait>0{latest.CooldownUntil32=max(latest.CooldownUntil32,time.Now().Add(wait).UnixMilli());changed=true}
  if changed{err=errors.Join(err,write(path,latest))}
 }}()
 defer func(){if released35{return};if wait:=a.RetryAfter32(err);wait>0{st.CooldownUntil32=time.Now().Add(wait).UnixMilli();err=errors.Join(err,write(path,st))}}()
 binding32:=bind32(q)
 // fast layout bypass is read-only AND includes explicit namespace election in the same batch.
 // Scope is this locked request only; neither open nor engine construction mutates the
 // loaded checkpoint. A new request or a modified checkpoint must recompute its witness.
 checked40, valid40 := false, false
 verified40 := func() bool {
     if !checked40 { checked40=true; valid40=binding32!="" && binding32==st.Net32.Binding && st.Net32.Check!="" && st.Net32.Check==cacheHash32(&st) }
     return valid40
 }
 fastEligible:=st.Net32.Tags!=nil&&(q.Op=="scan"||q.Op=="read")&&verified40()
 if fastEligible&&q.Provider=="webdav"{q.layout32=st.Net32.Layout}
 if binding32!=""&&st.Net32.Binding!=""&&binding32!=st.Net32.Binding&&!setup&&!q.ReadOnly{return r,c.ErrUnconfirmed}
 defer func(){if !released35&&err!=nil&&binding32!=""&&invalidates32(err,q.Op){st.Net32=netState32{};st.Writable=false;_ = write(path,st)}}()
 b, closeBackend, err := open(ctx, root, q)
	if err != nil {
		return r, err
	}
	defer closeBackend()
	if hub, ok := b.(*a.Hub); ok {
		switch q.Op {
		case "watch", "grants", "issue", "reissue", "revoke":
			if q.Op != "watch" && (q.ReadOnly || !st.Writable || !q.Confirm || q.Op != "grants" && q.Op != "issue" && q.Item == "") {
				return r, c.ErrUnconfirmed
			}
			evt, e := hub.Control(ctx, q.Op, q.Item)
			if e != nil {
				return r, e
			}
			return Reply{Device: st.Device, Hub: &evt}, nil
		}
	}
	plain := b
	if q.Key != "" {
		b, err = sealed(b, q.Vault, q.Key)
		if err != nil {
			return
		}
	}
	if archive {
		if err = verifyReadOnlyArchive(ctx, b); err != nil {
			return r, err
		}
	}
	var w32 *witness32
 coreBackend:=b
 if binding32!=""&&a.FastLayout32(plain)!=""{w32=&witness32{Backend:b,raw:plain,tags:map[string]string{}};coreBackend=w32}
 engine, err := c.New(coreBackend, q.Vault, st.Device)
	if err != nil {
		return
	}
	if q.Op=="index-flush35" {
  if !st.Writable||q.ReadOnly||q.Target!=nil||q.Rollback!=nil||archive{return r,c.ErrUnconfirmed}
  if len(st.PendingIndex35)==0{return r,nil}
  if e:=engine.CheckVault(ctx);e!=nil{return r,e}
  snap,e:=c.RestoreObserved32(q.Vault,st.Devices);if e!=nil{return r,e}
  if e=flushIndex35(ctx,b,engine,snap,&st);e!=nil{return r,e}
  return r,write(path,st)
 }
 if q.Op=="index-preview32" { if !q.ReadOnly || archive || q.Target!=nil || q.Rollback!=nil {return r,c.ErrUnconfirmed}; quick,stop:=context.WithTimeout(ctx,1800*time.Millisecond);defer stop(); scanned,e:=engine.ReadOnlyView().Scan(quick,&c.Snapshot{VaultID:q.Vault,Devices:st.Devices});if e!=nil{return r,e};r.JoinIndex32=readIndex32(quick,b,scanned);return r,nil }
	if q.ReadOnly {
		engine = engine.ReadOnlyView()
	}
	prev := &c.Snapshot{VaultID: q.Vault, Devices: st.Devices}
 if verified40(){prev.StrongTags35=st.Net32.Tags}
 if q.Provider=="webdav"&&!setup&&!q.ReadOnly&&!archive&&st.Writable&&(q.Op=="put"||q.Op=="commit") {
 ctx=a.WithDAVRepair36(ctx,func(cx context.Context)error{_,e:=engine.Scan(cx,prev);return e})
 }
 r.Device = st.Device
 var tokenBefore32 string
 var joined32 *c.Snapshot
 if setup {
 if q.Op=="join"&&st.Net32.SyncSupported&&binding32==st.Net32.Binding{tokenBefore32,err=a.SyncToken32(ctx,plain);if err!=nil{return r,err}}
		if q.Op == "create" {
			if st.Devices != nil || q.ReadOnly {
				return r, c.ErrRemoteReset
			}
			keys, e := plain.List(ctx, "")
			if e != nil {
				return r, e
			}
			for _, k := range keys {
				if q.Provider == "webdav" && a.IsDAVScratchKey(k, st.Device) {
					continue
				}
				return r, errTargetPopulated
			}
		} else if joined32, err = engine.Scan(ctx, prev); err != nil {
			return
		}
		st.Writable = false
		if q.Op == "join" && !q.ReadOnly {
			f, _, e := b.Get(ctx, "meta/backup.json")
			if e == nil {
				f.Close()
				return r, c.ErrUnsupported
			}
			if !errors.Is(e, c.ErrNotFound) {
				return r, e
			}
		}
		if !q.ReadOnly {
			if binding32!=""&&st.Net32.Binding==binding32&&st.Net32.Layout==a.FastLayout32(plain)&&st.Net32.Capability!=nil&&st.Net32.Capability.ConditionalWrites&&st.Net32.Capability.Readback&&st.Net32.Capability.Enumeration&&q.Op=="join"{
 r.Capability=st.Net32.Capability;r.CapabilityCached32=true;st.Writable=true
 }else{
 probeToken32,e32:=a.SyncToken32(ctx,plain);if e32!=nil{return r,e32}
 if safe, ok := plain.(interface {
				VerifyPublication(context.Context, string) error
			}); ok {
				if e := safe.VerifyPublication(ctx, st.Device); e != nil {
					return r, e
				}
			}
			probe33:=a.Probe
 // MinIO must drain each negative precondition response before the next proof.
 if q.Provider=="webdav"{probe33=a.Probe33}
 capability,e:=probe33(ctx,prefix{plain,"checks/"+st.Device+"/"})
			if e != nil {
				return r, e
			}
			r.Capability = &capability
 if binding32!=""{st.Net32=netState32{Binding:binding32,Layout:a.FastLayout32(plain),Capability:&capability}}
 if binding32!=""&&probeToken32!=""{d,e:=a.SyncReport32(ctx,plain,probeToken32,st.Device);if e!=nil{return r,e};if d.Token!=""&&d.Token!=probeToken32&&d.Proved{st.Net32.SyncSupported=true;tokenBefore32=d.Token}}
 st.Writable=true
 }
		}
		if q.Op == "create" {
			if err = engine.Initialize(ctx); err != nil {
				return
			}
		}
	}
	if !st.Writable || q.ReadOnly {
		switch q.Op {
		case "join", "scan", "read", "get", "backup", "replicate", "rotate":
		default:
			return r, c.ErrUnsupported
		}
	}
	if q.lane35=="original"&&q.release35!=nil{q.release35();released35=true}
 if q.Op=="put-batch" && (q.Provider=="s3"||q.Provider=="webdav") {
 if !st.Writable||q.ReadOnly||len(q.Batch)<1||len(q.Batch)>3||q.Ref.SHA256!=""||len(q.Data)!=0{return r,c.ErrUnsupported}
 seen:=map[string]bool{}
 for _,x:=range q.Batch{if x.Ref.Size<1 || x.Ref.Size>PartSize || int64(len(x.Data))!=x.Ref.Size || sum(x.Data)!=x.Ref.SHA256 || seen[x.Ref.SHA256]{return r,c.ErrIntegrity};seen[x.Ref.SHA256]=true}
 // Staged objects are immutable: conditional create and full readback only.
 // No device manifest or reference changes during this operation.
 var jobs sync.WaitGroup;errs:=make([]error,len(q.Batch));for i,x:=range q.Batch{jobs.Add(1);go func(){defer jobs.Done();errs[i]=engine.Stage(ctx,x.Ref,source(x.Data))}()};jobs.Wait();return r,errors.Join(errs...)
 }
 if q.Op == "put-batch" {
  git, ok := plain.(*a.PrivateGit)
		if !ok || len(q.Batch) < 1 || len(q.Batch) > 3 || q.Ref.SHA256 != "" || len(q.Data) != 0 {
			return r, c.ErrUnsupported
		}
		if err = engine.CheckVault(ctx); err != nil {
			return r, err
		}
		var pending []a.GitObject
		seen := map[string]bool{}
		for _, x := range q.Batch {
			if x.Ref.Size < 1 || x.Ref.Size > PartSize || int64(len(x.Data)) != x.Ref.Size || sum(x.Data) != x.Ref.SHA256 || seen[x.Ref.SHA256] {
				return r, c.ErrIntegrity
			}
			seen[x.Ref.SHA256] = true
			e := engine.WriteVerified(ctx, io.Discard, x.Ref)
			if e == nil {
				continue
			}
			if !errors.Is(e, c.ErrNotFound) {
				return r, e
			}
			path := "objects/" + x.Ref.SHA256
			ciphertext := x.Data
			if env, ok := b.(envelope); ok {
				ciphertext = env.aead.Seal(nil, nil, x.Data, env.aad(path))
			}
			pending = append(pending, a.GitObject{Path: path, Bytes: ciphertext})
		}
		if len(pending) == 0 {
			return r, nil
		}
		putErr := git.PutObjectBatch(ctx, pending)
		// Never advertise success just because Git accepted a request. After a lost acknowledgement this same check recognizes a committed batch.
		for _, x := range q.Batch {
			if e := engine.WriteVerified(ctx, io.Discard, x.Ref); e != nil {
				if putErr != nil {
					return r, putErr
				}
				return r, e
			}
		}
		return r, nil
	}
	if q.Op == "put" || q.Op == "get" || q.Op == "has" {
		if q.Ref.Size < 0 || q.Ref.Size > PartSize {
			return r, c.ErrIntegrity
		}
		if q.Op == "put" {
			if int64(len(q.Data)) != q.Ref.Size || sum(q.Data) != q.Ref.SHA256 {
				return r, c.ErrIntegrity
			}
			return r, engine.Stage(ctx, q.Ref, source(q.Data)) // Stage verifies the live vault itself.
		}
		if err=engine.CheckVault(ctx);err!=nil{return}
		var buf bytes.Buffer
		err = engine.WriteVerified(ctx, &buf, q.Ref)
		if q.Op == "has" && errors.Is(err, c.ErrNotFound) {
			r.Missing = true
			return r, nil
		}
		if q.Op == "get" && err == nil {
			r.Data = buf.Bytes()
		}
		return
	}
	reader := engine
	if q.Op == "migration-switch" && q.Confirm && st.PreparedMigration != "" && q.ReviewID == st.PreparedMigration {
		reader = engine.ReadOnlyView()
	}
	var s *c.Snapshot
 // A read-only join performs no publication probe between these two points.
 if r.CapabilityCached32 || q.Op=="join" && q.ReadOnly {s=joined32}
 cleanCommit33:=!q.ReadOnly&&q.Op=="commit"&&(q.Provider=="webdav"||q.Provider=="s3")&&(q.Body==nil||len(q.Body.Files)==0)
 if cleanCommit33{s=prev}
 // Attachment commits: use only authenticated local parent memberships to
 // avoid enumerating devices twice. Body.check36 reads immutable objects,
 // never mutates the remote. The guarded commit still scans from this prior
 // checkpoint and validates every original before CAS and readback.
 if !cleanCommit33 && q.Op=="commit" && !q.ReadOnly && (q.Provider=="webdav"||q.Provider=="s3") && verified40() {
  if err=engine.CheckVault(ctx);err!=nil{return r,err}
  prior,e:=c.RestoreObserved32(q.Vault,st.Devices);if e!=nil{return r,e}
  prior.StrongTags35=prev.StrongTags35;s=prior
 }
 if fastEligible {
 var same bool
 if st.Net32.SyncSupported&&st.Net32.SyncToken!=""{d,er:=a.SyncReport32(ctx,plain,st.Net32.SyncToken,"");if er!=nil{return r,er};same=d.Empty&&d.Token==st.Net32.SyncToken;tokenBefore32=d.Token}
 if !same {if f,ok:=plain.(a.Fast32);ok{same,err=f.Match32(ctx,st.Net32.Tags);if err!=nil{return r,err}}}
 if same{s,err=c.RestoreObserved32(q.Vault,st.Devices);r.FastUnchanged32=err==nil}
 }
 // Never stamp a snapshot with a token measured AFTER its bodies were read;
 // a missed concurrent write would be falsely attributed to this snapshot.
 if st.Net32.SyncSupported&&tokenBefore32==""&&s==nil{tokenBefore32,err=a.SyncToken32(ctx,plain);if err!=nil{return r,err}}
 
 
 if s==nil&&err==nil{s,err=reader.Scan(ctx, prev)}
	if err != nil {
		return
	}
	if q.Op == "scan" {
		r.IndexPending35=st.Writable&&!q.ReadOnly&&len(st.PendingIndex35)>0;r.BackupHeads30 = headHash30(s)
	}
	save := func() error {if r.FastUnchanged32{if tokenBefore32!=""&&st.Net32.SyncToken!=tokenBefore32{st.Net32.SyncToken=tokenBefore32;st.Net32.Check=cacheHash32(&st);return write(path,st)};return nil};st.Net32.SyncToken=tokenBefore32;st.Devices=s.Devices;if w32!=nil{if st.Net32.Binding!=binding32{st.Net32=netState32{Binding:binding32,Layout:a.FastLayout32(plain)}};w32.save(&st)};return write(path,st)}
	switch q.Op {
	case "migration-review", "migration-copy", "migration-switch":
		return migrationStep(ctx, root, path, scope, q, st, engine, s)
	case "backup", "replicate", "rotate":
		if q.Op == "backup" && q.Item == "incremental30" {
			v, e := snapshot30(ctx, root, q, st.Device, engine, s)
			if e != nil {
				return r, e
			}
			r.Generation = v.ID
			r.Backup30 = &v
			r.Heads = s.Heads
			return r, save()
		}
		if q.Op == "backup" && q.Item == "generation" {
			q.Target, r.Generation, err = backupDestination(root, q)
			if err != nil {
				return r, err
			}
		}
		if err = copyGeneration(ctx, root, q, engine, s); err != nil {
			return r, err
		}
		if r.Generation != "" {
			st.BackupBase = migrationBase(s)
			st.RollbackID = r.Generation
			st.RollbackTag = migrationID("standby", st.BackupBase, *q.Target)
			st.PreparedMigration = ""
		}
		r.Heads = s.Heads
		return r, save()
	case "hint-stage":
		if archive || !st.Writable || q.ReadOnly {
			return r, c.ErrUnconfirmed
		}
		return r, setHint(ctx, b, s, st.Device, q, time.Now())
	case "create", "join", "scan":
 if (q.Op=="create"||q.Op=="join")&&!q.ReadOnly&&q.fixedDevice=="" {r.PairAddresses32=availableHostAddresses32()}
		if q.WantHints && !archive {
			r.Hints, r.OwnHintIDs, r.HintScanComplete = liveHints(ctx, b, s, st.Device, time.Now())
		}
		r.Heads = s.Heads
		if v, ok := plain.(interface{ PendingDevicePublications() int }); ok {
			r.PendingRemote = v.PendingDevicePublications()
		}
		return r, save()
	case "read":
  if len(q.Parents)>0 { r.Peer32=peerInfo32(s,q.Item,q.Rev,q.Parents) };
		rev, ok := s.Revisions[q.Rev]
		if !ok || rev.Item != q.Item || rev.Snapshot == nil || rev.Snapshot.Size > 8<<20 {
			return r, c.ErrIntegrity
		}
		// Publish only the authenticated manifest checkpoint before the read;
        // local note acknowledgement remains after complete body verification.
        if q.lane35=="body"&&q.release35!=nil{if err=save();err!=nil{return};q.release35();released35=true}
        var buf bytes.Buffer
		if err = engine.WriteVerified(ctx, &buf, *rev.Snapshot); err != nil {
			return
		}
		if json.Unmarshal(buf.Bytes(), &r.Body) != nil || r.Body == nil {
			return r, c.ErrIntegrity
		}
		if !r.Body.matches(rev.Kind, q.Vault, q.Item) {
			return r, c.ErrIntegrity
		}
		refs, e := r.Body.check(ctx, nil)
		if e != nil || !slices.Equal(refs, rev.Objects) {
			return r, c.ErrIntegrity
		}
		if released35{return r,nil};return r, save()
	case "commit":
		if q.Kind == "" {
			q.Kind = "note"
		}
		if q.Kind != "note" && q.Kind != "folder" {
			return r, c.ErrUnsupported
		}
		if q.Kind == "folder" && q.Delete && len(q.Parents) == 0 {
			return r, c.ErrUnconfirmed
		}
		var data []byte
		var ref *c.ObjectRef
		var refs []c.ObjectRef
		if !q.Delete {
			if q.Body == nil || !q.Body.matches(q.Kind, q.Vault, q.Item) {
				return r, c.ErrIntegrity
			}
			expected, e := noteAttachmentIDs(q.Body)
			if e != nil || len(q.Body.Attachments) > 0 && !slices.Equal(q.Body.Attachments, expected) {
				return r, c.ErrIntegrity
			}
			q.Body.Attachments = expected
			refs, err = q.Body.check36(ctx, engine,parentProofs36(q,s))
			if err != nil {
				return
			}
			data, err = json.Marshal(q.Body)
			if err != nil || len(data) > 8<<20 {
				return r, c.ErrIntegrity
			}
			ref = &c.ObjectRef{SHA256: sum(data), Size: int64(len(data))}
		}
		rev, e := c.MakeRevision(q.Item, q.Kind, q.Parents, ref, refs, q.Delete)
		if e != nil {
			return r, e
		}
		var observed33 *c.Snapshot
 guard,e:=removalGuard44(ctx,engine,q,rev)
 if e!=nil{return r,e}
 if err = engine.CommitGuarded44(ctx, s, rev, q.Confirm, source(data), q.StrictHeads32 || guard!=nil,&observed33,guard); err != nil {
			return
		}
		s=observed33
  if s==nil{return r,c.ErrRemoteIncomplete}
  if w32!=nil&&a.FastLayout32(plain)!="davslots"{w32.commit36(s, st.Device)}
  tokenBefore32=""
		if _, ok := s.Revisions[rev.ID]; !ok {
			return r, c.ErrRemoteReset
		}
		if q.Provider=="webdav"||q.Provider=="s3"{stageIndex35(&st,q,rev.ID)}else{saveIndex32(ctx,b,q.Vault,st.Device,q,rev.ID)}
		r.Rev = rev.ID
		return r, save()
	}
	return r, c.ErrUnsupported
}
func source(data []byte) c.Source {
	return func(context.Context, c.ObjectRef) (io.ReadCloser, error) {
		return io.NopCloser(bytes.NewReader(data)), nil
	}
}

type node struct {
	Type  string
	Attrs struct {
		BlockID, AttachmentUUID                       string
		AssetID                                       string
		Size                                          int64
		Src, Data, InkstoneDiskFile, InkstoneDiskMime string
	}
	Content []node
}

// Folders are versioned independently; a folder tombstone is never an instruction
// to delete the notes under it. The renderers use the same vault-scoped UUID.
func folderKey(vault, name string) string {
	h := sum([]byte("inkstone/folder/" + vault + "/" + name))
	return h[:8] + "-" + h[8:12] + "-8" + h[13:16] + "-a" + h[17:20] + "-" + h[20:32]
}

var folderIdentityID = regexp.MustCompile("^[0-9a-f]{8}-[0-9a-f]{4}-[48][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")

func (b *Body) isFolder() bool { return b != nil && b.Folder != "" }
func (b *Body) matches(kind, vault, item string) bool {
	if b.isFolder() {
		return kind == "folder" && ((b.FolderID == "" && item == folderKey(vault, b.Folder)) || (b.FolderID == item && folderIdentityID.MatchString(item)))
	}
	return b != nil && b.FolderID == "" && kind == "note"
}
func cleanFolder(s string) bool {
	if s == "" || s == "未分类" || len(s) > 400 || !utf8.ValidString(s) || strings.ContainsAny(s, "\\\x7f") {
		return false
	}
	for _, p := range strings.Split(s, "/") {
		if p == "" || p == "." || p == ".." || strings.TrimSpace(p) != p || strings.IndexFunc(p, func(r rune) bool { return r < 32 }) >= 0 {
			return false
		}
	}
	return len(utf16.Encode([]rune(s))) <= 100
}
func (body *Body) check(ctx context.Context, engine *c.Engine) ([]c.ObjectRef, error) {return body.check36(ctx,engine,proofs36{})}
func (body *Body) check36(ctx context.Context, engine *c.Engine, proof proofs36) ([]c.ObjectRef, error) {
	if len(body.Attachments) > 0 {
		expected, e := noteAttachmentIDs(body)
		if e != nil || !slices.Equal(expected, body.Attachments) {
			return nil, c.ErrIntegrity
		}
	}
	if body.isFolder() {
		if !cleanFolder(body.Folder) || len(body.Files) != 0 || len(body.Note) > 0 && string(body.Note) != "null" {
			return nil, c.ErrIntegrity
		}
		return nil, nil
	}
	var n struct {
		ID            string
		Doc           node
		SchemaVersion int
	}
	if json.Unmarshal(body.Note, &n) != nil || !idRE.MatchString(n.ID) || n.Doc.Type != "doc" || n.SchemaVersion != 2 {
		return nil, c.ErrIntegrity
	}
	files := map[string]int64{}
	var walk func(node, int) error
	walk = func(nd node, depth int) error {
		if depth > 100 {
			return c.ErrIntegrity
		}
		at := nd.Attrs
		if at.InkstoneDiskFile != "" || at.InkstoneDiskMime != "" || at.Src != "" || at.Data != "" {
			return c.ErrIntegrity
		}
		if nd.Type == "attachment" || nd.Type == "image" {
			if !assetRE.MatchString(at.AssetID) || at.Size < 0 || at.Size > 64<<20 {
				return c.ErrIntegrity
			}
			if size, ok := files[at.AssetID]; ok && size != at.Size {
				return c.ErrIntegrity
			}
			files[at.AssetID] = at.Size
		} else if at.AssetID != "" {
			return c.ErrIntegrity
		}
		for _, v := range nd.Content {
			if err := walk(v, depth+1); err != nil {
				return err
			}
		}
		return nil
	}
	if walk(n.Doc, 0) != nil || len(files) != len(body.Files) {
		return nil, c.ErrIntegrity
	}
	set := map[string]c.ObjectRef{}
	for _, f := range body.Files {
		if f.Preview != nil {
			p := f.Preview
			raw, e := hex.DecodeString(p.SHA256)
			if len(raw) != 32 || e != nil || strings.ToLower(p.SHA256) != p.SHA256 || p.Size < 4 || p.Size > 32768 {
				return nil, c.ErrIntegrity
			}
		}
		size, ok := files[f.ID]
		if !ok || size != f.Size {
			return nil, c.ErrIntegrity
		}
		delete(files, f.ID)
		h := sha256.New()
		for _, part := range f.Parts {
			if size <= 0 || part.Size != min(size, PartSize) {
				return nil, c.ErrIntegrity
			}
			size -= part.Size
			set[part.SHA256] = part
		}
		skip36:=proof.whole(ctx,engine,f.ID,f.Parts)
		if size==0&&engine!=nil&&!skip36{
 width:=1;if engine.BoundedReads32(){width=3}
 for start:=0;start<len(f.Parts);start+=width{
 n:=min(width,len(f.Parts)-start);var bufs [3]bytes.Buffer;var errs [3]error;var jobs sync.WaitGroup
 for j:=range n{jobs.Add(1);go func(){defer jobs.Done();errs[j]=engine.WriteVerified(ctx,&bufs[j],f.Parts[start+j])}()};jobs.Wait()
 for j:=range n{if errs[j]!=nil{return nil,errs[j]};h.Write(bufs[j].Bytes())}
 }
 }
 if size != 0 || engine != nil && !skip36 && hex.EncodeToString(h.Sum(nil)) != f.ID[:64] {
			return nil, c.ErrIntegrity
		}
	}
	refs := make([]c.ObjectRef, 0, len(set))
	for _, v := range set {
		refs = append(refs, v)
	}
	slices.SortFunc(refs, func(x, y c.ObjectRef) int { return strings.Compare(x.SHA256, y.SHA256) })
	return refs, nil
}
