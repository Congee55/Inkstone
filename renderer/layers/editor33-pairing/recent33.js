// Local, non-secret locator only. Legacy portable files are intentionally host-only.
const InkRoutes33=(()=>{
 const kinds=new Set(['webdav','hub','s3','sftp','gitea','forgejo','github','folder','onedrive','dropbox','googledrive','saf']),ids=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
 const key=id=>'inkstone-recent-verified-v33/'+id;
 function clean(d){if(!d||!kinds.has(d.Provider)||!d.Local||!ids.test(d.Vault)||!d.Endpoint)return null;const p=d.Provider,ep=String(d.Endpoint);
 if(ep.length>2048||/[\x00-\x1f]/.test(ep))return null;
 if(/(?:bearer\s|(?:access_token|refresh_token|client_secret|password|token|sig)=)/i.test(ep)||/[?#]/.test(ep))return null;
 if(ep.includes('://')){try{const u=new URL(ep);if(u.username||u.password||u.search||u.hash)return null}catch{return null}}
 if(!['folder','saf','onedrive','googledrive','dropbox'].includes(p)){let u;try{u=new URL(ep)}catch{return null};if(u.protocol!==(p==='sftp'?'sftp:':'https:')||u.username||u.password||u.search||u.hash)return null}
 if(p==='saf'||p==='folder')return null; // folders need this OS's picker grant
 return {Local:d.Local,Provider:p,Endpoint:ep,Vault:d.Vault,Region:d.Region||'',Prefix:d.Prefix||'',User:['sftp','webdav'].includes(p)?String(d.User||'').slice(0,256):''}}
 function k(d){return JSON.stringify([d.Provider,d.Endpoint,d.Region||'',d.Prefix||'',d.Vault,d.User||''])}
 function read(id){try{return(JSON.parse(localStorage.getItem(key(id))||'[]')).filter(d=>d.Local===id).map(clean).filter(Boolean).slice(0,12)}catch{return []}}
 function write(d,forget=false){if(!d?.Local)return; const a=read(d.Local),v=clean(d);if(!v)return;const b=a.filter(t=>forget?!scope(t,v):k(t)!==k(v));if(!forget)b.unshift(v);try{if(b.length)localStorage.setItem(key(d.Local),JSON.stringify(b.slice(0,12)));else localStorage.removeItem(key(d.Local))}catch{}}
 function scope(a,b){return ['Local','Provider','Endpoint','Region','Prefix','Vault'].every(k=>(a?.[k]||'')===(b?.[k]||''))}
 async function known(api,d){let a;try{a=(await api.send({Op:'draft-info',Local:d.Local}))?.Config}catch{};return a?.DraftHandle&&scope(a,d)&&(!['webdav','sftp'].includes(d.Provider)||!!d.User&&d.User===a.User)?a:null}
 return {clean,scope,k,read,write,known};
})();
