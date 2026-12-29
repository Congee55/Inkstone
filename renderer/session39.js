// Open-only registration is independent of a full content scan. The native hosts still require
// their own fresh successful join proof with an exact match of sealed credentials and route.
async function enroll39(api,s,cfg,current){
 const p=planned.get(api);if(!p)return;
 planned.delete(api); // later rounds cannot re-enable a switch the user has turned off
 const c=p.owner,choice=c.choice;
 const eligible=()=>current()&&s.cfg.Local===api.vault()&&p.local===s.cfg.Local&&
  c.choice===choice&&c.remember.checked&&!c.busy&&!s.userHold&&!s.cfg.ReadOnly&&!s.downgraded&&
  !s.cfg.ResumeHandle&&!s.lanOnly&&s.capability?.ConditionalWrites===true&&equal(s.cfg,p.route);
 if(!eligible())return;
 await c.work(async()=>{
  if(!eligible())return;
  try{
   const st=await api.send({Local:p.local,Op:'persistent-state'});
   if(!eligible()||!st||st.Error||st.Attention||st.Paused)return;
   // Never replace an existing background/foreground profile, manual-only preference, or identity.
   if(st.Enabled){c.status.textContent=st.ResumeOnOpen?'此库已设置开库自动连接。':'已记住连接；开库自动连接已关闭。';return}
   const r=await api.send({...s.cfg,Op:'persistent-start',ResumeOnOpen:true,ForegroundOnly:true,Confirm:true,JobID:s.jobID||''});
   if(!eligible())return;
   if(!r?.Enabled||r.Error)throw Error();
   InkRoutes33.write({...s.cfg,User:s.cfg.User||c.saved?.User||''});c.status.textContent='已加密记住；下次打开此库将自动连接。';
  }catch{if(eligible())c.status.textContent='本次已连接，但开库自动连接尚未保存。请在连接设置中重试。'}
 })
}
