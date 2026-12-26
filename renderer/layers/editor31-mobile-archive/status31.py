from pathlib import Path as P
import base64,hashlib,re,sys
r=P(sys.argv[1]).resolve();p=r/'android/android-shell/app/src/main/assets/index.html'
s=p.read_bytes().decode('utf8');flag='/*C31 mobile archive readiness*/'
def one(s,a,b):
 if s.count(a)!=1:raise ValueError('unexpected '+a[:75]+': '+str(s.count(a)))
 return s.replace(a,b,1)
def h(s):return "'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'"
if flag not in s:
 m=next(m for m in re.finditer(r'<script[^>]*>(.*?)</script>',s,re.S) if 'const archiveUI31=inkMobileArchive31(' in m[1]);old=m[1];t=flag+'\n'+old
 t=one(t,"let actSeq31=0,actBusy31=false;const act=async mode=>{if(actBusy31)return;", "let actSeq31=0,actBusy31=false,readSeq31=0;const act=async mode=>{if(actBusy31||mode==='status'&&readSeq31)return;")
 t=one(t,"if(mode==='status')ctrls.status.dataset.loading='true';","if(mode==='status'){readSeq31=seq;ctrls.status.dataset.loading='true';line.textContent='正在核对本机备份状态…'}")
 t=one(t,"InkSession31.bounded(api.archive(local,mode),600000);","InkSession31.bounded(api.archive(local,mode),mode==='status'?12000:600000);if(mode==='status'&&(!r||typeof r.ready!=='boolean'))throw Error('未获得本机目录状态');")
 t=one(t,"getLocal()===local&&r){show(r);","getLocal()===local&&r){show(mode==='status'?{...r,target:'local',local}:r);")
 t=one(t,"line.textContent=(r.status||'').replace(", "line.textContent=(!r.ready?'尚未选择独立备份目录':r.status||'备份目录已就绪').replace(")
 t=one(t,"}catch{if(seq===actSeq31&&group.isConnected&&getLocal()===local)line.textContent='未能完成。请检查目录授权或稍后再试。'}finally{","""}catch(err){if(seq===actSeq31&&group.isConnected&&getLocal()===local){if(mode==='status'){window.dispatchEvent(new CustomEvent('inkstone-backup-state30',{detail:{local,target:'local',statusError31:true}}));line.textContent='未能读取备份状态，请点右侧刷新重试。'}else{line.textContent='操作未确认完成。请刷新状态并核对目录授权。';throw err}}}finally{""")
 t=one(t,"if(seq===actSeq31)delete ctrls.status.dataset.loading","if(mode==='status'&&readSeq31===seq){readSeq31=0;delete ctrls.status.dataset.loading}")
 t=one(t,"bar.append(line,refresh);","bar.append(line,refresh);line.textContent='正在核对本机备份状态…';")
 t=one(t,"let directoryReady=false,hadStatus=false;","""let directoryReady=false,hadStatus=false,entryRead=false;const why=el('small','m31-disabled-reason','核对目录授权后可开始备份。');why.id='b31-local-reason-'+crypto.randomUUID();now.after(why);for(const b of [now,on])b.setAttribute('aria-describedby',why.id);const reason=m=>{write(why,m);why.hidden=!m;for(const b of [now,on]){if(m)b.title=m;else b.removeAttribute('title')}};reason(why.textContent);""")
 t=one(t,"d.local!==x.api.vault())return;if(typeof d.ready", """d.local!==x.api.vault())return;if(d.statusError31){directoryReady=false;hadStatus=false;now.disabled=on.disabled=true;write(dirMeta,'未能核对目录授权');bar.dataset.tone='warn';reason('请先刷新并核对备份状态。');return}if(typeof d.ready""")
 t=one(t,"directoryReady=d.ready;hadStatus=true;", "directoryReady=d.ready;hadStatus=true;reason(directoryReady?'':'请先选择独立目录，再开始备份。');")
 t=one(t,"return {sync:planPaint,dispose(){mo.disconnect();","""return {sync(){planPaint();if(x.active()!==1){entryRead=false;return}if(!entryRead){entryRead=true;queueMicrotask(()=>{if(x.box.isConnected&&x.active()===1&&!hadStatus&&refresh.dataset.loading!=='true')x.readStatus()})}},dispose(){mo.disconnect();""")
 t=one(t,"const archiveUI31=inkMobileArchive31({backup:backupPane,", "const archiveUI31=inkMobileArchive31({readStatus:refreshLocalBackup,backup:backupPane,")
 s=one(s[:m.start(1)]+t+s[m.end(1):],h(old),h(t))
 s=one(s,'<style id="ink31-mobile-archive">','''<style id="ink31-mobile-archive">
#settings-content .s28-backup .m31-local-status{display:grid!important;grid-template-columns:minmax(0,1fr) auto;align-items:center}
#settings-content .s28-backup .m31-local-status>.m30-backup-status{display:block!important;min-width:0;margin:0!important;color:inherit}
#settings-content .s28-backup .m31-local-status>[data-m30-backup=status]{grid-column:2;justify-self:end}
#settings-content .s28-backup .m31-disabled-reason{font-size:12px;color:var(--b31-dim);margin:0;overflow-wrap:anywhere}
''')
 p.write_bytes(s.encode())
print('PASS archive status/disabled explanation, bounded single-flight read and CSP:',hashlib.sha256(p.read_bytes()).hexdigest())
