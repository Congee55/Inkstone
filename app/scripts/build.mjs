// The Windows app embeds the complete offline editor. Do not silently substitute a baseline-only esbuild bundle.
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
const script=fileURLToPath(new URL('../../renderer/rebuild.py',import.meta.url))
const p=spawnSync(process.env.PYTHON || (process.platform==='win32'?'python':'python3'),['-X','utf8',script,...process.argv.slice(2)],{stdio:'inherit'})
if(p.error)throw p.error
process.exitCode=p.status??1
