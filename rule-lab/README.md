# Kirikae Proxy Playground

2026-12-09，首轮离线验证。首次克隆请先按[根目录说明](../README.md)构建预览，再用 Chrome 打开 [index.html](index.html)。页面从同目录载入样式、图标和 WebAssembly，独立离线预览的编辑只保留到刷新为止。

## 操作与验收

1. 选中 `gateway.discord.com`，青色路径经过 Discord.exe 和 discord.com，出口为代理。改选 `www.bilibili.com`，程序名判断未命中，转到 GeoIP，CN 命中后直连。选中 `example.test` 则触发拦截。
2. 选择一个条件节点，在右栏改匹配条件、值或分支，点「应用」。例如把 GeoIP 改成 IP 网段，填 `203.0.113.0/24`，命中后改为拦截。所有样例同时重算。输入 `203.0.113.0/45` 会停留在编辑状态。
3. 圆环是输入，三角是输出。可以从入口、条件节点或出口的任一端拖线。拖到目标节点可改去向，拖到另一个输出可换来源。每个输出只留一条线，多个来源汇入时分开显示输入圆环。松在画布空白处断开这一条，松在非法目标或按 Esc 取消。断线后整张图共用「未连接时」的出口，默认拦截。右栏可改选代理或直连，底部追踪会标出实际回退。
4. 左键拖空白处框选，右键拖动平移，滚轮缩放。Shift 加选，Ctrl 单击切换选中、框选减选。拖动任一选中节点即可整体移动。紫框只表示选中，青色连线和端口表示当前路径。单击画布空白处取消选择，右栏回到通用设置，顶部「如何操作」可查看键位。桌面横排与窄屏竖排各自保存节点坐标，共用规则。
5. 新接线时光带沿线扫过，点选样例时按路径依次播放。持续光点的密度和速度取自该样例的预设速率，拦截或零速率时停流。系统开启减少动态效果时只保留静态高亮。
6. 双击连线插入理线节点，拖动圆心调整走线。所有线汇在一个小圆点上，悬停时显示各条线的拖动点。其他分支可以接到同一个点，共用唯一输出。选中一个或框选多个理线节点按 Delete，所有进线直接接回下游，普通节点保留。理线点只影响画布走线，不增加匹配步骤。

## 规则匹配与隔离

[matcher.go](matcher.go) 的 CompileFrom 接收显式入口，Compile 仍默认从第一条规则开始。页面在传入匹配器前将空分支解析为选定的默认出口，画布保留断口。Go 校验条件、目标引用和环路，Evaluate 返回途经的节点、每一步是否命中及最终出口。Go 代码编译为 WebAssembly，在浏览器内直接执行。[页面脚本](app.js) 用同一份结果驱动连接列表、路径高亮与追踪栏。画布位置只影响展示。

- 发起程序按文件名匹配，忽略大小写。域名后缀按完整标签匹配，允许末尾的点。网段使用 Go net/netip，支持 IPv4 和 IPv6。GeoIP 只比较外部给定的两字母地区码。
- 八条模拟记录中的域名、进程、文档示例 IP、地区和速率均为预设数据。地区码由样例直接提供。匹配器只读传入的字段，缺失时走未命中分支。以后接入真实流量时，需对未知进程和未知地区单独确定策略。
- 此目录独立于正式程序的 web/ 和 dist/。页面仅允许同源请求，Go 入口只接收内存 JSON。测试用独立无头 Chrome 离线打开本地文件，检查了样例分流、错误值、撤销和重做、搜索、缩放、移动、拖线与逆向连线、桌面及窄屏布局。页面请求均为本地文件。

## 后端选型

本轮选用 **Go 规则匹配器 + WebAssembly 离线预览**。后续将进程识别、规则判断与协议转发分开，连接入口提供进程和目标信息，规则层给出路径，出口适配器负责转发。预览结果与将来代理核心实际报告的命中记录需要分别核对。

### Windows 连接入口

现有 TCP 入口由 Proxifier 转发，后续核心可能只看到转发进程。替代方案优先研究 Windows Filtering Platform（WFP）的 ALE 层。它能按应用标识判断连接归属。重定向到本地服务还涉及驱动、原始目的地址、避免重复接管以及退出恢复。后续实机验证应安排在独立环境，覆盖启动失败、断线与正常退出。[微软 ALE 文档](https://learn.microsoft.com/en-us/windows/win32/fwp/application-layer-enforcement--ale-) · [连接重定向](https://learn.microsoft.com/en-us/windows-hardware/drivers/network/using-bind-or-connect-redirection)

### 协议与依赖

- **Mihomo**。现有程序已经生成其配置，可作为后续迁移对照。它支持进程名、进程路径和 IP 网段规则。现有入口丢失的进程信息仍需在转发前获取。项目采用 GPLv3。[规则文档](https://wiki.metacubex.one/en/config/rules/) · [许可](https://github.com/MetaCubeX/mihomo/blob/Meta/LICENSE)
- **Xray-core 与 sing-box**。作为协议兼容性对照，以 v2rayN 的多核心支持为参考，逐项验证节点导入、参数保留和转发结果。Xray-core 采用 MPL 2.0，sing-box 采用 GPLv3 或更高版本。按项目的 MIT 优先目标，二者先作为对照候选。[v2rayN](https://github.com/2dust/v2rayN) · [Xray-core 许可](https://github.com/XTLS/Xray-core/blob/main/LICENSE) · [sing-box 许可](https://github.com/SagerNet/sing-box#license)
- **自有规则层**。当前匹配器只使用 Go 标准库。WebAssembly 运行时和 Lucide 1.8.0 图标沿用各自原始许可，随预览放在 generated/ 下。协议实现和操作系统驱动的选择须独立核对，最终单应用打包时还要处理各组件的许可与更新。

### 现有代码的接入点

[subscription.go](../subscription.go) 的 parseKey 将 ssconf 链接限制在 UCSS 域名和路径下。保留它作为专用导入器，其他订阅和独立节点各自解析、校验，再输出带协议类型的节点。避免直接放宽现有订阅下载地址的限制。

[store_windows.go](../store_windows.go) 的 Server 只保存一组主机、端口、加密方法和密码。[config.go](../config.go) 的 coreConfig 固定输出 ss，代理组名为 UCSS。接入其他协议时要分开保存节点来源、协议参数和出口标识。当前预览只返回 direct、proxy 或 reject，实际节点选择由后续出口适配器处理。

## 离线重建

在本目录使用 Go 1.26 或更新版本、Node.js 和已有的 lucide 模块。桌面迁移使用 Go 1.27.5。以 `-Go` 指定 go.exe，以 `-Modules` 指定包含 lucide 的 node_modules 目录。在本目录运行 [build-preview.ps1](build-preview.ps1)。脚本离线运行本目录的 Go 测试，仅编译 cmd/preview 为 WebAssembly，最后由 [bundle.cjs](bundle.cjs) 写入 generated/。直接查看已生成的页面只需要浏览器。

## 桌面接入边界

2026-12-09。正式窗口由 Wails v3 和 WebView2 承载。桌面画布通过 [sync.js](sync.js) 使用[本机 API](../API.md)。外部写入立即取消未提交的拖拽并重绘，断线必须显式写入空目标。独立 file:// 预览照常使用 Wasm。隐藏窗口已验证面板与画布加载，无头浏览器已检查外部写入保留或替换正在拖动的连线。未接管真实代理。
