# Kirikae 本机控制 API v1

Windows · 2026-12-09。启动 AshBillProxy.exe，或用 --tray 只启动托盘与 API。关闭窗口后服务继续运行，退出托盘会停止服务和核心。完整字段、类型、枚举和响应见 [OpenAPI 3.1](openapi.json)。当前接口分两套数据，/action 会控制实际代理，/graph 与 /evaluate 只操作模拟画布。界面选框、缩放、搜索、弹窗属于本地视图，不改变后台。

## Agent 快速上手

在包目录用 PowerShell 运行。以下示例只改内存中的 Playground。示例把 host 命中改为直连，读取实际结果，最后按版本还原。另一客户端抢先写入会得到 409，这时先重读并比较，不要强行覆盖。

```powershell
$spec = ./api.ps1 openapi.json
$spec.paths.PSObject.Properties.Name
$old = ./api.ps1 graph
$patch = '{"rules":{"host":{"yes":"direct"}}}'
$new = ./api.ps1 graph -Method PATCH -Revision $old.revision -Json $patch
(./api.ps1 evaluate -Method POST).traces[0]
./api.ps1 'logs?topic=graph&after=0&limit=30'
./api.ps1 graph -Method PUT -Revision $new.revision -Json ($old.graph | ConvertTo-Json -Depth 20 -Compress)
```

脚本默认 GET，参数为相对路径、-Method、-Json、-Revision、-ProfileDir。输出是 PowerShell 对象，转 JSON 用 ConvertTo-Json -Depth 30。HTTP 失败会抛出状态和 JSON 错误。脚本禁用代理与重定向，不需要打开窗口。不要在 shell 历史、聊天或日志中粘贴订阅密钥。

## 连接和安全边界

仅监听 127.0.0.1 随机端口。服务把 UTF-8 JSON 的 origin 和 token 用当前 Windows 用户的 DPAPI 加密后写到 %LOCALAPPDATA%/AshBillProxy/api.bin。脚本自动解密。其他客户端用同一用户解密后访问 origin + /api/v1/ + 路径，带 Authorization: Bearer <token>。服务重启需重新读取。令牌等价于该用户的完整本机管理权限，含配置程序路径、启动核心和退出。仅授权可信的本机 agent，同一账户下没有细分角色。请勿对公网转发。Host 必须匹配，发送 Origin 时须同源。桌面子进程通过父进程管道获取地址，令牌不会进入进程命令行。

所有写入和试算都传 Content-Type: application/json。单次不超过 768 KiB，未知结构字段或多段 JSON 会被拒绝。下表路径都省略 /api/v1/。

| 方法和路径 | 输入 | 结果与副作用 |
|---|---|---|
| GET openapi.json | 无 | 机器可读契约，免 UI 自发现 |
| GET status | live=1 可选 | Phase、Problem、Selected、Settings、节点、剪贴板收集状态、回滚能力。live=1 且核心运行时带 Snapshot，按总字节降序 |
| POST settings/validate | 完整 Settings | 只校验字段、端口、路径格式和分流规则，不启动、不写盘、不检查实际可用性 |
| POST action | Action，见下表 | 成功返回 ok 和可选 failed。操作涉及真实系统，先明确授权。耗时调用不要自动重试 |
| GET samples | 无 | 8 个模拟输入，按页面顺序 |
| POST evaluate | {} 或 graph、connections | 无写入。返回 revision、draft、traces，各条含按顺序的 steps（id、hit）与 action。省略 graph 使用现图，省略 connections 使用样例。最多 1024 条 |
| GET graph | 可选 after=版本号 | 返回 revision、graph 和可选 client。版本相同时长轮询最多 18 秒，无变化返回 204，随后继续请求 |
| PATCH graph | If-Match 和局部对象 | 仅更新 start、fallback、rules 中指定的字段，不修改未提供的连接 |
| PUT graph | If-Match 和完整 Graph | 替换包含两套布局和理线点的整张图，返回新版本。不要把外层 revision 一起放进请求体 |
| GET logs/config | 无 | 当前会话日志策略 |
| PUT logs/config | 完整 LogConfig | 立即应用，缩减容量或保留时间时会淘汰旧事件 |
| GET logs | after、limit、topic、level | 按事件序号递增读取，可断点续读，见下文 |

### 实际代理操作

请求使用原有大小写，如 {"Op":"choose","Name":"节点名"}。Nodes 的 Updated 为 Unix 秒，Delay 为毫秒，负数代表测速失败。Snapshot 的流量为字节。状态接口不返回节点密码和订阅地址，但域名、进程、配置路径仍属敏感数据。

