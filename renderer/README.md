# 从可编辑源码重建离线编辑器

Windows x64 已用 Python、Node.js 24/npm 和 Go 1.27.5 复验。桌面宿主代码在 `app/`，同步引擎与适配器在 `sync-core/`、`sync-adapters/`。此目录是**实际用于发版的前端构建路径**，不需要内部测试包、用户配置、测试主机、密钥或旧生成页面。

1. 从[0.2.23 的官方发布页](https://github.com/Congee55/Inkstone/releases/tag/v0.2.23)下载 `Inkstone-0.2.23-Source.zip`，SHA-256：`865d2ff034cc417c6b2861289cf08924e42c1e84b805923364f2ff9e5c8eea45`。构建会重新编译其中的可编辑源，验证其页面与最初移动底稿完全一致；不使用来源不明的预编译结果。
2. 在仓库根目录运行：

   ```powershell
   $env:INKSTONE_LEGACY_SOURCE = 'C:\downloads\Inkstone-0.2.23-Source.zip'
   python -X utf8 renderer/rebuild.py
   # 如需同时导出移动页面，加 --mobile-out <输出路径>。npm 锁定包已在缓存时可加 --offline。
   ```

   或在配置好同一环境变量后运行 `app/scripts/win-build.ps1`，一次生成页面、PE 资源和 x64 Windows 主程序。制作安装包需要 NSIS 3.11、完整 7-Zip（可用 `MAKENSIS`、`SEVENZIP` 指定路径），然后从 app 目录运行 `python scripts/installer/build.py`。本发布不要求或附带任何私钥。

3. `base-files.json` 给出历史基底的可读源码映射及完整性哈希；相同文件从当前项目复用。维护者主动修改基底时，应审查并更新该映射。`layers` 里的 JS、CSS、Python 和少量原生接口上下文是后续各步的首选输入。构建器在一次性目录依序执行，保留 CSP，拒绝缺失或重复的替换点；不会运行旧的测试驱动，不改动工作区中的原生代码或任何笔记库。`c35-sources` 保留下一步需要的两个可编辑合并模块。

4. 桌面页预期 SHA-256：`3f8d9f81e47398197c2ec3556b349bb81102a9dd2561175a139e3b204a9d3103`。移动页：`d953be42aa8157a51c08b43f6a3e2998190501c867e8682baacec6d9795f7cee`。发布新编辑改动时应先独立审查产物，再更新这些断言；不要取消完整性检查。

R43 保留原版本种子 package/lock 于 `seed24/`，前序校验完成后再按当前 `app/package.json` 写入 Windows 界面与诊断版本，验证并更新 CSP 哈希；Android 版本来自对应 APK 元数据。
