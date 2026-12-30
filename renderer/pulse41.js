// UI activity only. Compare semantic head sets, never object identity, wall clock
// or a short hash. This receipt is not used to skip transport checks or writes.
function oneHead41(xs){return xs.length===1?(xs[0].rev||xs[0].ID||''):xs.map(x=>x.rev||x.ID||'').sort()}
function sameHead41(prev,xs){if(xs.length===1)return typeof prev==='string'&&prev===(xs[0].rev||xs[0].ID||'');if(!Array.isArray(prev)||xs.length!==prev.length)return false;if(!xs.length)return true;const a=oneHead41(xs);return a.every((v,i)=>v===prev[i])}
function heads(s,h){const t=info(s),keys=Object.keys(h||{}),old=t.heads;let same=old instanceof Map&&old.size===keys.length;
 if(same)for(const k of keys){if(!old.has(k)||!sameHead41(old.get(k),h[k]||[])){same=false;break}}
 t.changed=!same;if(!same){const next=new Map;for(const k of keys)next.set(k,oneHead41(h[k]||[]));t.heads=next;t.streak=0;s.quiet33=false}}
