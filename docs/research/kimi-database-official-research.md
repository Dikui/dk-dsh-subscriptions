# Kimi 数据库能力：官方产品辨析与订阅工具接入调研

调研日期：2026-11-07。范围：Kimi / Moonshot 官方文档、官方 GitHub 源码、官方匿名插件目录及其指向的发布归档。本文没有读取用户凭证，没有登录或调用账户接口，没有运行上游插件，没有调用数据查询、模型推理或数据库写操作，也没有修改接入代码。

证据标记：**已证实**＝官方文档明确描述、官方源码/发布物直接展示，或本次匿名 GET 实际观察；**推断**＝由这些事实得到的接入建议，未经过账户实测；**未知**＝公开资料不足或本次安全范围内未验证。公开资料未找到不代表接口不存在。

## 1. 先给结论

1. **“Kimi 数据库”不是一个产品名。** 至少需要区分：Kimi Datasource 专业数据查询、Kimi 构建应用的站点云数据库、Kimi Work / Web 连接的 Supabase / Neon 等第三方服务，以及 Kimi Claw。不能因为都叫“数据库”，就选 Supabase 或一个通用 SQL 驱动。[S1][S4][S5][S6]
2. **如果指订阅内的金融、宏观、企业、法律、学术等专业数据，最明确的目标是 Kimi Datasource。** 它是官方、按次消耗订阅额度的查询插件，不是用于创建业务数据表的数据库服务；官方文档说明它不提供写入或交易功能。[S1]
3. **有独立于模型推理的真实工具调用面。** 官方目录分发的 Datasource 插件包含标准 stdio MCP server；其后端直接向 `https://api.kimi.com/coding/v1/tools` 发 POST，方法为 `get_data_source_desc` / `call_data_source_tool`，不是 `/chat/completions` 的附加参数。模型接入与订阅厂商工具接入应是平行能力。[S2][S3]
4. **技术上复用的是 Kimi Code OAuth access token。** 发布物直接读取当前 Kimi Code 环境的 OAuth 登录记录并使用 Bearer token；没有独立 Datasource API key 的实现，也没有把普通 Kimi 网页 Cookie 当作该凭证。[S1][S3]
5. **“有可分发的 MCP 适配器”不等于“厂商已公开承诺第三方 Datasource API”。** 本次确认了官方客户端的调用契约，没有找到面向任意第三方客户端的独立 Datasource 开发者文档、稳定性承诺、授权 scope / entitlement 表或再分发许可。官方允许个人交互式第三方 Agent 使用，但明确禁止伪造客户端身份、转售和非个人交互批量使用。[S9]
6. **应按订阅厂商工具规划，不应挂在 token / 模型接入的附属分支。** 可以共用账户授权和刷新基础设施，但工具发现、启停、扣费提示、权限与错误状态应独立。本文仅给出接入边界，不实施代码。

## 2. “Kimi Claw / Kimi Code / Kimi 网站数据库”分别是什么

| 用户说法 | 官方能确认的产品 | 能力与绑定 | 不能据此下的结论 |
|---|---|---|---|
| Kimi Code 数据库、专业数据库 | **Kimi Datasource**，Kimi Code 官方插件 | 面向订阅账户的专业数据查询；官方发布物具有 35 个数据源标识、2 个 MCP 工具 | 不是用户可建库、建表、执行任意 SQL 的托管数据库 |
| Kimi Work 数据库 | 内置专业数据库插件；另有精选外部应用插件 | 官方列出 Wind、聚源、S&P、天眼查、元典等；同时列出 **Supabase / Neon** 为外部应用 | 专业数据源和第三方后端平台不是同一个产品；不能把它们的授权混用 |
| Kimi 网站 / 构建应用数据库 | **Kimi 构建应用**（Build）全栈站点的云端持久化数据库 | 为站点分配云数据库；可视化查看、编辑、删除；支持 Kimi 登录或基于数据库的账号密码登录 | 没有证据证明底层就是 Supabase，也没有证据证明订阅 OAuth 可作为外部通用数据库 API 凭证 |
| Kimi Claw 数据库 | Claw 官方定位是托管 / 关联 OpenClaw 的 Agent 产品，含长时记忆 | 云端实例或用户设备上的实例，通过 Kimi 页面和聊天渠道交互 | 本次未找到名为“Kimi Claw 数据库”的独立官方数据库产品 / 开发者 API；长时记忆不等于外部数据库服务 |
| 在 Kimi Code 连接自己的数据库 | Kimi Code 作为 **MCP 客户端**连接外部 server | stdio / HTTP / legacy SSE；用户级或项目级 MCP 配置；外部服务自行授权 | Kimi 支持 MCP 本身不能证明 Kimi 对外提供一个远程数据库 MCP endpoint |

