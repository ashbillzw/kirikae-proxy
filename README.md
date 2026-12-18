<img src="assets/kirikae.svg" width="96" height="96" alt="Kirikae Proxy">

# AshBill's Kirikae Proxy

Kirikae Proxy 是面向 Windows 的可视化分流工具。当前优先开发 **Playground**，用模拟连接在节点图上编辑规则、回放路径，观察每条连接如何到达出口。

## 先试 Playground

在 Windows 上准备 Go 1.26 或更新版本、Node.js 和 npm。在仓库根目录用 PowerShell 执行以下命令。第一步获取图标依赖，构建和页面运行均可离线完成。

```powershell
go mod download
cd rule-lab
npm install --no-save --package-lock=false lucide@1.8.0
.\build-preview.ps1
Start-Process .\playground\index.html
```

[新版 Playground](rule-lab/playground/index.html) 在本地模拟八条连接。选中 `gateway.discord.com` 查看代理路径，切到 `www.bilibili.com` 查看直连，切到 `example.test` 查看拦截。双击函数节点可进入子图。编辑只保留到刷新，函数可以导出。无需启动代理。

桌面版继续使用 [原画布](rule-lab/index.html) 和既有的图同步 API。两版共用生成的 WebAssembly、图标和模拟连接，各自保留独立的图结构。

- [操作、测试与离线构建](rule-lab/README.md)
- [分流设计方案](分流设计方案.md) · 函数、流量插口和代理组的设计
- [开发目标与当前进度](中长期开发目标.md)

## 许可

自有代码采用 [MIT](LICENSE)。Go WebAssembly 运行时、Lucide 图标及其他第三方组件沿用各自许可。分发 Playground 时请随生成资源保留 Go 和 Lucide 的许可文件。

## Windows 桌面程序

正式管理面板和 Playground 都在 Wails v3 / WebView2 独立窗口内运行。沿用 `AshBillProxy.exe` 和 `%LOCALAPPDATA%\AshBillProxy`。

Windows x64 的本地代理管理程序。只在自己的机器上导入自己的 UCSS 链接。不要把会员链接、面板链接、节点配置或个人运行目录发给别人。

## 设计与边界

- 普通应用的 TCP 入口仍由 Proxifier 控制。程序不会修改 Proxifier 配置、系统代理、网卡 DNS、路由表或防火墙。不会停止已有的 UCSS、v2rayN 或其他进程。
- Mihomo 监听本机混合端口，处理 SOCKS5、HTTP CONNECT 和分流。默认端口为 44554，和 UCSS 同时使用时应在新程序里先选其他空闲端口。端口冲突时拒绝接管。
- 对公网 443 和 8443 端口的 TLS 连接，若能识别握手中的主机名，核心会按该名称连接，以免沿用错误的本地解析结果。回环和常用局域网地址排除在外。没有可识别域名的连接仍依赖原始目标。
- 可选的 ProxiFyre 只配置普通 UDP。默认关闭。它不是 Proxifier 的下游，运行后会影响其他应用的 UDP。要求 Windows Packet Filter 驱动已单独安装，程序不会安装、卸载或更改驱动。
- 管理网页只访问自己的回环 API。关闭窗口不停止程序，右击托盘可以切换节点、刷新、启停和退出，双击重新打开面板。操作面板有控制本机核心和启动项的权限，请勿分享其访问地址。
- 首次运行不自动启动核心、不开机自启、不接管 UDP、不读取剪贴板。每台机器单独配置。没有预置服务器、个人目录、个人域名规则或默认会员账号。

## 构建与分发

使用 Windows x64、WebView2 Runtime、Go 1.26+、Node.js 和 npm。首次在根目录运行 `go mod download` 和 `npm install --prefix rule-lab --no-save --package-lock=false lucide@1.8.0`，再运行 `.\build.ps1`。可用 -Go 指定 go.exe。构建离线生成 Wasm 及桌面资源，输出 dist/AshBillProxy.exe 和 ZIP，包内含接口文档、客户端与许可。Mihomo、驱动和订阅需自行配置。

默认打开管理面板，--playground 首次启动直接打开画布，--tray 只启动后台。托盘打开窗口或聚焦现有窗口。控制面板第 07 项与画布顶栏可互相切换。正式后台与窗口分别运行，纯浏览器离线预览不依赖桌面。模拟图仍不控制真实代理。

[本机 API 与 agent 操作手册](API.md) · [OpenAPI](openapi.json) · [PowerShell 客户端](api.ps1)。令牌由 Windows DPAPI 保护，授权范围是当前 Windows 用户。仅把本机操作权限交给可信客户端。

可按以下结构自行放置依赖，也可在设置页改用本机已有的核心和数据目录。

```text
AshBillProxy.exe
bin/
  mihomo/
    mihomo.exe
  geoip.dat
  geosite.dat
```

默认优先查找旁边的 bin，其次查找程序附近及系统安装目录下的 v2rayN\bin。设置中的「核心路径」应指向可信的 mihomo.exe，「数据库目录」指向同时包含两个 dat 文件的目录。当前按 Mihomo v1.19.24 的接口设计。核心启动前将两份数据复制到独立的本地目录，不修改 v2rayN 文件。请在来源更新数据后重新启动核心。使用的规则集需要包含 cn 和 bilibili。

