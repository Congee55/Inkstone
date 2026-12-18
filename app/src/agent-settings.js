import {DESKTOP_WRITE_COALESCE_MS} from './vault-desktop.js'
// Only these ordinary, typed application preferences cross the MCP boundary.
// Credentials, transport settings, machine paths and the agent's own policy
// deliberately have no getter here, even for a user-approved command.
import {preferenceOptions,validFontName,fontNames,sliderChoices,accentNames,tabLayouts} from './notebook-prefs.js'

const specs=new Map()
function define(id,label,category,description,defaultValue,options={}){
 const type=options.type||typeof defaultValue
 const {choices=null,minimum=null,maximum=null,readOnly=false,restart=false,session=false}=options
 specs.set(id,Object.freeze({id,label,category,description,defaultValue,type,choices,minimum,maximum,
  aiWritable:!readOnly,requiresConfirmation:!readOnly,restart,undoable:!readOnly,session}))
}
define('theme','界面主题','外观','浅色、深色或跟随操作系统。','light',{choices:['light','dark','system']})
define('accentColor','主题强调色','外观','仅更改界面强调色，不修改笔记内的手动颜色。','purple',{choices:preferenceOptions.accentColor})
define('tabLayout','标签页布局','外观','单排滚动、按列对齐或按标题宽度显示多排。','scroll',{choices:preferenceOptions.tabLayout})
define('settingsTransparency','设置页透明度','外观','仅调整设置窗口底色的透明程度（百分比）。',0,{type:'integer',minimum:0,maximum:40})
for(const [id,label] of Object.entries({zhFont:'中文字体',enFont:'英文字体',codeFont:'代码字体'})){
 define(id,label,'编辑器','本机字体名称，留空使用默认值。可用示例：'+fontNames[id].map(f=>f[0]).join('、'),'')
}
define('size','默认字号','编辑器','正文默认像素字号，不改动行内单独设置的字号。',16,{type:'integer',minimum:12,maximum:30})
define('line','行间距','编辑器','正文行高倍数。',1.75,{choices:sliderChoices('line')})
define('width','正文宽度','编辑器','正文最大宽度（像素），2000 为铺满。',840,{choices:sliderChoices('width')})
for(const [id,label,description] of [
 ['paragraphGap','段落间距','段落上下间距，像素或 default。'],['letterSpacing','字间距','正文字符间距，像素。'],
 ['firstLineIndent','首行缩进','正文段落首行缩进的字符数。'],['bodyAlign','正文对齐','左对齐、两端对齐、居中或右对齐。'],['headingStyle','标题样式','默认、强调色或底部分隔线。'],
 ['quoteStyle','引用样式','默认、简洁边线或卡片。'],['underlineStyle','下划线','实线、点线或波浪线。']
]){
 const choices=preferenceOptions[id]
 define(id,label,'编辑器',description,choices[0],
  {choices,type:id==='paragraphGap'?'string|number':typeof choices[0]})
}
// These are the same bounded settings used by Settings -> 编辑器 -> 大纲与折叠.
define('outlineDepth','文档大纲层级','编辑器','大纲展示到第几级标题。',6,{type:'integer',minimum:1,maximum:6})
define('headingFolding','标题折叠','编辑器','显示标题折叠手柄，不修改笔记。',true)
define('headingFoldDepth','可折叠标题层级','编辑器','哪些等级的标题显示折叠手柄。',6,{type:'integer',minimum:1,maximum:6})
define('startup','启动时打开','常规','下次启动时打开上次笔记、最近编辑或最近星标。','last',{choices:['last','recent','star'],restart:true})
define('startReading','以阅读模式启动','常规','仅在下次启动时使用阅读模式。',false,{restart:true})
define('spellcheck','拼写检查','常规','切换编辑器的拼写检查。',false)
define('wordCount','状态栏字数','常规','是否在底部显示字数。',true)
define('backlinks','显示反向链接','常规','是否在文末显示反向链接。',true)
define('sidebar','左侧目录','布局','记录侧栏显示偏好，专注模式会临时隐藏侧栏。',true)
define('sidebarWidth','左侧栏宽度','布局','像素；窄窗口中显示宽度受可用空间限制。',260,{type:'integer',minimum:184,maximum:520})
define('focused','专注模式','布局','隐藏侧栏、标签页和状态栏。本次窗口有效。',false,{session:true})
define('reading','阅读模式','布局','切换只读和编辑。本次窗口有效。',false,{session:true})
define('autoSave','自动保存','存储','每次编辑变更触发本地保存，不可关闭。',true,{readOnly:true})
define('autoSaveInterval','自动保存间隔','存储','没有定时保存间隔；内容变化时写入本机缓存，桌面端使用约 '+DESKTOP_WRITE_COALESCE_MS+' 毫秒的合并写入窗口，不是定时保存。',null,{readOnly:true,type:'null'})

