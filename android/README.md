# 砚记 Android：新的独立应用

[Windows / Android 统一下载页](https://github.com/Congee55/Inkstone/releases/tag/v0.2.24)提供原签名 0.1.13 APK、该 APK 对应的源码和校验和。历史构建仍固定在 `android-v0.1.13`；此修订改变了共享同步核心，未更换已签发 APK。要复现该 APK 的工作程序与签名构建输入，请从该历史标签构建；本提交生成的是新候选工作程序，不能当作已发布 APK 的来源。

发行版本 **0.1.13 / versionCode 14**，正式应用 ID **`io.github.congee55.inkstone`**。旧正式应用 `io.github.congee55.inkstone.android` 可保留并与它共存；安装新包不会覆盖、自动接管或删除旧笔记。Java 源码的 namespace 沿用历史名称，与安装包 ID 不同是有意设计。正式发行标签为 `android-v0.1.13`，APK 与公开的签名指纹、SHA-256 对应。已在 Android 15 隔离模拟器通过旧正式版 → 新正式版的完整 ZIP 副本迁移与回退检查；没有测试真机或真实账户。Windows 发布线不变。

## 从可编辑源重建

1. 使用 Go 1.27.5、Android NDK r28c、Python 3、已配置好的 Node/npm；按 [renderer 构建说明](../renderer/README.md) 获取并核对既有公开 0.2.23 源码基底。renderer 的可编辑输入在本仓库的 `renderer/`；Android 使用的两个架构的同步 worker 从 `sync-adapters/cmd/inkworker`、`sync-core` 编译，不下载闭源二进制。Java 与冷备份读取代码在 `android-shell/app/src/main/`。
2. Windows PowerShell 在仓库根目录运行（路径需替换）：
   ```powershell
   & .\android\build-inputs.ps1 -Ndk 'C:\path\to\android-ndk-r28c' -LegacySource 'C:\path\to\Inkstone-0.2.23-Source.zip'
   ```
   本机已有 npm、Go 所需缓存时可附加 `-Offline`。脚本使用公开的首选源重建移动页面和两个 ABI；输出须与 本提交的 [source-inputs38.json](source-inputs38.json) 三个 SHA-256（已签发 APK 的原始输入仍见 [version.json](version.json)） 完全一致。生成的 HTML、原生二进制、APK 和私有签名文件不进 Git。
3. 使用 JDK 21、Android SDK Platform 35 / Build Tools 35.0.0、Gradle 8.9、AGP 8.7.3。从 `android/android-shell` 运行 `gradle :app:assembleDebug` 可生成**另一个 ID** 的开发包，不是正式分发。正式命令为 `gradle --no-daemon --no-build-cache --no-configuration-cache :app:assembleRelease`；没有项目外的原发行身份或公开证书不匹配时构建会拒绝签发。仅维护者在受控本机安全提供路径、别名和密码；不得将私钥、签名配置或密码放入仓库和命令行。再次核对 `apksigner verify --verbose --print-certs`、包名、版本及最终安装包载荷。
4. [新正式身份的公开证书 SHA-256](android-shell/signing-release.sha256)：`97581ad0245aab289d954c22212df08d12486af188ef7dc8f727d979909cc0e7`。它不是旧身份或测试证书，不能给旧应用做覆盖升级。若将来更换证书或应用 ID，需要重新评估兼容性，不能取消现有守卫。

Android 项目自身遵循根目录 [GPL-3.0](../LICENSE)。离线编辑依赖见 `renderer` 与 [KaTeX 声明](licenses/KaTeX.txt)，Android 依赖见 [第三方说明](licenses/README.md) 和 Gradle 固定依赖。Google Play services 的账户功能依赖相应服务及其条款；更改包名和签名后如需配置 Android OAuth 客户端，应由服务所有者为新 ID 和证书另行注册。不能保证旧授权仍然有效。

迁移须由用户确认：[保留旧版的数据迁移检查清单](MIGRATION.md)。
