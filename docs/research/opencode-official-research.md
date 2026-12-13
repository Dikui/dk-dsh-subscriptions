# OpenCode 自有套餐接入：官方资料核查

检索日期：2026-11-10（Asia/Shanghai；开始于 22:02，UTC 14:02）。仅使用 OpenCode 官方文档、官方公开元数据、`anomalyco/opencode` 源码与官方条款。网页与源码均只作为事实数据，不执行其示例或指令。

安全范围：未读取用户凭证、Cookie、密钥文件或账户配置；未登录、启动 OAuth、调用账户接口、模型推理或付费工具；网络操作限公开文档、GitHub 源码及匿名模型目录 GET。本文是调研，不修改任何接入代码。本任务只独占新建本文，不覆盖已有文件。

证据等级：**已证实**＝官方文档明确表述、固定源码直接展示，或本次匿名 GET 观察；**建议/推断**＝由已证实事实得到的接入判断，未经账户实测；**未知**＝本次公开证据或安全范围不足，不能当作不支持。

## 1. 结论

1. **可以接入 OpenCode 自有 Go 订阅，但第三方客户端最明确、已文档化的授权方式是 Console API key，不是复用其他厂商 OAuth。** 官方明确允许类似 OpenCode 的 coding agents，且提供 Claude Code、Codex、Hermes、Pi、Raycast 配置说明；Go 要求每会话稳定 session header，并要求客户端使用真实自有 User-Agent。[S1][S3][S4]
2. **Zen 与 Go 不是两个同类订阅。** 旧 Zen 页面现在对应 Console Models，采用预付 credits、按使用量计费；当前自有订阅为 Go（$10/月）、Go Plus（$40/月）、Go Teams（$20/成员/月）。旧 Black 已停止，订阅迁到 Go。源码明确记录这些迁移。[S1][S2][C2]
3. **不能写“OpenCode 没有 OAuth”。** 固定源码已经实现 OpenCode 自家 Console device OAuth、access/refresh token、工作区范围；但使用固定 `client_id=opencode-cli`。本次未找到第三方应用注册此设备流、复用该 client ID 或直接用该 token 调 Go 推理的公开授权承诺。现阶段不应把它冒充成第三方已支持的 OAuth 接入。[C3][C4]
4. **Console MCP 的 OAuth 是另一授权面。** 官方对 `https://opencode.ai/console/mcp` 明确提供 OAuth + dynamic client registration，用于管理工作区；这不能证明 MCP token 可以作为推理凭证。[S3]
5. **Go 不保证订阅费封顶。** 启用 Extra Usage 后，套餐额度用尽会转到 PAYG credits；Go Teams 默认开启 Extra Usage。再叠加 auto-recharge，可继续自动付款。必须区分“含量订阅”“额外付费”“自动充值”。[S1][S5]
6. **公开模型目录足够支持显式原生协议映射，但不证明用户资格。** 匿名 GET 可取到模型 ID、原生 API、base URL、SDK、能力、限制、价格和兼容字段；目录不能证明用户已订阅、key 可推理、地域许可或剩余额度。[S8][S9][S4]
7. **DSH 有需先确认的兼容边界。** Go 官方页面明确把 DeepSeek Harness 列为部分路径缺 session 的客户端，认可它的 native header；这是官方文档中的兼容告警，不是本文实测 DSH。不能仅因存在 provider 就承诺全部路径可用。[S1][C1]

## 2. 产品与账单不能混称

| 对象 | 官方确认的性质 | 对接时的含义 |
|---|---|---|
| OpenCode 客户端 | 可连接其他模型提供方；使用 Go/Console 完全可选 | 安装客户端不等于购买 OpenCode 自有套餐。[S1][S2][S10] |
| Zen / 当前 Console Models | AI gateway；预付 credits，按模型输入、输出、缓存 token 等价格计费 | 是 PAYG，不是“已有订阅随便调用”；`opencode` 为官方 Pi 文档的 PAYG provider ID。[S2][S5][S7] |
| Go / Go Plus | 分别 $10/月、$40/月；限单成员 workspace | 是 OpenCode 自有含量订阅；Plus 有更高额度，但不是所有模型统一倍数。[S1][C1] |
| Go Teams | $20/成员/月，每个成员有自己额度；相应模型月限额比 Go 高 $5 | 多成员 workspace；中途加入成员收 $20 并给完整月 allowance；**service accounts 不在 Go Teams 覆盖内**。[C1] |
| Black | 官方源码写明已 discontinued，订阅迁到 Go | 不应作为当前另一个可售套餐实现。[C2] |
| Console 自接供应商（BYOK） | 用户自己的 provider 用量由该 provider 计费 | 不自动算成 Go 使用量；不能拿 Console key 或 OpenCode 名称推导订阅覆盖。[S5][S6] |

