# SPDX-License-Identifier: GPL-3.0-only. Scoped mobile visual polish; no native action changed.
import argparse,re,hashlib,base64
from pathlib import Path
H=lambda s:"'sha256-"+base64.b64encode(hashlib.sha256(s.encode('utf8')).digest()).decode() + "'"
def one(s,a,b):
 if s.count(a)!=1:raise ValueError('unexpected anchor '+a[:90])
 return s.replace(a,b,1)
def apply(root):
 p=root/'android/android-shell/app/src/main/assets/index.html';d=p.read_bytes().decode('utf8');css=Path(__file__).with_suffix('.css').read_text('utf8').strip();style='<style id="ink-mobile-polish30">'+css+'</style>'
 if '<style id="ink-mobile-polish30">' in d:
  if style not in d:raise ValueError('existing different overlay')
  return
 hits=[m for m in re.finditer(r'<script[^>]*>(.*?)</script>',d,re.S) if '每小时（推荐）' in m[1] and 'function btnsAdd(k,b)' in m[1]];assert len(hits)==1
 m=hits[0];s=m[1]
 s=one(s,"group.append(heading,description,line,buttons);","group.classList.add('m30-backup-card');line.classList.add('m30-backup-status');description.classList.add('m30-backup-caption');buttons.classList.add('m30-actions');group.append(heading,description,line,buttons);")
 s=one(s,"buttons.append(interval);","{const l=el('label',''),label=el('span','备份频率');l.className='m30-field';l.append(label,interval);buttons.append(l)}")
 s=one(s,"function btnsAdd(k,b){ctrls[k]=b;buttons.append(b)}","function btnsAdd(k,b){ctrls[k]=b;b.dataset.m30Backup=k;buttons.append(b)}")
 s=one(s,"cold.append(coldSummary,coldPick,coldList,coldPrev,coldNext,coldCheck,coldExport,coldMsg);","cold.classList.add('m30-cold');coldMsg.classList.add('m30-cold-status');cold.append(coldSummary,coldPick,coldList,coldPrev,coldNext,coldCheck,coldExport,coldMsg);")
 s=one(s,"if(heading)heading.textContent='本机备份与恢复';","if(heading)heading.textContent=local.classList.contains('m30-backup-card')?'本机自动备份':'本机备份与恢复';if(local.classList.contains('m30-backup-card')&&desc)desc.textContent='仅备份有变化的笔记，原件只存一份。请使用自己控制的独立目录。';")
 s=one(s,"ctrls.now.disabled=!r.ready};","ctrls.now.disabled=!r.ready;ctrls.enable.hidden=!!r.enabled;ctrls.disable.hidden=!r.enabled;line.dataset.m30Tone=r.warning||Number(r.failures)>0?'warn':Number(r.coveredAt)>0&&r.pendingCount===0?'ok':'neutral'};")
 s=one(s,"function btnsAdd(k,b){ctrls[k]=b;b.dataset.m30Backup=k;buttons.append(b)}","function btnsAdd(k,b){ctrls[k]=b;b.dataset.m30Backup=k;if(k==='disable')b.hidden=true;buttons.append(b)}")
 # Remote periodic options keep the exact controls and values.
 s=one(s,"extra.append(el('p','应用运行期间按计划备份。轮换列表取近 7 天、4 周、12 个月各期最新一份；较早原件保留在独立归档中，不会自动删除。'),period,retention,count)","{const info=el('p','独立恢复点按近期轮换保留，旧原件不自动删除。'),l=el('label',''),r=el('label','');l.className=r.className='m30-field';l.append(el('span','备份频率'),period);r.append(el('span','轮换策略'),retention);extra.classList.add('m30-remote-plan');extra.append(info,l,r,count)}")
 d=one(d[:m.start(1)]+s+d[m.end(1):],H(m[1]),H(s));d=d.replace('</head>',style+'\n</head>',1);p.write_bytes(d.encode('utf8'));print('Mobile polish',hashlib.sha256(p.read_bytes()).hexdigest())
if __name__=='__main__':
 a=argparse.ArgumentParser();a.add_argument('--root',type=Path,required=True);apply(a.parse_args().root)
