// Injected by the Windows shell. Keep the public promise-based interface
// without passing paths to another document or evaluating a result string.
(function installInkstoneDialog(trustedURL, name) {
  if (window.top !== window || location.href !== new URL(trustedURL).href) return
  const begin = name + 'Start', take = name + 'Result'
  Object.defineProperty(window, name, {
    configurable: false, writable: false,
    value: async (...args) => {
      let reply = await window[begin](...args)
      while (reply?.ticket) {
        reply = await window[take](reply.ticket)
        if (reply?.ticket) await new Promise(done => setTimeout(done, 80))
      }
      if (!reply || !Object.hasOwn(reply, 'value')) throw Error('无法确认选择结果，请重试')
      return reply.value
    }
  })
})
