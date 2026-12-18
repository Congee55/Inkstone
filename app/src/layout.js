import {btn,row,icon} from './ui.js'
import {editorToolbar} from './editor-tools.js'
export function layout(){
  const logo=document.querySelector('#inkstone-brand-icon').href
  return `<aside id="sidebar">
    <header class="side-navigation">
      <nav class="side-primary" aria-label="笔记库快捷操作">
        <div class="logo" role="img" title="砚记" aria-label="砚记"><img src="${logo}" alt="" width="27" height="27" draggable="false"></div>
        ${btn('search','搜索笔记 · Ctrl + K','Search')}
        ${btn('new','新建笔记 · Ctrl + N','SquarePen')}
        ${btn('templates','插入模板 · Alt + T','LayoutTemplate')}
        ${btn('sidebar','收起侧栏 · Ctrl + \\','PanelLeftClose')}
      </nav>
      <nav id="shortcuts" aria-label="笔记库筛选"></nav>
    </header>
    <div class="aside-scroll">
      <div class="tree-head"><span>笔记库</span><span class="spacer"></span>${btn('folder','新建文件夹','FolderPlus','',16)}${btn('tree-toggle','展开或收起所有文件夹','ChevronsDownUp','',16)}</div>
      <div id="tree"></div>
    </div>
    <div class="aside-base">${btn('trash','回收站','Trash2')}${btn('help','使用帮助与快捷键','HelpCircle')}<span class="spacer"></span>${btn('theme','切换明暗主题','Moon')}${btn('settings','设置','Settings2')}</div>
  </aside>
  <main>
    <div id="tabs-line">
      ${btn('sidebar','展开侧栏 (Ctrl + \\)','PanelLeftOpen','id="expand-side"')}
      <button type="button" class="tab-scroll" data-tab-scroll="-1" aria-label="向左滚动标签" title="向左滚动标签" hidden>${icon('ChevronLeft',15)}</button>
      <div id="tabs" aria-label="已打开的笔记"></div>
      <button type="button" class="tab-scroll" data-tab-scroll="1" aria-label="向右滚动标签" title="向右滚动标签" hidden>${icon('ChevronRight',15)}</button>
      ${btn('new','新建标签页 (Ctrl + N)','Plus','',16)}
      <div id="caption-drag" class="spacer" aria-hidden="true"></div>
      <div id="window-caption" hidden role="group" aria-label="窗口控制">
        <button type="button" data-window="minimize" aria-label="最小化" title="最小化">${icon('Minus',15)}</button>
        <button type="button" data-window="maximize" aria-label="最大化" title="最大化">${icon('Square',13)}</button>
        <button type="button" data-window="close" aria-label="关闭窗口" title="关闭窗口">${icon('X',16)}</button>
      </div>
    </div>
    <section id="workspace">
    <div class="context-bar">
      <div class="history-controls">${btn('back','上一页 (Alt + ←)','ArrowLeft','',16)}${btn('forward','下一页 (Alt + →)','ArrowRight','',16)}</div>
      <div id="crumb"></div>
      <span class="spacer"></span><div class="context-actions">
      ${btn('star','加入星标','Star')}
      ${btn('outline','文档大纲','ListCollapse','aria-controls="popup" aria-expanded="false"',18)}
      ${btn('read','阅读模式 (Ctrl + Shift + R)','BookOpen')}
      ${btn('focus','专注模式 (F9)','Maximize2')}
      <button type="button" class="ai-trigger" data-act="ai" aria-controls="ink-copilot" aria-expanded="false" title="AI 助手" aria-label="AI 助手">${icon('Sparkles',18)}</button>
      ${btn('more','更多操作','Ellipsis','aria-controls="popup" aria-expanded="false"')}
      </div>
    </div>
    ${editorToolbar()}
    <div id="paper">
      <div id="empty-library" hidden>
        <h2>还没有打开的笔记</h2>
        <p>新建一篇笔记，导入已有内容，或从回收站恢复。</p>
        <div><button type="button" class="primary" data-act="new">${icon('SquarePen',17)}新建笔记</button>
        <button type="button" class="neutral" data-act="backup-menu">${icon('Upload',17)}备份与导入</button></div>
      </div>
      <article>
        <input id="title" aria-label="笔记标题" maxlength="140" placeholder="无标题笔记" autocomplete="off" spellcheck="false">
        <div class="note-meta"><span id="created"></span><div id="tags"></div></div>
        <div id="editor"></div>
        <div id="backlink-foot"></div>
      </article>
    </div>
    <div id="status-bar">
      <button type="button" id="save-state" aria-live="polite"></button>
      <span class="spacer"></span>
      <button id="link-count" data-act="backlinks"></button>
      <span id="word-count"></span>
      <button type="button" id="status-sync" aria-label="同步设置" data-act="sync" hidden></button>
      <div class="reader-zoom" role="group" aria-label="正文缩放">
        <button type="button" id="display" data-act="settings" title="阅读与排版设置"></button>
        <div class="reader-zoom-controls">
          ${btn('zoom-out','缩小正文','Minus','',13)}
          ${btn('zoom-in','放大正文','Plus','',13)}
        </div>
      </div>
    </div>
    </section>
  </main>`
}
export const moreItems=(hasNote=true)=>hasNote?[
  row('move','移动到文件夹','Folder'),row('copy','创建副本','Copy'),row('versions','版本历史','History'),row('backlinks','反向链接','Waypoints'),
  '<hr>',row('collapse-all','收起全部折叠块','ChevronsDownUp'),row('expand-all','展开全部折叠块','ChevronsUpDown'),
  '<hr>',row('share-note','分享','Globe'),row('export-formats','导出与打印','FileDown'),row('backup-menu','备份与导入','DatabaseBackup'),
  row('settings-files','查看笔记及附件位置','FolderOpen'),row('save-health','保存与笔记库健康','ShieldCheck'),
  '<hr>',row('delete','移到回收站','Trash2','data-danger')
].join(''):row('backup-menu','备份与导入','DatabaseBackup')+row('settings-files','查看文件位置','FolderOpen')+row('save-health','保存与笔记库健康','ShieldCheck')

export const backupItems=(hasNote=true)=>[
  row('archive-settings','ZIP 备份、恢复与 Markdown 目录','ArchiveRestore'),
  row('backup','导出完整 JSON 备份','DatabaseBackup'),
  hasNote?row('export','导出本篇 Markdown','FileDown'):'',
  row('import','导入 Markdown、TXT 或备份','Upload')
].join('')

export const exportItems=()=>[
  row('export-docx','Word 文档 (.docx)','FileText'),
  row('export-pdf','PDF 文档（分页图像）','FileDown'),
  row('export-html','离线 HTML','Braces'),
  row('export','Markdown','FileText'),
  row('print','打印 / 另存为 PDF','Printer'),
].join('')

