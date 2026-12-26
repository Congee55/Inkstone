import {esc} from './ui.js'

const units=[[1,'分钟'],[60,'小时'],[1440,'天']]
const dateLabel=ms=>new Date(ms).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
const unitName=unit=>units.find(([i])=>i===unit)?.[1]||'分钟'
const intervalLabel=({amount,unit})=>amount+' '+unitName(unit)
function defaultDraft(status){
 const minutes=status.minutes||15
 const unit=minutes%1440===0?1440:minutes%60===0?60:1
 return {unit,amount:minutes/unit,onOpen:status.onOpen!==false,bidirectional:!!status.bidirectional}
}
export function checkDraft(draft){
 const total=Number(draft.amount)*draft.unit
 if(!units.some(([i])=>i===draft.unit)||!/^\d+$/.test(String(draft.amount))||total<1||total>10080){
  throw Error('间隔需为整数，最短 1 分钟，最长 7 天。')
 }
 return total
}
// This list deliberately excludes Gitee: its old-snapshot reader is not an
// automatic sync provider. Never select a target from the manual tab.
export const providerLabel={webdav:'WebDAV',s3:'S3 / R2',git:'本机 Git',github:'GitHub',gitee:'Gitee'}
const autoChannels=['webdav','s3','git','github']
export const isAutoChannel=channel=>autoChannels.includes(channel)
export const activeChannel=status=>status?.enabled&&isAutoChannel(status.provider)?status.provider:''
export function paintScheduleTabs(root,status){
 const current=activeChannel(status)
 for(const tab of root.querySelectorAll('[data-sync-tab]')){
  const channel=tab.dataset.syncTab
  if(channel===current){
   tab.dataset.autoSync=status.paused?'paused':'on'
   tab.setAttribute('aria-label',providerLabel[channel]+(status.paused?'，自动同步已暂停':'，已启用自动同步'))
  }else{
   delete tab.dataset.autoSync
   tab.removeAttribute('aria-label')
  }
 }
}
export function scheduleMarkup(state,draft,prepared){
 const a=state.schedule||{},d=draft||defaultDraft(a)
 const current=activeChannel(a),channel=d.channel||current||state.preferredChannel||(window.inkSync.profiles?'webdav':'git')
 const retry=a.offPending||state.retryOff,unknown=state.scheduleUnknown,canDisable=a.enabled||retry||unknown
 const phase=state.disabling?'正在关闭':retry?'未确认关闭':unknown?'状态待核对':!state.schedule?'正在读取':!a.enabled?'关闭':a.busy?'运行中':a.paused?'已暂停':'已开启'
 let html='<header><h4 id="sync-schedule-title">自动同步</h4><span class="ink-schedule-state" role="status" data-phase="'+phase+'">'+phase+'</span>'
 if(retry||unknown)html+='<button type="button" id="sync-schedule-off" class="neutral ink-schedule-recover">'+(retry?'重试关闭':'停止定期同步')+'</button>'
 else html+='<button type="button" id="'+(canDisable?'sync-schedule-off':'sync-schedule-prepare')+'" role="switch" aria-checked="'+!!a.enabled+'" class="ink-schedule-switch" '+(state.disabling||!state.schedule?'disabled':'')+'>定期同步<i aria-hidden="true"></i></button>'
 html+='</header>'
 const name=unknown?'待核对':current?providerLabel[current]:a.enabled||retry?'待核对':state.schedule?'未开启':'读取中…'
 html+='<p class="ink-schedule-channel"><span>当前自动同步通道：<strong>'+name+'</strong></span>'
 if(a.lastOK||a.next)html+='<small>'+(a.lastOK?'上次核对 '+dateLabel(a.lastOK):'')+(a.lastOK&&a.next?' · ':'')+(a.next?'下次 '+dateLabel(a.next):'')+'</small>'
 html+='</p>'
 if(a.enabled&&a.target)html+='<p class="ink-schedule-target">'+esc(a.target)+'</p>'
 const notice=state.offNotice&&state.job&&!state.job.scheduled?state.offNotice:a.offPending&&state.offNotice?'':a.reason
 if(notice)html+='<p class="ink-schedule-reason'+(a.paused||retry?' warn':'')+'" role="status">'+esc(notice)+'</p>'
 if(!a.bidirectional)html+='<div class="ink-sync-policy" aria-label="自动同步保护"><strong>只上传已保存的笔记</strong><span>新增和编辑内容在保存到本机后才会上传。不会自动拉取、合并或传播删除。</span><small>远端版本变化，或本机删除笔记、目录、移除附件引用时，会保持暂停，重启也不会继续。</small></div>'
 if(a.bidirectional)html+='<div class="ink-sync-policy"><strong>自动拉取已保存的新增和编辑</strong><span>先拉取并校验，再上传。遇到删除、冲突或读取失败时，不会自动覆盖。</span></div>'
 if(a.enabled&&a.paused&&current)html+='<button type="button" class="neutral" id="sync-schedule-review">前往 '+providerLabel[current]+' 手动核对</button>'
 html+='<div class="ink-schedule-options"><div><label for="sync-schedule-channel">通道</label>'+
   '<select id="sync-schedule-channel" aria-label="选择自动同步通道">'+autoChannels.map(k=>'<option value="'+k+'" '+(channel===k?'selected':'')+'>'+providerLabel[k]+'</option>').join('')+'</select></div>'+
   '<div><label class="ink-schedule-time" for="sync-schedule-interval">间隔</label>'+
   '<input type="number" id="sync-schedule-interval" min="1" max="'+10080/d.unit+'" step="1" inputmode="numeric" value="'+esc(String(d.amount))+'">'+
   '<select id="sync-schedule-unit" aria-label="运行间隔单位">'+units.map(([i,t])=>'<option value="'+i+'" '+(d.unit===i?'selected':'')+'>'+t+'</option>').join('')+'</select></div>'+
   '<label class="check-field"><input id="sync-schedule-onopen" type="checkbox" '+(d.onOpen?'checked':'')+'>每次打开砚记时同步</label></div>'
 if(window.inkSync.pair)html+='<label class="check-field"><input id="sync-schedule-pair" type="checkbox" '+(d.bidirectional&&['webdav','s3'].includes(channel)?'checked':'')+' '+(['webdav','s3'].includes(channel)?'':'disabled')+'>启用双向自动同步（WebDAV / S3）</label>'
 html+='<p class="subtle">'+(d.bidirectional?'双向模式在保存和切回时检查，打开期间约每 30 秒检查。上方间隔只用于定期上传。':'间隔可设为 1 分钟至 7 天。仅作用于上方已确认的通道。')+'</p>'
 if(a.enabled&&!retry&&!unknown)html+='<div class="ink-settings-actions"><button type="button" class="neutral" id="sync-schedule-prepare">'+(current!==channel?'切换到 '+providerLabel[channel]:a.paused?'核对后重新启用':'更新定期设置')+'</button>'+
    (current&&!a.paused&&!a.busy?'<button type="button" class="neutral" id="sync-schedule-now">立即同步至 '+providerLabel[current]+'</button>':'')+'</div>'
 if(prepared)html+='<div class="ink-tip ink-schedule-confirm"><strong>确认定期同步到 '+providerLabel[prepared.channel]+'</strong><p class="wrappable">'+esc(prepared.label)+'</p>'+
  '<p>'+(prepared.bidirectional?'保存与切回窗口时先拉取再上传；打开期间自动检查。':('每 '+esc(intervalLabel(prepared))+' 检查一次，'))+''+(prepared.onOpen?'打开砚记时也会同步':'启动时不立即同步')+'。退出软件后停止，托盘运行时继续。目标或凭据变化后需重新确认。</p>'+
  '<button type="button" id="sync-schedule-confirm" class="primary">确认启用</button> <button type="button" id="sync-schedule-cancel" class="neutral">取消</button></div>'
 return html
}
