# Kimi 数据工具接入分析

调研与实施日期：2026-11-07 至 2026-11-08。状态：**本地 bundle 已按用户要求显式开启；World Bank 真实说明已取回，解析修复后离线重放和 17 项回归通过**。第 6、7 节保留前期历史，最终验证见第 8 节。实际取数、其他源与 GUI 端到端仍未验证；第三方通用支持承诺与精确计费仍未知。

协议定位、35 个数据源标识、响应/附件格式及完整官方引用，见[官方证据详录](./kimi-database-official-research.md)。本文侧重当前仓库的最小接入方案。

## 结论

应把这项能力接成**订阅厂商提供的工具**，与模型接入并列，共享 Kimi Code OAuth，不依赖会话正在使用哪家模型。

本次核实到官方 **Kimi Datasource**：官方分发包通过两个 MCP 工具包装独立 HTTP 数据接口。因此，在本仓库中优先增加两个原生工具，而不是新增模型、让 Kimi 模型代查，或复制一套 Kimi CLI/MCP 运行时。[S1][S2]

技术调用形状有官方产物依据；但 `/coding/v1/tools` 并非本次找到的正式对外稳定 API 契约。第三方宿主的客户端标识、接口适用范围与插件材料再分发许可，仍需在发布前确认。官方允许个人交互式使用兼容工具，同时明确禁止伪造客户端身份、二次分售和非个人交互式批量使用。[S6]

## 1. 先区分三种“数据库”

| 能力 | 实际含义 | 与本次需求的关系 |
| --- | --- | --- |
| Kimi Datasource | 查询金融、宏观、企业、法律、学术等专业数据；只读 | 本次优先接入对象 |
| Kimi Work 的 Neon / Supabase 外部应用 | 连接外部数据库/服务 | 另一条第三方服务接入线，不与 Datasource 混用凭证或权益 |
| Kimi Build 云数据库 | 给生成的应用持久化业务数据 | 不等于订阅厂商的专业数据查询工具；见[官方构建应用说明][S7] |

Kimi Work 插件中心明确区分内置专业数据库和精选外部应用；Code 文档则明确 Datasource 使用 Kimi Code OAuth、按次消耗套餐额度。不能把网页会员、开放平台 API Key、Code 订阅、外部数据库账号视为一种权限。[S1][S3][S4]

官方帮助页仍标注 Datasource **3.4.0**，实际公开 marketplace 在调研时返回 **3.5.1**。实现应固定已验证的分发版本，不按网页标题猜测协议版本或数据源清单。[S1][S2]

## 2. 官方已提供什么

### 数据范围与付费边界

文档列有 Wind、S&P Capital IQ、SEC EDGAR、世界银行、IMF、OECD、FRED、国家统计局、财新、新华财经、恒生聚源等来源，覆盖金融行情与资讯、宏观、企业、法律、学术及中国标准。3.5.1 目录还列有化学、生物和材料数据来源，例如 ChEMBL、PubChem、BLAST、PDB、UniProt、Materials Project、OQMD。[S1][S2]

这是来源与能力目录，**不是当前账号已获全部数据访问权的证明**。官方说明查询按次扣 Kimi Code 额度、只读无交易；实时行情与部分技术指标受交易时段限制。未找到足以据此计算每个接口实际扣费的完整价格表。[S1]

3.5.1 工具说明还明确 `materials_project` 需要 `MP_API_KEY`。不能承诺所有数据源只登录 Kimi 即可使用；首版若不提供安全的第三方凭证通道，就不宣称支持此类源，不让模型把密钥填进对话或参数。[S2]

官方会员规则存在 **Extra Usage / 加油包余额自动兜底**，不能保证订阅额度耗尽一定直接报错。其对每个 Datasource 方法的具体适用规则未验证；启用和真实测试应提示可能消耗额度/余额，而非承诺“仅套餐内、绝无额外消费”。[S8]