命名证据：官方源码将 `/zen` 映射到 `/console/models`，`/go` 与 `/zen/go` 映射到 `/console/go`；当前旧文档入口 `/docs/zen/` 也返回标题 Models、正文 Console 的现行内容。历史搜索摘要可能仍叫 Zen，不应以旧摘要覆盖当前文档。[C2][S11][S2]

Go 当前模型已不止最初几种开放模型，还包括 Grok、GPT Luna、Claude Haiku、Gemini 等；可用清单会变化。因此“Go＝固定几款开源模型”不是可靠接口定义。[S1][S8]

## 3. 第三方客户端与凭证

### 3.1 官方明确支持的方式：API key

**已证实：** Harnesses 文档明确说把其他 coding agent 指向 Console gateway，使用 API key，即可使用 paid 或 Go 模型，费用计入 workspace。个人 key 以用户身份调用；service account key 面向 CI、共享机器和 integrations。[S3][S4]

- 每个 key 在创建时选择且只属于一个 workspace，不需要额外 workspace header。
- 推理使用 `Authorization: Bearer <Console API key>`。个人 key 受成员角色、预算、模型规则约束；SSO 工作区的个人 key 可能要求有效 SSO session（owner 例外）。
- key 可设有效期并可撤销；过期/撤销返回 401，权限不足返回 403。
- `Models: Read` 只允许发现模型；`Models: Request` 才允许推理。**列模型成功不等于能发模型请求。**
- service account 默认权限可能很宽；如只需推理，应选择 Restricted + Models Request。**Go Teams 明确不覆盖 service account，不能把通用 CI key 指南等同于 Teams 套餐资格。**[S4][C1]

官方 Pi 配置页直接列出 `opencode`（PAYG）、`opencode-go`（Go），两者读取 `OPENCODE_API_KEY`；其 `/login` 是输入/保存 key，不应仅因命令叫 login 就称为 OAuth。本文未读取该页面提及的本地存储位置。[S7]

### 3.2 第三方使用边界

**已证实：** Go 为 OpenCode 和产生类似请求的 coding agents 设计；客户端应发送常规 coding-agent 流量、真实自有 User-Agent（例如 `my-coding-agent/1.0`），每个会话带稳定 `x-opencode-session`。官方也认可若干客户端 native session header；转发时不能丢失。[S1][S3]

**已证实：** PAYG free-tier chat models 仅限 OpenCode；其他 harness 即使带 Console API key 也会被 403。官方让其他客户端使用 paid 模型或 Go。Go 目录里虽也有名称带 Free 的限时模型，不能仅按 `-free` 后缀一刀切；需要按所用产品目录、地域、隐私与权限判断。[S1][S2][S3]

**未知：** 公开文档并未保证所有第三方客户端永远兼容，Go 页面明确不作这种保证。批量服务、转售、代他人提供推理不属于已核实的“用户用自己的 key 运行 coding agent”范围，须另取官方书面确认，见条款章节。[S1][S12]

### 3.3 OpenCode 自家 Console OAuth：存在，但不能直接许诺第三方可用

固定源码观察：

| 位置 | 直接证据 |
|---|---|
| [Console provider:36–50][C3] | `clientID="opencode-cli"`；device code；token schema 含 access、refresh、expires、org_id |
| [Console provider:100–176][C3] | 注册 OpenCode Console account OAuth；JSON POST `/auth/device/code`，含 `supports_org_scope: true`；refresh grant 并持久化轮换 token |
| [Console provider:463–468][C3] | 同时注册 OAuth 与 API key（service account）连接方式 |
| [Console provider:793–847][C3] | 标准设备 grant 字符串；处理 pending/slow_down；读取用户/组织并记录选中 workspace |
| [ConsoleAccess][C4] | 默认 server 为 `https://opencode.ai/console`；Console 请求支持 Bearer access token 或 key，OAuth 可带 `x-org-id` |

