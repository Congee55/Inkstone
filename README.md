<p align="center"><img src="docs/images/inkstone-logo.png" width="78" height="78" alt=""></p>

<h1 align="center">砚记 · Inkstone</h1>

<p align="center">
  <strong>笔记留在本机。需要时，让 AI 帮你读资料、整理成文。</strong><br>
  Windows 本地笔记软件，内置可授权的 AI 智能体。
</p>

<p align="center">
  <strong><a href="https://github.com/Congee55/Inkstone/releases/download/v0.2.23/Inkstone-0.2.23-Setup-x64.exe">下载 Windows 安装版</a>　·　<a href="#快速开始">快速开始</a>　·　<a href="#ai-智能体">AI 智能体</a>　·　<a href="#数据与隐私">数据与隐私</a></strong><br>
  <sub>Windows 10 / 11 x64　·　离线可写　·　GPL-3.0</sub>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/inkstone-workspace-dark.webp">
    <img src="docs/images/inkstone-workspace-light.webp" width="1180" alt="砚记的笔记和 AI 工作台：左侧是笔记库，中间是项目记录，右侧是智能体和权限选择。">
  </picture><br>
  <sub>砚记实际界面 · 合成示例笔记 · 未向模型发送内容</sub>
</p>

## 快速开始

**[安装版 EXE](https://github.com/Congee55/Inkstone/releases/download/v0.2.23/Inkstone-0.2.23-Setup-x64.exe)** · **[便携版 ZIP](https://github.com/Congee55/Inkstone/releases/download/v0.2.23/Inkstone-0.2.23-Windows-x64.zip)** · [SHA-256](https://github.com/Congee55/Inkstone/releases/download/v0.2.23/Inkstone-0.2.23-SHA256SUMS.txt) · [对应源码与依赖](https://github.com/Congee55/Inkstone/releases/tag/v0.2.23)

1. 在 Windows 10 / 11 x64 上运行安装版，或完整解压便携版后打开 `Inkstone.exe`。需安装 Microsoft Edge WebView2 Runtime。
2. 打开砚记，用一个空的本机笔记库开始试写。不需要账号，也不用先配置 AI。
3. 想使用 AI 时，再配置模型并添加本轮要看的资料。

本次发布包未签名，Windows 可能提示未知发布者。请从此仓库下载并核对 SHA-256。

<details>
<summary>在 Windows 上从源码构建</summary>

需要 Node.js 24、npm、Go 1.27.5 和 WebView2 Runtime。在仓库根目录打开 PowerShell：

```powershell
cd app
npm ci
.\scripts\win-build.ps1
```

运行 `app/dist/Inkstone.exe`（从仓库根目录计）。本地构建默认未签名；哈希校验不能代替发布者签名。

</details>

## 把笔记写成自己的资料库

会议记录、阅读划线和项目决定不必散落在多个服务里。砚记把每篇笔记及其附件保存在本机。你可以把结论连回原始讨论，日后不仅找得到结果，也能回到当时为什么这样决定。

## AI 智能体

问答和执行分开。想回顾一个决策，可以在「对话」里引用两篇记录，问「当时为什么没有选方案 B？」；想把结论整理成一小节，再切换「智能体」，指定写回哪篇笔记。

- **先选资料。** 可以引用笔记、选文和支持的本机附件；不添加引用时，这次任务不会自动读你的笔记库。
- **再定权限。** 「只读模式」不改原文；「全部确认」可以先看修改预览。有撤销记录的操作可以撤回。
- **模型按需接入。** 使用 AI 需要配置所选模型；智能体另需本机 OpenCode。不配置仍可正常写笔记。

## 数据与隐私

- **默认保存到本机。** 可以查看或选择笔记库目录，并备份笔记和附件原件。
- **云同步由你开启。** 不开同步也可以用。启用后，数据发往你配置的服务，而不是绑定砚记的云端。
- **外部 AI 是可选的。** 使用外部模型时，问题、选中的内容和本轮所需上下文可能发送给该服务商。发送前请核对引用范围。

## 反馈与许可

欢迎[提交问题或建议](https://github.com/Congee55/Inkstone/issues)。反馈时请写明系统版本、复现步骤与预期结果；贴截图或日志之前，请遮住笔记内容、路径和密钥。

项目采用 [GNU GPL v3](LICENSE)。
