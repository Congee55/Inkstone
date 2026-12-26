// SPDX-License-Identifier: GPL-3.0-only
(() => {
  'use strict';
  let changing=false,inflight=false,timer=0,epoch=0,last='',level='neutral',config=null,rerun=false,leaveAttempted=false,conflict=null,retries=0;
  const views=new Set();
  const foreground=()=>document.visibilityState==='visible'&&window.InkstoneAndroidForeground!==false;
  const attached=()=>!!window.InkstoneNet?.available;
  const request=(op,data)=>window.InkstoneNet.request(op,data);
  const core=()=>window.InkstoneSyncCore;
  const report=(txt,kind='neutral')=>{
    last=txt;level=kind;
    for(const v of views){
      if(!v.isConnected)views.delete(v);
      else{v.textContent=txt;v.dataset.kind=kind;v.dispatchEvent(new Event('sync-status'));}
    }
  };
  async function send(profile,flight){
    report('正在上传手机上已保存的笔记…');
    let payload;
    try{payload=await core().pushPayload(profile,flight);}
    catch(error){
      // No request has ever been sent for a new flight, so a local validation
      // error must not pin a bad obsolete note revision forever.
      if(!flight.sent)await core().abandon(profile,flight);
      throw error;
    }
    await core().markSending(profile,flight);
    let result;
    try{
      result=await request('syncAutoPush',payload);
    }catch(error){
      // The transport distinguishes checked failure to publish from an
      // ambiguous connection/process failure. Only the former can discard
      // the durable flight; otherwise exact content is resent before pull.
      if(/^同步(?:冲突|未提交)[:：]/.test(error?.message||'')){
        await core().abandon(profile,flight);
        return false;
      }
      throw error;
    }
    await core().uploaded(profile,flight,result);
    return true;
  }
  async function sync(interactive=false,leaving=false,choice=null){
    if(!attached()||changing||!leaving&&!foreground())return;
    if(inflight){if(leaving&&config?.writable)rerun=true;else if(interactive)report('已有同步正在运行，请等本轮结束。');return;}
    const vault=core()?.localVault();
    if(!vault){if(interactive)report('笔记库尚未就绪，请稍候。');else if(!leaving)schedule(1500);return;}
    if(leaving&&!config?.writable)return;
    if(timer){clearTimeout(timer);timer=0;}
    inflight=true;
    const seq=epoch;
    let added=0,updated=0,pushed=0,more=false,nextInterval=0;
    const counts=()=>'下载新增 '+added+' 篇、更新 '+updated+' 篇，上传 '+pushed+' 篇。';
    try{
      const current=leaving?config:await request('syncAutoGet');
      if(!leaving&&(seq!==epoch||!foreground()))return;
      config=current;
      if(!current?.enabled){conflict=null;return;}
      if(choice&&(!current.writable||current.profile!==choice.profile))
        throw Error('当前同步授权或目标已变化，未处理冲突。');
      if(current.localVault!==vault)throw Error('当前手机笔记库与配置不一致。请检查同步设置。');
      const profile=current.profile;
      if(current.writable){
        const unresolved=await core().recover(profile);
        if(unresolved){
          if(await send(profile,unresolved))pushed++;
          else if(leaving)throw Error('远端已有变化，手机修改已保留，下次打开时重新核对。');
        }
      }
      if(!leaving&&seq===epoch&&foreground()){
        report('正在检查远端更新…');
        let expectedStamp=choice?.stamp||'';
        for(let batch=0;(interactive||batch<4);batch++){
          const baseline=core().preflight(profile);
          const incoming=await request('syncAutoPull',{profile,expectedStamp,...baseline});
          if(seq!==epoch||!foreground())return;
          const result=await core().apply(profile,incoming,batch===0?choice:null);
          conflict=null;
          if(seq!==epoch)return;
          added+=result.added||0;updated+=result.updated||0;
          more=incoming.more===true;
          expectedStamp=incoming.stamp;
          if(!more)break;
          if(!result.added&&!result.updated&&!result.unchanged)throw Error('本批没有推进同步进度，已暂停。');
          if(interactive)report('正在分批下载。已'+counts());
        }
      }
      if(current.writable&&!more&&(leaving||foreground())){
        const limit=leaving?1:3;
        for(let i=0;(interactive||i<limit)&&seq===epoch&&(leaving||foreground());i++){
          const next=await core().nextPush(profile);
          if(!next)break;
          if(!await send(profile,next))
            throw Error('远端已变化，未覆盖远端。已保留手机修改；请重新同步核对。');
          pushed++;
          if(interactive)report('正在分批上传。已'+counts());
        }
        if(!leaving&&await core().pending(profile)>0)schedule(1000);
      }
      if(more&&!leaving)schedule(1000);
      retries=0;
      if(!leaving){
        nextInterval=30000;
        report(more?'正在分批下载。'+counts():(added||updated||pushed?'已同步：'+counts():current.writable?'手机与远端没有待同步的修改。':'已确认远端，没有待拉取的更改。'),more?'neutral':'ok');
      }else if(pushed)report('已同步：'+counts(),'ok');
    }catch(err){
      if(leaving||seq===epoch){
        conflict=config?.writable?err?.syncConflict||null:null;
        // A stale generation, missing permission, or a conflict needs an
        // explicit new foreground/user attempt, not an automatic retry loop.
        if(!leaving&&!conflict&&/网络(?:连接|暂时|错误)|连接(?:中断|超时)|请求超时|读取超时/.test(String(err?.message||''))){
          retries=Math.min(5,retries+1);
          nextInterval=30000*2**(retries-1);
        }
        report((added||updated||pushed?'已完成部分同步：'+counts()+' ':'')+(err?.message||'同步已暂停；手机上的笔记不受影响。'),'error');
      }
    }finally{
      inflight=false;
      if(foreground()&&(seq!==epoch||rerun))schedule(450);
      else if(rerun&&config?.writable&&!leaving){rerun=false;void sync(false,true);}
      else if(!timer&&nextInterval&&config?.enabled&&foreground())schedule(nextInterval);
      rerun=false;
    }
  }
  function schedule(delay=450){
    if(!attached()||!foreground())return;
    clearTimeout(timer);timer=setTimeout(()=>{timer=0;void sync();},delay);
  }
  function onOpen(){
    leaveAttempted=false;
    schedule();
  }
  function onLeave(){
    if(leaveAttempted)return;
    leaveAttempted=true;epoch++;clearTimeout(timer);timer=0;
    void sync(false,true);
  }
  document.addEventListener('visibilitychange',()=>document.visibilityState==='visible'?onOpen():onLeave());
  window.addEventListener('pageshow',onOpen);
  window.addEventListener('inkstone-foreground',onOpen);
  window.addEventListener('inkstone-background',onLeave);
  window.addEventListener('online',()=>{
    if(config?.enabled&&foreground()&&!conflict){retries=0;if(inflight)rerun=true;else schedule(600);}
  });
  window.addEventListener('inkstone-local-save',()=>{
    if(!config?.writable)return;
    if(foreground()){if(inflight)rerun=true;else schedule(850);}
    else if(inflight)rerun=true;
    else void sync(false,true);
  });
  schedule();

  function mount({card,verified,readConfig}){
    if(!attached())return;
    const region=document.createElement('section');region.className='ink-mobile-auto-sync ink-mobile-sync-card';
    const heading=document.createElement('header');heading.className='ink-mobile-sync-heading';
    const title=document.createElement('h4');title.textContent='多端同步';
    const state=document.createElement('span');state.className='ink-mobile-sync-state';state.textContent='未开启';
    heading.append(title,state);
    const help=document.createElement('p');help.className='mobile-settings-hint';
    help.textContent='凭据仅在本机加密保存；冲突或删除时暂停，不会覆盖。';
    const status=document.createElement('p');status.className='mobile-service-status';status.role='status';
    status.textContent=last;status.dataset.kind=level;
    views.add(status);
    const toggle=document.createElement('button'),write=document.createElement('button'),run=document.createElement('button');
    for(const b of [toggle,write,run]){b.type='button';b.className='neutral';}
    toggle.textContent='仅开启自动拉取';write.textContent='开启双向同步';run.textContent='立即同步';run.hidden=true;
    write.classList.add('ink-mobile-sync-recommended');
    const actions=document.createElement('div');actions.className='ink-mobile-sync-actions';actions.append(toggle,write,run);
    const resolve=document.createElement('div');resolve.className='mobile-settings-service-actions';
    const showResolve=document.createElement('button'),keep=document.createElement('button'),details=document.createElement('p');
    for(const b of [showResolve,keep]){b.type='button';b.className='neutral';}
    showResolve.textContent='处理版本冲突';keep.textContent='确认保留两份';
    details.className='mobile-settings-hint';resolve.append(showResolve,keep);
    region.append(heading,help,actions,status,details,resolve);card.append(region);
    let enabled=false,writable=false,shown=null;
    function conflictUI(){
      if(shown!==conflict)shown=null;
      resolve.hidden=!conflict;
      showResolve.hidden=!conflict||!!shown;
      keep.hidden=details.hidden=!shown;
      if(shown){
        const titles=shown.conflicts.map(row=>row.title||'未命名笔记').slice(0,3).join('、');
        details.textContent='涉及 '+shown.conflicts.length+' 篇笔记：'+titles+'。原笔记采用远端版，手机当前版本另存为新笔记，之后可同步到其他设备。';
      }
    }
    conflictUI();status.addEventListener('sync-status',conflictUI);
    showResolve.addEventListener('click',e=>{if(e.isTrusted&&conflict){shown=conflict;conflictUI();}});
    keep.addEventListener('click',e=>{
      if(!e.isTrusted||!shown||shown!==conflict||inflight||changing)return;
      const choice=shown;shown=conflict=null;conflictUI();
      void sync(true,false,choice);
    });
    function paint(value){
      config=value;enabled=!!value?.enabled;writable=!!value?.writable;
      toggle.textContent=enabled?'关闭自动同步':'仅开启自动拉取';
      write.hidden=writable;run.hidden=!enabled;
      state.textContent=writable?'双向同步中':enabled?'自动拉取已开启':'未开启';
      state.dataset.active=String(enabled);
      actions.classList.toggle('ink-mobile-sync-triple',enabled&&!writable);
      run.textContent=writable?'立即同步':'立即拉取';
      if(!enabled&&value)report(last||'自动同步未开启。');
    }
    request('syncAutoGet').then(paint).catch(()=>{});
    async function set(e,wantsWrite){
      if(!e.isTrusted||changing||inflight)return;
      changing=true;toggle.disabled=write.disabled=true;
      try{
        if(enabled&&!wantsWrite){
          epoch++;conflict=null;
          paint(await request('syncAutoClear'));
          report('已关闭自动同步。原文和待核对记录仍保留在本机。');
        }else{
          const localVault=core()?.localVault();
          const check=verified();
          if(!localVault||!check)throw Error('请先在上方检测兼容性并核对同步目标，再开启自动同步。');
          const cfg=readConfig();
          report(wantsWrite?'正在验证远端安全写入能力并保存凭据…':'正在验证并保存自动拉取配置…');
          epoch++;
          paint(await request('syncAutoSet',{...cfg,localVault,configuredVaultId:cfg.vaultId,vaultId:check.vaultId,stamp:check.stamp,
            acknowledged:true,bidirectional:wantsWrite,boundProfile:core().boundProfile()}));
          if(wantsWrite&&!writable)throw Error('该远端没有启用安全写入。不能开启双向同步。');
          report(writable?'双向同步已开启。':'前台自动拉取已开启。');
          schedule();
        }
      }catch(err){report(err?.message||'无法配置自动同步。','error');}
      finally{changing=false;toggle.disabled=write.disabled=false;}
    }
    toggle.addEventListener('click',e=>set(e,false));
    write.addEventListener('click',e=>set(e,true));
    run.addEventListener('click',e=>{if(e.isTrusted)sync(true);});
  }
  Object.defineProperty(window,'InkstoneForegroundSync',{value:Object.freeze({mount})});
})();
