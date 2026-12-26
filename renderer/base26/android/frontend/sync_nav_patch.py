"""Patch only the pinned Android renderer, retaining offline script integrity policy."""
import base64,hashlib,re
def patch(document):
 source=re.search(r'<script>(.*?)</script>',document,re.S);before=source.group(1);s=before
 def one(a,b):
  nonlocal s
  assert s.count(a)==1,(a[:45],s.count(a));s=s.replace(a,b)
 start=s.index('["sync","\\u540C\\u6B65\\u4E0E Git"');end=s.index(']',start)+1
 old=s[start:end];one(old,'["sync","同步与备份","RefreshCcw","自动 同步 备份 恢复 Git 设备 历史"],["share-entry","公开分享","Globe","公开链接 自托管 分享服务"]')
 anchor='r==="sync"&&(m=\'<div id="sync-settings-panel"></div>\')'
 one(anchor,anchor+',r==="share-entry"&&(m=\'<section class="ink-setting-group"><h4>公开链接</h4><p>只分享你选择的笔记。同步凭据和备份不会公开。</p><button type="button" class="neutral" data-act="ink-public-share">管理当前笔记的公开链接</button></section>\')')
 # Unique central action, do not publish or transmit as a consequence of navigation.
 old='case"share-note":return ';i=s.index(old);end=s.index(';',i);cmd=s[i+len(old):end];assert 'note:' in cmd and 'editor:' in cmd
 one(old,'case"ink-public-share":{'+cmd+';document.querySelector("#share-tab-online")?.click();return}'+old)
 a=s.index('files:[["files",');b=s.index(']]}',a)+2
 old=s[a:b];one(old,'files:[["files","文件与附件"],["export","导入与导出"],["legacy-import","旧版数据迁移"]]')
 one('outline:"editor",export:"files",agent:"ai"', 'outline:"editor",export:"files","legacy-import":"files",agent:"ai"')
 anchor='r==="sync"&&(m=\'<div id="sync-settings-panel"></div>\')'
 one(anchor,anchor+',r==="legacy-import"&&(m=\'<section class="ink-setting-group"><h4>旧笔记库迁移</h4><p>可以导入旧版砚记的笔记备份。Gitee 旧快照请先在 Windows 上只读预览并导出，再导入手机。</p><button type="button" class="neutral" data-act="backup-menu">选择备份并预览导入</button></section>\')')
 signed=lambda x:'sha256-'+base64.b64encode(hashlib.sha256(x.encode()).digest()).decode()
 assert document.count(signed(before))==1
 return (document[:source.start(1)]+s+document[source.end(1):]).replace(signed(before),signed(s),1)

