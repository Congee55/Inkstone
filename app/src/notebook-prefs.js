// All visual preferences live in the notebook metadata, never in note contents.
// Only known values can become CSS; font names are local families, never URLs.
export const fontNames={
 zhFont:[['Microsoft YaHei','微软雅黑'],['SimSun','宋体'],['SimHei','黑体'],['KaiTi','楷体'],['FangSong','仿宋'],['DengXian','等线'],['Source Han Sans SC','思源黑体'],['Source Han Serif SC','思源宋体'],['Noto Sans CJK SC','Noto Sans CJK SC'],['Noto Serif CJK SC','Noto Serif CJK SC']],
 enFont:['Segoe UI','Arial','Calibri','Georgia','Times New Roman','Verdana','Cambria','Consolas','Cascadia Mono'].map(f=>[f,f]),
 codeFont:['Cascadia Code','Cascadia Mono','Consolas','Courier New','JetBrains Mono','Fira Code','Source Code Pro','Noto Sans Mono','Sarasa Mono SC'].map(f=>[f,f])
}
export const validFontName=name=>typeof name==='string'&&name.length<=80&&/^[\p{L}\p{N}][\p{L}\p{N}\p{M} ._-]*$/u.test(name)
// Ranges are shared by the visual controls, import validation and the MCP
// registry. A gap of 'default' stays relative to body size, unlike 0 px.
export const sliderRanges=Object.freeze({
 size:[12,30,1],line:[1.3,2.5,.05],paragraphGap:[-1,24,1],letterSpacing:[0,3,.1],
 width:[600,2000,10],firstLineIndent:[0,4,.5],settingsTransparency:[0,40,1]
})
export function sliderChoices(key){
 const [min,max,step]=sliderRanges[key]
 return Array.from({length:Math.round((max-min)/step)+1},(_,i)=>
  key==='paragraphGap'&&i===0?'default':Math.round((min+i*step)*100)/100)
}
export const accentNames={purple:'砚紫',blue:'湖蓝',teal:'松绿',amber:'琥珀',rose:'玫瑰',slate:'石墨'}
export const tabLayouts={scroll:'单排滚动',columns:'多排 · 对齐成列',titles:'多排 · 按标题宽度'}
export const preferenceOptions={
 paragraphGap:sliderChoices('paragraphGap'),letterSpacing:sliderChoices('letterSpacing'),
 firstLineIndent:sliderChoices('firstLineIndent'),settingsTransparency:sliderChoices('settingsTransparency'),
 accentColor:Object.keys(accentNames),tabLayout:Object.keys(tabLayouts),
 bodyAlign:['left','justify','center','right'],
 headingStyle:['default','accent','line'],
 quoteStyle:['default','plain','card'],
 underlineStyle:['default','dotted','wavy']
}
export const appearanceKeys=['theme','font','size','width','line',...Object.keys(fontNames),...Object.keys(preferenceOptions)]
export function typographySettings(s){
 const output={}
 for(const field of Object.keys(fontNames))output[field]=validFontName(s[field])?s[field]:''
 for(const [key,opts] of Object.entries(preferenceOptions))output[key]=opts.includes(s[key])?s[key]:opts[0]
 return output
}
export function publicAppearance(s){
 const {theme,font,size,width,line}=s
 return {theme,font,size,width,line,...typographySettings(s)}
}
export function startupNote(notes,setting){
 if(setting==='star')notes=notes.filter(n=>n.star)
 else if(setting!=='recent')return null
 return notes.reduce((last,n)=>!last||n.updated>last.updated?n:last,null)
}
const ranges={
 // An English typeface that also has CJK glyphs must not override the Chinese
 // choice. Likewise a Chinese family must not supply Latin letters or digits.
 enFont:'U+0000-024F, U+1E00-1EFF, U+FB00-FB06',
 zhFont:'U+2E80-2FFF, U+3000-303F, U+3100-312F, U+31A0-31BF, U+31C0-31EF, U+3400-4DBF, U+4E00-9FFF, U+F900-FAFF, U+FE10-FE1F, U+FE30-FE4F, U+FF00-FFEF, U+20000-323AF'
}
function applyFonts(root,s){
 // Legacy vaults keep their original serif / mono fallback in --font.
 // Code uses its own local stack; never let it replace prose or UI families.
 if(s.codeFont)root.style.setProperty('--ink-code-font','"'+s.codeFont+'", "Cascadia Code", Consolas, monospace')
 else root.style.removeProperty('--ink-code-font')
 const sheet=document.getElementById('ink-local-fonts')||document.createElement('style')
 const faces=[],names=[]
 for(const [key,range] of Object.entries(ranges)){
  const value=s[key]
  if(!value)continue
  const alias='"Inkstone-'+key+'-'+value+'"'
  names.push(alias)
  const match=fontNames[key].find(([family])=>family===value)
  const localNames=match&&key==='zhFont'&&match[1]!==value?[value,match[1]]:[value]
  const sources=localNames.map(name=>'local("'+name+'")').join(',')
  faces.push('@font-face{font-family:'+alias+';src:'+sources+';font-display:swap;unicode-range:'+range+'}')
 }
 if(!names.length){sheet.remove();root.style.removeProperty('--ink-body-font');return}
 const css=faces.join('\n')
 if(sheet.textContent!==css)sheet.textContent=css
 if(!sheet.isConnected){sheet.id='ink-local-fonts';document.head.append(sheet)}
 root.style.setProperty('--ink-body-font',names.join(',')+',var(--font)')
}
// Apply an input preview without writing one complete vault transaction per
// pointer movement. The settings manager commits the final value on change.
export function applySliderPreview(root,key,value){
 const style=root.style
 switch(key){
  case 'size':style.setProperty('--base',value+'px');break
  case 'line':style.setProperty('--line',String(value));break
  case 'width':
    style.setProperty('--paper-width',value+'px')
    root.classList.toggle('ink-wide-paper',value===2000)
    break
  case 'paragraphGap':style.setProperty('--ink-paragraph-gap',value==='default'?'.61em':value+'px');break
  case 'letterSpacing':style.setProperty('--ink-letter-spacing',value===0?'.003em':value+'px');break
  case 'firstLineIndent':style.setProperty('--ink-indent',value+'em');break
  case 'settingsTransparency':
    style.setProperty('--ink-settings-alpha',String((100-value)/100))
    root.classList.toggle('ink-glass-settings',value>0)
    break
 }
}
export function applyNotebookPreferences(root,settings){
 const s=typographySettings(settings)
 applyFonts(root,s)
 for(const key of ['headingStyle','quoteStyle','underlineStyle','bodyAlign','accentColor','tabLayout'])root.dataset[key]=s[key]
 for(const key of ['paragraphGap','letterSpacing','firstLineIndent','settingsTransparency'])applySliderPreview(root,key,s[key])
 root.classList.toggle('ink-wide-paper',settings.width===2000)
 root.classList.toggle('ink-hide-word-count',settings.wordCount===false)
 root.classList.toggle('ink-hide-backlinks',settings.backlinks===false)
 const body=document.querySelector('#editor .ProseMirror')
 if(body)body.spellcheck=settings.spellcheck===true
}