依据：[插件文档][S1]、[Work 插件中心][S5]、[插件总览][S4]、[构建应用介绍][S6]、[构建应用 FAQ][S7]、[Claw 产品介绍][S8]、[MCP 文档][S12]。

### Claw 的特别边界

**已证实：** 当前插件总览明确写“**Kimi Claw、Kimi Plus 会话中暂不支持插件**”。因此，不能把 Kimi Code 的 Datasource 插件能力自动算作 Claw 插件能力。[S4]

Claw 介绍确认：一键部署 OpenClaw、自动配置模型 / 会员权益 / 搜索，或在已有 OpenClaw 上安装 Kimi 连接插件。它没有在这篇介绍中定义独立数据库调用协议。[S8] 这不排除 Claw 另有内置工具，但不能从第三方桥接项目推导出官方支持的 Datasource 开放契约。

### Build 的特别边界

**已证实：** 云数据库按站点分配；全栈数据跨访问与设备保留，新版本发布不会清空已有数据。纯前端 `localStorage` 不算云数据库。导出的项目代码**不包含平台数据库的数据，也不会自动连接自有数据库；Kimi 平台登录能力同样不能随代码迁移**。自主部署需自备数据库、迁移数据并替换登录。[S6][S7]

**未知：** 数据库引擎、连接串 / SQL 接口、外部服务账号、读写权限模型、备份导出接口、项目 ID 和数据库 ID 的映射、独立 API / MCP。官方所述视觉面板与建站流程不能替代这些开发者契约。本次未操作任何网站项目或数据库。

## 3. Datasource 的官方发布证据

### 3.1 版本与来源

**已证实：** 本次匿名 GET `https://api.kimi.com/coding/v1/plugins/marketplace` 返回 HTTP 200。与官方 CLI 的目录 URL 构造一致：`<Kimi Code base URL>/plugins/marketplace`。当前源码允许无 token 获取目录；官方分发校验要求来源、版本及 SHA-256。[S2][C1][C2]

目录中的目标条目：

```json
{
  "id": "kimi-datasource",
  "version": "3.5.1",
  "clients": ["desktop", "cli"],
  "platforms": ["cloud", "macos", "windows", "linux"],
  "distribution": {
    "category": "official",
    "region": "all",
    "defaultInstall": false
  },
  "billing": "paid",
  "filename": "kimi-datasource-3.5.1.zip",
  "sha256sum": "02abe5387c95dbea4aed97995034c7d6ec24eacc38a28dc6b3b80cc3aa3d48a2"
}
```

本次只在内存读取目录指定的[官方归档][S3]：**17,989 字节**，计算所得 SHA-256 与目录完全一致。没有解压到磁盘、安装或执行归档内程序。来源的可信链是“官方 API 目录 → 目录指定的下载地址 → 匹配的 SHA-256”；不是因为对象存储域名本身看起来像官方。

版本差异应保留而非抹平：

- 网页插件文档仍介绍 **v3.4.0**。[S1]
- 官方目录及 manifest 为 **3.5.1**；归档 changelog 标注 2026-11-03 的 3.5.1 只更新图标，2026-10-29 的 3.5.0 增加科学与金融源。[S3]
- 同一归档的 MCP 脚本 `VERSION` 常量仍为 **3.5.0**，因此 MCP `serverInfo.version` / 默认 User-Agent 不一定等于分发包版本。这是发布物直接观察，不应当作下载了错误包。
- 官方旧仓库 `MoonshotAI/kimi-cli` 已归档；当前 TypeScript 源码在 `MoonshotAI/kimi-code`。本次引用固定 commit **`eb2035f3cad57cc12d4d5082ec626f7f0ea5f651`**。[C0]

