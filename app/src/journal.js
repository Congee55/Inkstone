import {Fragment} from '@tiptap/pm/model'
import {TextSelection} from '@tiptap/pm/state'

export const journalFolder='日记'
const prefix='b-journal-day-'
const datePattern=/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/
const cache=new WeakMap()
const dayMarker=node=>{
 const id=node.attrs?.blockId
 if(typeof id!=='string'||!id.startsWith(prefix))return null
 const value=id.slice(prefix.length)
 return datePattern.test(value)?value:null
}
function journalDays(doc){
 if(cache.has(doc))return cache.get(doc)
 const days=(doc?.content||[]).map(dayMarker).filter(Boolean)
 if(doc)cache.set(doc,days)
 return days
}
export const journalName=day=>day.slice(0,7)

// Day anchors are ordinary permanent block IDs. No new metadata keys or
// migrations are needed. Moving or renaming a note keeps its anchors. A
// regular copy remaps block IDs, so it won't become the monthly journal.
export function findJournal(notes,day){
 const month=day.slice(0,7)+'-'
 const entries=[]
 for(const n of notes){
  const days=journalDays(n.doc)
  if(days.some(value=>value.startsWith(month)))entries.push({note:n,today:days.includes(day)})
 }
 const active=entries.filter(x=>!x.note.trash)
 const candidates=active.length?active:entries
 if(candidates.length<=1)return candidates[0]||null
 // Already-split diaries can exist after an independent creation on another
 // device. Do not choose a destination for new writing if it isn't unique.
 const exact=candidates.filter(x=>x.today)
 return exact.length===1?exact[0]:{ambiguous:true}
}

export function journalSection(day){
 return [{type:'heading',attrs:{level:2,blockId:prefix+day},content:[{type:'text',text:day}]},{type:'paragraph'}]
}

function dayPosition(doc,day){
 let found
 doc.forEach((node,pos)=>{
  if(found===undefined&&dayMarker(node)===day)found={pos,node}
 })
 return found
}
export function insertJournalDay(editor,day){
 const {state,view}=editor
 if(!editor.isEditable||dayPosition(state.doc,day))return false
 let pos=state.doc.content.size
 // The usual next day is inserted at the very top; a clock correction to
 // an earlier day should not put an older section over a newer one.
 let hasNewer=false
 state.doc.forEach((node,offset)=>{
  const key=dayMarker(node)
  if(key&&key>day)hasNewer=true
  if(key&&key<day&&offset<pos)pos=offset
 })
 if(!hasNewer)pos=0
 const blocks=journalSection(day).map(raw=>state.schema.nodeFromJSON(raw))
 const tr=state.tr.insert(pos,Fragment.fromArray(blocks))
 tr.setSelection(TextSelection.near(tr.doc.resolve(pos+blocks[0].nodeSize+1)))
 view.dispatch(tr)
 return true
}
export function focusJournalDay(editor,day){
 const spot=dayPosition(editor.state.doc,day)
 if(!spot)return
 const {pos,node}=spot,nextPos=pos+node.nodeSize
 const next=editor.state.doc.nodeAt(nextPos)
 const at=next?.isTextblock&&!dayMarker(next)?nextPos+1:pos+1+node.content.size
 editor.commands.focus(at,{scrollIntoView:false})
 requestAnimationFrame(()=>{
  if(!editor.isDestroyed)editor.view.nodeDOM(pos)?.scrollIntoView?.({block:'start'})
 })
}
