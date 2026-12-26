// Build version, application icon and manifest into a single deterministic
// object. Package.json is the canonical three-part application version.
import {readFile} from 'node:fs/promises'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
const root=fileURLToPath(new URL('../',import.meta.url))
const read=(p)=>readFile(new URL('../'+p,import.meta.url),'utf8')
const {version}=JSON.parse(await read('package.json'))
if(!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(version)||version.split('.').some(v=>+v>65535))throw Error('Invalid application version')
const v=version+'.0'
const manifest=await read('shell/app.manifest')
if(!manifest.includes('version="'+v+'" processorArchitecture="amd64"'))throw Error('Package and application manifest versions disagree')
const {GOOS,GOARCH,CGO_ENABLED,...env}=process.env
const cmd=spawnSync('go',['-C',root+'scripts/tools/go-winres','run','-mod=readonly','github.com/tc-hib/go-winres','make','--in',root+'shell/winres.json','--arch','amd64',
 '--file-version',v,'--product-version',v,'--out',root+'rsrc'],{cwd:root,env,stdio:'inherit'})
if(cmd.error)throw cmd.error
if(cmd.status!==0)process.exit(cmd.status||1)