### 3.2 官方归档静态证据定位

下表行号是该 SHA-256 对应归档的 UTF-8 文本行号，不是本仓库文件或运行日志。每项均来自[同一官方发布物][S3]。

| 归档内位置 | 直接可见的事实 |
|---|---|
| `kimi.plugin.json:1–15` | `name=kimi-datasource`、`version=3.5.1`、author Moonshot AI；`mcpServers.data` 启动 Node 脚本 |
| `skills/kimi-datasource/SKILL.md:1–19` | 两个宿主工具名；当前环境 OAuth 登录；缺凭证时要求 `/login` |
| `bin/kimi-datasource.mjs:21–26` | 默认 auth host、coding base URL、30 秒请求超时、MCP 版本 |
| `bin/kimi-datasource.mjs:28–149` | 两个工具及 JSON Schema、HTTP method / params 映射 |
| `bin/kimi-datasource.mjs:151–195`、`bin/kimi-datasource.mjs:525–584` | stdio JSON-RPC MCP 调度与文本输出 |
| `bin/kimi-datasource.mjs:198–258` | 附件写入及输出路径限制 |
| `bin/kimi-datasource.mjs:284–359` | endpoint override、环境隔离的凭证名、access token 加载 |
| `bin/kimi-datasource.mjs:361–443` | 独立 HTTP POST、401 重读轮换 token、请求 headers、设备 ID |
| `bin/kimi-datasource.mjs:454–482` | `is_success` / `result` 文本通道的响应处理 |
| `CHANGELOG.md:3–40` | 版本与能力变化；旧 `query_stock` 快捷工具已移除 |

## 4. 工具面与调用格式

### 4.1 有本地标准 MCP，不是已知的远程 HTTP MCP 服务

**已证实：** manifest 声明如下，MCP server 键为 `data`：[S3]

```json
{
  "mcpServers": {
    "data": {
      "command": "node",
      "args": ["./bin/kimi-datasource.mjs"],
      "cwd": "./"
    }
  }
}
```

这是 **stdio、逐行 JSON-RPC 2.0**。实现支持 `initialize`、`notifications/initialized`、`tools/list`、`tools/call`、`ping`；协议版本为 `2025-06-18`。本次没有启动它。

本地 MCP 的原始工具名：

- `get_data_source_desc`
- `call_data_source_tool`

Kimi Code 的插件宿主将它们命名为：

- `mcp__plugin-kimi-datasource_data__get_data_source_desc`
- `mcp__plugin-kimi-datasource_data__call_data_source_tool`

后两者是宿主命名空间，不是 HTTP `method` 的值，也不是所有 MCP 客户端必须使用的全局名字。插件 skill 中给出了上述完整宿主名。[S3]

静态协议示例，**未执行**：

```jsonl
{"jsonrpc":"2.0","id":1,"method":"tools/list"}
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_data_source_desc","arguments":{"name":"world_bank_open_data"}}}
```

**未知：** 本次没有发现一个对外公布、可直接填入通用 MCP 客户端的远程 Datasource MCP URL。不能把下述 `/tools` HTTP RPC endpoint 当作 Streamable HTTP MCP endpoint。

### 4.2 工具参数与动态发现

官方发布物声明的输入：

```text
get_data_source_desc({ name: string })
call_data_source_tool({
  data_source_name: string,
  api_name: string,
  params: object
})
```

`get_data_source_desc.name` 限定为以下 **35** 个标识：[S3]

```text
stock_finance_data, yahoo_finance, world_bank_open_data, tianyancha,
arxiv, scholar, yuandian_law, wind, imf, gildata, sec_edgar, sp_data,
china_nda, china_nbs, china_standards, who, fao, unsd, ecb, eurostat,
unicef, oecd, fred, xhcj, caixin, chembl, materials_project,
ncbi_blast, oqmd, pdb, pubchem, uniprot, dongcai, cls, finance_research
```

