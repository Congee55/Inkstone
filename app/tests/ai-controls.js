// Real clicks on the custom sidebar controls. Never write a hidden control
// or inject application state to switch permissions in a UI test.
export default page=>{
 const L=s=>page.locator('#ink-copilot '+s)
 const R=s=>page.locator('body > .cp-reference-portal '+s)
 const open=action=>L(`[data-copilot="${action}"]`).last().click()
 const readMode=()=>L('#cp-work-mode').getAttribute('data-mode')
 const mode=async next=>{
  if(await readMode()===next)return
  if(['chat','agent'].includes(next))return L(`[role=tab][data-cp-tab="${next}"]`).click()
  if(next==='quick')return L('#ai-edit-answer').click()
  if(['ask','plan'].includes(next)){await mode('agent');return permission('readonly')}
  throw Error('No visible route for '+next)
 }
 const references=async tab=>{
  if(await L('[data-copilot=references]').getAttribute('aria-expanded')!=='true')await open('references')
  const row=R(`[data-cp-ref-tab="${tab}"]`)
  if(await row.getAttribute('aria-expanded')!=='true')await row.click()
 }
 const clearReferences=async()=>{
  const chips=L('button:is([data-cp-remove-note],[data-cp-remove-folder],[data-cp-remove-selection],[data-cp-remove-tool],[data-copilot=remove-library])')
  while(await chips.count())await chips.first().click()
 }
 const quote=async()=>{await references('notes');await R('[data-copilot=quote-selection]').click();await page.keyboard.press('Escape')}
 const scope=async next=>{
  await clearReferences()
  if(next==='app')return
  if(next==='selection')return quote()
  if(next==='current'){
   await references('notes');await R('[data-cp-add][data-current-note]').click()
  }else if(next==='library'){
   await references('library')
   await L('[data-copilot=remove-library]').waitFor()
  }else throw Error('No visible reference for '+next)
  if(await L('[data-copilot=references]').getAttribute('aria-expanded')==='true')await page.keyboard.press('Escape')
 }
 const permission=async value=>{
  await open('access')
  await L(`[data-cp-permission="${value==='safe'?'confirm':value}"]`).click()
 }
 const model=async name=>{
  await open('models')
  await L(`[data-cp-model="${name}"]`).click()
 }
 const effort=async value=>{
  await L('#cp-effort').click()
  await L(`[data-cp-effort="${value}"]`).click()
 }
 const settings=async()=>{
  await open('settings')
  const dest=page.locator('[data-ai-section=agent]')
  if(await dest.getAttribute('aria-selected')!=='true')await dest.click()
 }
 return {readMode,mode,scope,permission,model,effort,settings,open,references,clearReferences,quote}
}
