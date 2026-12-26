import {InkDup30} from './duplicate-notes30.js'
import {parseHTML} from './editor.js'
import {uid,dateKey} from './ui.js'
export function makeNote(title,folder,doc,tags=[]){
  const now=Date.now()
  return {id:uid(),title,folder,doc:doc||{type:'doc',content:[{type:'paragraph'}]},tags,star:false,trash:false,created:now,updated:now,versions:[]}
}
export const fold=(head,body,collapsed=false)=>`<section data-fold data-collapsed="${collapsed}"><div data-fold-title>${head}</div>${body}</section>`
export const tasks=items=>'<ul data-type="taskList">'+items.map(v=>`<li data-type="taskItem" data-checked="false"><div><p>${v}</p></div></li>`).join('')+'</ul>'
const example=[
  ['先问一个具体的问题','不要急着抄下目录。打开一本书时，先写下你希望它回答的一个问题。比如：怎样才能在下次写作时，找到今天读到的这个例子？'],
  ['把原话和理解分开','记录出处，再合上书，用自己的话重述一遍。如果一句话都说不出来，就回去重读那个段落，而不是再画一道下划线。'],
  ['为观点找到证据','从原文挑出一个最有说服力的例子，写清它能支持什么结论。保留页码或小节名，几个月后仍能回到原文。'],
  ['写一个反例','假如给自己加上不同的限制，结论还成立吗？一条只在某些条件下成立的经验，比一条没有边界的口号更容易用好。'],
  ['和旧笔记对话','今天的理解支持哪一个旧观点，又与哪一个旧观点矛盾？在两篇笔记之间写下一句说明，让链接带着理由。'],
  ['留一条能执行的行动','从“以后要多复习”换成“周五下午，抽十分钟看这三张卡片”。把这句话改成待办，完成后就可以勾掉。'],
  ['让标题替你找答案','用“为什么我总是找不到摘录”代替“读书笔记 03”。当你再次搜索时，想到的常常是问题，而非当时读的书名。'],
  ['保持篇幅合适','如果一个段落能自己说明问题，就不必硬拆成好几页。反过来，如果小节已经长到需要反复滚动，可以把它变成独立的折叠块。'],
  ['回到自己的例子','找一条你真实做过的记录，让今天读到的方法解决它的一个小问题。写明改动前后有什么不同，以及下次愿不愿意继续。'],
  ['试一次延时回忆','第二天不翻书，先写出还记得的三个要点。再与昨天的笔记对照，看看遗漏的部分是真的重要，还是只是很眼熟。'],
  ['每周重写一句','不必重写整篇。选一句含混的判断，加上一个例子、一条证据或一个边界。小修改也能让笔记变得更有用。'],
  ['把材料收起来','这些例子读完后，不用向上翻。把鼠标移到这一段左侧的竖线上，点一下，就能收起整段内容。']
]
export function firstVault(){
  const home=makeNote('砚记使用手册','开始使用',parseHTML(`
  <p>这里是你的本地笔记库。左边放目录，右边留给写作。所有工具都已内置。</p>
  <h2>写下值得记住的部分</h2>
  <p>选中一段文字，试试上方的 <span style="font-size:21px;color:#8259dc"><strong>自定义字号</strong></span>、<span style="color:#147b78"><strong>文字颜色</strong></span> 和 <span style="background-color:#ffe8a3;color:#5b4214"> 背景高亮 </span>。三种样式可叠加或单独清除。</p>
  <h2>长文，随手收起</h2>
  <p>向下滚动示例，点击左侧竖线的<strong>任意位置</strong>即可收起。不必再找开头。</p>
  ${fold('阅读笔记示例：如何让摘录真正有用',example.map(([h,p],i)=>`<p><strong>${String(i+1).padStart(2,'0')} · ${h}</strong><br>${p}</p>`).join(''))}
  <h2>安排下一步</h2>
  ${tasks(['新建一篇笔记，输入自己的标题','打开 [[知识库整理清单]]，试试双向链接','从右上角菜单导出一份完整备份'])}
  <p>按 <strong>Ctrl + K</strong> 全库搜索。更多快捷键见左下角的帮助。</p>
  `),['入门','编辑技巧'])
  home.star=true
  const notes=[
    home,
    makeNote('知识库整理清单','开始使用',parseHTML(`
      <p>最容易坚持的整理方法，是把每条新信息放进以后找得到的地方。</p>
      <h2>一次整理，只做三件事</h2>
      ${tasks(['把正在推进的事项放到项目笔记里','给频繁使用的内容加星标或标签','移除过时资料前，导出一份完整备份'])}
      <h2>建立连接</h2>
      <p>用两对方括号写下另一篇笔记的完整标题，例如 [[砚记使用手册]]。点底部的反向链接，就能看到哪些笔记提到当前页面。</p>
      <blockquote><p>双链会绑定到具体的笔记。标题重复时，请点击双链选择目标；以后改名和移动都不会丢失指向。</p></blockquote>
      `),['整理']),
    makeNote('一周阅读计划','阅读与摘录',parseHTML(`<h2>本周主题</h2><p>观察自己什么时候最容易专注，找到一段不被打断的阅读时间。</p><table><tbody><tr><th>时间</th><th>材料</th><th>输出</th></tr><tr><td>周一至周三</td><td>书籍第一章</td><td>一条问题</td></tr><tr><td>周四</td><td>重读与摘录</td><td>一条判断</td></tr><tr><td>周末</td><td>回看旧记录</td><td>一篇复盘</td></tr></tbody></table><p>整理思路见 [[知识库整理清单]]。</p>`),['阅读']),
    makeNote('灵感收集','阅读与摘录',parseHTML('<blockquote><p>有时，一条短短的批注比整页摘录留得更久。</p></blockquote><p>给每条想法补上一句“我为什么会在意这件事？”</p>'),['灵感']),
    makeNote('周复盘','工作记录',parseHTML(`<p>先列事实，再谈感受。</p><h2>进展</h2><p>这一周完成了什么？</p>${fold('留到下周的事',tasks(['确认下一步的负责人和时间']),true)}<h2>调整</h2><p>接下来，哪些方法值得继续？</p>`),['复盘'])
  ]
  InkDup30.seed(notes)
  const meta={current:home.id,tabs:[home.id],folders:['开始使用','阅读与摘录','工作记录','日记'],closedFolders:['日记'],settings:{theme:'light',size:16,font:'sans',width:840,line:1.75},recent:[home.id],sidebar:true}
  return {meta,notes}
}
export const templates=[
  {name:'空白笔记',icon:'FileText',desc:'从一页空白开始',content:'<p></p>'},
  {name:'日记',icon:'CalendarDays',desc:'今天的计划与回顾',content:`<h2>今日计划</h2>${tasks(['今天最重要的一件事'])}<h2>随手记</h2><p></p><h2>今天的收获</h2><p></p>`},
  {name:'阅读笔记',icon:'BookOpen',desc:'出处、摘录与自己的思考',content:`<p><strong>作者：</strong></p><p><strong>出处：</strong></p><h2>核心问题</h2><p></p>${fold('值得重读的段落','<blockquote><p>在这里粘贴原文</p></blockquote>')}<h2>我的理解</h2><p></p>`},
  {name:'会议纪要',icon:'ListTodo',desc:'分清讨论、决议与后续行动',get content(){return `<p>日期：${dateKey()}</p><p>参与人：</p><h2>讨论事项</h2><p></p><h2>结论</h2><p></p><h2>后续行动</h2>${tasks(['负责人 · 行动 · 截止日期'])}`}},
  {name:'项目复盘',icon:'History',desc:'对照预期，沉淀经验',content:`<h2>预期与结果</h2><table><tbody><tr><th>目标</th><th>实际结果</th><th>差异</th></tr><tr><td></td><td></td><td></td></tr></tbody></table>${fold('过程记录','<p></p>')}<h2>下次怎么做</h2>${tasks(['保留一项做法','改进一个环节'])}`}
]

