  // Never bypass tombstones, materialization, explicit decisions or a failed read.
  if(local&&!local.trash&&heads.length&&heads.every(h=>!h.deleted)&&!s.cfg.ReadOnly&&!row?.deleted){
   const now=inflate(project(local),row),raw=typeof InkDirty35!=='undefined'?await InkDirty35.hash(s,k,now,row,heads,x=>json({...x,updated:0}),hash):await hash(now),unchanged=heads.length===1&&row?.rev===heads[0].rev&&raw===row.hash;
   if(!unchanged){const {list}=await inspect(s,k,heads);check(s,local);
    const meaning=InkMerge32.content(now);if(list.length===heads.length&&list.every(v=>v.n.id===now.id&&InkMerge32.content(v.n)===meaning)){
     const ranked=[...list].sort((a,b)=>b.n.updated-a.n.updated||(a.h.rev<b.h.rev?-1:a.h.rev>b.h.rev?1:0)),best=ranked[0];
     if(heads.length>1){const chosen=freeze(best.n);
      // Keep validated lineage evidence outside the visible body. A repeated
      // receipt with contradictory content is a failed check, not equality.
      if(chosen.id===InkLineage35.key(chosen)){
       const byRev=new Map;for(const q of [now,...list.map(v=>v.n)])for(const r of q.lineage35||[]){const tag=r.id+'/'+r.rev,old=byRev.get(tag);if(old&&old.hash!==r.hash)throw Error('月记历史来源不一致，已保留原版本。');byRev.set(tag,r)}
       if(byRev.size){const rec=InkLineage35.records([...byRev.values()]);if(rec.length!==byRev.size)throw Error('月记历史凭据未通过核对。');chosen.lineage35=rec}
      }
      return commit(s,k,local,chosen,heads,list.map(v=>v.files))
     }
     const extras={rev:best.h.rev,hash:best.hash,deleted:false};
     if(raw!==best.hash)await applyLocal(s,k,best.n,best.files,local,best.h.rev,extras);
     else if(row?.rev!==best.h.rev||row?.hash!==raw)await remember(s,k,{...row,...extras,id:now.id,title:now.title,folder:now.folder,files:best.files});
     drop(local);return true
    }
   }
  }