function spec(id){
 const s=specs.get(id)
 if(!s)throw Error('不支持或无权访问该设置。')
 return s
}
export const settingsKeys=Object.freeze([...specs.keys()])
export function writableSettings(patch){
 if(!patch||typeof patch!=='object'||Array.isArray(patch)||!Object.keys(patch).length)throw Error('请至少指定一个设置项。')
 for(const [id,v] of Object.entries(patch)){
  const s=spec(id)
  if(!s.aiWritable)throw Error(s.label+'为只读信息。')
  let ok=s.choices?s.choices.includes(v):s.type==='integer'?Number.isInteger(v)&&v>=s.minimum&&v<=s.maximum:typeof v===s.type
  if(Object.hasOwn(fontNames,id))ok=ok&&(v===''||validFontName(v))
  if(!ok)throw Error(s.label+'的值无效。请先调用 get_setting 查看有限选项或取值范围。')
 }
 return patch
}
export function settingValue(meta,id,layout={}){
 const s=spec(id)
 if(!s.aiWritable)return s.defaultValue
 if(s.session)return layout[id]??s.defaultValue
 const storage=s.category==='布局'?meta:meta.settings
 const value=storage[id]??s.defaultValue
 // If a damaged/imported vault contains an unexpected value, never return
 // arbitrary nested objects on the public interface.
 writableSettings({[id]:value})
 return value
}
export const describeSetting=(app,id)=>({...spec(id),value:settingValue(app.meta,id,app.layout())})
export const readSettings=(app,ids)=>Object.fromEntries(ids.map(id=>[id,settingValue(app.meta,id,app.layout())]))
export const settingDefaults=ids=>Object.fromEntries(ids.map(id=>[id,spec(id).defaultValue]))
export const layoutKeys=Object.freeze(['sidebar','sidebarWidth','focused','reading','width'])
const displayValues={
 light:'浅色',dark:'深色',system:'跟随系统',sans:'黑体',serif:'宋体',mono:'等宽',default:'默认',
 left:'左对齐',justify:'两端对齐',center:'居中',right:'右对齐',accent:'主题色',line:'底部分隔线',
 plain:'简洁边线',card:'卡片',dotted:'点线',wavy:'波浪线',last:'上次打开的笔记',recent:'最近编辑的笔记',star:'最近编辑的星标笔记'
}
function displayValue(id,v){
 if(typeof v==='boolean')return v?'开':'关'
 if(Object.hasOwn(fontNames,id))return fontNames[id].find(([k])=>k===v)?.[1]||v||'默认'
 if(id==='width'&&v===2000)return '铺满'
 if(id==='letterSpacing'&&v===0)return '默认'
 if(id==='settingsTransparency')return v+'%'
 if(id==='firstLineIndent')return v+' 字'
 if(id==='tabLayout')return tabLayouts[v]
 if(id==='accentColor')return accentNames[v]
 if(typeof v==='number'&&id!=='line')return v+' px'
 return displayValues[v]||v
}
export function settingSummary(patch){
 return Object.entries(patch).map(([id,v])=>spec(id).label+'：'+displayValue(id,v)+(spec(id).restart?'（下次启动生效）':spec(id).session?'（本次窗口）':'')).join('\n')
}
export function verifyPersistedSettings(meta,patch){
 for(const [id,value] of Object.entries(patch)){
  if(!spec(id).session&&settingValue(meta,id)!==value)return false
 }
 return true
}
export function settingSchema(ids=settingsKeys){
 return Object.fromEntries(ids.map(id=>spec(id)).filter(s=>s.aiWritable).map(s=>{
  const field=s.choices?{enum:s.choices}:{type:s.type}
  if(s.minimum!=null)Object.assign(field,{minimum:s.minimum,maximum:s.maximum})
  if(s.type==='string'&&!s.choices)field.maxLength=80
  return [s.id,{...field,description:s.label}]
 }))
}

