export const noteLimit=40, wholeAgentLimit=1000, folderLimit=12, materialLimit=27000
export const withinFolder=(path,folder)=>path===folder||path.startsWith(folder+'/')

// Never read text in the picker. Store just stable IDs and selected paths.
export function referencedNotes(notes,refs,folders,whole){
 const seen=new Set(),paths=[...folders]
 return notes.filter(n=>{
  if(seen.has(n.id))return false
  if(!whole&&!refs.has(n.id)&&!paths.some(f=>withinFolder(n.folder,f)))return false
  seen.add(n.id);return true
 })
}
export function referenceStamp(notes){
 return JSON.stringify(notes.map(({id,folder,title,revision,updated})=>[id,folder,title,revision,updated]).sort((a,b)=>a[0].localeCompare(b[0])))
}
export function folderTree(paths){
 const root=new Map()
 for(const path of [...new Set(paths.filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN'))){
  let children=root,parent=''
  for(const name of path.split('/')){
   if(!name)continue
   parent=parent?parent+'/'+name:name
   if(!children.has(name))children.set(name,{path:parent,name,children:new Map()})
   children=children.get(name).children
  }
 }
 return root
}
