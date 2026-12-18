// The same compact JSON Schema supplied to OpenCode is checked again at the
// renderer boundary. Never coerce "true", numeric strings, paths or SQL.
export const str=(maxLength=120,minLength=1,description='')=>({type:'string',minLength,maxLength,...(description?{description}:{})})
export const int=(minimum,maximum)=>({type:'integer',minimum,maximum})
export const bool={type:'boolean'}
export const array=(items,maxItems=24,minItems=1)=>({type:'array',items,minItems,maxItems})
export const object=(properties={},required=[],extra={})=>({type:'object',properties,required,additionalProperties:false,...extra})
export const scalar={type:['boolean','number','string'],maxLength:100}
export const noteId=str(96,1,'笔记的 id；未指定则为本任务的活动笔记。')
export const tagList=array(str(30),20)
export const table=array(array(str(1000,0),20),50)
export const navId=str(96)
export const text=str(24000)
export const page={limit:int(1,50),offset:int(0,10000000)}
export function validateInput(schema,data,path='参数',depth=0){
 const fail=()=>{throw Error(path+' 不符合工具参数定义。')}
 if(depth>10)fail()
 if(schema.enum&&!schema.enum.includes(data))fail()
 const expected=schema.type
 const type=Array.isArray(data)?'array':data===null?'null':typeof data
 if(expected&&!([expected].flat().includes(type)||expected==='integer'&&Number.isInteger(data)))fail()
 switch(type){
  case 'array':
   if(!schema.items||data.length<(schema.minItems||0)||data.length>(schema.maxItems??100))fail()
   for(const [i,v] of data.entries())validateInput(schema.items,v,path+'['+i+']',depth+1)
   break
  case 'object': {
   if(Object.getPrototypeOf(data)!==Object.prototype&&Object.getPrototypeOf(data)!==null)fail()
   if((schema.required||[]).some(k=>!Object.hasOwn(data,k)))fail()
   const keys=Object.keys(data)
   if(keys.length<(schema.minProperties||0)||keys.length>(schema.maxProperties||100))fail()
   for(const k of keys){
    if(['__proto__','prototype','constructor'].includes(k))fail()
    if(Object.hasOwn(schema.properties||{},k))validateInput(schema.properties[k],data[k],path+'.'+k,depth+1)
    else if(!schema.additionalProperties)fail()
   }
   break
  }
  case 'number':
   if(!Number.isFinite(data)||data<(schema.minimum??-Infinity)||data>(schema.maximum??Infinity))fail()
   break
  case 'string':
   if(data.length<(schema.minLength||0)||data.length>(schema.maxLength??50000)||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(data))fail()
   break
  case 'boolean': break
  default: fail()
 }
}

