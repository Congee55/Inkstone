import { readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
const tests=readdirSync(path.join(root,'tests')).filter(f=>f.endsWith('.cjs')&&f!=='smoke.cjs').sort()
const node=(...args)=>{
 const result=spawnSync(process.execPath,args,{cwd:root,env:process.env,stdio:'inherit'})
 if(result.error)throw result.error
 if(result.status!==0)process.exit(result.status||1)
}
node('scripts/build.mjs')
for(const name of tests){
 console.log('\n== '+name)
 node('tests/'+name)
}
console.log('\nPassed '+tests.length+' browser suites.')
