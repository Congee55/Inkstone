 // Deterministic progressive LCS restricted to intervals between shared stable IDs.
 // Matches are pairs, not a Set of visible strings. One branch can never
 // donate the same slot twice. On excessive/unordered evidence preserve both.
 function alignEmpty(vs){
  const signs=vs.map(r=>r.map(([k,b])=>[k,sem(b)])),order=vs.map((_,i)=>i).sort((a,b)=>cmp(canonical(signs[a]),canonical(signs[b])));
  const rows=vs.map(r=>r.slice()),owners=new Map,aliases=new Map;
  for(let i=0;i<rows.length;i++)for(const [k] of rows[i])owners.set(k,(owners.get(k)||0n)|(1n<<BigInt(i)));
  const rep=k=>{let a=k;while(aliases.has(a))a=aliases.get(a);return a};
  const apply=([k,b])=>{const a=rep(k);return k===a?[k,b]:[a,{...b,attrs:{...b.attrs,blockId:a}}]};
  let templ=[];let budget=1500000;
  for(const bi of order){const branch=rows[bi]=rows[bi].map(apply),index=new Map(templ.map(([k],j)=>[k,j])),anchors=[[-1,-1]];for(let j=0;j<branch.length;j++){const k=branch[j][0];if(index.has(k))anchors.push([index.get(k),j])}anchors.push([templ.length,branch.length]);
   if(anchors.some(([i],j)=>j&&i<=anchors[j-1][0]))continue;
   const result=[];for(let p=1;p<anchors.length;p++){const [ai,aj]=anchors[p-1],[ei,ej]=anchors[p];let i=ai+1,j=aj+1;
    const n=ei-i,m=ej-j;
    // Precompute semantic forms outside the DP. Equal IDs are always anchors.
    if(n&&m&&n*m<=budget){budget-=n*m;const aa=templ.slice(i,ei).map(x=>sem(x[1])),bb=branch.slice(j,ej).map(x=>sem(x[1])),dp=new Uint16Array((n+1)*(m+1)),W=m+1;
     const ok=(x,y)=>!(owners.get(templ[ai+1+x][0])&owners.get(branch[aj+1+y][0]))&&aa[x]===bb[y];
     for(let x=n-1;x>=0;x--)for(let y=m-1;y>=0;y--)dp[x*W+y]=ok(x,y)?1+dp[(x+1)*W+y+1]:Math.max(dp[(x+1)*W+y],dp[x*W+y+1]);
     while(i<ei&&j<ej){const x=i-ai-1,y=j-aj-1;if(ok(x,y)){const k=templ[i][0],old=branch[j][0];aliases.set(old,k);owners.set(k,owners.get(k)|owners.get(old));branch[j]=[k,{...branch[j][1],attrs:{...branch[j][1].attrs,blockId:k}}];result.push(templ[i++]);j++}else if(dp[(x+1)*W+y]>=dp[x*W+y+1])result.push(templ[i++]);else result.push(branch[j++])}
    }
    result.push(...templ.slice(i,ei),...branch.slice(j,ej));if(ei<templ.length)result.push(templ[ei])
   }templ=result
  }return rows.map(r=>r.map(apply))
 }