**已证实：** 具体 `api_name` 和参数不是这两个工具静态 schema 的完整一部分。官方 skill 要求先读取相应数据源返回的 Markdown 说明，再依据当时文档调用；后端 API 经常调整。旧 `query_stock` 已在 3.1.0 移除，不应从旧教程抄用。[S3]

注意不能把“无需申请数据账号”扩大成所有源完全无条件：3.5.x skill 和工具说明都指出 `materials_project` **需要 `MP_API_KEY`**；密钥如何传递及账户是否有该权益要看动态 desc。本次没有索取或读取此类 key，也没有调用 desc。BLAST 有异步 RID 任务；部分源返回 JSON / 文本，部分返回 CSV / 报告附件，不能统一硬编码 CSV。[S1][S3]

### 4.3 独立 HTTP RPC

**已证实：** 插件直接发出下列形态的请求；不含模型 ID、messages 或 chat completion：[S3]

```http
POST https://api.kimi.com/coding/v1/tools
Authorization: Bearer <Kimi Code OAuth access token>
Content-Type: application/json
X-Msh-Tool-Call-Id: <new UUID>
X-Msh-Platform: <client platform>
X-Msh-Version: <client version>
X-Msh-Device-Name: <device name>
X-Msh-Device-Model: <device model>
X-Msh-Os-Version: <OS version>
X-Msh-Device-Id: <persistent device ID>
User-Agent: <client identity>

{"method":"get_data_source_desc","params":{"name":"world_bank_open_data"}}
```

取数的 body 格式如下。`<desc 返回的 API 名>` 是刻意保留的占位符，不是已验证可调用的方法：

```json
{
  "method": "call_data_source_tool",
  "params": {
    "data_source_name": "world_bank_open_data",
    "api_name": "<desc 返回的 API 名>",
    "params": {
      "<参数名>": "<依当前 desc 填写>"
    }
  }
}
```

默认 URL 为 `${KIMI_CODE_BASE_URL}/tools`，可由 `KIMI_DATASOURCE_API_URL` 显式覆盖。默认中国环境为 `https://api.kimi.com/coding/v1` / `https://auth.kimi.com`；官方当前区域源码还定义海外 `https://api.kimi.ai/coding/v1` / `https://auth.kimi.ai`。[S3][C3]

这里确认的是官方客户端**发送了哪些头**，不是服务端强制校验的最小 header 集。第三方实现不得原样冒充 `kimi-code-cli` 或 `kimi-datasource/3.5.0`；真实客户端标识的接受规则应向厂商确认。[S9]

### 4.4 响应、附件、错误

**已证实（静态客户端的数据结果对象处理分支，非所有方法的通用响应 schema）：** 下列字段适用于对象型结果，不能套用于说明字符串：[S3]

- `is_success === false`：从 `error.assistant` / `error.user` 的文本块取错误并报告失败。
- 成功：从 `result.assistant`，没有文本时再从 `result.user`，取 `{type:"text",text:...}` 文本块。
- `files[]`：处理 `name`、`content`、`encoding`（支持 `base64`）；只写请求中 `file_path` / `filepath` 指定的路径，或同目录、同扩展名、文件名以原名加 `_` 开头的拆分文件。
- 工具结果会附 `request-id` / `tool-call-id` 便于排错。
- 401 时只重读一次凭证文件；**只有 access token 已被宿主轮换后才重试**。脚本自身不执行 OAuth refresh grant；其他失败不做无限重试。整体超时 30 秒。