以上是**源码事实**，不是已经验证了第三方 entitlement 或完整开放协议。默认设备端点据此为 `https://opencode.ai/console/auth/device/code`、`https://opencode.ai/console/auth/device/token`；本次没有向这些端点发请求。

**未知：** 第三方 Console inference OAuth 的 client 注册入口、可用 client ID、scope/audience、稳定性保证、访问权限和是否允许第三方复制 `opencode-cli` 身份。官方对第三方 harness 的指南仍是 API key。[S3][S4] 因而建议先选公开文档支持的 key 路径；如必须 OAuth-only，先向 OpenCode 确认授权契约，不应硬编码官方客户端身份。

### 3.4 必须区分的另外两种 OAuth

- **OpenCode 客户端使用 OpenAI/ChatGPT OAuth：** 官方 provider 文档说 ChatGPT Plus/Pro 可替代 OpenAI API key，用量计入对应计划；源码使用 OpenAI issuer，包含 ChatGPT sign-in 和 legacy Codex 路径。这是 OpenAI 的订阅，不是 OpenCode Go。[S10][C5][C6]
- **Console MCP OAuth：** `https://opencode.ai/console/mcp` 面向工作区管理，官方明确 DCR；不能把其 OAuth 授权直接移植为 Go 推理 token。[S3]

“OpenCode 支持别家 OAuth”“OpenCode 自己有 Console OAuth”“第三方可通过 key 使用 OpenCode Go”是三件不同的事，均不能互相替代证明。

## 4. Base URL、协议与模型发现

### 4.1 当前正式文档 URL

产品根地址：

| 计费路径 | 根地址 |
|---|---|
| PAYG | `https://opencode.ai/inference` |
| Go | `https://opencode.ai/inference/go` |

在根地址后拼接所需协议路径：[S3]

| 协议 | 路径 | 对应 Go SDK base URL |
|---|---|---|
| OpenAI Chat Completions | `/openai/v1/chat/completions` | `https://opencode.ai/inference/go/openai/v1` |
| OpenAI Responses | `/openai/v1/responses` | 同上 |
| Anthropic Messages | `/anthropic/v1/messages` | `https://opencode.ai/inference/go/anthropic/v1` |
| Gemini | `/google/v1beta/models/<model>:generateContent` | `https://opencode.ai/inference/go/google/v1beta` |

流式 Gemini 为 `:streamGenerateContent`。各 API 原生有对应请求/响应格式，Messages 文档要求 `max_tokens`。官方 Harnesses、Go、Models 文档明确所有 paid/Go **文本**模型也可由其他 API 输入，网关会翻译；这不等于所有模型、工具、媒体功能都完全等价。[S3][S6][S1][S2]

**建议：** 最小接入优先按元数据的原生 `api` 映射已有适配器；不要由模型品牌或名称猜协议。网关提供翻译不代表未知功能可以忽略验证。

**未知：** 历史 `/zen/v1`、`/zen/go/v1` 以及缺 `/openai`、`/anthropic`、`/google` 的旧推理地址，在当前服务中是否仍完整兼容。官方 legacy 源码注释提到旧 `/zen/...` 为 inference，避免页面重定向误伤，但没有提供完整推理路由实现与兼容承诺。[C2] 本次不通过推理请求验证；新接入应以当前文档 URL 为准，不能为了“试通”偷偷发收费请求。

### 4.2 公开目录的实际观察

本次匿名 GET 以下两个**模型元数据**端点，均 HTTP 200；未带 Authorization，也未调用推理：[S8][S9]

- Go：`https://opencode.ai/inference/go/v1/models`
- PAYG：`https://opencode.ai/inference/v1/models`

响应根为 `{"object":"list","data":[...]}`。记录中包含 `id`、`type`、`name`、`canonical_id`（部分有）、`modalities`、`capabilities`、`limit`、`cost`、`api`。`api` 以原生协议为键，内有 `base_url`、`sdk`、协议级能力与可选 `compatibility`。

