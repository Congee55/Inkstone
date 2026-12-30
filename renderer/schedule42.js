// A durable save, not a keypress. Keep the non-starvation cap and the retry/pause gates in plan().
 function save(s,ids){
  const t=info(s),now=ts(),gap=t.lastSave41==null?Infinity:now-t.lastSave41;
  t.streak=0;t.lastSave41=now;if(!t.save)t.firstSave41=now;
  const delay=gap>=0&&gap<1100?Math.max(510,Math.min(650,gap+100)):110;
  t.save=Math.min(t.firstSave41+1500,now+delay);
  if(!Array.isArray(ids)||!ids.length){t.dirty=false;return}
  if(t.dirty===false)return;t.dirty||=new Set();
  for(const id of ids){if(typeof id!=='string'||id.length>200||!id){t.dirty=false;break}
   if(t.dirty.has(id))continue;if(t.dirty.size>=64){t.dirty=false;break}t.dirty.add(id)}
 }
