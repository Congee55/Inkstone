//go:build windows

package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	unified "inkstone/syncadapters/client"
	"path/filepath"
	"sync"
	"time"
)

type syncNativeBinder interface {
	Bind(string, any) error
	Init(string)
}

type inkSyncJob struct {
	id      string
	started time.Time
	finished time.Time
	local, op string
	cancel  context.CancelFunc
	reply   *inkSyncReply
}

type inkSyncTicket struct {
	ErrorKind string `json:"errorKind,omitempty"`
	BudgetMS int64  `json:"budgetMs,omitempty"`
	ID       string `json:"id,omitempty"`
	Error    string `json:"error,omitempty"`
}

func cancellableForegroundRead(op string) bool {
	switch op {
	case "read","scan","get","has","watch","index-preview32":return true
	}
	return false
}

func bindInkstoneSync(app syncNativeBinder, appRoot string) (func(), error) {
	client := syncHTTPClient()
	profiles := &syncProfileStore{dir: appRoot, protect: windowsAIKeyCodec(true), unprotect: windowsAIKeyCodec(false)}
	cache := &inkPullCache{}
	delta := &deltaService{dir: appRoot, client: client}
	root, stop := context.WithCancel(context.Background())
	bound := false
	defer func() {
		if !bound {
			stop()
		}
	}()
	gate := &syncGate{}
	// The app mutex is held before binding. Retire BEFORE any startup callback.
	// Keep only a meter for legacy manual transfers; never open a runnable policy.
	schedule := &syncSchedule{}
	takeover := &syncTakeover{dir: appRoot}
	takeover.retry()
	if err := app.Bind("inkSyncTakeover", func(retry bool) takeoverState {
		if retry {
			return takeover.retry()
		}
		return takeover.check()
	}); err != nil {
		return nil, err
	}
	var pending sync.Mutex
	var job *inkSyncJob
	cloud := cloudSession{dir: filepath.Join(appRoot, "unified-cloud-grants-v1")}
	resume := &winResumeStore{dir: filepath.Join(appRoot, "unified-connections-v1"), protect: windowsAIKeyCodec(true), unprotect: windowsAIKeyCodec(false)}
	planGrant30:=r30new(appRoot,resume,&cloud)
 if err:=r30stopNative(app,planGrant30);err!=nil{return nil,err}
 var folderMu sync.Mutex
	chosen := map[string]bool{}
	if err := app.Bind("inkSyncPickRoot", func() string {
		dir, err := pickVaultFolderNamed(0, "选择独立的同步目录（新建时须为空目录）")
		if err != nil {
			return ""
		}
		folderMu.Lock()
		defer folderMu.Unlock()
		chosen[dir] = true
		return dir
	}); err != nil {
		return nil, err
	}
	run := func(ctx context.Context, q inkSyncRequest) (reply inkSyncReply) {
		switch q.Action {
		case "delta-check", "delta-prepare", "delta-push", "delta-pull", "delta-ready", "pair-pull", "pair-ready", "pull", "check":
			var finish func()
			ctx, finish = schedule.beginTransfer(ctx, q.Provider)
			defer finish()
		}
		var err error
		switch q.Action {
		case "unified":
			var u unified.Request
			if len(q.Unified) > 20<<20 || json.Unmarshal(q.Unified, &u) != nil || u.Local != q.VaultID {
				return inkSyncReply{Error: "无效的同步请求。"}
			}
			if u.Op=="backup-plan30-state"||u.Op=="backup-plan30-stop"{if r,ok:=planGrant30.handle(ctx,u);ok{reply.Unified=r;break}}
			if takeover.check().Pending && u.Op != "persistent-state" && u.Op != "persistent-stop" && u.Op != "persistent-pause" && u.Op != "persistent-unpause" && u.Op != "resume-close" {
				return inkSyncReply{Error: errTakeover.Error()}
			}
			if r,ok:=planGrant30.handle(ctx,u);ok{reply.Unified=r;break}
   requested30:=u;defer func(){if out,ok:=reply.Unified.(unified.Reply);ok{planGrant30.invalidate(requested30,out.Error=="")}}()
   if d,yes:=resume.draft29(&u);yes{reply.Unified=d;break}
            result, handled, approvedFolder := resume.scopeFor(&u)
			if handled {
				reply.Unified = result
				break
			}
			for _, dest := range []*unified.Request{&u, u.Target, u.Rollback} {
				if dest != nil && dest.Provider == "folder" {
					folderMu.Lock()
					ok := chosen[dest.Endpoint]
					folderMu.Unlock()
					if !ok && !(dest == &u && approvedFolder) {
						return inkSyncReply{Error: "请用系统选择器重新选择同步目录。"}
					}
				}
			}
			backupTicket30:=planGrant30.ticket()
 observed := u // Keep the opaque native reference, never persist provider access tokens in a reconnect profile.
			if blocked, ok := planGrant30.checkEnrollment(observed); ok {
				reply.Unified = blocked
				break
			}
			if result, handled := cloud.accept(ctx, &u); handled {
				reply.Unified = result
			} else {
				native := unified.Run(ctx, filepath.Join(appRoot, "unified-sync"), u)
				if needsWriteHold38(observed, native) {
					hold := unified.Request{Local: observed.Local, Op: "persistent-pause", Confirm: true}
					v, handled, _ := resume.scopeFor(&hold)
					native.Paused = handled && v.Paused && v.Error == ""
				}
				resume.observe(observed, native)
				planGrant30.observe(observed, &native, backupTicket30)
				reply.Unified = native
			}
		case "delta-check", "delta-prepare", "delta-push", "delta-pull", "delta-ready", "delta-ack", "delta-log":
			q, err = profiles.resolve(q)
			if err == nil {
				delta.store = syncV2Store.Load()
				q.Bidirectional = false // only pairStep may opt into this mode
				reply, err = delta.run(ctx, q)
			}
		case "pull", "check":
			q, err = profiles.resolve(q)
			if err == nil {
				reply, err = runInkRemoteContext(ctx, client, q, cache)
			}
		case "profile-load", "profile-save", "profile-forget":
			if q.Action != "profile-load" {
				cache.clear()
				delta.forgetAuthorization()
			}
			reply, err = profiles.manage(q)
		case "git-log", "git-read":
			reply, err = runInkGit(appRoot, q)
		case "pair-pull", "pair-ready", "pair-ack", "schedule-enable", "schedule-run":
			return inkSyncReply{Error: "旧版自动同步已停用，请使用「多端同步」。"}
		default:
			return inkSyncReply{Error: "不支持此同步操作。"}
		}
		if err != nil {
			return inkSyncReply{Error: syncUserError(err)}
		}
		reply.OK = true
		return reply
	}
	if err := app.Bind("inkSyncReserve", func() inkSyncTicket {
		if root.Err() != nil {
			return inkSyncTicket{Error: "砚记正在退出。"}
		}
		lease, e := gate.reserve(time.Now())
		return inkSyncTicket{ID: lease, Error: syncUserError(e)}
	}); err != nil {
		return nil, err
	}
	if err := app.Bind("inkSyncRelease", gate.release); err != nil {
		return nil, err
	}
	if err := app.Bind("inkSyncVaultReady", func() bool {
		// Compatibility notification only. Never start the retired sync engine.
		return true
	}); err != nil {
		return nil, err
	}
	if err := app.Bind("inkSyncProgress", schedule.progress); err != nil {
		return nil, err
	}
	if err := app.Bind("inkSyncScheduleStop", schedule.cancelRun); err != nil {
		return nil, err
	}
	if err := app.Bind("inkSyncScheduleState", schedule.current); err != nil {
		return nil, err
	}
	// Off must be available independently of the transfer lock. Return a
	// normal structured reply so WebView2 does not lose the native error text.
	if err := app.Bind("inkSyncScheduleOff", func() inkSyncReply {
		if takeover.retry().Pending {
			return inkSyncReply{Error: errTakeover.Error()}
		}
		return inkSyncReply{OK: true}
	}); err != nil {
		return nil, err
	}
	// Pausing is a local control operation, not a second network job. A read
	// can be cancelled; a write may already be committed and must settle.
	if err:=app.Bind("inkSyncPauseNow",func(local string,confirm bool) inkSyncReply {
		if !confirm || !resumeLocalRE.MatchString(local) {return inkSyncReply{Error:"无效的暂停请求。"}}
		pending.Lock()
		defer pending.Unlock()
		q:=unified.Request{Op:"persistent-pause",Local:local,Confirm:true}
		result,handled,_:=resume.scopeFor(&q)
		if !handled || result.Error!="" || !result.Paused {return inkSyncReply{Error:"未能确认暂停，请重试。"}}
		if job!=nil && job.reply==nil && job.local==local && cancellableForegroundRead(job.op) {job.cancel()}
		return inkSyncReply{OK:true,Unified:result}
	});err!=nil{return nil,err}
	if err := app.Bind("inkSyncStart", func(q inkSyncRequest) inkSyncTicket {
		pending.Lock()
		defer pending.Unlock()
		// Protect even a completed result until its owner has polled it. A
		// reloaded/abandoned renderer cannot block the bridge indefinitely.
		if job != nil && (job.reply==nil || time.Since(job.finished)<10*time.Second) {
			return inkSyncTicket{ErrorKind:"native-busy", Error: "同步或版本操作正在进行，请等待结果。"}
		}
		if root.Err() != nil {
			return inkSyncTicket{Error: "砚记正在退出。"}
		}
		var nonce [16]byte
		if _, err := rand.Read(nonce[:]); err != nil {
			return inkSyncTicket{Error: "无法创建同步任务。"}
		}
		leave := func() {}
		// Public profile views are local and protected by the profile-store
		// lock. Reading one must not be rejected by a startup transfer.
		if q.Action != "schedule-run" && q.Action != "profile-load" {
			var e error
			leave, e = gate.enter(q.Lease, time.Now())
			if e != nil {
				return inkSyncTicket{ErrorKind:"native-busy", Error: syncUserError(e)}
			}
		}
		budgetAction := q.Action
		if q.Action == "pair-pull" {
			budgetAction = "delta-pull"
		}
		if q.Action == "pair-ready" {
			budgetAction = "delta-ready"
		}
		timeout := deltaJobBudget(budgetAction, q.Provider)
		local,op := "",""
		if q.Action == "unified" {
			var mode struct {
				Local string
				Op      string
				Confirm bool
			}
			if len(q.Unified) <= 20<<20 {
				_ = json.Unmarshal(q.Unified, &mode)
			}
			if mode.Local==q.VaultID { local,op=mode.Local,mode.Op }
			if mode.Op=="backup-plan30-run"||mode.Op=="backup-plan30-run-now"{mode.Op="backup"};timeout = unified.OperationBudget(mode.Op, mode.Confirm) + 5*time.Second
		}
		ctx, cancel := context.WithTimeout(root, timeout)
		item := &inkSyncJob{id: hex.EncodeToString(nonce[:]), started: time.Now(), local:local, op:op, cancel: cancel}
		job = item

		go func() {
			defer cancel()
			r := run(ctx, q)
			leave()
			pending.Lock()
			defer pending.Unlock()
			if job == item {
				item.reply = &r
				item.finished=time.Now()
			}
		}()
		return inkSyncTicket{ID: item.id, BudgetMS: timeout.Milliseconds()}
	}); err != nil {
		return nil, err
	}
	if err := app.Bind("inkSyncCancel", func(id string) bool {
		pending.Lock()
		defer pending.Unlock()
		if job == nil || id != job.id || job.reply != nil {
			return false
		}
		job.cancel()
		return true
	}); err != nil {
		return nil, err
	}
	if err := app.Bind("inkSyncPoll", func(id string) *inkSyncReply {
		pending.Lock()
		defer pending.Unlock()
		if job == nil || job.id != id {
			return &inkSyncReply{ErrorKind: "sync-timeout", Error: "同步任务已过期。"}
		}
		if job.reply == nil {
			return nil
		}
		r := job.reply
		job = nil
		return r
	}); err != nil {
		return nil, err
	}
	// Raw native callbacks are synchronous on the GUI thread. Native work runs
	// in a goroutine and the approved renderer awaits this polling facade.
	app.Init(`(()=>{
 let running="",lease="",starting=null;
 const launch=async (request,explicitLease)=>{
   if(request?.action==='unified'&&request.unified?.Op==='backup-plan30-stop'&&request.unified?.Local===request.vaultId){return window.inkBackupStopPlan30(request.unified)}
   if(request?.action==='unified'&&request.unified?.Op==='persistent-pause'&&request.unified?.Local===request.vaultId&&request.unified?.Confirm===true){return window.inkSyncPauseNow(request.vaultId,true)}
   const start={cancel:false};
   starting=start;
   let ticket;
   try{ticket=await window.inkSyncStart({...request,lease:explicitLease===undefined?lease:explicitLease});}
   finally{if(starting===start)starting=null;}
   if(!ticket.id)return {ok:false,errorKind:ticket.errorKind||'',error:ticket.error||'无法启动同步任务。'};
   running=ticket.id;
   if(start.cancel)await window.inkSyncCancel(ticket.id);
   // One native deadline, with a short grace for its verified result.
   const end=Date.now()+ticket.budgetMs+10000;
   let delay=16;
   while(Date.now()<end){
     const result=await window.inkSyncPoll(ticket.id);
     if(result!==null&&result!==undefined){if(running===ticket.id)running="";return result;}
     await new Promise(resolve=>setTimeout(resolve,delay));
     delay=Math.min(delay*2,120);
   }
   if(running===ticket.id){running="";await window.inkSyncCancel(ticket.id);}
   return {ok:false,errorKind:'sync-timeout',error:'未收到最终结果，已请求停止。请重新拉取确认远端状态，不要盲目重试发布。'};
 };
 const exclusive=async run=>{
   const reply=await window.inkSyncReserve();
   if(!reply.id)throw new Error(reply.error||"有同步操作正在运行。");
   lease=reply.id;
   try{return await run()}finally{
     const held=lease;lease="";
     await window.inkSyncRelease(held);
   }
 };
 Object.defineProperty(launch,"exclusive",{value:exclusive});
 Object.defineProperty(launch,"exclusiveScoped",{value:async run=>{
  const reply=await window.inkSyncReserve();
  if(!reply.id)throw new Error(reply.error||"有同步操作正在运行。");
  try{return await run(request=>launch(request,reply.id));}
  finally{await window.inkSyncRelease(reply.id);}
 }});
 Object.defineProperty(launch,"progress",{value:(diagnostics=false)=>window.inkSyncProgress(!!diagnostics)});
 Object.defineProperty(launch,"schedule",{value:Object.freeze({
  ready:()=>window.inkSyncVaultReady(),
  status:()=>window.inkSyncScheduleState(),
  cancel:()=>window.inkSyncScheduleStop(),
  disable:async()=>{
   const result=await window.inkSyncScheduleOff();
   if(!result?.ok)throw new Error(result?.error||"未能确认定期同步已关闭，请重试。");
   return true;
  }
 })});
 Object.defineProperty(launch,"delta",{value:true});
 Object.defineProperty(launch,"unified",{value:true});
 Object.defineProperty(launch,"pair",{value:true});
 Object.defineProperty(launch,"cancel",{value:()=>{
   if(starting)starting.cancel=true;
   return running?window.inkSyncCancel(running):!!starting;
 }});
 Object.defineProperty(launch,'profiles',{value:true});
 Object.defineProperty(window,'inkSync',{get:()=>typeof window.inkSyncStart==='function'&&typeof window.inkSyncPoll==='function'?launch:undefined,configurable:false});
})();`)
	bound = true
	return func() { stop(); unified.ClosePairing() }, nil
}
