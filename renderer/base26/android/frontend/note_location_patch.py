"""Preserve the offline CSP while exposing validated mobile note creation."""
import base64
import hashlib
import re

def patch(document):
    source = re.search(r'<script>(.*?)</script>', document, re.S)
    if not source:
        raise ValueError('Missing canonical renderer script')
    before=source.group(1)
    anchor='case"new-in":return bm("",i);'
    if before.count(anchor)!=1:
        raise ValueError('Missing versioned note dispatcher')
    actions=r"""
case"mobile-note-folders":return e.dataset.response=JSON.stringify([...new Set(je.folders)]);
case"mobile-note-create":{
 const fallback="\u672a\u5206\u7c7b", fail=k=>{e.dataset.response=k;};
 if(n.mode==="existing"){
  if(n.target!==fallback&&!je.folders.includes(n.target))return fail("stale");
  bm("",n.target);return fail("ok");
 }
 const parent=n.parent||"",name=(n.name||"").trim(),path=parent?parent+"/"+name:name;
 if(n.mode!=="create"||!name||name==="."||name===".."||/[/\\\x00-\x1f\x7f]/.test(name)||path.length>100)return fail("invalid");
 if(parent&&(parent===fallback||!je.folders.includes(parent)))return fail("stale");
 if(path===fallback||je.folders.some(f=>f===path||f.startsWith(path+"/")))return fail("duplicate");
 bm("",path);return fail("ok");
}
"""
    after=before.replace(anchor,anchor+actions,1)
    def digest(script):
        return 'sha256-'+base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
    if document.count(digest(before))!=1:
        raise ValueError('Missing validated note dispatcher digest')
    return (document[:source.start(1)]+after+document[source.end(1):]).replace(digest(before),digest(after),1)
