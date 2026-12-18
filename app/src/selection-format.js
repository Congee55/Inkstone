// One range walk for the main toolbar and the floating format palette. Calling
// editor.isActive separately for every button repeatedly scans a long selection.
const markNames=['bold','italic','underline','strike','link','superscript','subscript']
const nodeNames=['heading','foldTitle','bulletList','orderedList','taskList','table','blockquote','codeBlock']
const configs=new WeakMap()
function config(schema){
  if(!configs.has(schema)){
    const types=markNames.map(n=>schema.marks[n])
    const exclusions=new Map()
    for(const type of Object.values(schema.marks)){
      const i=types.indexOf(type),excluded=[]
      types.forEach((target,j)=>{if(target&&target!==type&&type.excludes(target))excluded.push(j)})
      exclusions.set(type,[i,excluded])
    }
    const allowed=new Map()
    for(const type of Object.values(schema.nodes)){
      const flags=types.map(t=>Boolean(t)&&type.allowsMarkType(t))
      if(type.inlineContent&&!flags.every(Boolean))allowed.set(type,flags)
    }
    configs.set(schema,{exclusions,allowed})
  }
  return configs.get(schema)
}

const cached=new WeakMap()
export function selectionFormat(state){
  if(cached.has(state))return cached.get(state)
  const {from,to,ranges,empty,$from}=state.selection
  const active=Object.create(null)
  const {exclusions,allowed}=config(state.schema)
  let style,level,hasText=false
  const sizes=new Map()
  if(empty){
    const marks=state.storedMarks||$from.marks()
    for(const mark of marks)active[mark.type.name]=true
    style=marks.find(m=>m.type.name==='textStyle')?.attrs||$from.marks().find(m=>m.type.name==='textStyle')?.attrs
    for(let d=$from.depth;d>0;d--){
      const node=$from.node(d),name=node.type.name
      active[name]=true
      if(name==='heading'&&level==null)level=node.attrs.level
    }
  }else{
    const match=new Float64Array(markNames.length),skip=new Float64Array(markNames.length),excluded=new Float64Array(markNames.length)
    const blockedUntil=new Float64Array(markNames.length)
    const nodes=Object.create(null)
    let total=0
    for(const [i,{$from:a,$to:b}] of ranges.entries()){
      blockedUntil.fill(-1)
      state.doc.nodesBetween(a.pos,b.pos,(node,pos,parent)=>{
        // Tiptap uses the primary range for node states and attributes; text
        // marks compare all ranges (e.g. multiple selected table cells).
        const name=node.type.name
        if(i===0){
          if(!style)style=node.marks.find(m=>m.type.name==='textStyle')?.attrs
          if(!node.isText&&nodeNames.includes(name)){
            nodes[name]=(nodes[name]||0)+Math.min(to,pos+node.nodeSize)-Math.max(from,pos)
            if(name==='heading')level=node.attrs.level
          }
        }
        const mask=allowed.get(node.type)
        if(mask){
          const end=pos+node.nodeSize
          for(let j=0;j<mask.length;j++)if(!mask[j])blockedUntil[j]=Math.max(end,blockedUntil[j])
        }
        if(!node.isText&&!node.marks.length)return
        const end=Math.min(b.pos,pos+node.nodeSize),start=Math.max(a.pos,pos)
        const size=end-start
        if(size>0&&node.isText){
          const explicit=node.marks.find(m=>m.type.name==='textStyle')?.attrs.fontSize||''
          const h=parent?.type.name==='heading'?parent.attrs.level:undefined,fold=parent?.type.name==='foldTitle'
          sizes.set(explicit||((h||'')+'|'+fold),[explicit,h,fold])
        }
        if(!hasText&&node.isText)hasText=Boolean(node.text.slice(start-pos,end-pos).trim())
        total+=size
        for(let j=0;j<skip.length;j++)if(pos<blockedUntil[j])skip[j]+=size
        for(const mark of node.marks){
          const [j,ignores]=exclusions.get(mark.type)
          if(j!==-1&&pos>=blockedUntil[j])match[j]+=size
          for(const k of ignores)if(pos>=blockedUntil[k])excluded[k]+=size
        }
      })
    }
    markNames.forEach((name,i)=>{active[name]=total>skip[i]&&match[i]>0&&match[i]+excluded[i]>=total-skip[i]})
    // Superscript and subscript exclude each other, but a mixed range should
    // not light both buttons. Their action code already treats this as mixed.
    for(const name of nodeNames)active[name]=(nodes[name]||0)>=to-from
  }
  const result={active,style:style||{},level,hasText,fontSizes:[...sizes.values()]}
  cached.set(state,result)
  return result
}
