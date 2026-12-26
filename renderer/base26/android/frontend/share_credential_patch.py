"""Allow empty publisher field only when native-backed remembered origin matches."""
import base64
import hashlib
import re

def patch(document):
    source = re.search(r'<script>(.*?)</script>', document, re.S)
    if not source:
        raise ValueError('Cannot locate upstream share binding')
    before = source.group(1)
    old = 'if(!/^[a-f0-9]{64}$/.test(Ae))throw Error(' + '"' + r'\u8BF7\u4F7F\u7528\u72EC\u7ACB\u5206\u4EAB\u670D\u52A1'
    new = old.replace('test(Ae))','test(Ae)&&!(Ae===""&&window.InkstoneShareRemembered?.(z)))')
    if before.count(old) != 1:
        raise ValueError('Wrong upstream share binding')
    signed = lambda s: 'sha256-'+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()
    after = before.replace(old,new,1)
    # Loading the release form does not serialize or submit a note.
    for original, updated in (["<div class=\"share-actions\">'+Qs(\"connect\",","<div class=\"mobile-share-primary\">'+Qs(\"prepare\",\"准备发布\",\"Globe\",\"primary\")+'</div><div class=\"share-actions mobile-share-secondary\">'+Qs(\"connect\","], ["w(\"connect\",async()=>{V();let z=await M({action:\"status\"});y(\"\"),te(z.item)})","w(\"connect\",async()=>{V();let z=await M({action:\"status\"});y(\"\"),te(z.item)}),w(\"prepare\",async()=>{V();let z=await M({action:\"status\"});y(\"\"),te(z.item),h(\"remote\").scrollIntoView({block:\"start\"}),h(\"review\")?.focus({preventScroll:!0})})"]):
        if after.count(original) != 1:
            raise ValueError("Wrong upstream share action")
        after = after.replace(original, updated, 1)
    if document.count(signed(before)) != 1:
        raise ValueError('Wrong script CSP digest')
    return (document[:source.start(1)]+after+document[source.end(1):]).replace(signed(before),signed(after),1)
