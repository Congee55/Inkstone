# SPDX-License-Identifier: GPL-3.0-only
"""Expose only the already-bundled, bounded Windows file/HTML text extractors."""
import base64,hashlib,re

def patch(document):
    found=list(re.finditer(r'<script>(.*?)</script>',document,re.S))
    if len(found)!=1:
        raise ValueError('Expected one upstream executable script')
    body=found[0]
    old=body.group(1)
    marker='async function jfe(t,e){'
    if old.count(marker)!=1 or old.count('function Z6e(')!=1:
        raise ValueError('Bundled extraction landmarks changed')
    exposed='globalThis.InkstoneMobileReferenceReader=Object.freeze({file:jfe,web:(text,html)=>Z6e(new TextEncoder().encode(text),html?"html":"txt")});'
    new=old.replace(marker,exposed+marker,1)
    digest=lambda text:'sha256-'+base64.b64encode(hashlib.sha256(text.encode()).digest()).decode()
    if document.count(digest(old))!=1:
        raise ValueError('Incorrect upstream CSP digest')
    return (document[:body.start(1)]+new+document[body.end(1):]).replace(digest(old),digest(new),1)
