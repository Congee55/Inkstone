// A native close request waits for jobs that are preparing durable data,
// even if the corresponding panel or system picker has already closed.
let writing=0,closing=false
export const desktopWorkPending=()=>writing>0
export const desktopExitPending=()=>closing
export function setDesktopExitPending(value){closing=value}
export async function trackDesktopWork(run){
 writing++
 try{return await run()}finally{writing--}
}
