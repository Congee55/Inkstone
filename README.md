<p align="center"><img src="docs/images/inkstone-logo.png" width="78" height="78" alt=""></p>

<h1 align="center">砚记 · Inkstone</h1>

<p align="center">
  <strong>笔记留在本机。需要时，让 AI 帮你读资料、整理成文。</strong><br>
  Windows 本地笔记软件，内置可授权的 AI 智能体。
</p>

<p align="center">
  <strong><a href="https://github.com/Congee55/Inkstone/releases/download/v0.2.26/Inkstone-0.2.26-Setup-x64.exe">下载 Windows 安装版</a>　·　<a href="https://github.com/Congee55/Inkstone/releases/download/v0.2.26/Inkstone-Android-0.1.16.apk">下载 Android APK</a>　·　<a href="#宣传片">观看宣传片</a>　·　<a href="#快速开始">快速开始</a>　·　<a href="#ai-智能体">AI 智能体</a>　·　<a href="#功能一览">功能一览</a>　·　<a href="#数据与隐私">数据与隐私</a></strong><br>
  <sub>Windows 10 / 11 x64　·　离线可写　·　GPL-3.0</sub>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/inkstone-workspace-dark.webp">
    <img src="docs/images/inkstone-workspace-light.webp" width="1180" alt="砚记的笔记和 AI 工作台：左侧是笔记库，中间是项目记录，右侧是智能体和权限选择。">
  </picture><br>
  <sub>砚记实际界面 · 合成示例笔记 · 未向模型发送内容</sub>
</p>

## 宣传片

**《开场前的最后一件事》** · 1 分 12 秒

从整理活动资料，到让 AI 找出签到提醒，再确认写回笔记。视频使用砚记实际界面，AI 回复与远端同步为演示。

https://github.com/user-attachments/assets/20c95714-b2c7-4ebf-b7ea-4547175e9c50

## Windows 0.2.26 · Android 0.1.16

本版减少网络交互，而不是缩短超时或跳过校验：WebDAV 在同一轮检查中直接读已枚举的不可变清单代次；仅查看已有库时不再重复扫描；WebDAV / S3 上传单个原件时不重复验证同一入口。常规删除、移除少量附件引用与空目录在具备可恢复历史时可自动处理，批量或冲突仍须确认。开关位于「设备与连接选项」。

Windows 0.2.25 可查看新版本提醒。**提醒不等于自动安装**：先备份，在所有会话退出砚记（含托盘），再手动覆盖安装，不必卸载。正文全选后在选区内右击保留选区；代码块换行是本机显示设置，统一即时生效，不改变笔记或触发同步。

打开 **设置 → 同步与备份 → 多端同步**。旧版定时及启动同步在新引擎运行前停止，加密设置留存在本机；不会清空笔记、旧凭据或已授权的新版连接。已有新版连接仍按原先的恢复、暂停和确认设置运行。如果从未连接新版，**未连接不等于丢失数据**：先核对本机内容，再加入其他设备已有的新版库，或在独立的新位置创建。旧增量清单不是新版库，不会被直接导入或覆盖。接管若遇磁盘或权限错误，可在本页重试；本机备份与同步分开。

核对正文时，Windows 一次只向原生同步服务读取一项。设置会显示本轮正文进度；待处理数未定不代表没有差异。远端长时间没有返回时，本轮会结束并保留已核实的数据。可暂停或在服务恢复后重试，不需要断开连接、清库或去掉校验。未经确认的写入不会自动重发。

桌面端把笔记记录与目录分开统计。“笔记记录”还包括回收站、本机没有的远端笔记和须保留的删除记录，并非侧栏在用篇数。若写入停在最后一条，展开「查看脱敏诊断」即可复制阶段、原因代码和计数，不含正文、标题、库编号、连接地址或凭据。看到“暂存正文失败”时先按原因处理；若设备清单写入的响应中断，先用只读核验确认结果，不会盲目重传；仍无法确认时，本机会暂停自动任务，重开后仍暂停。服务恢复后在同一处点「继续同步」：先重新核对，不要删库或反复上传。

同一篇笔记只因尾部的无格式空白或内部块标识不同，不再反复产生冲突副本。原文、附件和真正的格式差异仍保留。已有副本不会自动删除。[完整更新记录](CHANGELOG.md)。