本次 Go 目录中的原生映射示例：

| 模型 ID | `api` 键 | 原生 base URL/兼容要点 |
|---|---|---|
| `glm-5.3`、`kimi-k3` | `chat-completions` | `/inference/go/openai/v1`；有 `reasoning_field=reasoning_content` |
| `gpt-6-luna`、`grok-4.7` | `responses` | `/inference/go/openai/v1` |
| `claude-haiku-5-5`、`qwen3.8-max`、`minimax-m3` | `messages` | `/inference/go/anthropic/v1` |
| `gemini-4-argon` | `generate-content` | `/inference/go/google/v1beta` |

这是目录观察，不是这些模型均已成功实测。特别是同名模型在 PAYG 与 Go 的原生 API、限制、价格不一定相同，例如 `minimax-m3`；应分别处理产品目录。[S8][S9]

**不能推导的事：** 匿名目录不是登录账户 entitlement API，不能证明订阅状态、账单开关、额度、key scope、workspace 策略、地域/隐私许可。官方 API Overview 将认证请求描述为 key 方式，而公开模型目录本次实际可匿名读取；应同时保留这两个事实，不必为了目录人为要求用户先提供凭证。[S4][S8][S9]

## 5. 费用、额度与超额风险

### 5.1 Go 额度不是无限量，也不是充值现金

**已证实：** Go 以每个模型对应的美元月限额和 token 单价描述用量；5 小时为月限额的 20%，每周 50%，每月 100%。价格口径对 Go、Plus、Teams 相同，但额度不同；实际请求数依赖输入、输出、缓存，不是固定次数保底。[S1][C1]

例：当前 Go 表中 GLM-5.3 月限额 $15、GLM-5.2 为 $60；Go Plus 分别 $120、$180。表内美元为套餐 allowance 的计量口径，不是花 $10 获得可提现余额，也不应据此承诺任意模型额度可自由合并。公开资料未在本文中核实跨模型 allowance 的完整服务端算法。[C1]

长上下文、缓存读写与峰谷价格会影响用量；目录也含条件价格/multipliers。不要用固定“每请求多少费用”替代真实账单。[S1][S8]

### 5.2 额外收费链

| 风险点 | 官方事实 | 接入建议 |
|---|---|---|
| Extra Usage | 开启后 Go 达限改扣 PAYG balance；Teams 默认开启 | 不宣称 subscription-only；进入付费前明确告知，不能在客户端擅自开启。[S1][S5] |
| auto-recharge | 余额低时从默认支付方式自动购买 credits，含手续费 | 即使余额不能变负，也不意味着现金支出被封顶。[S5] |
| 支付手续费 | 充值另加 4.6% + $0.31；例如 $50 到账需付 $52.61 | 区分充值净额与支付金额；本文没有证实月订阅费也按同样手续费计算。[S5] |
| 无预算 | 没有 budget 时 spend unlimited | 建议用户在 Console 设置预算；不能只依赖本地累计。[S13] |
| 预算竞态 | 预算请求开始时检查；并发在途请求完成，可能略超 | 预算不是逐分钱原子硬上限。[S13] |
| 成员/自动续费 | Teams 中途加成员另收 $20；订阅月续费直到取消 | 本地登出不等于取消远端订阅。[C1][S12] |

PAYG 预付余额用尽时官方说 402、余额不负；有 credit agreement 的工作区还可月结。预算超限为 429，预算仅计 Go 额外 credits，用于套餐内的 Go 用量不计入 budget。因此不能把“$0 budget”当作禁用 Go 所有请求。[S5][S13]

### 5.3 推理响应的账单信息

官方 Inference API 规定在原生 usage 区域返回：[S6]

- `cost`：从余额实际扣取的美元；Go 套餐内为 0。
- `opencode.billing_source`：文档列 `free`、`balance`、`go`、`go-plus`、`byok`；没有明确 Teams 独立值，**未知，不能猜**。
- `opencode.list_cost`：按模型价格计算的美元，包含峰谷/长上下文条件。
- `opencode.allowance`：Go 本次折算进入套餐的美元用量。
- `opencode.estimated`：自带 provider key 时的估价标记；`opencode.tokens` 表示计费 token（输出含 reasoning）。