### 工具与传输

已校验的官方 3.5.1 分发包声明 stdio MCP server，启动命令是 Node 运行包内脚本；对外提供两个工具：[S2]

```text
get_data_source_desc({ name })
call_data_source_tool({ data_source_name, api_name, params })
```

使用模式是“先获取所选数据源/API 的说明，再按返回的真实参数查询”。Skill 负责说明如何使用，真实执行来自 MCP 工具；只导入 Skill 文本并不能获得数据能力。[S1][S2]

包内脚本向下调用的是：

```text
POST https://api.kimi.com/coding/v1/tools
Authorization: Bearer <Kimi Code OAuth access token>
Content-Type: application/json

{"method":"get_data_source_desc","params":{"name":"world_bank_open_data"}}
```

以上是未执行的协议示例。取数时 `method` 为 `call_data_source_tool`，外层 `params` 为 `{data_source_name, api_name, params}`，其中真实 API 名和查询参数从 desc 获取。`/tools` 是插件内部 HTTP RPC，**不是可直接填写到通用客户端的远程 HTTP MCP URL**。[S2]

它还发送 `X-Msh-*` 平台、版本、设备与调用追踪信息。静态观察未见该查询路径要求聊天会话或项目 ID，因此没有证据表明必须先让 Kimi 模型生成一次回复，才能查询数据。[S2]

注意：这些 header 是对官方客户端行为的观察，**不是可以复制官方身份的接入建议**。哪些字段必须存在、第三方客户端应填写什么，需要核实；不能通过冒充官方 CLI 绕过校验。[S6]

也不能只判断 HTTP 200：官方脚本还检查 `is_success`，从 `result.assistant` / `result.user` 的文本块提取结果，并单独处理 `files[]` 附件。自己实现时须保留这层业务失败判断，附件按用户允许的位置输出，不能把上游给出的路径直接写入任意本机位置，也不把大段 base64 原样塞进模型上下文。该响应形状属于静态客户端证据，尚无本次业务实测样本。[S2]

固定的分发证据：[S2]

```text
plugin: kimi-datasource
version: 3.5.1
sha256: 02abe5387c95dbea4aed97995034c7d6ec24eacc38a28dc6b3b80cc3aa3d48a2
source: https://kimi-for-coding-plugins.tos-cn-beijing.volces.com/plugins/kimi-datasource/3.5.1/02abe5
```

## 3. 在当前仓库里怎么接

### 两条执行线，一份厂商授权

```text
DSH 会话的主模型（OpenAI / Kimi / Grok / 其他已接入模型）
  └─ 模型决定调用工具
       └─ DSH 原生 Kimi 数据工具
            ├─ 获取 Kimi Code OAuth（复用现有凭证与刷新）
            └─ Kimi Datasource 独立 HTTP 数据接口

Kimi Code 账号凭证
  ├─ 已有：subscription-kimi-coding → 模型推理
  └─ 新增：Kimi 数据工具           → 专业数据查询
```

主模型只需支持正常工具调用；不必切到 Kimi。数据查询消耗 Kimi Code 额度，结果的分析/总结另外遵循主模型自己的计费；若主模型也使用 Kimi，不能承诺两条能力拥有独立额度池。官方 Kimi Code 与会员、设备之间有共享额度规则。[S1][S8] 这是方案的执行与计费分层，不是跨厂商实际调用已通过的声明。

### 复用现有位置，不改模型流

