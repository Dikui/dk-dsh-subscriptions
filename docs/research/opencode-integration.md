# OpenCode 订阅接入可行性

调研日期：2026-11-10（Asia/Shanghai）。范围：现有 dk-subscriptions、桌面 DSH 0.2.2-rc.1 所带 pi-ai 1.3.0、OpenCode 当日官方文档与公开源码。**只分析，未改功能、安装配置或账号；未登录、读取真实密钥、发送推理或收费请求。**

## 结论

**能接，首选 OpenCode Go；推荐使用官方支持的 API Key 接入，不把它伪装成 OAuth。**

- OpenCode Go 是月费套餐，官方明确支持其他 coding agent；Console / 原 Zen 是独立的按量付费入口。两者不可混为同一种订阅。[S1][S2][S3]
- 当前 DSH SDK 已有 `opencode-go` 和 `opencode`，包括多协议传输及会话头包装。只想使用 Go，优先配置宿主原生提供商；若要在本插件里统一管理、自动同步模型，再新增一个显式的 Go 套餐密钥模式。[L1][L2]
- OpenCode 最新源码**确实已有自身 Console device OAuth**，但当前安装的 pi-ai 提供商只声明 API Key，没有这套 OAuth。其源码使用 `client_id: opencode-cli`；本次未找到第三方独立客户端注册/复用此 ID 的官方说明，不能据源码就认定 DSH 可以借用该身份。[S4]
- 接入主要难点是认证边界、远端模型元数据、会话标识和计费说明，不是重写聊天传输。

官方事实详录见[OpenCode 官方资料调研](./opencode-official-research.md)。

## 1. 产品与认证不能混淆

| 对象 | 真实含义 | 本次建议 |
| --- | --- | --- |
| OpenCode 客户端 | 可连接其他厂商；在其中登录 ChatGPT/Kimi/Grok 不等于获得 OpenCode 自有额度 | 不复制其本地凭证，不另装 CLI |
| OpenCode Go / Go Plus / Go Teams | 同一个 Go 入口，月费与额度档位不同 | 优先接入 `opencode-go` |
| Console / 原 OpenCode Zen | 预充余额、按量收费 | 不作为 Go 的失败回退，不默认并入订阅入口 |
| Console device OAuth | OpenCode 自家账户/组织集成，源码具备设备授权与刷新 | 等第三方客户端授权契约明确后再评估 |
| Console MCP OAuth | 管理工作区的 MCP，支持动态客户端注册 | 不当作模型推理授权替代品 |

当前价格：Go **$10/月**，Go Plus **$40/月**，Go Teams **$20/成员/月**。Go/Plus 面向单成员工作区，Teams 覆盖成员，但 **service accounts 不包含在 Go Teams 套餐内**；不要照搬通用 CI 指引就认定服务账户 key 也享套餐。模型额度分别受 5 小时、周、月窗口限制；官方页面的“请求数”是特定 token/cache 假设下的估算，不是每轮聊天保证。[S1][S6]

**API Key 是认证形式，套餐/按量是计费形式。** Go 使用 key 并不表示它不是订阅；反过来，OAuth 也不能保证仅扣订阅额度。现有项目将两者绑定，是目前新增接入需要明确调整的产品约定。

## 2. 官方对第三方接入的明确支持

Go 文档要求普通 coding-agent 请求、自有 User-Agent，以及每个会话稳定的 `x-opencode-session`。不需冒充 OpenCode。[S1]

官方文档还直接列出 DeepSeek Harness：部分模型路径能收到会话信息，另一些路径缺失；服务端认识其原生头，剩余问题是覆盖全部适配器。这个描述不是“DSH 全面验证通过”，也不能用来代替当前安装版本的测试。[S1]

第三方 harness 文档明确：模型推理使用 Console API Key；付费模型与 Go 可由其他客户端使用，Console 的 free-tier chat models 则要求 OpenCode，其他 harness 可能收到 HTTP 403。不要把付费目录中的免费模型全部宣称为 DSH 可用，也不应绕过客户端限制。[S2][S3]