不能把这份宽松的客户端 parser 当作服务端正式完整 schema。静态调研阶段未获得实际响应样本；后续 2026-11-08 经用户额外授权，确认 `get_data_source_desc` 返回 **JSON 字符串中的 Markdown**，不是上述 `result` 对象。真实响应留存、修复和离线重放见[接入分析第 8 节](<kimi-database-integration.md#8-额外授权的响应留存与解析修复>)。实际数据查询仍未执行。集成方若自己处理附件，也必须保留输出路径边界，不能把服务器给出的文件路径直接写入任意位置。

## 5. 授权、权限、计费与绑定

### 5.1 可以复用什么授权

**已证实：** 官方文档要求 Kimi Code `/login` 的 OAuth 登录。插件从 `KIMI_CODE_HOME`（默认 `~/.kimi-code`）下的 credentials 记录取 `access_token`。默认环境凭证名为 `kimi-code`；非默认 OAuth host / base URL 组合由 SHA-256 前 16 位派生 `kimi-code-env-...` 名，防止混用环境。这是上游代码描述；本次没有读取本机任何该目录或凭证。[S1][S3]

**推断：** 本项目已持有的、同一地区与账户的 **Kimi Code OAuth** 可作为工具层复用授权的候选，不必让用户为模型和 Datasource 各维护一套密钥。但接入仍需独立验证工具 entitlement，不能以“模型登录成功 / 能返回模型列表”替代工具权限检查。

**未知：** 任意已有 OAuth grant 的 scope 是否覆盖所有源、服务端是否校验 client / device、支持哪些第三方真实身份、企业账号差异、token audience、Datasource 专用 scope、是否支持会员控制台 API key、普通 Kimi 网页登录 token 是否可用。本次没有用真实账号测试，也不建议通过猜测或复制网页 Cookie 试探。

Kimi Code 订阅与 Moonshot 开放平台是两套独立系统，Key 与 Base URL 不通用。后者 `https://api.moonshot.cn/v1` 的按量 API / function calling 不证明它提供同一个订阅 Datasource 工具。[S10]

### 5.2 权限与额度

**已证实：** Datasource 官方文档说明按次消耗 Kimi Code 账号额度，官方目录标记 `billing=paid`；只读查询、不提供数据库写入或交易。[S1][S2]

当前国内会员说明：新套餐 Go 无 Kimi Code，Plus 及以上有；旧 Andante 及以上继续支持。新套餐保留滚动 5 小时窗口、取消周限额，旧套餐保留 5 小时与周限额；新老套餐都受月度共享额度池限制，多个设备和 API key 不会得到各自独立配额。[S11][S13]

**未知：** 每个数据源 / API 的单次扣减、desc 是否扣费、查询额度与模型额度的精确换算、Datasource 是否具有额外频限、企业和不同地区每源权限、paid-scope 源的档位门槛。因此本次连 desc 都未执行。不要在集成中承诺“数据库免费 / 无限 / 不消耗 token”。“工具与模型平行”是能力边界，不表示额度池彼此独立。

**费用风险：** 官方说明开启 Extra Usage 后，订阅限额触顶可自动使用共享加油包余额；这不一定体现为干净的“配额用尽”错误。是否每个 Datasource 方法都如此结算仍未知，但任何未来验证必须先告知可能扣额度 / 余额，不能用无上限重试探测权限。[S13]

### 5.3 会话 / 项目绑定

| 对象 | 已证实 | 仍未知 |
|---|---|---|
| Datasource 调用 | 发布物 body 只有 `method` / `params`；headers 有工具调用 UUID、设备和客户端信息；未发送 chat、session、project 或 bot ID | 服务端是否另以 token / device 维护隐式状态或风控 |
| Datasource 插件安装 | 官方文档称用户级安装、对所有项目生效，暂不支持项目级安装范围 | 第三方宿主的正式支持与分发范围 |
| 查询结果文件 | 按调用参数在宿主本地输出；不是“创建一个 Kimi 云数据库项目” | 服务端附件保留时间、单次尺寸上限 |
| Build 云数据库 | 官方 FAQ 称“平台为该站点分配”，发布新版本不清空；数据不随代码导出 | 外部调用所需站点 / 项目 / 数据库标识和授权 |
| Kimi Claw | 官方描述独立 OpenClaw 实例、聊天渠道和关联流程 | 是否存在供第三方独立调用的官方 Claw 数据源 API；不能复用 Datasource 无会话字段的事实替它作结论 |

依据：[S1][S3][S7][S8]。**推断：** Datasource 更像账户授权、设备识别的独立查询服务，而非绑定一段聊天才能使用的数据库；这还不是无状态服务端保证。

## 6. 第三方开放程度：可以说到哪一步

| 问题 | 结论与证据等级 |
|---|---|
| 是否有官方真实工具，而不只是 prompt / function schema？ | **已证实有。** 官方归档含可运行 stdio MCP server 和 HTTP 调用实现。未执行不影响静态确认其实现存在。[S3] |
| 是否有可用于通用 MCP 客户端的协议？ | **已证实有标准本地 stdio 协议。** 技术上可由别的 MCP host 启动，但它默认依赖 Kimi Code 的凭证文件与宿主刷新行为。[S3] |
| 是否有公开远程 MCP URL？ | **未知 / 本次未发现。** `/coding/v1/tools` 是插件内部 HTTP RPC，不是文档化的远程 MCP 端点。 |
| 是否支持第三方 Agent 使用 Kimi Code？ | **已证实官方总体允许个人交互式兼容工具。** 官方社区倡议列出 Claude Code、OpenCode、OpenClaw 等；模型 API 另有第三方配置指南。[S9][S10] |
| 是否已明确开放第三方独立 Datasource OAuth API？ | **未证实。** 公开发布物透露了契约，但未找到专门的 OAuth scope、接入登记、兼容支持 / SLA 或 Datasource SDK 文档。 |
| 是否可直接复制归档、改名并分发？ | **未知。** 此归档未含 LICENSE，manifest 未声明 license；不能用 OAuth package 或其他项目的许可推定此插件和各数据源的再分发权。 |
| 能否用于账号转发 / 商业代理 / 批量数据抓取？ | **不能据订阅兼容性作此推论。** 官方禁止转售、二次分售、伪造身份及非个人交互批量使用；企业级集成应咨询官方合作。[S9] |

所以，接入结论不是“没有 API”，也不是“已经有稳定公有 API 可以随便接”：**有官方发布的独立工具适配器与可复现的客户端契约，第三方产品化的授权 / 身份 / 分发承诺仍需确认。**

## 7. 对 dk-subscriptions 的最小接入建议（不实施）

### 保持两条平行能力线

```text
Kimi Code 订阅账户 / OAuth / region / refresh
├── 模型能力：模型发现 → 选择模型 → 推理
└── 厂商工具：Datasource 发现 / 启停 → desc → 查询 → 结果 / 附件
```

这是领域边界建议，不要求新增一套重复的登录系统或通用框架。工具可以与任意支持调用它的 Agent 模型协作；发布物本身不要求先调用 Kimi 模型。认证复用不等于 UI 状态、授权、quota、tool schema 也必须绑在某个模型上。

### 两条技术路径

1. **官方 MCP 适配器路径：** 固定版本和 checksum，使用官方 stdio server，保留官方 skill 的动态 desc 流程。优点是复用已发布协议；限制是默认从 Kimi Code 凭证文件取 token、依赖宿主刷新，并且适配器许可 / 第三方身份问题仍需确认。不能为方便就复制本项目 token 到别的凭证文件。
2. **原生工具后端路径：** 利用本项目既有账号管理，在内部授权边界中向 `/tools` 发请求，独立暴露两个工具，按 desc 驱动实际查询。这是**推断可行**，并非已通过用户账号验证；前提是厂商确认真实第三方客户端标识、OAuth grant 与调用支持。不要伪造官方 User-Agent。

若未来实施，只需在现有扩展点补入这一对工具，不应先做 SQL 客户端、数据库连接管理器或一个无限泛化的云服务框架。

### 发布 / 账户验证前的必要确认

- 向 Kimi 确认：第三方个人交互客户端是否允许调用 Datasource `/tools`；应填写什么真实 platform / User-Agent；是否需登记 OAuth client。
- 确认插件再分发 / 使用许可、各数据源返回内容的使用限制；官方同意使用并不自动包含批量采集或转售数据许可。
- 确认 token grant / audience / region、账号档位和每源 entitlement、desc 计费及预算、Extra Usage 回落规则。
- 用户明确同意后，再做一次受控的小查询。此前只做静态 schema / parser 检查，不执行付费 desc / data call。
- 工具 UI 独立展示未授权、未启用、额度可能消耗、401 / 403 / 429 等状态；不可用时不自动换到 Moonshot 按量 API。
- 不记录 token，不在 prompt / argv 暴露凭证，不共享用户账号；附件严格限制到用户允许的输出位置；取消、超时与重试防止重复付费。
- Build / Supabase / Neon 若才是用户本意，另按站点或外部服务授权调研，不能复用 Datasource 接口。

## 8. 本次实查与未做事项

**实际执行：** 核对仓库文档约定；读取公开官网；匿名读取 Moonshot 官方 GitHub；匿名 GET 插件目录和其指向的 ZIP；在内存校验 SHA-256、读取 manifest / skill / 脚本；只新增本文。

**没有执行：** 本机 OAuth / Cookie / API key 读取、用户账户 / quota 请求、OAuth 授权、上游代码运行或安装、`get_data_source_desc`、`call_data_source_tool`、模型推理、创建 / 修改 / 删除数据库或网站、修改接入代码、提交或推送。

**资料时效：** 所有判断截至 2026-11-07。官网文档和匿名 marketplace 会变动；若与旧搜索摘要或旧会员名称冲突，本文优先采用实际获取的当前页面正文及固定 hash 发布物。第三方博客、桥接仓库和搜索摘要均未用作事实依据。

## 9. 官方来源

### 官网 / API / 官方分发

- **S1**：[Kimi Code 插件文档：Datasource、计费、安装范围、manifest / MCP](https://www.kimi.com/code/docs/kimi-code-cli/customization/plugins)。当前页面 Datasource 版本标签为 3.4.0。
- **S2**：[Kimi Code 官方插件目录 API](https://api.kimi.com/coding/v1/plugins/marketplace)。本次匿名 HTTP 200，提供 Datasource 3.5.1 来源与 checksum。
- **S3**：[目录指向的 Kimi Datasource 3.5.1 官方 ZIP](https://kimi-for-coding-plugins.tos-cn-beijing.volces.com/plugins/kimi-datasource/3.5.1/02abe5)。SHA-256：`02abe5387c95dbea4aed97995034c7d6ec24eacc38a28dc6b3b80cc3aa3d48a2`；17,989 bytes；内存审计位置见第 3 节。
- **S4**：[Kimi 插件是什么：组件、可用场景、Claw 不支持插件、权限](https://www.kimi.com/help/plugins-and-skills/overview)。
- **S5**：[Kimi Work 插件中心：专业数据库与外部 Supabase / Neon 的区分](https://www.kimi.com/help/kimi-work/plugin-center)。
- **S6**：[Kimi 构建应用：云数据库、登录、可视化数据管理及导出边界](https://www.kimi.com/help/websites/websites-overview)。
- **S7**：[构建应用 FAQ：站点分配数据库、版本持久化、自主部署迁移](https://www.kimi.com/help/websites/websites-faq)。
- **S8**：[Kimi Claw 官方产品介绍](https://www.kimi.com/en/help/kimi-claw/overview)；[海外官网对应介绍](https://www.kimi.ai/help/kimi-claw/overview)。
- **S9**：[Kimi Code 社区倡议：个人交互使用、禁止转售 / 伪造身份 / 批量使用](https://www.kimi.com/code/docs/kimi-code/community-guidelines.html)。
- **S10**：[Kimi Code FAQ：订阅服务与开放平台的 Key / Base URL 不通用](https://www.kimi.com/code/docs/kimi-code/faq.html)。
- **S11**：[Kimi 国内会员权益：新老套餐与共享额度](https://www.kimi.com/help/membership/membership-overview)。
- **S12**：[Kimi Code MCP 配置与客户端行为](https://www.kimi.com/code/docs/kimi-code-cli/customization/mcp)。
- **S13**：[Kimi Code 会员权益、设备共享 quota、Extra Usage 自动回落](https://www.kimi.com/code/docs/kimi-code/membership.html)。
- **S14**：[Kimi Code 错误参考：认证、权限、限额及工具错误](https://www.kimi.com/code/docs/kimi-code/error-reference.html)。这是通用错误参考，不代表已实测 Datasource 各方法的错误映射。

### 固定版本的 Moonshot 官方源码

- **C0**：[当前 Kimi Code 仓库固定 commit](https://github.com/MoonshotAI/kimi-code/tree/eb2035f3cad57cc12d4d5082ec626f7f0ea5f651)；[旧 kimi-cli 仓库元数据（已归档）](https://api.github.com/repos/MoonshotAI/kimi-cli)。
- **C1**：[marketplace.ts:125–137：官方目录 URL 与 profile](https://github.com/MoonshotAI/kimi-code/blob/eb2035f3cad57cc12d4d5082ec626f7f0ea5f651/packages/agent-core-v2/src/app/plugin/marketplace.ts#L125-L137)。
- **C2**：[marketplaceService.ts:177–317：目录可匿名访问、下载凭证边界与 checksum](https://github.com/MoonshotAI/kimi-code/blob/eb2035f3cad57cc12d4d5082ec626f7f0ea5f651/packages/agent-core-v2/src/app/plugin/marketplaceService.ts#L177-L317)。
- **C3**：[region.ts:61–78：国内与海外 auth / API host](https://github.com/MoonshotAI/kimi-code/blob/eb2035f3cad57cc12d4d5082ec626f7f0ea5f651/packages/oauth/src/region.ts#L61-L78)。
- **C4**：[managed-tools.ts:29–63：现有 OAuth package 的独立 `/tools` RPC 示例（仅 chat title）](https://github.com/MoonshotAI/kimi-code/blob/eb2035f3cad57cc12d4d5082ec626f7f0ea5f651/packages/oauth/src/managed-tools.ts#L29-L63)。Datasource 的两个 method 是由 S3 确认，不能从这个 chat-title helper 单独推导。
- **C5**：[managed-usage.ts:8–89：官方 base URL 与 quota 数据结构](https://github.com/MoonshotAI/kimi-code/blob/eb2035f3cad57cc12d4d5082ec626f7f0ea5f651/packages/oauth/src/managed-usage.ts#L8-L89)。只读源码，未调用账户接口。

[S1]: https://www.kimi.com/code/docs/kimi-code-cli/customization/plugins
[S2]: https://api.kimi.com/coding/v1/plugins/marketplace
[S3]: https://kimi-for-coding-plugins.tos-cn-beijing.volces.com/plugins/kimi-datasource/3.5.1/02abe5
[S4]: https://www.kimi.com/help/plugins-and-skills/overview
[S5]: https://www.kimi.com/help/kimi-work/plugin-center
[S6]: https://www.kimi.com/help/websites/websites-overview
[S7]: https://www.kimi.com/help/websites/websites-faq
[S8]: https://www.kimi.com/en/help/kimi-claw/overview
[S9]: https://www.kimi.com/code/docs/kimi-code/community-guidelines.html
[S10]: https://www.kimi.com/code/docs/kimi-code/faq.html
[S11]: https://www.kimi.com/help/membership/membership-overview
[S12]: https://www.kimi.com/code/docs/kimi-code-cli/customization/mcp
[S13]: https://www.kimi.com/code/docs/kimi-code/membership.html
[S14]: https://www.kimi.com/code/docs/kimi-code/error-reference.html
[C0]: https://github.com/MoonshotAI/kimi-code/tree/eb2035f3cad57cc12d4d5082ec626f7f0ea5f651
[C1]: https://github.com/MoonshotAI/kimi-code/blob/eb2035f3cad57cc12d4d5082ec626f7f0ea5f651/packages/agent-core-v2/src/app/plugin/marketplace.ts#L125-L137
[C2]: https://github.com/MoonshotAI/kimi-code/blob/eb2035f3cad57cc12d4d5082ec626f7f0ea5f651/packages/agent-core-v2/src/app/plugin/marketplaceService.ts#L177-L317
[C3]: https://github.com/MoonshotAI/kimi-code/blob/eb2035f3cad57cc12d4d5082ec626f7f0ea5f651/packages/oauth/src/region.ts#L61-L78
