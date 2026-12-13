# Grok 接入可行性核查

核查日期：2026-11-07。范围：本仓库、目标依赖的 npm 发布包、公开官方文档、公告、OIDC 元数据与 OpenCode 上游源码；不读取本机账户或密钥，不登录、不安装 CLI、不发起推理。本报告不等于账户权益或端到端联调验证。

## 结论

| 路线 | 判断 | 对 DSH 的含义 |
| --- | --- | --- |
| xAI API 直连 | **可行，官方明确支持自己的 agent loop。** | 可作 DSH 主模型 provider；优先 Responses。需要 API 凭据和账户计费安排，不能冒充“只用订阅”。 |
| 订阅 OAuth 主模型 | **技术可接：目标 SDK 已有实现；DSH 场景的授权与严格订阅计费仍待确认。** | 不必重写 OAuth 或模型协议。OpenCode 已获官方公告支持，但不能直接等同于任何第三方都可复用其公共 client、享有同样权益；本仓库证据见第 5 节。 |
| 官方 Grok CLI / ACP | **有明确公开协议，适合接外部编码代理。** | DSH 可充当 ACP client；接入的是完整 Grok Build agent，不是可直接替换 DSH agent loop 的 LLM provider。 |

依据分别见 [Build 官方概览](https://docs.x.ai/build/overview)、[OpenCode 官方公告](https://x.ai/news/grok-opencode)、[CLI headless / ACP 文档](https://docs.x.ai/build/cli/headless-scripting)。若产品硬约束是“订阅之外绝不产生 API 费用”，当前不能仅凭 OAuth 登录或 ACP 成功就宣布满足。

## 1. 官方 API：主模型接入所需能力

以下是**已验证的公开接口事实**，不是实际账户调用结果。

- **认证与地址**：推理 API 为 `https://api.x.ai/v1`，官方文档规定 `Authorization: Bearer <xAI API key>`；管理 API 另有地址和凭据。OpenAI SDK 可换 `base_url` 使用，不需要假定网页 cookie 可当 API 凭据。[推理认证与兼容性](https://docs.x.ai/developers/rest-api-reference/inference)
- **两个协议**：`POST /v1/responses` 与 `POST /v1/chat/completions` 均有官方参考。后者仍存在，但迁移文档将其标为 legacy / deprecated，建议新集成用 Responses。兼容 OpenAI 协议不表示所有参数与语义都完全相同。[Responses 参考](https://docs.x.ai/developers/rest-api-reference/inference/responses)、[Chat Completions 参考](https://docs.x.ai/developers/rest-api-reference/inference/chat-completions)、[迁移对照](https://docs.x.ai/developers/model-capabilities/text/comparison)
- **工具**：支持 JSON Schema function calling；模型返回调用，客户端执行并回传结果。Responses 使用 `function_call` / `function_call_output`、`call_id`。文档特别说明：即使开启 streaming，完整 function call 仍一次发在一个 chunk 中，不能假定参数必然逐 token 增量出现。服务端 Web/X 搜索、代码执行、MCP 与 DSH 本地工具是不同能力，部分另收费。[Function calling](https://docs.x.ai/developers/tools/function-calling)、[API 定价](https://docs.x.ai/developers/pricing)
- **流式**：`stream: true` 使用 SSE；需适配对应协议事件、取消与长 reasoning 等待时间，不能只消费最终文本。[Streaming](https://docs.x.ai/developers/model-capabilities/text/streaming)
- **Reasoning**：当前 4.7 / 4.6 / 4.5 可调 effort，默认 high，不能关闭；4.6+ 支持 xhigh。Responses 的 `reasoning.encrypted_content` 是续轮用的不可读状态，不是可显示的完整思维链；4.7 始终返回该密文，应原样保留。DSH 自管历史时宜显式考虑 `store: false` 与 reasoning 状态回传，不能把 `previous_response_id`、服务端存储、密文续轮混成一件事。reasoning tokens 计入费用。[Reasoning](https://docs.x.ai/developers/model-capabilities/text/reasoning)

**保留一处官方文档差异**：迁移对照称 Chat Completions 不返回 reasoning 内容，Streaming 示例却读取 `delta.reasoning_content`。因此不能笼统承诺所有 Chat 模型都有/都没有同一 reasoning 字段；实现以具体模型验证为准，优先 Responses。[迁移对照](https://docs.x.ai/developers/model-capabilities/text/comparison)、[Streaming](https://docs.x.ai/developers/model-capabilities/text/streaming)

### 当前公开模型目录

抓取到的 Text API 价格表列出：`grok-4.7`、`grok-build-0.1`、`grok-4.6`、`grok-4.5`、`grok-4.3`、`grok-4.20-multi-agent-0309`、`grok-4.20-0309-reasoning`、`grok-4.20-0309-non-reasoning`。`grok-4.7` 为 500k context，短上下文每百万输入/缓存输入/输出为 $2 / $0.50 / $6；prompt 达 200k 后整次请求按长上下文 $4 / $1 / $12 计费。`grok-build-0.1` 为 256k context，短上下文 $1 / $0.20 / $2。目录还包含图像、视频、语音产品，它们不等于编码主模型。[模型概览](https://docs.x.ai/developers/models)、[完整价格表](https://docs.x.ai/developers/pricing)

官方还明确 **Grok 4.7 Fast 仅供 Cursor 与 Grok Build，不在公开 API**。不能把产品展示名都当成 API model ID。实际可用清单应由用户授权后查询 `GET /v1/models`；`GET /v1/language-models` 还提供模态、别名、价格等元数据。本次没有携带凭据调用它们，因而没有验证任何账户的模型权限。[API 定价及可用性](https://docs.x.ai/developers/pricing)、[Models REST 参考](https://docs.x.ai/developers/rest-api-reference/inference/models)

## 2. API 与订阅计费：官方口径不能强行合并

| 实际抓取的一手说明 | 可以确认什么 | 不能推出什么 |
| --- | --- | --- |
| API Accounts FAQ 明说 Grok 与 API 共用账户，**billing is separate**；Console billing 按 team 的 prepaid / 月结收费。 | 共用登录不等于共用所有计费权益；API 是有价格的产品。 | 不能仅凭已有 SuperGrok / X Premium 就保证任意 API key 免费。 |
| Grok 消费 FAQ 称 SuperGrok 从 2026 年 6 月起滚动上线共享周额度；Usage breakdown 明列 **API、Build、Chat、Imagine、Voice**，额度后可用额外 credits。 | 当前官方确实存在跨产品额度叙述。 | 不能反过来说订阅与 API 永远毫无关系，也不能确定每个旧 team / key 都已迁移。 |
| 新 X Subscription 是可选合并 Grok / Cursor / X 的方案；未切换账户保留原安排。extra usage 限符合资格的第一方 usage，预充值、自动充值与支出上限另有规则。 | 套餐、账户迁移、产品与模型来源会影响结算。 | 不能把该方案推广到所有 SuperGrok、所有 X 付费档、所有第三方集成。 |

来源：[API Accounts FAQ](https://docs.x.ai/developers/faq/accounts)、[Console billing](https://docs.x.ai/console/billing)、[Grok 消费 FAQ](https://docs.x.ai/grok/faq)、[X Subscription](https://docs.x.ai/x-subscription/overview)、[Extra usage](https://docs.x.ai/x-subscription/extra-usage)。这些页面的范围不同、措辞亦有张力；本次没有账户级账单来消除差异，故保留而不猜测。

**费用安全结论**：客户端“不切换 API key”与服务端“不消耗预充值、不自动充值”是两件事。API Console 说明月结 limit 为 $0 时仍可消费已有 prepaid，auto top-up 也可另开。因此不能把禁用 fallback、禁用自动充值、月结 $0 中的任何一个，单独当成“只用订阅、零额外扣费”的证明。[Console billing](https://docs.x.ai/console/billing)、[Extra usage](https://docs.x.ai/x-subscription/extra-usage)

## 3. OpenCode 订阅 OAuth：真实存在，但复用边界未明

### 已验证：官方公告与上游实现

2026-05-21 的 [xAI 公告](https://x.ai/news/grok-opencode) 明确说可在 OpenCode 内使用 **SuperGrok 或 X Premium** 订阅、使用 Grok Build，并列出浏览器及 Headless / Remote / VPS 两种登录入口。2026-05-27 的 [Kilo Code 公告](https://x.ai/news/grok-kilocode) 也明确支持，但写的是 **SuperGrok 或 X Premium+**。这证明并非只能用 Grok 自家 CLI；同时不能把前一公告的泛称解释为所有 X 付费档位都获同等权益。

本次 [GitHub latest release](https://api.github.com/repos/anomalyco/opencode/releases/latest) 返回 **v1.19.5**，发布于 2026-10-28；[tag 元数据](https://api.github.com/repos/anomalyco/opencode/git/ref/tags/v1.19.5) 指向 `810c0eba1a7348036f8bdf61e6632d0c36c6876c`。以下为**静态源码事实**，没有运行授权流程：

| 实现点 | 固定版本源码证据 |
| --- | --- |
| 注释为 Public Grok-CLI OAuth client；公开 client ID 为 `b1a00492-073a-47ea-816f-4c329264a828`，不是 client secret。scope 为 `openid profile email offline_access grok-cli:access api:access`。 | [常量与 scope](https://github.com/anomalyco/opencode/blob/810c0eba1a7348036f8bdf61e6632d0c36c6876c/packages/opencode/src/plugin/xai.ts#L5-L17) |
| `auth.x.ai/oauth2/device/code` 申请 device code，带 `referrer=opencode`；`/oauth2/token` 交换和刷新 token。 | [device 请求](https://github.com/anomalyco/opencode/blob/810c0eba1a7348036f8bdf61e6632d0c36c6876c/packages/opencode/src/plugin/xai.ts#L108-L127)、[轮询](https://github.com/anomalyco/opencode/blob/810c0eba1a7348036f8bdf61e6632d0c36c6876c/packages/opencode/src/plugin/xai.ts#L148-L197)、[刷新](https://github.com/anomalyco/opencode/blob/810c0eba1a7348036f8bdf61e6632d0c36c6876c/packages/opencode/src/plugin/xai.ts#L77-L92) |
| OAuth loader 给 SDK dummy key，再在 fetch 中覆盖 `Authorization: Bearer <access token>`；默认沿用 xAI API base URL，不是抓取 Grok 网页会话。刷新失败抛错；该插件没有“失败后偷偷换 API key”的分支。 | [loader 与刷新](https://github.com/anomalyco/opencode/blob/810c0eba1a7348036f8bdf61e6632d0c36c6876c/packages/opencode/src/plugin/xai.ts#L205-L295) |
| 手动 API Key 是独立登录选项；如果用户中途把存储认证改成 API，插件会放行该 API 请求。 | [认证切换](https://github.com/anomalyco/opencode/blob/810c0eba1a7348036f8bdf61e6632d0c36c6876c/packages/opencode/src/plugin/xai.ts#L224-L230)、[登录方法](https://github.com/anomalyco/opencode/blob/810c0eba1a7348036f8bdf61e6632d0c36c6876c/packages/opencode/src/plugin/xai.ts#L297-L336) |

版本差异也应保留：公告的两个菜单入口，在 v1.19.5 中已是一个订阅 device-code 入口加手动 API Key。当天 dev commit `c72ce6cf8258ec82dfdf872c2c2173a1223b9ced` 已重构目录，并将历史 browser method 迁移至 device method；不能拿一个旧路径或旧菜单判断功能不存在。[当天 dev 实现](https://github.com/anomalyco/opencode/blob/c72ce6cf8258ec82dfdf872c2c2173a1223b9ced/packages/core/src/plugin/provider/xai.ts#L76-L107)

### DSH 能否直接复用、注册自己的 OAuth client？

- **已验证**：公开 [OIDC discovery](https://auth.x.ai/.well-known/openid-configuration) 返回授权码、refresh、device-code grant，支持 S256 与 public-client 的 `none` token endpoint auth，列有 `grok-cli:access`、`api:access`。所以“xAI 没有 OAuth/device auth”不成立。
- **静态推论**：OpenCode 通过 OAuth bearer 接模型请求，并未把整个 Grok CLI 嵌进去；因此在 DSH 自己的 agent loop 内实现类似模型适配，技术机制上有参照。但 bearer 被接受不等于任意 client、模型、账户和用途都获得相同订阅权益。
- **未确定**：本次公开资料没有找到面向任意第三方的 xAI OAuth client 自助注册流程、订阅模型接入合同或完整计费契约；discovery 也没有 `registration_endpoint`。**这不是“禁止第三方”的证据**，也不是注册资格或复用许可已经成立的证据。需向 xAI 确认独立 client / 授权复用方式、scope、产品展示与分发限制、账户/model entitlement、限额和刷新政策。
- 企业文档中可配置的 `[auth.oidc] client_id` 指向企业自己的 Entra / Okta 等 IdP，不能当成“可自助注册 xAI 订阅 OAuth client”的证明。[企业认证文档](https://docs.x.ai/build/enterprise)

### 如何防止付费 API fallback

**给 DSH 的建议，不是已完成的实现**：订阅与 API-key 模式必须是不同认证路由；订阅路由只接受选定 OAuth 凭据，不查找或回退到 `XAI_API_KEY`、全局 API key、其他 provider 或网关。授权失败、refresh 失败、额度错误均应明确停止，而不是静默换计费来源。密钥模式若要启用，应由用户另行明确选择。

OpenCode 插件的错误传播与 dummy-key 覆盖可作实现参照，但不能据局部源码保证任意 OpenCode 配置都绝不会走 key：其 provider 层会加载环境/保存的 key，之后仍可重应用配置。[凭据与插件加载顺序](https://github.com/anomalyco/opencode/blob/810c0eba1a7348036f8bdf61e6632d0c36c6876c/packages/opencode/src/provider/provider.ts#L1636-L1709)、[SDK key 取值](https://github.com/anomalyco/opencode/blob/810c0eba1a7348036f8bdf61e6632d0c36c6876c/packages/opencode/src/provider/provider.ts#L1834-L1835)。本次也没有找到一个已文档化的模型请求参数，可以强制服务端“只扣订阅，超出拒绝、绝不扣 prepaid”；严格费用承诺仍待 xAI 确认。

## 4. Grok Build / CLI / ACP：外部代理路线

**已验证**：Build 官方定位是完整编码 agent；提供 TUI、`grok -p` headless、`plain/json/streaming-json` 输出，以及 `grok agent stdio` 的 JSON-RPC stdin/stdout ACP 接口。CLI 还管理本地规则、技能、插件、MCP、权限、沙箱及会话，不能把它误称为纯文本模型代理。[Build 概览](https://docs.x.ai/build/overview)、[CLI 参考](https://docs.x.ai/build/cli/reference)、[设置参考](https://docs.x.ai/build/settings/reference)

官方 ACP 示例的契约是：`initialize` → 选择 `authenticate` method → `session/new`（cwd、MCP）→ `session/prompt`。正文通过 `session/update` 中的 `agent_message_chunk` 到达；`session/prompt` 返回完成元数据，不直接承载全部正文。示例有环境 key 时优先 `xai.api_key`，否则用 `cached_token`，**不能原样复制后宣称订阅专用**。自动化运行还应按文档关闭自动更新检查。[Headless / ACP 完整示例](https://docs.x.ai/build/cli/headless-scripting)、[ACP 官方协议概览](https://agentclientprotocol.com/protocol/v1/overview)

| DSH 嵌入 LLM provider | DSH 调用外部 ACP agent |
| --- | --- |
| DSH 控制 system prompt、历史压缩、工具 schema、调用循环与 token usage 适配。 | Grok Build 控制自己的 agent loop、内置工具与会话；DSH 协商能力、接收更新、处理权限和进程生命周期。 |
| API 或获支持的独立 OAuth 模型适配。 | 官方 CLI 进程 + ACP client。 |
| 可以成为 DSH 原有主模型的一种实现。 | 更适合作为外部编码代理入口；要伪装成原有主模型会产生 agent-loop / 工具控制权错配，需另行设计与验证。 |

**防漏用 key 的重要细节**：官方企业文档给出的解析优先级是 `model.api_key > model.env_key > active session token > XAI_API_KEY`。所以仅清理环境变量或选一次 `cached_token` 还不够；需隔离并审计子进程配置，限制模型和 endpoint。官方支持在 requirements policy 中 pin `[grok_com_config] disable_api_key_auth = true`，拒绝 `xai.api_key` 并强制第一方 xAI 请求使用 IdP session；第三方 BYOK endpoint 不受此开关保护，仍须另行限制。这个开关只约束认证，**不是订阅超额计费开关**。[认证优先级与强制策略](https://docs.x.ai/build/enterprise)

## 5. 本仓库与目标 SDK：不是从零开发

### 已核实的复用点

| 本地证据 | 对接入的影响 |
| --- | --- |
| [core.js:3–7](<../../core.js#L3-L7>) 将 Grok 的 `route` 设为 `null`；[core.js:117–120](<../../core.js#L117-L120>) 因此返回不可用。 | 当前是项目主动禁用，不是已经证明上游不支持。 |
| [package.json:14–21](<../../package.json#L14-L21>) 要求官方适配器 `0.2.1-rc.5`；其[发布包](https://registry.npmjs.org/@deepseek-ai/dsh-llm-pi-ai/-/dsh-llm-pi-ai-0.2.1-rc.5.tgz) 依赖 pi-ai `^1.1.0`。本次另行下载并静态检查了 [pi-ai 1.1.0 发布包](https://registry.npmjs.org/@earendil-works/pi-ai/-/pi-ai-1.1.0.tgz)。 | 目标依赖范围的最低版本已经有 xAI OAuth；不是拿旧 SDK 的功能推测新版本。 |
| [index.js:12–22](<../../index.js#L12-L22>) 从官方适配器安装位置解析配套 SDK；[core.js:40–93](<../../core.js#L40-L93>) 复用原生 OAuth、凭证锁和流式传输。 | 应沿用现有链路；无需新增 SDK、复制 OAuth、引入网页 cookie 或另写 Grok adapter。 |
| [client.js:418–429](<../../client.js#L418-L429>) 已能显示设备码、复制码和打开授权链接；[client.js:109–116](<../../client.js#L109-L116>) 的精确域名白名单尚无 xAI。 | 设备码 UI 可以复用，但只改 `route` 一行不够；必须核实实际返回的浏览器验证域名，不能直接把 API host 当成验证页 host。 |
| [model-sources.js:35–65](<../../model-sources.js#L35-L65>) 目前只有 OpenAI 账号模型 source；[models.js:27–89](<../../models.js#L27-L89>) 已提供通用账号隔离与缓存。 | Grok 账号模型发现尚未接入。API 的 `/models` 文档并不自动证明订阅 OAuth 可用该接口；没有核实就继续标为 SDK-local，不把静态目录冒充账户权限。 |

发布包内核对到的关键位置如下；这是静态实现证据，不是登录或调用成功记录：

```text
@earendil-works/pi-ai@1.1.0
  dist/providers/xai.js:6–22
    原生 xai provider；baseUrl https://api.x.ai/v1；OpenAI Responses API。
    同时定义 API-key 与 OAuth；OAuth 标记 isSubscription: true。
  dist/auth/oauth/xai.js:5–8,114–119,158–188
    与 OpenCode 相同的公共 client ID；scope 包含 grok-cli:access 与 api:access。
    referrer 为 pi；device-code 登录、refresh 和 access token 认证均已实现。
  dist/auth/resolve.js:24–38,100–121
    已存 OAuth 走其专属 handler；刷新失败抛错，不静默回退环境 API key。

@deepseek-ai/dsh-llm-pi-ai@0.2.1-rc.5
  lib/index.js:2454–2479,2490–2512,2562–2595
    xai 不在 UNSERVED_OAUTH 排除项；注册通用 OAuth flow。
    device_code 事件桥接为 notice.url / notice.code；无需专用 Grok 授权服务。
```

两个发布包均通过 `npm pack --ignore-scripts` 下载到临时目录，仅提取源码检查；未安装或执行下载包。适配器发布包的 npm shasum 为 `ba113dcf2ce622b2445be0098fdf50dfee08541b`，pi-ai 1.1.0 为 `7729247848ae3c5481cd66367790472ab4a6e4f3`。由于依赖是 `^1.1.0`，这不等于已经核实桌面进程加载的精确 SDK 版本；本机另有旧版缓存，也没有被当成目标运行时验证。

`isSubscription: true` 是 SDK 的认证标记，不是 xAI 出具的“不扣 prepaid”契约。复用 SDK 也不等于本项目自行复制公共 client ID；但该 client 经 DSH 分发使用的授权范围仍需按第 3 节确认，不能据此宣称允许或禁止。

### 最小实施范围（尚未实施）

1. 在现有 providers 表启用例如 `subscription-xai` 的独立订阅路由，沿用 `subscriptionBindings`；不增加 API-key handler，不改变已有 API 路由。
2. 核实浏览器验证域名后加入精确白名单，同步中英文提示、[index.js:99–100](<../../index.js#L99-L100>) 的工具说明与现有禁用预期测试；不放宽为任意子域名。
3. 先使用明确标注来源的 SDK 模型目录；只有确认官方账号模型接口、字段及适用 OAuth scope 后，才注册 Grok account source。目录中的模型不等于账户享有全部模型。
4. 回归 OAuth 类型限制、无 key/env fallback、设备码、取消/刷新/退出、401/403/429/额度错误与脱敏；经用户单独授权后，再做最短实际推理及账单/usage 核对。后者只能验证该账户和当时场景，不能替代普遍计费契约。

### 本次验证边界

- 现有 `npm test`：58 项，55 通过、0 失败、3 跳过；`npm run check` 通过。跳过的是 2 个 network-runtime 和 1 个 catalog-runtime 检查，需要 DSH 配套运行时与 `DSH_TEST_UNDICI`，不计作桌面集成通过。
- Lead 匿名复核 OIDC 元数据成功：系统手动 HTTPS 代理开启，走该代理可读到 device-code / refresh / authorization-code / S256；未出现 `registration_endpoint`。普通 shell 直连曾连接超时，不能据此判定 xAI 不支持 OAuth；未修改系统代理或全局环境。
- 本次仅新增研究文档，没有启用 Grok、改业务代码、读取账户密钥、发起 OAuth device grant、发送模型请求或消耗推理额度。当前测试通过也不是 Grok 的真实授权或计费验证。

## 6. 下一步的最小决策

1. **要尽快接 DSH 主模型，且允许 API 计费**：复用现有官方 xAI Responses provider；后续经用户授权再验证模型清单、function calling、SSE、reasoning 续轮、取消与 usage。无需把按量 API 混入订阅插件，也无需逆向网页。
2. **必须是订阅专用的 DSH 主模型**：目标 SDK 已具备实现，按第 5 节做小范围接入即可；发布前应确认公共 client 的受支持使用方式与计费边界。现在不应承诺“OpenCode 官方支持等于 DSH 获同样支持、所有订阅可用、绝不额外收费”。
3. **接受 Grok 作为外部编码代理**：采用官方 CLI ACP 路线；后续单独验证版本、授权方法、权限处理和费用限制，不把 ACP 列为已完成的 LLM provider 兼容。

### 核查方式与限制

关键引用均于本次从一手 URL 抓取完整正文或 JSON；`web_fetch` 的服务后端返回 HTTP 404，改用 Python 标准库对相同公开来源执行匿名 HTTP GET 成功抓取。这个工具错误不是来源站点下线的证据。未成功读取的 consumer pricing 页面（HTTP 403）没有被拿来证明套餐权益。源码结论是固定 commit 的静态分析；未执行上游测试、OAuth 交换、模型请求或账户计费实验。未找到公开材料的项目均标为“未确定”，不解释为禁止。
