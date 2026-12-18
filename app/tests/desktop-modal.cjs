// Exercises the actual WebView initialization script with deterministic RPCs.
// No Windows file dialog, disk folders, browser profile or network needed.
const assert = require('node:assert/strict')
const {readFileSync} = require('node:fs')
const {resolve} = require('node:path')
const vm = require('node:vm')
const source = readFileSync(resolve(__dirname, '../shell/desktop-modal.js'), 'utf8')
const trusted = 'file:///C:/Example%20Folder/app/index.html'
function host(href = trusted, frame = false) {
  const window = {}
  window.top = frame ? {} : window
  const install = vm.runInNewContext(source, {window, URL, location: {href}, setTimeout})
  for (const name of ['inkVaultChoose', 'inkVaultArchive']) install(trusted, name)
  return window
}
;(async () => {
  for (const w of [host(trusted, true), host(trusted + '?other'), host('file:///C:/other.html')]) {
    assert.equal(w.inkVaultChoose, undefined)
    assert.equal(w.inkVaultArchive, undefined)
  }
  const w = host()
  const descriptor = Object.getOwnPropertyDescriptor(w, 'inkVaultChoose')
  assert.equal(descriptor.configurable, false)
  assert.equal(descriptor.writable, false)
  let polls = 0
  w.inkVaultChooseStart = (...args) => {
    assert.deepEqual(args, [])
    return {ticket: 'one'}
  }
  w.inkVaultChooseResult = ticket => {
    assert.equal(ticket, 'one')
    return ++polls === 1 ? {ticket} : {value: '测试目录 # 1'}
  }
  assert.equal(await w.inkVaultChoose(), '测试目录 # 1')
  assert.equal(polls, 2)
  const calls = []
  w.inkVaultArchiveStart = q => {
    calls.push(q)
    return q.action === 'status' ? {value: {busy: false}} : {ticket: q.action}
  }
  w.inkVaultArchiveResult = ticket => {
    if (ticket === 'restore') return {value: null}
    if (ticket === 'export') throw Error('synthetic picker error')
    return {}
  }
  assert.deepEqual(await w.inkVaultArchive({action: 'status'}), {busy: false})
  assert.equal(await w.inkVaultArchive({action: 'restore'}), null)
  await assert.rejects(w.inkVaultArchive({action: 'export', history: true}), /synthetic picker error/)
  await assert.rejects(w.inkVaultArchive({action: 'switch'}), /无法确认/)
  assert.deepEqual(calls, [{action: 'status'}, {action: 'restore'}, {action: 'export', history: true}, {action: 'switch'}])
  console.log('PASS trusted-page modal promises: routing, pending, cancel, rejected and malformed replies')
})().catch(e => {console.error(e); process.exitCode = 1})