如果正在使用 0.2.23，开启更新检查后可收到新版提醒，但旧程序不能验证应用内下载和安装。**请先备份**，退出旧版后手动运行本页的安装程序；便携版解压到新目录并保留旧目录。不要卸载、清理配置，或将以前的独立验收版当作正式升级包。此前已关闭自动检查的用户不会被强制开启。

## 快速开始

**[安装版 EXE](https://github.com/Congee55/Inkstone/releases/download/v0.2.26/Inkstone-0.2.26-Setup-x64.exe)** · **[便携版 ZIP](https://github.com/Congee55/Inkstone/releases/download/v0.2.26/Inkstone-0.2.26-Windows-x64.zip)** · [SHA-256](https://github.com/Congee55/Inkstone/releases/download/v0.2.26/Inkstone-0.2.26-SHA256SUMS.txt) · [对应源码 ZIP](https://github.com/Congee55/Inkstone/releases/download/v0.2.26/Inkstone-0.2.26-Source.zip) · [其他发布文件](https://github.com/Congee55/Inkstone/releases/tag/v0.2.26)

1. 在 Windows 10 / 11 x64 上运行安装版，或完整解压便携版后打开 `Inkstone.exe`。需安装 Microsoft Edge WebView2 Runtime。
2. 打开砚记，用一个空的本机笔记库开始试写。不需要账号，也不用先配置 AI。
3. 想使用 AI 时，再配置模型并添加本轮要看的资料。

已安装 Windows 0.2.24？本版可在已开启的更新检查中提示。先做备份，彻底退出砚记，再运行新安装包；不要卸载或删除配置。便携版建议解压到新目录。

本次 Windows 发布包未签名，Windows 可能提示未知发布者。请从此仓库下载并核对 SHA-256。

**Android 0.1.16（code 17）**：[下载原签名 APK](https://github.com/Congee55/Inkstone/releases/download/v0.2.26/Inkstone-Android-0.1.16.apk) · [SHA-256](https://github.com/Congee55/Inkstone/releases/download/v0.2.26/Inkstone-Android-0.1.16-SHA256SUMS.txt) · [对应源码](https://github.com/Congee55/Inkstone/releases/download/v0.2.26/Inkstone-Android-0.1.16-Source.zip)。0.1.15、0.1.14 与 0.1.13 的正式用户可直接覆盖安装，**不要卸载**。更早的独立包名请按[迁移指南](android/MIGRATION.md)备份导入。

<details>
<summary>在 Windows 上从源码构建</summary>

需要 Python 3.11+、Node.js 24、npm、Go 1.27.5 和 WebView2 Runtime。取得上一版公开源码输入并核对 SHA-256，见[完整构建说明](renderer/README.md)。在仓库根目录打开 PowerShell：

```powershell
cd app
$env:INKSTONE_LEGACY_SOURCE = 'C:\downloads\Inkstone-0.2.23-Source.zip'
.\scripts\win-build.ps1
```

运行 `app/dist/Inkstone.exe`（从仓库根目录计）。本地构建默认未签名；哈希校验不能代替发布者签名。

</details>

## AI 智能体

问答和执行分开。想回顾一个决策，可以在「对话」里引用两篇记录，问「当时为什么没有选方案 B？」；想把结论整理成一小节，再切换「智能体」，指定写回哪篇笔记。

- **先选资料。** 可以引用笔记、选文和支持的本机附件；不添加引用时，这次任务不会自动读你的笔记库。
- **再定权限。** 「只读模式」不改原文；「全部确认」可以先看修改预览。有撤销记录的操作可以撤回。
- **模型按需接入。** 使用 AI 需要配置所选模型；智能体另需本机 OpenCode。不配置仍可正常写笔记。

<p align="center">
  <img src="docs/images/showcase/ai-workbench.webp" width="1080" alt="AI 工作台对引用的示例笔记生成修改预览，等待用户点确认执行。"><br>
  <sub>虚构演示笔记 · 模拟模型结果 · 停在修改预览，未执行写入</sub>
</p>

## 功能一览

砚记起于一个读研时的需求：文献、实验记录和数据分析常常并行，要能在一处记下过程、找回依据、跟进没做完的事。常用工具直接内置，装好就能开始写，不需要先搭一套插件。

### 笔记管理

用文件夹、标签和星标把笔记放在找得到的地方。日常写作可以开多个标签页；项目结束时，在笔记库中多选几篇，一次移动、打标签或加星标。需要追溯结论时，再沿双链回到原始资料。

<details>
<summary>查看示例主页与笔记管理截图</summary>

![松岚书店的项目首页：左侧是分类笔记，正文有活动安排、折叠记录和待办](docs/images/showcase/project-home.webp)

![在笔记库中选中三篇笔记，打开移动、星标和标签等批量操作](docs/images/showcase/note-management.webp)

</details>

### 日记与任务清单

- **日记按月归档。** 点击「今日笔记」或按 `Alt + 3`，直接跳到当天；同一个月写在一篇笔记里，最新一天在最上面。
- **任务写在原文里。** 按 `Alt + 4` 汇总各篇笔记里的待办，切换「未完成 / 已完成」，点一项就能回到它所属的笔记。

<details>
<summary>查看按月日记与跨笔记任务清单</summary>

![十二月日记按天分节，最新日期在上](docs/images/showcase/monthly-journal.webp)

![跨笔记任务清单可以按完成状态筛选，并显示每项任务来自哪篇笔记](docs/images/showcase/task-list.webp)

</details>

### 模板、折叠块与代码块

内置日记、阅读笔记、会议纪要和项目复盘模板，也可以新建、编辑自己的模板，或让 AI 根据描述起草，查看预览后再采用。模板在光标处或选区末尾插入，保留原文，可撤销。长篇记录可以把细节收进折叠块；长代码可右键设置显示高度（0 为不限高），超出时在块内滚动，复制仍会取得完整代码。

<details>
<summary>查看模板、折叠块和代码块截图</summary>

![插入模板面板，含四个内置模板与两个自定义模板](docs/images/showcase/templates.webp)

![两个自定义折叠块分别为收起与展开状态](docs/images/showcase/collapsible-blocks.webp)

![右键代码块，设置显示高度为八行](docs/images/showcase/code-block-height.webp)

</details>

### 附件、导出与分享

可以把实验图片、PDF 和其他资料附在相关笔记里，常见格式可在应用内预览。单篇笔记可以导出为 Word（DOCX）、PDF、Markdown 或离线 HTML。想发给别人时，可以先查看离线副本；需要公开链接时，再按[分享服务说明](app/docs/砚记分享服务.md)单独部署，不用公开整个笔记库或备份。

### 同步与本机 Git

不启用同步也能独立使用。需要同步时，可配置自己的 WebDAV 或 S3/R2 目标；也可以用本机 Git 保留版本。拉取和恢复前先查看待合并变更。开启自动同步后，只上传已保存的新增和编辑；遇到远端版本变化或本机删除时暂停，留给你手动核对。

<details>
<summary>查看本机 Git 恢复预览与自动同步暂停</summary>

![本机 Git 的恢复预览，显示两项待确认的合并变更](docs/images/showcase/sync-preview.webp)

![模拟远端版本变化后自动同步暂停，提示只上传已保存的笔记](docs/images/showcase/sync-paused.webp)

两图使用模拟数据，未连接或修改真实同步服务。

</details>

<details>
<summary>查看砚记宣传封面</summary>

![砚记 Inkstone 宣传封面：在本地写笔记，让 AI 整理资料](docs/images/showcase/inkstone-promo-cover.webp)

</details>

## 数据与隐私

- **默认保存到本机。** 可以查看或选择笔记库目录，并备份笔记和附件原件。
- **云同步由你开启。** 不开同步也可以用。启用后，数据发往你配置的服务，而不是绑定砚记的云端。
- **外部 AI 是可选的。** 使用外部模型时，问题、选中的内容和本轮所需上下文可能发送给该服务商。发送前请核对引用范围。

## 反馈与许可

欢迎[提交问题或建议](https://github.com/Congee55/Inkstone/issues)。反馈时请写明系统版本、复现步骤与预期结果；贴截图或日志之前，请遮住笔记内容、路径和密钥。

项目代码采用 [GNU GPL v3](LICENSE)。第三方依赖、素材说明及构建方式见[对应源码与构建](app/docs/对应源码与构建.md)。

感谢 [LINUX DO](https://linux.do/) 的佬友分享开发经验，也欢迎来提使用反馈。
