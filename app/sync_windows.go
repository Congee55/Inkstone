//go:build windows

package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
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
	cancel  context.CancelFunc
	reply   *inkSyncReply
}

type inkSyncTicket struct {
	BudgetMS int64  `json:"budgetMs,omitempty"`
	ID       string `json:"id,omitempty"`
	Error    string `json:"error,omitempty"`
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
	schedule := openSyncSchedule(appRoot, profiles, syncV2Store.Load, gate, client)
	var pending sync.Mutex
	var job *inkSyncJob
	run := func(ctx context.Context, q inkSyncRequest, generation uint64) (reply inkSyncReply) {
		switch q.Action {
		case "delta-check", "delta-prepare", "delta-push", "delta-pull", "delta-ready", "pull", "check":
			var finish func()
			ctx, finish = schedule.beginTransfer(ctx, q.Provider)
			defer finish()
		}
		var err error
		switch q.Action {
		case "delta-check", "delta-prepare", "delta-push", "delta-pull", "delta-ready", "delta-ack", "delta-log":
			q, err = profiles.resolve(q)
			if err == nil {
				delta.store = syncV2Store.Load()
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
		case "schedule-enable":
			err = schedule.configureAt(ctx, q, time.Now(), generation)
		case "schedule-run":
			err = schedule.tick(ctx, time.Now(), true, q.Lease)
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
	vaultReady := make(chan struct{})
	var readyOnce sync.Once
	if err := app.Bind("inkSyncVaultReady", func() bool {
		readyOnce.Do(func() { close(vaultReady) })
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
		if e := schedule.disable(); e != nil {
			return inkSyncReply{Error: syncUserError(e)}
		}
		return inkSyncReply{OK: true}
	}); err != nil {
		return nil, err
	}
	if err := app.Bind("inkSyncStart", func(q inkSyncRequest) inkSyncTicket {
		pending.Lock()
		defer pending.Unlock()
		if job != nil && job.reply == nil {
			return inkSyncTicket{Error: "同步或版本操作正在进行，请等待结果。"}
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
				return inkSyncTicket{Error: syncUserError(e)}
			}
		}
		timeout := deltaJobBudget(q.Action, q.Provider)
		ctx, cancel := context.WithTimeout(root, timeout)
		item := &inkSyncJob{id: hex.EncodeToString(nonce[:]), started: time.Now(), cancel: cancel}
		job = item
		generation := schedule.generationNow()
		go func() {
			defer cancel()
			r := run(ctx, q, generation)
			leave()
			pending.Lock()
			defer pending.Unlock()
			if job == item {
				item.reply = &r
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
			return &inkSyncReply{Error: "同步任务已过期。"}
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
 const launch=async request=>{
   const start={cancel:false};
   starting=start;
   let ticket;
   try{ticket=await window.inkSyncStart({...request,lease});}
   finally{if(starting===start)starting=null;}
   if(!ticket.id)return {ok:false,error:ticket.error||'无法启动同步任务。'};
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
   return {ok:false,error:'未收到最终结果，已请求停止。请重新拉取确认远端状态，不要盲目重试发布。'};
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
 Object.defineProperty(launch,"cancel",{value:()=>{
   if(starting)starting.cancel=true;
   return running?window.inkSyncCancel(running):!!starting;
 }});
 Object.defineProperty(launch,'profiles',{value:true});
 Object.defineProperty(window,'inkSync',{get:()=>typeof window.inkSyncStart==='function'&&typeof window.inkSyncPoll==='function'?launch:undefined,configurable:false});
})();`)
	exited := make(chan struct{})
	go func() {
		defer close(exited)
		select {
		case <-root.Done():
			return
		case <-vaultReady:
			schedule.loop(root, time.Second, time.Now)
		}
	}()
	bound = true
	return func() { stop(); <-exited }, nil
}