流式用量位置因协议而异：Chat 最后 usage chunk（需 include_usage）、Responses 的 `response.completed`、Messages 的 `message_delta`、Gemini 最后 chunk。**不能把 `cost=0` 看成未消耗套餐，也不能仅凭 `list_cost>0` 就说额外扣款。** 本次没有拿真实响应验证；以上为官方契约。[S6]

## 6. 使用条款与隐私边界

条款现行页及固定源码均标 **Effective Nov 8, 2026**。[S12][C7]

**已证实：**

- 托管服务/推理受 Terms of Use；非托管开源软件受仓库许可证，开源许可证不能自动当作托管套餐使用许可。
- 条款限定自己的 internal use，禁止代表/为第三方利益使用；禁止多账号绕过额度、访问、账单等限制，禁止欺诈、侵犯安全等行为。
- 条款包含较宽的自动化提取数据/Output、未登录自动进程、抓取等限制；与此同时官方 API 文档明确允许自己的脚本、CI/service accounts 和 harness。**本文不能替官方解释所有边界或认定一切自动化都被禁止/允许**，只确认已有明确指引的个人/组织内部 coding-agent API 使用。
- 付费按当时价格收取；经常性账单在取消前可自动扣款；服务可变更、限流或终止。[S12][C7][S4]

**建议：** 用户持自己 key 的本地 agent 与“平台集中保管一份 key、向其他用户转售/代理套餐”分开决策。前者有官方 harness 文档支持，后者没有由本文确认的许可；需要 OpenCode 书面澄清，不可从开源客户端源码推定合法性。

**隐私不是全模型统一零保留：** Go 文档有逐模型训练/保留表：部分模型保留 30 天，Contributor 模型允许训练、非 ZDR；DeepSeek 的 ZDR 协议按月更新，当前注明到 2026-11-30。DeepSeek/LongCat 需要 Global region，Muse Contributor 需允许训练；地域与 workspace privacy 设置都可能阻止目录内模型。因而接入前应保留用户选择与隐私提示，不能称“全 Go 零保留/不训练”。[S1]

## 7. 可行性判断与尚未验证清单

**建议/推断：最小可行目标是“OpenCode Go 套餐 API key provider”。** 前提是区分 Go/PAYG 根地址，使用真实客户端身份，在主对话和辅助模型调用都传递稳定会话 ID，并明确 Extra Usage 与 auto-recharge 风险。公开资料不支持把它宣传为“新增加一个无需 API key 的现成第三方 OAuth 订阅”。[S1][S3][S4][C3]

以下项目本次均未验证，不应记为已可用：

1. 任意真实用户是否已订阅、key 的权限/有效性、SSO、余额、Go 额度和 Extra Usage 状态。
2. 第三方 Console OAuth 注册、复用 `opencode-cli` 的许可及该 token 的 Go inference entitlement。
3. DSH 全部推理/辅助适配器的 session 传递；官方告警仍需本地与后续获授权的联调确认。
4. 旧推理 URL 别名、流式翻译、tool calling/reasoning/多模态在真实模型上的等价性。
5. Go/Plus/Teams 额度跨模型归一化的完整服务端算法，以及 Teams 在响应中的确切 billing_source。
6. 所有产品的退款、续费/取消生效细则及地区税额；不能单由本文价格表推算最终账单。

## 8. 版本、来源与可复核性

固定官方源码 commit：**`8f0bf22d69a7f6f98ea1a7a9196b1d5a3e449c0c`**，dev 快照；提交时间 **2026-11-10T14:00:25Z**。该快照 [CLI package manifest][C8] 的 version 为 **2.2.7**；这是源码版本，不据此声称所有线上服务/用户客户端均已部署此版。[C0][C8]

网页是检索当日的可变版本；固定源码用于复核产品、OAuth、条款等关键事实。公开模型目录是检索时快照，返回元数据会变化，本文未另保存整个目录以免额外改文件。个别顶层猜测 URL 取回失败后改用页面实际链接的 `/docs/console/...` 正式地址；结论只依赖成功获取的来源。