| 接入点 | 当前依据 | 建议 |
| --- | --- | --- |
| 原生工具注册 | [index.js:100–133](../../index.js#L100-L133) 在 `subscription_accounts` 旁注册双工具 | 数据查询独立于 `SubscriptionAdapter.stream`，当前保持关闭 |
| OAuth 解析/刷新 | [index.js:33–46](../../index.js#L33-L46) 已创建 `authModels` 并调用 `getAuth` | 注入仅面向 Kimi 的 `getAuth(signal)`，不依赖所选主模型 |
| 共享凭证 | [core.js:40–93](../../core.js#L40-L93) 已映射官方 credential key 并使用共享修改锁 | 沿用现有凭证，不另读 Kimi CLI 的本地 token，不另建 refresh 流程 |
| 网络与代理 | [network.js:74–90](../../network.js#L74-L90) 已提供插件作用域 `run` | 获取授权和数据请求都复用它，透传取消信号 |
| 状态与退出 | [core.js:155–177](../../core.js#L155-L177)、[core.js:231–251](../../core.js#L231-L251) | 工具权限状态与模型目录分开；禁用工具不登出模型，移除共享凭证使新工具调用失效 |

最小实现仅新增一个业务模块 [kimi-tools.js](../../kimi-tools.js)，封装授权解析和 HTTP 请求，由入口注册两个具名工具。没有另建“通用厂商工具框架”、插件市场或每个数据库一套适配器；第二家厂商出现真实共性后再提取。

建议对 DSH 暴露的名字是 `kimi_get_data_source_desc` 和 `kimi_call_data_source_tool`，避免与其他厂商冲突。工具说明列出数据源入口与“先说明、后查询”的流程即可，不把所有数据 API 的 schema 全塞进初始上下文。

### 一个容易接错的鉴权细节

当前入口通过官方 adapter 定位其实际配套的 pi-ai，而不是自己安装第二份 SDK。[index.js:15–23](../../index.js#L15-L23)

公开发布的 pi-ai **1.1.0** 中，Kimi OAuth 的 `toAuth` 返回的是：

```js
{ headers: { Authorization: `Bearer ${credential.access}` } }
```

不是 `auth.apiKey`。`getAuth` 的结果形状为 `{ auth, source, ... }`，`auth` 允许同时有 `headers`、`apiKey`、`baseUrl`。不能复制本仓库 OpenAI 模型目录的 `apiKey` 读取逻辑来取 Kimi 凭证。[S5]

数据调用应要求 OAuth 来源与有效 Bearer header，只把必要认证字段发到固定的已核实 HTTPS 数据接口；不接受模型传入 URL，不盲目沿用可覆盖的 `baseUrl`，不回退到环境中的 Kimi / Moonshot API Key。实际编码时应再核对**已安装配套 SDK**的返回形状，1.1.0 这里只是可复现的发布版本对照。[S5]

还应确认 OAuth 与数据接口属于同一地区/环境。官方国内与海外 host 不同；第一版宁可只支持明确匹配的国内环境，也不自动跨域转发凭证。区域源码定位见[官方证据详录](./kimi-database-official-research.md#43-独立-http-rpc)。

## 4. 第一版不可省略的边界

1. **显式启用与费用提示**：查询会扣 Kimi Code 额度；不要通过启动时探测、状态轮询或自动批量查询来“验证权限”。描述查询是否免费也不能擅自假定。[S1]
2. **状态不作假**：至少区分未授权、已授权但数据权益未验证、最近调用成功、拒绝访问、额度/限流。模型可用不等于数据可用，保存 token 也不等于权益已确认。不要仅凭 HTTP 403 宣称已确定具体拒绝原因。
3. **不盲目重试付费请求**：超时不证明服务端没执行。没有幂等性或扣费契约前，不把模型层或 OAuth 刷新的重试策略照搬到数据查询。
4. **共享授权但不复制密钥**：每次请求使用官方授权解析器得到的当前凭证；退出后不接受新调用，不把 access/refresh、认证 header 或原始上游异常写入工具结果、前端或日志。
5. **取消与生命周期**：透传工具取消和插件卸载信号。若要求退出时同步取消在途查询，应在共享 `logout` 路径增加一个小回调，不能只补 UI 按钮或某个调用方；已被服务端接受的查询仍无法保证撤回或免扣费。
6. **受控输入与原始输出**：固定上游与两个方法；校验名称、对象参数和输入大小，限制超时/响应大小。保留数据源、时间、单位、来源链接与结构化结果；大结果使用宿主现有附件能力，不静默丢行或只回模型总结。
7. **诚实的客户端身份**：使用真实 DSH/插件来源标识；不得照抄官方 CLI 的 User-Agent、版本或身份来伪装调用。若真实身份无法获准，则停在验证阶段，不以伪造身份“修复”。[S6]
8. **只做个人交互式用途**：不能将这条订阅查询线变成批量采集、定时数据灌库或多用户转售服务。此类需求需要另行确认商业/API 合作。[S6]

现有面板仍写着“仅支持 Kimi Coding 会员，不包含……金融……服务”；真正上线 Datasource 时应同步修正，明确“模型接入”和“可选付费数据工具”的区别，而不是继续保留过时的整体排除描述。[client.js:14](../../client.js#L14)、[client.js:59](../../client.js#L59)

## 5. 建议的验证顺序

### 先做不联网的最小回归

用现有 Node 原生测试和模拟 fetch/内存凭证即可，不加新测试框架：

- 主模型非 Kimi 时，两个数据工具仍可注册；工具执行不调用 `llm.stream`。
- 复用同一 Kimi grant，支持刷新；未授权、已退出或错误凭证不会回退到 API Key。
- 两个方法、参数与请求体映射符合固定分发版本；地址固定，不跟随携带凭证的重定向。
- 取消、超时、401/403、429、畸形响应、过大结果可控，错误不含合成 token，付费查询不自动重试。

运行时测试的注册替身已改为按 name 保存，避免 `subscription_accounts` 被新增工具覆盖：[test/catalog-runtime.test.js:36](../../test/catalog-runtime.test.js#L36)、[test/catalog-runtime.test.js:63–70](../../test/catalog-runtime.test.js#L63-L70)。打包白名单与语法检查列表已纳入新增模块：[package.json:15–16](../../package.json#L15-L16)。

### 再做一次获得用户确认的真实查询

1. 先确认 `/tools` 对第三方个人交互式宿主的适用范围，以及不伪造身份的正确 header。
2. 用户自行完成现有 Kimi OAuth；明确确认本次验证可能扣额度，不自动开始登录或收费查询。
3. 用非 Kimi 主模型，选择一个小规模数据源查询：先取说明，再根据真实 schema 请求少量数据。
4. 检查原始结果、来源与日期，以及账号侧能核对的额度变化；若没有可观测计费信息，应如实记为未知。
5. 发布前补查插件代码/提示词的再分发许可和专业数据的展示、缓存及再分发条款；技术能调用不代表能任意转载数据。[S6]

本次没有执行这些真实查询，也没有安装或运行官方插件，没有读取用户凭证；因此没有真实调用成功、账号权益或实际扣费的测试结论。

## 6. 首轮离线实施记录（历史）

本节保留首次离线交付的状态，**其中的硬关闭已在第 7 节改为显式配置，不代表当前状态**。模拟检查也不是厂商正式支持或真实调用成功的证据。

- [kimi-tools.js](../../kimi-tools.js) 封装两个原生工具，入口 [index.js](../../index.js) 独立注册；模型流和共享凭证服务未改。`subscription_accounts.status` 单独返回 `vendorTools.kimiDatasource = { enabled: false, reason: 'CLIENT_CONTRACT_UNCONFIRMED' }`。
- 生产入口强制关闭，无环境变量、设置页或工具参数可启用。禁用分支先于授权、附件访问和网络。工厂的 `enabled` 参数仅是合成测试的注入位置，不是已获厂商认可的开关。
- 一旦将来获准开放，每次调用走现有 `authModels.getAuth('subscription-kimi-coding', { signal })` 和 `network.run`；当前测试只注入假 OAuth/HTTP。只接受 `source: 'OAuth'` 和 Bearer header，不从 `apiKey` 取认证。默认国内环境限定为 `auth.kimi.com` → `api.kimi.com`，不接受外部 endpoint、不跟随重定向。
- 模拟请求使用本项目真实名称及项目版本格式的候选身份，而非 `kimi-code-cli` 或 `kimi-datasource`。没有复制官方插件的设备 ID 或身份默认值；第三方 header 的完整必需字段仍未确认。这些候选**从未用于真实 POST**。
- 原始成功 JSON 的字节内容（除当前 access token 脱敏外）保存在宿主 `saveFile` 附件中，返回附件引用及可用的宿主路径；预览最多 16,000 个字符，明确标记 `truncated`。不将大段 base64 送回上下文，不按服务端文件名写任意路径。暂不自动解码内嵌文件；需真实服务端样本后再扩展。缺少附件存储接口时在发请求前拒绝，实际写入失败也不重发查询。
- 安全上限：输入 JSON 64 KiB；缓冲响应 32 MiB；授权/网络阶段 30 秒；工具总协作期限 35 秒。校验严格 UTF-8、JSON、业务失败标志及成功结果对象。超过上限报错而非静默截断；大于 32 MiB 的导出需另做流式附件方案。取消和卸载会传到授权及 HTTP，不保证服务端撤回已接受的调用，附件存储也受宿主自己的完成语义约束。
- 固定支持 3.5.1 清单中的 34 个候选源，排除需独立凭证的 `materials_project`；具体 API 名与参数依赖未来经确认的实时 desc。错误不透传上游原文，401/403/429、超时与保存失败均不自动重试。

### 已跑的局部检查

[双工具单测](../../test/kimi-tools.test.js) 使用合成 token、假 transport 与内存附件；[运行时回归](../../test/catalog-runtime.test.js) 使用公开插件入口和实际桌面 SDK，通过 MockAgent 禁止外连，验证工具注册不覆盖账号工具，关闭状态下即使已有到期 grant 也不读写凭证、不发请求。另跑共享授权与代理的相关回归，不以跳过代替通过。

本机验证环境：DSH **0.2.1-rc.5**、配套 pi-ai **1.1.0**、Electron 内 Node **24.21.0**。从当前桌面 ASAR 解析依赖，不使用本机另一个旧 npx 缓存（其中适配器为 0.1.0-rc.6、pi-ai 为 0.82.1）。复现命令：

```sh
ELECTRON_RUN_AS_NODE=1 \
DSH_TEST_UNDICI='/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules/undici/index.js' \
'/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' --expose-internals \
  --test test/kimi-tools.test.js test/catalog-runtime.test.js test/core.test.js \
  test/network.test.js test/network-runtime.test.js
```

截至离线检查完成，43 项检查通过、0 失败、0 跳过。业务权限、第三方身份接受规则、真实计费和实际 GUI 安装使用均未验证；没有执行登录、真实模型推理或任何 Datasource POST，也没有提交、推送或安装 bundle。

## 7. 用户显式开启与首次真实测试

用户随后明确要求打开并测试。已删除“必须先获厂商额外确认”的硬门禁，改为 [index.js](../../index.js) 的 `apply(ctx, { kimiDatasource = false } = {})` 布尔配置：无配置默认关闭，非布尔值拒绝；关闭原因是 `NOT_ENABLED`，工具错误为 `KIMI_DATASOURCE_DISABLED`。[本地 bundle 配置](../../cordis.patch.yml) 已显式设置 `config.kimiDatasource: true`，修改后需要重新加载插件才能影响已运行的实例。没有新增设置框架、依赖、模型请求或备用计费路径。

新增原生入口回归使用真实桌面 SDK 和内存 grant，验证显式开启后直接复用 Kimi OAuth 调用说明接口，不进入模型推理。此轮只跑受影响的两份测试：**16 项通过、0 失败、0 跳过**；语法检查、打包 dry-run 与 `git diff --check` 均通过。

### 一次真实说明请求：尚未解析成功

2026-11-07 使用桌面附带的公开 `Context`、`LocalCredentialProvider`、`LocalAttachmentStore`，复用现有 canonical grant、官方 `getAuth` 和作用域代理，直接执行本模块的说明工具；没有启动另一个 DSH、安装官方插件或导出 token。SDK 可能按既有流程刷新并保存 OAuth；跨进程写入沿用官方凭证服务的锁，而非手写凭证文件。

| 项目 | 观察结果 |
| --- | --- |
| 方法与数据源 | `get_data_source_desc({ name: 'world_bank_open_data' })` |
| Datasource 请求数 | **1 次**，未重试、未调用 `call_data_source_tool` |
| HTTP | **200** |
| 工具结果 | **`KIMI_INVALID_RESPONSE`，不能认定接入成功** |
| 耗时 | 456 ms，包含服务初始化、授权解析及请求 |
| 代理计数 | 2 次；不等同于两次 Datasource 请求，授权解析也可能发请求 |
| 身份 | `dk-subscriptions/0.1.5`，未伪装官方客户端 |
| 原始响应 | 解析失败路径没有保留响应附件，无法据此判断是协议变化、业务错误还是其他内容 |
| 费用与全部源权益 | 未检查，仍未知 |

此前一次 runner 在导入 SDK 时出现 `ERR_PACKAGE_PATH_NOT_EXPORTED`，发生在初始化凭证服务和发起请求之前；改为与现有入口相同的配套 pi-ai 模块定位方式后才进行了上表这一条真实请求。没有把导入失败当成一次服务端拒绝。

浏览器自动化访问当前 GUI 时返回 `dsh web authentication required; reopen the URL printed by dsh web.`；本机 `orca` 命令也不可用。因此本次是**真实后端协议验证，不是已安装 GUI bundle 的端到端验证**，没有提取浏览器认证令牌、修改桌面 profile 或重启正在工作的 DSH。

随后用户额外同意再请求一次，并保存脱敏原始响应定位；结果见第 8 节。没有自动重试，也没有因 HTTP 200 就直接认定解析与业务成功。

## 8. 额外授权的响应留存与解析修复

2026-11-08，用户额外授权 **再请求一次说明**。同一真实客户端身份和共享 OAuth 路径收到 HTTP **200**、`application/json; charset=utf-8`，响应 **5,502 bytes**。通过宿主附件服务保存[脱敏原始响应](</.dsh/attachments/ed/…/kimi-description.response.txt>)；留存有 32 MiB 上限，并在保存前移除当前 access token。链接是本机证据，不是发布包内的第三方数据库文档副本。

### 根因与最小修复

响应是一个 **JSON 字符串**，解码后为 Markdown 数据源说明。首版 [kimi-tools.js](../../kimi-tools.js) 误将数据查询的 `result.assistant` 对象形态套用于说明结果，所以本来有效的说明被拒绝为 `KIMI_INVALID_RESPONSE`；不是已证实的 token 或身份拒绝。

修复仅在 `get_data_source_desc` 中接受该字符串形态，继续保留对象型结果的既有处理与所有输入、错误、大小、脱敏和附件边界。不根据说明接口推测 `call_data_source_tool` 的其他响应类型。新增[合成回归](../../test/kimi-tools.test.js)覆盖这次真实形状、原始 JSON 保留和 token 脱敏；[公开入口回归](../../test/catalog-runtime.test.js)也改用该响应形状。

### 修复验证

**没有再发真实请求。** 使用留存的原始字节离线重放，认证为合成值，只挂载宿主附件服务、不挂载凭证服务、不调用网络，验证：

- 解析成功，得到完整 **5,390 字符**说明，未截断，继续标记为不可信数据。
- 文档包含 API 名 `world_bank_open_data` 和 `world_bank_search_indicators`。这里只读取元数据，没有调用它们查询指标或业务数据。
- [修复后的完整 JSON 附件](</.dsh/attachments/ed/…/kimi-21a148c1.json>)与脱敏原始响应同为 SHA-256 `edb4cf47b2a7b11e2f76284779b9a5af64b332231a71b8aa26f7085e3e71b8a8`，保留全部 **5,502 bytes**。
- 受影响的两份测试 **17 项通过、0 失败、0 跳过**，包含真实桌面 SDK 的入口回归；没有把服务端样本或账号秘密写进长期测试。

截至本节，**累计只发了两次 Datasource 说明请求，每次均有用户明确同意，没有自动重试或真实数据查询**。已确认这个账号与真实客户端标识能取回 World Bank 的说明；这不等于所有数据源、业务取数、精确计费或第三方通用支持都获验证。当前 GUI 仍需重新加载本地 bundle 才能使用新代码；没有提取 GUI token、安装 bundle、改桌面 profile、重启 DSH、提交或推送。

## 9. 独立设置区域与状态链路

2026-11-08，用户截图确认此前只有模型授权卡，**独立工具后端不等于已提供独立界面**。第一版曾在[设置页](../../client.js)加入「Kimi 数据工具 / Kimi data tools」卡片，显示已加载后端的开关、共用 Kimi OAuth 凭证状态、两个工具名、费用和聊天用法；不是额外的模型下拉框或登录流程。移除了模型卡中“不含金融服务”的过时提示。该版顶部卡片现已由下节的两个独立子页取代。

同时修正状态链路：[公共状态方法](../../core.js#L155-L177)统一返回 `vendorTools`，[设置 HTTP 与账号工具](../../index.js#L96-L121)复用同一配置，前端不丢弃这项数据。旧后端没有该字段时显示“状态未知、请重新加载后端插件”，不把本地配置或登录成功当成当前启用/数据源权益已验证。

- 使用真实桌面 SDK 执行 `test/client.test.js`、`test/panel.test.js`、`test/core.test.js`、`test/catalog-runtime.test.js`，**55 项通过、0 失败、0 跳过**；涵盖中英文独立卡片、开关/未知状态、共用凭证、HTTP 与账号工具状态一致及已有授权流程。界面测试使用合成状态和现有确定性 hooks harness，不是实际浏览器端到端。
- 打开设置只读取状态，不发 Datasource 或模型推理请求；这轮未增加真实说明/取数调用。第一版交付时运行状态仍缺少 `vendorTools`，当时未确认新入口加载；随后用户截图已显示工具卡，运行状态也已返回 `vendorTools.kimiDatasource.enabled: true`。这证明后端工具已启用，但不代替下节新子页客户端的加载验证。
- 已在当前 GUI 地址刷新核查，但浏览器返回 `dsh web authentication required; reopen the URL printed by dsh web.`，未提取 token 或绕过验证；因此用户已登录窗口中的最终显示尚未验证。需要通过已登录宿主的正规插件管理流程加载更新后的本地 bundle 与配置，再重开设置；仅刷新页面不等于后端更新，也不能以重启替代配置导入。

## 10. 模型接入与数据工具分为两个子页

2026-11-08，按用户反馈将 `dk-subscriptions` 内部改为 **模型接入 / 数据工具** 两个子页，一次只渲染其中一页，不再把模型卡与工具卡堆在同一屏。使用原生导航按钮及 `aria-current` / `aria-controls`，没有增加路由或界面依赖。

- 随后按用户“只有标题”的反馈继续精简：删除两页的常驻说明、模型路由与目录脚注，以及数据页的查询示例、长工具名和配置文字。默认只保留标题、状态与必要操作；Kimi / Grok 费用提示放进默认关闭的「费用说明」，Grok 测试前的收费确认不变。
- 未连接时的「前往连接」只导航到模型页并恢复按钮焦点，不自动发起 OAuth。两个子页共用同一个设置 Panel，切换不卸载授权状态、不取消在途登录，也不重置已选模型；关闭整个面板时仍执行原有清理。
- 仅运行受影响的 `test/client.test.js`、`test/panel.test.js`，实际桌面 Electron / Node 24.21.0 下 **27 项通过、0 失败、0 跳过**。保留双语页面隔离、状态展示、默认折叠、费用提示、只导航不发请求、在途授权和模型选择保留的合成回归；原有授权域名、弹窗、剪贴板、取消及 Grok 费用确认检查均保留。
- 本轮没有新增真实说明、取数或模型请求。已访问并刷新当前 GUI 地址，但自动化浏览器仍返回 `dsh web authentication required`，已交还控制，未提取凭据或绕过验证；因此没有把 hooks 检查称为真实浏览器视觉或端到端验收。[前端入口](../../client.js)本身就是发布成品，无独立构建脚本；用户已登录窗口需加载新的插件客户端后重新打开设置，不能承诺未验证的热更新。

## 来源

- **S1**：[Kimi Code 官方 Plugins 文档](https://www.kimi.com/code/docs/kimi-code-cli/customization/plugins) — Datasource 产品、OAuth、两层 Skill/工具机制、按次计费、只读与时段限制。
- **S2**：[官方 marketplace](https://api.kimi.com/coding/v1/plugins/marketplace) 与其提供的 [Datasource 3.5.1 分发包](https://kimi-for-coding-plugins.tos-cn-beijing.volces.com/plugins/kimi-datasource/3.5.1/02abe5) — 版本、平台、哈希、manifest、工具 schema 和底层请求静态证据。分发包只作静态解读，不运行。
- **S3**：[Kimi Work 插件中心](https://www.kimi.com/help/kimi-work/plugin-center) — 内置专业数据与 Neon / Supabase 外部应用的分类。
- **S4**：[Kimi API 概述](https://www.kimi.com/help/kimi-api/api-overview) — 开放平台 API 与会员/Code 订阅的区别。
- **S5**：pi-ai 1.1.0 公开发布物：[Kimi OAuth 实现](https://unpkg.com/@earendil-works/pi-ai@1.1.0/dist/auth/oauth/kimi-coding.js)、[认证类型](https://unpkg.com/@earendil-works/pi-ai@1.1.0/dist/auth/types.d.ts)、[Models 接口](https://unpkg.com/@earendil-works/pi-ai@1.1.0/dist/models.d.ts) — `headers.Authorization` 返回形状、授权解析与刷新接口。不是对本机精确安装版本的宣称。
- **S6**：[Kimi Code 社区倡议](https://www.kimi.com/code/docs/kimi-code/community-guidelines.html) — 个人交互式、兼容 Agent 框架、不得伪造客户端身份/二次分售/批量使用。
- **S7**：[Kimi 构建应用说明](https://www.kimi.com/help/websites/websites-overview) — 应用云数据库、登录、持久化与代码导出边界。
- **S8**：[Kimi Code 会员权益](https://www.kimi.com/code/docs/kimi-code/membership.html) — 共享额度、Extra Usage / 加油包自动兜底；不代表已证实每个 Datasource 方法的精确计费。

[S1]: https://www.kimi.com/code/docs/kimi-code-cli/customization/plugins
[S2]: https://api.kimi.com/coding/v1/plugins/marketplace
[S3]: https://www.kimi.com/help/kimi-work/plugin-center
[S4]: https://www.kimi.com/help/kimi-api/api-overview
[S5]: https://unpkg.com/@earendil-works/pi-ai@1.1.0/dist/auth/oauth/kimi-coding.js
[S6]: https://www.kimi.com/code/docs/kimi-code/community-guidelines.html
[S7]: https://www.kimi.com/help/websites/websites-overview
[S8]: https://www.kimi.com/code/docs/kimi-code/membership.html
