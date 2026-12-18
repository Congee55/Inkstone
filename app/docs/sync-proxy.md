# 砚记：同步、Git 与代理

在「设置 → 网络与代理」配置全局方式，再按需要调整各服务。WebDAV、对象存储、GitHub、Gitee 各自使用独立策略。同一主机既可提供 WebDAV 也可提供对象存储，所以按服务而非域名选策略。R2 按 S3 兼容接口处理，区域未填时仍从 R2 端点识别为 `auto`。

- **手动和定期同步共用策略。** 新请求、重试和已打开服务的下一次请求均重新选路。代理改动后不再复用上一配置的空闲连接，正在传输的响应继续使用原连接。代理连接失败不自动尝试直连。对同一目标执行诊断中的直连比较，属于另一次由用户发起的测试。
- **应用不会配置 Git 全局代理。** 本机 Git 只用 Go 在砚记自己的裸库中读写对象、提交和引用，不执行 git.exe、远端 push/pull 或凭据助手。因而没有需要注入代理参数的本机 Git 子进程。托管 Git 走相应平台的 HTTPS API。GitHub 增量操作涵盖 Git Data API；Gitee 仍限旧版快照检查和读取，没有把它改为多文件增量写入。
- **网络与数据安全。** 登录信息只发往原 HTTPS 目标；代理认证在隧道握手使用，不加到同步对象请求。拒绝自动跳转，保留 TLS 校验、签名和条件请求。代理端口连通不代表目标可访问。连接超时受网络设置和原有服务/任务时限共同约束，不会将附件传输总时长缩短为代理握手超时。
- **如何看错误。** 在同步诊断里，`proxy_config` 表示策略或系统代理配置不可用，`proxy` 表示连接或握手失败，`proxy_timeout` 表示代理建立超时，`proxy_auth` 表示代理认证失败。HTTP CONNECT 的 407 是代理拒绝，不是 WebDAV 账号错误；检查本地客户端、端口和代理认证后重试。SOCKS5 认证失败不伪造 HTTP 状态码。认证和配置错误不会自动反复重试。日志只保留规定字段，不记录访问路径、用户名、密码、令牌或服务端返回的自由文本。
- **PDF 原件。** 初次同步需上传并回读原件做完整性核验，后续未变化的附件按现有协议复用。看到下载流量不等同于重复上传。代理不能消除完整性校验所需的传输，实际速度受代理和服务端影响。

## 代码入口

| 文件 | 作用 |
| --- | --- |
| `sync_remote.go` | 保留同步专用网络参数，绑定统一策略；兼容旧快照、目录探测和增量检查。 |
| `sync_delta_http.go` | WebDAV、S3/R2 的增量读写、校验、清单和定期任务使用同一策略，不叠加代理。 |
| `sync_hosted_git.go`、`sync_delta_github.go` | GitHub/Gitee 的旧版读取和 GitHub 增量 API 绑定独立策略。 |
| `sync_diagnostics.go`、`sync_delta_transport.go`、`sync_progress.go`、`src/sync-progress.js` | 分类、重试判定、诊断白名单、真实代理 HTTP 状态及中文显示。 |
| `sync_proxy30_test.go`、`sync_renderer_fixture_test.go` | 本地代理和 TLS 集成测试；故障注入期间允许独立读取定期状态，避免只读轮询阻塞释放信号。 |

## 验证范围及复测

Linux amd64、Go 1.27.5。在空白临时库执行；以下命令在完整的项目根目录运行。浏览器用已安装的 Playwright Chromium 或设置 CHROMIUM_PATH；竞态检测仅用于测试而非 Windows 构建。

```sh
CGO_ENABLED=0 go test -count=1 -v -run '^TestInkSync30' .
CGO_ENABLED=0 go test -count=1 -run 'Test(Ink|Dav|Delta|Sync|Hosted|S3)' .
CGO_ENABLED=1 go test -race -count=1 -run '^TestInkSync30' .
node scripts/build.mjs
for f in tests/sync-*.cjs; do node "$f" || exit 1; done
CGO_ENABLED=0 node tests/sync-native-e2e.mjs
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go test -c -o sync-windows.test.exe .
```

- 本地 TCP 套接字真实建立 HTTP CONNECT 或 SOCKS5 隧道，另一端是受测试证书保护的回环 HTTPS 服务，不是对实际云厂商的联调。WebDAV、S3 通过有认证的 HTTP 代理，R2 通过 SOCKS5。合成的单页 PDF 1.4 长 1,049,050 字节，SHA-256 为 `731f066dfe7325e69c5505d53a3c39c33d5ad8c0120a7640555a2557422b148d`。实测三组均仅上传一次，同步后字节完全一致；重复同步和定期发布笔记改动不重复传原件。检查了请求的条件头、长度、S3 载荷哈希和签名相关字段，但未使用厂商账户验证签名。
- 固定 API 域名只作为请求中的目标名；拨号器只允许连接本机测试代理。检查了 GitHub/Gitee 私有库与分支读取、GitHub v2 测试 blob 写入、自定义认证、代理凭据热更新、407 不重试/不直连、日志脱敏、拒绝重定向和端到端取消。Go 核心代理专项与竞态测试均通过；同步相关回归筛选共 82 个顶层测试通过。浏览器五组同步套件通过。
- Windows 交叉编译只证明可编译，不代表真实 Windows 运行。未使用真实账号、生产笔记、Clash Verge、Mihomo、v2rayN、Windows 系统代理或真实托管 Git 服务进行该组测试；不据此推断实际外网速度或连接成功率。
