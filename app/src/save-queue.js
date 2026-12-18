// One writer per vault. A failed batch keeps its note snapshots, not its
// rejected promises. A later call replaces only that note's prior revision.
export const BACKOFF_MS=[1000,3000,10000]
export function classifySaveError(e){
 const s=String(e?.code||'')+' '+String(e?.name||'')+' '+String(e?.message||e||'')
 if(/conflict|冲突|版本.*变化|不匹配|过期|不同.*库|只读|索引.*变化|校验基线/i.test(s))return 'conflict'
 if(/ENOSPC|disk full|not enough space|quota|空间不足|磁盘已满|空间不够|存储空间/i.test(s))return 'capacity'
 if(/EACCES|EPERM|denied|permission|拒绝|权限|read.only|禁止写入|无法访问/i.test(s))return 'permission'
 if(/invalid|schema|不支持|校验|无效|损坏|不完整|超出|超过|限制|附件缺失|编号/i.test(s))return 'invalid'
 return 'temporary'
}
export const reasonText={
 conflict:'磁盘内容已变化，未覆盖任一版本。请先导出应急副本，再核对磁盘文件。',
 capacity:'可用空间不足，请先释放本机空间。',
 permission:'无法写入，请检查文件夹权限或磁盘是否只读。',
 invalid:'数据未通过校验，请检查文件和附件。',
 temporary:'写盘暂时失败，请检查磁盘和文件夹。'
}
export function saveWriter({write,notify=()=>{},delay=90,backoff=BACKOFF_MS}){
 let waiting=null,running=null,timer=null,error=null,retries=0,vaultId='',confirmed=0,paused=false
 const clear=()=>{if(timer!==null){clearTimeout(timer);timer=null}}
 function state(phase,extra={}){
  notify({phase,retries,error,confirmed,count:waiting?.notes.size||0,...extra})
 }
 function schedule(ms){
  clear()
  timer=setTimeout(()=>{timer=null;start()},ms)
 }
 function merge(bat){
  if(!waiting)waiting={meta:bat.meta,notes:new Map(),callbacks:[]}
  if(bat.meta.serial>=waiting.meta.serial)waiting.meta=bat.meta
  for(const [id,row] of bat.notes){
   const old=waiting.notes.get(id)
   if(!old||row.ticket>old.ticket||(row.ticket===old.ticket&&row.note.revision>=old.note.revision))waiting.notes.set(id,row)
  }
  waiting.callbacks.push(...bat.callbacks)
 }
 function start(){
  if(running||!waiting)return
  clear()
  const next=waiting
  waiting=null
  const notes=[...next.notes.values()].map(x=>x.note)
  const began=performance.now()
  state('writing',{ticket:next.meta.serial,count:notes.length})
  running=Promise.resolve().then(()=>write(next.meta,notes)).then(
   value=>{
    confirmed=next.meta.serial;error=null;retries=0;paused=false
    state(waiting?'cached':'saved',{ticket:confirmed,elapsed:Math.round(performance.now()-began)})
    next.callbacks.forEach(({resolve})=>resolve(value))
   },
   err=>{
    error=err instanceof Error?err:Error(String(err))
    next.callbacks.forEach(({reject})=>reject(error))
    next.callbacks=[]
    merge(next)
    const reason=classifySaveError(error)
    if(reason==='temporary'&&retries<backoff.length){
     const ms=backoff[retries++]
     schedule(ms);state('retry',{reason,ms,ticket:next.meta.serial})
    }else{
     // A rejected caller can enqueue another edit before finally() clears
     // running. Keep that edit for manual retry but settle its caller now.
     paused=true
     waiting.callbacks.forEach(({reject})=>reject(error));waiting.callbacks=[]
     state('failed',{reason,ticket:next.meta.serial})
    }
   }
  ).finally(()=>{
   running=null
   if(waiting&&timer===null&&!error)schedule(delay)
  })
 }
 function put(meta,notes){
  if(!meta?.vaultId||vaultId&&meta.vaultId!==vaultId)return Promise.reject(Error('不同笔记库的变更不能合并'))
  if(!Number.isSafeInteger(meta.serial)||meta.serial<=confirmed)return Promise.reject(Error('保存修订已过期'))
  vaultId=meta.vaultId
  return new Promise((resolve,reject)=>{
   const callbacks=paused?[]:[{resolve,reject}]
   merge({meta,notes:new Map(notes.map(note=>[note.id,{ticket:meta.serial,note}])),callbacks})
   if(!callbacks.length){reject(error);return}
   if(!error&&!running&&timer===null)schedule(delay)
  })
 }
 async function drain(manual=false){
  if(running)await running
  if(error){
   if(!manual||classifySaveError(error)==='conflict')throw error
   retries=0;error=null;paused=false
  }
  while(waiting||running){
   if(!running)start()
   await running
   if(error)throw error
  }
 }
 return {put,drain,busy:()=>!!(waiting||running),failed:()=>error}
}
