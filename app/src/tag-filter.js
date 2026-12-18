import {$,$$,esc,icon,modal,row} from './ui.js'

// A filter belongs to the current view, not to note metadata or sync snapshots.
export function createTagFilter(live,changed){
  const picked=new Set()
  let all=false
  const test=n=>!picked.size||(all?[...picked].every(t=>n.tags.includes(t)):n.tags.some(t=>picked.has(t)))
  const reset=()=>{picked.clear();all=false}
  function toggle(t){
    if(picked.has(t))picked.delete(t)
    else if(live().some(n=>n.tags.includes(t)))picked.add(t)
    if(!picked.size)all=false
    changed()
    refresh()
  }
  function prune(notes){
    if(!picked.size)return
    const existing=new Set(notes.flatMap(n=>n.tags))
    for(const t of picked)if(!existing.has(t))picked.delete(t)
    if(!picked.size)all=false
  }
  function refresh(){
    const panel=$('#modal[open].tag-picker')
    if(!panel)return
    for(const b of $$('[data-tag]',panel)){
      const on=picked.has(b.dataset.tag)
      if(b.getAttribute('aria-pressed')!==String(on)){
        b.setAttribute('aria-pressed',String(on))
        $('svg',b).outerHTML=icon(on?'CheckSquare':'Square')
      }
    }
    for(const b of $$('[data-match]',panel))b.setAttribute('aria-pressed',String(all===(b.dataset.match==='all')))
    $('[data-act=clear-tag]',panel).disabled=!picked.size
    $('.tag-summary',panel).textContent='已选 '+picked.size+' 个 · '+live().filter(test).length+' 篇笔记'
  }
  function open(){
    const counts=new Map()
    for(const n of live())for(const t of new Set(n.tags))counts.set(t,(counts.get(t)||0)+1)
    if(!counts.size)return modal('标签','<p class="empty">点击标题下方的添加标签，即可给笔记分类。</p>')
    const options=[...counts].map(([t,count])=>row('filter-tag',t,'Square','data-tag="'+esc(t)+'" aria-pressed="false"',String(count))).join('')
    const panel=modal('筛选标签',`
      <div class="tag-picker-top"><div role="group" aria-label="匹配方式">
        <button type="button" data-match="any">任一标签</button>
        <button type="button" data-match="all">全部标签</button>
      </div><button type="button" data-act="clear-tag">清除筛选</button></div>
      ${counts.size>8?'<label class="find">'+icon('Search',16)+'<input type="search" aria-label="搜索标签" placeholder="搜索标签" autocomplete="off"></label>':''}
      <div class="tag-options">${options}<p class="empty" hidden>没有匹配的标签</p></div>
      <footer><span class="tag-summary subtle" aria-live="polite"></span><button type="button" class="primary" data-act="close">完成</button></footer>`,'tag-picker')
    for(const b of $$('[data-match]',panel))b.onclick=()=>{all=b.dataset.match==='all';changed();refresh()}
    const search=$('input',panel)
    if(search)search.oninput=()=>{
      const q=search.value.trim().toLocaleLowerCase()
      for(const b of $$('[data-tag]',panel))b.hidden=!b.dataset.tag.toLocaleLowerCase().includes(q)
      $('.empty',panel).hidden=!!$('[data-tag]:not([hidden])',panel)
    }
    refresh()
  }
  return {open,reset,toggle,prune,test,has:t=>picked.has(t),
    get count(){return picked.size},
    get label(){return picked.size>1?(all?'全部':'任一')+' · '+picked.size:picked.size?'#'+[...picked][0]:''},
    get description(){return (picked.size>1?(all?'含全部标签：':'含任一标签：'):'')+[...picked].map(t=>'#'+t).join('、')}
  }
}