## UCSS 导入

1. 在浏览器中登录 UCSS，在服务详情找到 Individual Servers。不要点 Reset All Server URLs。
2. 打开「订阅」，点「开始收集」。回到网站依次点需要的节点。核对面板上的节点名，再点「停止收集」和「导入」。导入本身也会停止收集。
3. 也可以每行粘贴一个 ssconf 链接，点上方的「导入」。同名节点会更新，已有其他节点保留。首个成功导入的节点默认选中，后续可切换。单个配置最多 128 个节点。
4. 收集只在开启后的三分钟内检查**新复制**的文本，超时停止，不自动导入。只暂存符合 UCSS 主机、路径和格式约束的链接，同名保留最后一次。点击过快或网站未写入系统剪贴板时可能漏项，以收集列表为准。「清空」会丢弃临时列表，但不清除 Windows 剪贴板或其历史。退出也会丢弃暂存。
5. 导入时去掉名称片段，通过 HTTPS 获取配置。支持本次 UCSS 的标准 Shadowsocks JSON 和常用 AEAD 算法，不执行下载的脚本或整份远程配置，不通过第三方转换站点。未支持的前缀、插件和其他格式会拒绝。部分失败时保留旧配置，收集列表中保留未成功的项目。

## 网络设置

- 启动后使用本机混合入口 `127.0.0.1:44554` 或自行指定的端口。Proxifier 继续使用原应用豁免和回环直连，需将实际 Mihomo、管理程序、ProxiFyre 排除在代理链之外。明确需要由 Mihomo 判断的域名别在 Proxifier 中先行截走。修改 Proxifier 前单独备份原配置。切换仍由用户操作。
- 核心默认提供 `127.0.0.1:1053` 的 TCP/UDP DNS 服务，采用真实地址模式，使用阿里 DNS 和 DNSPod。系统不会自动使用这个非标准端口。若希望交给 Windows DNS，需另行规划端口 53、原 DNS 备份和故障恢复。不要直接把系统 DNS 指向会随托盘退出的服务。ProxiFyre 的全局 DNS 功能保持关闭，应用自带的 DoH 不受本地 DNS 设置保证。
- UDP 非必需。若启用，需自行将完整的便携版 ProxiFyre 2.8.0 放在 `%LOCALAPPDATA%\AshBillProxy\udp\`，其中包含 ProxiFyre.exe。仅使用这个专用副本。启用时会生成旁边的 app-config.json 并备份上一份至 .bak。管理程序用 --allow-not-admin 在普通用户权限下启动它，不要和已有 ProxiFyre 服务同时运行。保护进程或无法识别归属的流量可能直接放行。两套驱动共存、IPv6 和 UDP 转发尚未验证。
- 核心配置使用 IPv4 优先的 DNS 策略，未全局禁用 Windows IPv6。公网 UDP 443 拒绝规则仅对进入核心且没有提前匹配其他规则的连接生效。未开启 UDP 接管时，系统应用的 UDP 不会自动经过本程序。
- 自定义规则每行三项，支持 DOMAIN、DOMAIN-SUFFIX、IP-CIDR、IP-CIDR6，出口为 DIRECT、UCSS、REJECT。用 # 开头可写注释。顺序为本地地址豁免、自定义规则、端口 53、拒绝 UDP 443、B 站域名、中国域名、中国 IP、UCSS。域名嗅探不解密 HTTPS，域名不可见时只能依靠可用的目标信息。
- 「连接」只展示核心收到的连接，进程归属取自核心。上一级转发可能丢失原始应用信息，此时保留空值。概览中的地址表示本机监听入口，不能证明 Proxifier 已经指向它。流量统计从当前核心启动后开始。

## 持久化和恢复

程序的私有目录为 `%LOCALAPPDATA%\AshBillProxy`。settings.bin 和 previous.bin 使用当前用户的 Windows DPAPI 加密。移除的旧节点可能仍存在于上一版加密备份中。DPAPI 不能防止同一 Windows 登录身份下的恶意软件。核心配置通过标准输入传递，管理程序不打印密钥、原始响应或运行配置。第三方程序可能生成自己的日志或缓存，勿分享运行目录。

核心启动先读缓存，后台按设置刷新。节点内容未变时不重启核心。配置或节点发生实质变化时会校验并重启，已有连接可能中断。运行时应用失败将尝试恢复旧配置。「回滚」恢复上一次加密配置，不能回滚外部安装的驱动、Proxifier 或 Windows 网络设置。

每分钟向当前节点执行一次 HTTPS 探测，连续失败三次优先选择同地区可用节点，再尝试其他节点。优先地区用节点名前缀匹配，留空时用当前节点的首个单词。测速地址为 www.gstatic.com/generate_204，访问该站点失败不必然表示整个节点离线。所有节点失败时不会将 UCSS 出口改成直连。上游 Proxifier 的冗余链和程序退出后的流量不受这一规则控制。

进程守护仅管理自身启动的子进程。进程意外退出后尝试有限次数恢复。退出程序会关闭这些进程。需要恢复原环境时，先在上游恢复可用的代理入口，再停止本程序。不要在唯一的远程维护链路上直接切换。
