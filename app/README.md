# 0.2.24 桌面构建

**当前版本按 [根目录说明](../README.md) 和 [可复现前端构建](../renderer/README.md) 构建。** 旧版应用只能提示新版，不会静默安装。以下为项目演进和 0.2.23 基线的历史资料，不是本版本的发版结论。

# 砚记 Inkstone 源码

砚记是 Windows 本地笔记与 AI 工作台。产品介绍、使用提示和下载开放状态见[项目主页](../README.md)；此目录提供开发、重建和安装所需源码。

此源码对应砚记 0.2.23。Windows 二进制不再内嵌 Microsoft SDK loader。「关于与更新」保留项目方指定的头像、月下寄愿动画和捐赠图。头像、动画中的设计样机图与收款图由项目方提供，用于砚记界面；程序代码的 GPL‑3.0-only 不授予这些素材的单独再许可。项目自有代码仍按 GPL‑3.0-only 许可。本发行安装包未签名。Go/WebView2 宿主的纯 Go loader 和 COM 接线见 [本地依赖说明](third_party/go-webview2/00-PROVENANCE.md)。

## 重建

在本目录用锁定的 Node.js、npm 和 Go 工具链执行 `npm ci`。随后在 Windows 运行 `scripts/win-build.ps1` 或在 Linux 运行 `sh scripts/win-build.sh`，目标 Windows amd64、`CGO_ENABLED=0`。安装器构建使用 NSIS 3.11 和 7-Zip。Microsoft Evergreen WebView2 Runtime 由用户单独安装，构建和发布包均不附该运行时。

依赖取得、许可证、复核指令与 Windows 真机计划见[对应源码与构建](docs/对应源码与构建.md)。本目录不是已安装笔记库，不包含用户笔记、同步配置、私人二维码或原有版本历史。