| Op | 参数及效果 |
|---|---|
| start | 启动当前节点，已有核心时保持运行。需要有效节点和核心文件 |
| stop | 取消在途工作并停止核心 |
| save | Settings 完整对象。从 status 读出后只改所需字段，先调用 settings/validate。覆盖整套设置，可能重启核心、修改开机启动和 UDP |
| rollback | 恢复 previous.bin，可能重启核心。先查 CanRollback |
| choose | Name，切换节点并保存 |
| remove | Name，移除节点。运行时不能移除最后一个节点 |
| measure | 可选 Name，省略时测全部。会发起实际测速。结果读 Nodes[].Delay |
| refresh | 重新获取订阅，可能重新加载核心 |
| import | Keys，按行提供 UCSS 链接。检查 failed 和后续 status.Failed，部分失败不可视为全部成功 |
| collect | 开始三分钟剪贴板收集，必须获用户授权 |
| stopCollect | 停止收集，保留待导入项 |
| clear | 停止收集并清空待导入项 |
| importCollected | 导入已收集项，失败项保留 |
| quit | 退出后台、托盘及窗口，关闭后需重新启动程序 |

Settings 包括 AutoStart、AutoCore、UDP 三个布尔值，Core 和 GeoDir 两条绝对路径，Port 1024–65535、DNSPort 1–65535（两者不同），RefreshHours 1–168，Region 与 Rules 字符串。Core 的文件名须为 mihomo.exe。规则每行三列，DOMAIN、DOMAIN-SUFFIX、IP-CIDR、IP-CIDR6 之一，接值及 DIRECT、REJECT、UCSS 之一。实际管理设置没有图版本保护，执行 save 前先重读，避免并发写入。

### 画布一致性

Graph 使用 start 指向首节点，fallback 是 reject（初始）、direct 或 proxy。rules 为固定 app、host、region 三个条件，kind 可选 process、suffix、geo、cidr。yes / no 及 start 为空字符串表示明确断开并走 fallback。PATCH 使用按 ID 索引的对象，PUT 使用 rules 数组。joints 用 joint1 等 ID 指向唯一去向，可有多个来源，最多 256 个。positions、portrait 必须覆盖入口 entry、所有条件、理线点和三个出口。节点坐标为画布单位。提交前校验全图，环路和非法引用拒绝整次请求。

If-Match 传 GET graph 返回的十进制 revision（裸数字）。X-Client-Id 可省略，或使用当前客户端自建的随机 UUID，不能复用其他客户端的标识。画布、日志策略和管理操作成功写入会推进版本。外部更新使画布丢弃未提交手势与本地撤销栈，按服务端最新图显示。取消拖拽不会隐式断线。GET、试算和自动日志追加不触发。画布在后台进程内保留，退出后重置，未写入 Mihomo。

### 滚动日志

```powershell
./api.ps1 logs/config -Method PUT -Json '{"level":"trace","capacity":4096,"maxAgeSeconds":1800}'
./api.ps1 evaluate -Method POST
$page = ./api.ps1 'logs?after=0&topic=graph&limit=50'
$page.items
./api.ps1 ("logs?after=" + $page.next + "&topic=graph")
```

默认 info、2048 条、86400 秒，容量 16–65536，保留 1–604800 秒。仅驻留内存，按容量和时间淘汰，重启清空并恢复默认策略。off 停止追加，error 记录失败，info 含服务、阶段、动作结果与图提交，debug 增加 API 路由、耗时和动作开始，trace 增加每个试算输入的规则命中路径及出口。没有抓包或明文载荷。topic 可筛 service、core、action、graph、api，level 精确匹配。事件不存请求体、令牌、节点名或订阅密钥。

after 为排他游标，默认 0。limit 默认 100，最大 1000。结果含 items、next、oldest、latest、dropped。即使筛选结果为空也按 next 续读。dropped 为 true 表示部分旧事件已经过期，不能假设历史完整。重启后从 0 读。

### 错误恢复

400 invalid_json / invalid_filter / invalid_cursor / invalid_client / unknown，检查输入。403 session / origin，核对本机身份与端口。415 content_type，使用 JSON。428 revision_required，先读 graph。409 conflict，读取最新图并重做局部修改。409 busy，检查状态再决定是否重试。422 invalid_graph 及 detail 表示未通过图检查，invalid_policy 表示日志参数超界，too_many_connections 表示需分批。管理动作可返回 key、fetch、settings、rules、files、node、save、previous、restore、core、port、check、udp、delay、off 等业务错误码，先检查实际状态。旧控制面板仍可使用 /api/status 与 /api/action，旧 action 的业务错误沿用 HTTP 200 加 error。
