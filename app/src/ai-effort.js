// These options map to the native Chat Completions and OpenCode request
// encoders. Provider-specific options must not carry over to another host.
export function effortOptions(endpoint){
 try{
  if(new URL(endpoint).hostname==='api.deepseek.com')return [['','默认'],['none','关闭'],['low','低'],['high','高'],['max','最高']]
 }catch{}
 return [['','默认'],['low','低'],['medium','中'],['high','高']]
}
const same=(row,endpoint,model)=>row.endpoint===endpoint&&row.model===model
const supported=(endpoint,effort)=>effortOptions(endpoint).some(([key])=>key===effort)

// Keep the choice on this device, independently for each vault/model/address.
// A blank ("default") is a real choice and must not restore a legacy value.
export function modelEfforts(vault,initial,legacy=''){
 const key='inkstone.ai.effort.1.'+vault
 let rows=[]
 try{
  const saved=localStorage.getItem(key)
  if(saved===null){
   // Old settings stored one global value without model provenance.
   // Migrate once to the originally configured pair, never a new provider.
   const {endpoint,model}=initial
   if(model&&legacy&&supported(endpoint,legacy))rows=[{endpoint,model,effort:legacy}]
   localStorage.setItem(key,JSON.stringify(rows))
  }else{
   const raw=JSON.parse(saved)
   if(Array.isArray(raw))rows=raw.filter(row=>row&&typeof row.endpoint==='string'&&row.endpoint.length<=2048&&
    typeof row.model==='string'&&row.model.length<=256&&supported(row.endpoint,row.effort)).slice(0,30)
  }
 }catch{}
 return {
  read(endpoint,model){return rows.find(row=>same(row,endpoint,model))?.effort??''},
  save(endpoint,model,effort){
   if(!supported(endpoint,effort))return false
   const next=[{endpoint,model,effort},...rows.filter(row=>!same(row,endpoint,model))].slice(0,30)
   rows=next
   try{localStorage.setItem(key,JSON.stringify(next));return true}catch{return false}
  }
 }
}