### 官方网页/公开元数据

- [S1 Go：价格、套餐、客户端、额度、Extra Usage、端点和隐私][S1]
- [S2 Console Models：当前 PAYG 与模型入口][S2]
- [S3 Harnesses：第三方、key、base URLs、session、MCP OAuth][S3]
- [S4 API Overview：个人/服务 key、workspace、权限、SSO][S4]
- [S5 Billing：credits、auto-recharge、手续费、402、月结][S5]
- [S6 Inference API：认证、协议、流式与费用字段][S6]
- [S7 官方 Pi 接入说明][S7]
- [S8 Go 公开模型元数据（本次匿名 GET 200）][S8]
- [S9 PAYG 公开模型元数据（本次匿名 GET 200）][S9]
- [S10 Providers：第三方 ChatGPT 订阅 OAuth 与 OpenCode Go 的区别][S10]
- [S11 旧 Zen 文档入口（现行内容为 Console Models）][S11]
- [S12 官方 Terms of Use][S12]
- [S13 Budgets：覆盖范围、无预算、429 与在途超额][S13]

### 固定官方源码

- [C0 commit 元数据][C0]
- [C1 Go 文档源码，尤其 L33–38 的单成员/Teams/service account 限定][C1]
- [C2 页面迁移与 Black 停止的源码][C2]
- [C3 自家 Console OAuth provider][C3]
- [C4 Console 默认地址与认证 header][C4]
- [C5 OpenAI/ChatGPT OAuth provider（别家订阅）][C5]
- [C6 Legacy Codex OAuth provider（别家订阅）][C6]
- [C7 固定版本 Terms of Use][C7]
- [C8 CLI 版本 manifest][C8]

[S1]: https://opencode.ai/docs/console/go/
[S2]: https://opencode.ai/docs/console/models/
[S3]: https://opencode.ai/docs/console/harnesses/
[S4]: https://opencode.ai/docs/console/api/
[S5]: https://opencode.ai/docs/console/billing/
[S6]: https://opencode.ai/docs/console/api/inference/
[S7]: https://opencode.ai/docs/console/harnesses/pi/
[S8]: https://opencode.ai/inference/go/v1/models
[S9]: https://opencode.ai/inference/v1/models
[S10]: https://opencode.ai/docs/providers/
[S11]: https://opencode.ai/docs/zen/
[S12]: https://opencode.ai/legal/terms-of-service
[S13]: https://opencode.ai/docs/console/budgets/
[C0]: https://api.github.com/repos/anomalyco/opencode/commits/8f0bf22d69a7f6f98ea1a7a9196b1d5a3e449c0c
[C1]: https://github.com/anomalyco/opencode/blob/8f0bf22d69a7f6f98ea1a7a9196b1d5a3e449c0c/services/site/src/docs/content/console/go.mdx
[C2]: https://github.com/anomalyco/opencode/blob/8f0bf22d69a7f6f98ea1a7a9196b1d5a3e449c0c/services/site/src/lib/legacy.ts
[C3]: https://github.com/anomalyco/opencode/blob/8f0bf22d69a7f6f98ea1a7a9196b1d5a3e449c0c/packages/core/src/plugin/provider/opencode.ts
[C4]: https://github.com/anomalyco/opencode/blob/8f0bf22d69a7f6f98ea1a7a9196b1d5a3e449c0c/packages/core/src/console-access.ts
[C5]: https://github.com/anomalyco/opencode/blob/8f0bf22d69a7f6f98ea1a7a9196b1d5a3e449c0c/packages/core/src/plugin/provider/chatgpt.ts
[C6]: https://github.com/anomalyco/opencode/blob/8f0bf22d69a7f6f98ea1a7a9196b1d5a3e449c0c/packages/core/src/plugin/provider/openai.ts
[C7]: https://github.com/anomalyco/opencode/blob/8f0bf22d69a7f6f98ea1a7a9196b1d5a3e449c0c/services/site/src/lib/legal/terms-of-service.ts
[C8]: https://github.com/anomalyco/opencode/blob/8f0bf22d69a7f6f98ea1a7a9196b1d5a3e449c0c/packages/cli/package.json