## 3. 已有代码能复用什么

| 位置 | 当前机制 | 对 Go 的影响 |
| --- | --- | --- |
| [core.js:3–7](../../core.js#L3-L7) | 固定三个提供商 | 需要增加 Go，不能只改这个数组就宣布完成 |
| [core.js:32–92](../../core.js#L32-L92) | 凭证仅接受 OAuth；提供商只有 `auth.oauth` 才建路由 | 原生 Go 的 API Key 会被拒绝 |
| [core.js:112–284](../../core.js#L112-L284) | status、login、refresh、test、logout 也限定 OAuth | 若做插件接入，统一按提供商声明选择认证方式；保持旧三家 OAuth-only |
| [index.js:43–158](../../index.js#L43-L158) | 复用 PiAiAdapter、官方授权与 SDK 模型层 | 不必写新 SSE/工具调用解析器；Go 加独立路由与密钥作用域 |
| [models.js](../../models.js) | 60 秒缓存、合并并发、取消、凭证切换隔离 | 可直接复用目录生命周期 |
| [model-sources.js:56–66](../../model-sources.js#L56-L66) | 未知模型继承单一传输模板 | Go 是多协议目录，不能随机取第一个 baseline 的 API |
| [model-sources.js:117–175](../../model-sources.js#L117-L175) | 指纹与请求认证也专门校验 OAuth | Go 需要显式 key 指纹与目录来源，不放松旧来源的 OAuth 校验 |
| [client.js:123–158](../../client.js#L123-L158) | 校验恰好三个提供商，并把 API key 当作非订阅凭证 | 改提供商集合与认证方式声明；Go 显示套餐密钥，不显示 OAuth 假提示 |
| [client.js:439–466](../../client.js#L439-L466) | 所有登录都预开授权窗口 | Go key 走已有 secret prompt，不预开空白 OAuth 页 |
| [speed.js:49–61](../../speed.js#L49-L61) | 按具体路由与协议声明速度能力 | Go 默认速度即可；不因模型叫 Grok 就继承直连 xAI Priority |

### 本地 SDK 的已确认能力

当前桌面应用携带 pi-ai 1.3.0：

- `opencode-go` / `opencode` 已声明 API Key 登录与 `OPENCODE_API_KEY` 环境变量；没有 `auth.oauth`。[L1]
- SDK 已支持 Anthropic Messages、OpenAI Chat Completions、OpenAI Responses、Google Generative AI。[L1]
- `withOpenCodeSessionHeader` 在 `options.sessionId` 存在时添加 `x-opencode-session`；没有会话 ID 时不生成。[L1]
- DSH PiAiAdapter 将 `options.sessionId` 传给 SDK，并附带自身 User-Agent。[L2]
- DSH 原生授权层已注册 `api-key` 方法，保存至宿主凭证系统，可直接复用；不需要写第二套密钥文件或从 OpenCode 的本地认证文件自动导入。[L2]

上述 SDK 模型清单只是安装时快照，不代表今日可用目录或账户权益。官方接口已经出现本地 SDK 清单未列的新模型，因此不能把 SDK 的静态列表当成自动同步完成。

## 4. 推荐的最小方案

### A. 只希望在 DSH 使用 Go：先用宿主原生入口

选择原生 `opencode-go`，通过宿主安全凭证界面输入该工作区的 Console Key，确认套餐与 Extra Usage 设置。

**新增代码可以是零。** 但这条路线只复用宿主现有目录，不自动实现本插件的模型同步；会话 ID 缺失的辅助调用及实际推理仍需验证。不能把“配置完成”宣称为“全模型已验证”。

### B. 要放进 dk-subscriptions 统一管理：新增 Go 专用密钥模式

1. 新增 `subscription-opencode-go`，明确标注“OpenCode Go · 套餐 API Key”。只支持此 Go 路由，不顺手纳入 Console PAYG。
2. 复用宿主 `api-key` 授权方法和 secret prompt；仅 Go 接受 key。继续拒绝旧三家路由的 API-key fallback、环境密钥与调用方替代密钥。
3. 凭证 scope 明确选择插件独立存储或共享原生 `llm-pi-ai/opencode-go`；若共享，退出必须提示同时影响原生 Go。不要误删别的提供商或工作区凭证。
4. 增加 Go 目录源，复用现有缓存/失效机制。`scope: vendor`，状态显示“已保存密钥；套餐/余额未验证”。
5. 复用已安装的多协议 SDK，按远端声明选择传输；拒绝未知协议/不支持的模型，不按名字猜测、不安装第二套 SDK。
6. 所有实际 Go 请求均带真实 User-Agent 与稳定会话 ID。主会话保留自身 ID；无会话的连接测试使用一次测试专用 ID；辅助调用需要显式的所属会话或独立操作作用域，重试保持不变，不能全局共用同一个 ID。
7. 失败不切换 Console PAYG、其他厂商或别的密钥，不自动开启 Extra Usage。

这是中等范围的接入，而不是加一行 provider。主要改动在现有四个文件（核心、入口、模型源、界面）及相应测试/说明，不需要新建通用认证框架。

### C. OAuth 浏览器登录：后续独立评估

不能写“OpenCode 没有 OAuth”；源码已有，但现装 SDK 不支持。OpenCode Console 的请求把 OAuth access token 与 API key 同等地放进 `Authorization: Bearer`，并可用 `x-org-id` 指定工作区；其客户端在已有 Console 连接时也不会再要求单独 key。[S4][S7]

但第三方可用性仍未确认：设备流固定使用 `client_id: opencode-cli`，没有第三方注册入口或复用许可，token 的 inference scope/audience 也无公开契约。要提供 DSH 自身浏览器登录，需先取得独立 client 注册与上述契约，或等上游 SDK 正式支持；不应硬编码冒用 `opencode-cli`。[S4][S7]

## 5. 模型发现与传输

官方公开目录：

```text
GET https://opencode.ai/inference/go/v1/models
```

本次匿名 GET 得到 HTTP 200。响应为 `{ object, data }`，条目包含 `id`、`type`、`modalities`、`limit`、`capabilities`、`cost`、`api`。例如 API 显式给出 `chat-completions` 与对应 `base_url`、兼容字段，足够构造传输映射。[S1][S5]

新文档的推理端点示例：

```text
https://opencode.ai/inference/go/openai/v1/chat/completions
https://opencode.ai/inference/go/openai/v1/responses
https://opencode.ai/inference/go/anthropic/v1/messages
https://opencode.ai/inference/go/google/v1beta/models/<model>:generateContent
```

Console 声明可以跨协议转换所有 Go/付费文本模型；仍推荐先用其元数据声明的原生 API，避免无必要的语义转换。[S3]

处理规则：

- 目录为公共厂商元数据，**不证明 key 有效、当前工作区已订阅、地区/隐私设置放行、额度充足**。
- 把远端 API 键映射为本地允许的 SDK 协议；URL 只接受固定 `https://opencode.ai` 与允许的 Go 路径，拒绝重定向。不要原样接受远端任意 URL、header 或 SDK 包名。
- 只收可用的 chat/文本/工具调用模型；根据元数据分别映射思考、图像、上下文及输出上限。不得复制其他模型的能力。
- 本地 SDK 仍使用旧式 `/inference/go`、`/inference/go/v1` base URL。是否继续兼容这些推理路径需要验证；目录 GET 成功不等于旧推理别名成功。

## 6. 计费、隐私与验证门槛

### 费用

Go 可打开 Extra Usage，额度耗尽后改用 Console PAYG 余额；**Go Teams 默认开启**。应引导用户在 Console 核对并按需关闭。客户端“不回退 URL”不能阻止服务端已经开启的余额兜底。[S1]

套餐限额与 token 单价按模型、时间窗口变化，不能把价格乘以本地 token 数当成精确余量。首版不做余额估计或剩余次数承诺；响应中 `opencode.allowance` 也不是完整账户额度接口。[S1]

### 隐私

Go 工作区有区域与训练用途的控制；部分 contributor 模型会用于训练，部分模型保留请求 30 天。密钥保存成功与模型出现在公共目录，都不能替代这些授权与隐私设置。[S1]

### 本次已做

- 阅读插件真实的认证、模型同步、主请求、界面与测试链路。
- 导入真实桌面 SDK，离线断言两个 OpenCode provider 都是 API Key、无 OAuth。
- 用真实 PiAiAdapter 与 OpenCode header wrapper 截获**合成请求**：显式会话 ID 能成为 `x-opencode-session`，无会话 ID 则无该头；User-Agent 存在。没有执行实际网络推理。
- 匿名读取公开模型元数据，未使用账户凭证。

### 真正交付前至少覆盖

- key 校验、secret 不回显、存储隔离与退出竞争；旧三家 OAuth-only 回归。
- 公共目录失败/变化/未知协议、恶意 URL、账户切换、缓存与取消。
- 主聊天、prepared call、重试、子会话、辅助调用、测试请求的 session/UA；至少逐个已支持协议做离线请求捕获。
- 401/403/429 与额度耗尽不付费回退。
- 用户明确授权后，用自有 Go 工作区做短推理、工具调用和长会话；检查服务端实际记账，不把目录成功当成验收。

## 参考

[S1] [OpenCode Go：套餐、其他客户端、限制、Extra Usage、API、隐私](https://opencode.ai/docs/console/go/)。

[S2] [Console Models / 原 Zen：PAYG、免费模型限制](https://opencode.ai/docs/console/models/)。

[S3] [Console Harnesses：API Key、base URL、会话头、MCP OAuth](https://opencode.ai/docs/console/harnesses/)。

[S4] [OpenCode Console provider，固定 commit 8f0bf22d69a7f6f98ea1a7a9196b1d5a3e449c0c](https://github.com/anomalyco/opencode/blob/8f0bf22d69a7f6f98ea1a7a9196b1d5a3e449c0c/packages/core/src/plugin/provider/opencode.ts#L36-L176)。

[S5] [Go 公共模型目录](https://opencode.ai/inference/go/v1/models)。匿名元数据，不是权益接口。

[S6] [固定版本 Go 文档中的成员及服务账户限制](https://github.com/anomalyco/opencode/blob/8f0bf22d69a7f6f98ea1a7a9196b1d5a3e449c0c/services/site/src/docs/content/console/go.mdx#L33-L38)。

[S7] [固定版本 ConsoleAccess：OAuth token / key 同为 Bearer，可带 x-org-id](https://github.com/anomalyco/opencode/blob/8f0bf22d69a7f6f98ea1a7a9196b1d5a3e449c0c/packages/core/src/console-access.ts#L16-L22)。

[L1] 当前安装的 SDK 文件：[Go provider](/Applications/DeepSeek%20Harness.app/Contents/Resources/app.asar/dsh/node_modules/@earendil-works/pi-ai/dist/providers/opencode-go.js)、[Console provider](/Applications/DeepSeek%20Harness.app/Contents/Resources/app.asar/dsh/node_modules/@earendil-works/pi-ai/dist/providers/opencode.js)、[session 包装](/Applications/DeepSeek%20Harness.app/Contents/Resources/app.asar/dsh/node_modules/@earendil-works/pi-ai/dist/providers/opencode-headers.js)、[Key 登录助手](/Applications/DeepSeek%20Harness.app/Contents/Resources/app.asar/dsh/node_modules/@earendil-works/pi-ai/dist/auth/helpers.js)。

[L2] 当前安装的 [DSH 适配器说明](/Applications/DeepSeek%20Harness.app/Contents/Resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-llm-pi-ai/README.md)、[DSH 适配器实现](/Applications/DeepSeek%20Harness.app/Contents/Resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-llm-pi-ai/lib/index.js)。本地实现证据，不是跨版本兼容保证。
