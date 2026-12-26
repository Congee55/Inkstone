// SPDX-License-Identifier: GPL-3.0-only
// Trusted save ID lists are a performance hint, never proof of unchanged data.
// Cache only a previously hash-matched canonical body and exact observed heads.
// The normal deletion/folder safety gate always inspects the complete inventory.
const InkDirty35=(()=>{
 const seen=new WeakMap,limit=6<<20;
 const state=s=>{let x=seen.get(s);if(!x){x={rows:new Map,bytes:0};seen.set(s,x)}return x};
 async function hash(s,k,n,row,heads,token,fn){
  if(!n)return '';const st=state(s),r=st.rows.get(k),ok=row?.rev&&row.hash&&!row.deleted&&!row.pending?.length&&heads?.length===1&&!heads[0].deleted&&heads[0].rev===row.rev;
  const hint=s.dirtyBatch35;const eligible=ok&&hint instanceof Set&&!hint.has(n.id)&&!s.requests?.size&&!s.c32material?.size&&!s.c32q?.size&&!s.forks32&&!s.risk32&&!s.choice&&!s.nextChoice;
  const body=ok?token(n):'';if(eligible&&r?.rev===row.rev&&r.hash===row.hash&&r.body===body)return r.hash;
  const hash=await fn(n);if(r){st.bytes-=2*r.body.length;st.rows.delete(k)}
  if(ok&&hash===row.hash&&body.length<=256*1024&&st.bytes+2*body.length<=limit&&st.rows.size<8192){st.rows.set(k,{rev:row.rev,hash,body});st.bytes+=2*body.length}return hash
 }
 return {hash}
})();
