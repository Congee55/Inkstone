# 砚记 Inkstone 源码

砚记是 Windows 本地笔记与 AI 工作台。产品介绍、使用提示和下载开放状态见[项目主页](../README.md)；此目录提供开发、重建和安装所需源码。

本树基于 0.2.22 开发为下一测试候选 0.2.23。公开候选移除了私人头像、旧样机动画，以及 Windows 二进制内嵌的 Microsoft SDK loader。捐赠图只随明确授权的私有交付提供；不含该文件的源码快照不渲染捐赠按钮。收款图由项目方单独提供用于应用内捐赠；程序代码的 GPL‑3.0-only 不视为对该收款图授予另行公开或再许可。没有更改项目自有代码的 GPL‑3.0-only 权利，也未声称此候选已发布或签名。Go/WebView2 宿主的纯 Go loader 和 COM 接线见 [本地依赖说明](third_party/go-webview2/00-PROVENANCE.md)。

## 重建

在本目录用锁定的 Node.js、npm 和 Go 工具链执行 `npm ci`。随后在 Windows 运行 `scripts/win-build.ps1` 或在 Linux 运行 `sh scripts/win-build.sh`，目标 Windows amd64、`CGO_ENABLED=0`。安装器构建使用 NSIS 3.11 和 7-Zip。Microsoft Evergreen WebView2 Runtime 由用户单独安装，构建和发布包均不附该运行时。

依赖取得、许可证、复核指令与 Windows 真机计划见[对应源码与构建](docs/对应源码与构建.md)。本目录不是已安装笔记库，不包含用户笔记、同步配置、私人二维码或原有版本历史。
