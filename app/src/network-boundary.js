// The editor is a local document, not a browser. External actions use the
// capability-bound desktop services; never navigate even if a pasted link
// has target=_blank, or if a URL is dragged onto an empty part of the UI.
// Keep event propagation: the editor owns its link-copy dialog, wiki links,
// attachment/file drop and selection menus. Local downloads are Blob URLs.
function stopExternalNavigation(event) {
  const anchor=event.target?.closest?.('a[href],area[href]')
  if(!anchor)return
  const href=anchor.getAttribute('href')||''
  if(href.startsWith('#')||anchor.hasAttribute('download')&&href.startsWith('blob:'))return
  event.preventDefault()
}
for(const type of ['click','auxclick','contextmenu']){
  window.addEventListener(type,stopExternalNavigation,true)
}
function stopURLDrop(event) {
  const types=event.dataTransfer?.types
  if(types?.includes('text/uri-list')||types?.includes('text/x-moz-url'))event.preventDefault()
}
for(const type of ['dragover','drop'])window.addEventListener(type,stopURLDrop)
