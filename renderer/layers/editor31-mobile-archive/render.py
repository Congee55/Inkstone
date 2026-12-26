# SPDX-License-Identifier: GPL-3.0-only
"""Last-mile Android C31 backup presentation. No permission or backup mutation semantics changed."""
import base64,hashlib,re,sys
from pathlib import Path
here=Path(__file__).resolve().parent
root=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else here.parent
d=root/'android/android-shell/app/src/main'; f=d/'assets/index.html';jf=d/'java/io/github/congee55/inkstone/android/MobileArchiveWorker.java'
def one(s,a,b):
 if s.count(a)!=1:raise ValueError('unexpected anchor: '+a[:100])
 return s.replace(a,b,1)
def h(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
js=(here/'archive.js').read_text('utf8').strip();css=(here/'archive.css').read_text('utf8').strip()
s=f.read_bytes().decode('utf8');mark='/* C31: Android archive UI */'
if mark not in s:
 ms=[m for m in re.finditer(r'<script[^>]*>(.*?)</script>',s,re.S) if 'function btnsAdd(k,b)' in m[1]];assert len(ms)==1
 m=ms[0];old=m[1];t=one(old,'const InkFinalUI30=',mark+'\n'+js+'\nconst InkFinalUI30=')
 # The C30 board has already formed the local and remote panels; the existing mount owns disposal.
 t=one(t,'});chooseDash(0)',"""});const archiveUI31=inkMobileArchive31({backup:backupPane,seriesStop,work:backupWork,panels,box,backActions:backupActions,session:()=>session,active:()=>active,api});if(archiveUI31){const syncBase31=syncUI27.sync,disposeBase31=syncUI27.dispose;syncUI27.sync=i=>{syncBase31(i);archiveUI31.sync()};syncUI27.dispose=()=>{archiveUI31.dispose();disposeBase31()}}chooseDash(0)""")
 t=one(t,"line.textContent=(r.status||'')+(r.pendingCount?", "line.textContent=(r.status||'').replace(/[。·\\s]+$/u,'')+(r.pendingCount?")
 t=one(t,"line.textContent=(r.message||r.status||'')+pending", "line.textContent=(r.message||r.status||'').replace(/[。·\\s]+$/u,'')+pending")
 t=one(t,"const act=async mode=>{const local=getLocal();try{const r=await api.archive(local,mode);if(group.isConnected&&getLocal()===local&&r)show(r)}catch{if(group.isConnected&&getLocal()===local)line.textContent='未能完成。请检查目录授权或稍后再试。'}};",
 """let actSeq31=0,actBusy31=false;const act=async mode=>{if(actBusy31)return;const mutation=mode!=='status',seq=++actSeq31,local=getLocal();if(mutation){actBusy31=true;group.setAttribute('aria-busy','true');group.inert=true}if(mode==='status')ctrls.status.dataset.loading='true';try{const r=await api.archive(local,mode);if(seq===actSeq31&&group.isConnected&&getLocal()===local&&r)show(r)}catch{if(seq===actSeq31&&group.isConnected&&getLocal()===local)line.textContent='未能完成。请检查目录授权或稍后再试。'}finally{if(mutation){actBusy31=false;group.removeAttribute('aria-busy');group.inert=false}if(seq===actSeq31)delete ctrls.status.dataset.loading}};""")
 s=one(s[:m.start(1)]+t+s[m.end(1):],h(old),h(t));s=s.replace('</head>','<style id="ink31-mobile-archive">'+css+'</style>\n</head>',1)
 for m in re.finditer(r'<script[^>]*>(.*?)</script>',s,re.S):assert s.count(h(m[1]))==1
 f.write_bytes(s.encode())
elif js not in s or css not in s:raise ValueError('existing mobile archive overlay differs')
# The native store already has the verified external-storage document ID. Return its display location only;
# never export the SAF URI, grant flags, or recipient authority, and never query the provider for labels.
j=jf.read_bytes().decode();flag='static String displayFolder31('
if flag not in j:
 j=one(j,' static JSONObject preview(Context ctx,String l,String mode)', ''' static String displayFolder31(SharedPreferences p,String local){try{Uri f=Uri.parse(p.getString(key(local,"folder"),""));if(!"com.android.externalstorage.documents".equals(f.getAuthority()))return "";String doc=DocumentsContract.getDocumentId(f),v=doc.substring(doc.indexOf(':')+1);if(v.isEmpty())return "";return v.length()>130?"…"+v.substring(v.length()-129):v;}catch(RuntimeException e){return "";}}
 static JSONObject preview(Context ctx,String l,String mode)''')
 j=one(j,'.put("dates",dates).put("ids30",ids)', '.put("dates",dates).put("directoryLabel",displayFolder31(p,l)).put("ids30",ids)');jf.write_bytes(j.encode())
print('Android backup UI',hashlib.sha256(f.read_bytes()).hexdigest(),hashlib.sha256(jf.read_bytes()).hexdigest())

