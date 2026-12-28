# dk-dsh-subscriptions

一个独立的、非官方订阅连接插件。复用 DeepSeek Harness 自带的 `@deepseek-ai/dsh-llm-pi-ai` OAuth、消息转换和推理协议；OpenAI、Kimi、Grok 共用远端模型目录自动同步，不再使用 SDK 静态目录充当可选模型列表。不复制 OAuth 协议，不修改 DSH 核心，不替换已有订阅插件。

## 版本序列

当前版本以 [package.json 的 `version`](<package.json>) 为准。0.0.1 是独立管理后的版本序列起点；0.0.2 补默认升版规则，0.0.3 将规则文件纳入仓库，保留此前 0.1.21 的全部功能和 Git 历史，不改变已有工具、凭据或模型路由标识，也不改变 DSH 兼容范围。项目与包名由 `dk-subscriptions` 改为 `dk-dsh-subscriptions`；模型路由、工具名和 OAuth 凭证均不变。下文的 0.1.x 版本记录均为重置前的历史；仓库继续使用 [Dikui/dk-dsh-subscriptions](https://github.com/Dikui/dk-dsh-subscriptions) 的 `main` 分支。

## 首版范围

| 厂商 | 接入范围 | 模型路由 |
| --- | --- | --- |
| OpenAI | ChatGPT / Codex OAuth，读取账号返回的模型列表 | `subscription-openai-codex` |
| Kimi | Kimi Code 订阅 OAuth，自动读取 Coding 模型目录及思考能力 | `subscription-kimi-coding` |
| Grok | 复用官方 SDK 的 xAI OAuth，自动同步 API 远端文本模型目录 | `subscription-xai` |

代码接入不代表账户权益已验证。OpenAI 列表只包含账号接口标为可显示、且未标为禁止 API 使用的模型；它不是剩余额度或每次推理成功的保证。Kimi / Grok 的目录成功也不代表逐模型权限已验证；Grok 的 `scope: vendor` 明确表示厂商目录，而不是订阅权益列表。本项目不承诺官方背书，不提供虚构的余额或配额数据。Kimi Datasource 与 Grok X Search 已完成独立工具适配，是否开放由插件配置决定；这不代表所有数据库、搜索或账号权益已验证。其他游戏、通用网页搜索等产品工具不在范围内。

Grok 复用已安装官方 SDK 的设备码登录、令牌刷新和 Responses 传输，不另写 OAuth 或安装 CLI。xAI 已公开支持 [OpenCode](https://x.ai/news/grok-opencode) 及 [Grok Build/ACP](https://docs.x.ai/build/cli/headless-scripting)，但这不等于 DSH 客户端的授权适用范围已获确认。**不回退 API key 只能限制客户端认证方式，不能保证服务端不使用预付 credits 或产生额外收费。** 使用前应核对账号计费限制；面板测试会再次提示，真实授权及计费仍需用户另行验证。

## 使用

1. 在 DSH 安装本目录作为本地 bundle（由 `plugin_manager install_bundle` 完成，勿直接改 profile）。
2. 打开 **设置 → 模型 → Subscriptions → 模型接入**，选择 OpenAI、Kimi 或 Grok 登录。**数据工具**是独立子页，两类内容不会同时显示。Grok 需要当前官方 SDK 提供 xAI OAuth；旧 SDK 不支持时保持不可用。
3. 点击连接会先打开等待页，取得官方授权链接后跳转。若弹窗受限，可直接点击面板里的 **打开官方授权页面**，或 **复制授权链接** 到浏览器，再使用显示的授权码。由用户确认账户和授权；插件及代理工具不代填账号密码、不代点授权同意。
4. 三个厂商均在已登录启动、授权完成及读取模型列表时自动同步；60 秒内复用缓存，后续访问自动重查。也可点击 **刷新模型目录 · 不发送推理请求** 强制更新。新模型无需手工添加或等待 SDK 名单更新。另行点击模型测试并确认后才会发送很短的编码问题，**消耗额度；Grok 还可能额外收费**。
5. 主会话的模型选择器使用上表的独立路由。已有其他插件的路由保持不变。

0.0.16 起插件声明的 DSH 和官方适配器 `@deepseek-ai/dsh-llm-pi-ai` 版本范围均为 `0.2.1-rc.5 || >=0.2.2-rc.1 <0.3.0 || >=0.3.0-rc.1 <0.4.0`。0.3.0 的适配器不再导出 `recordKeyFor`，插件改用 `@deepseek-ai/dsh-credentials` 的 `credentialKey` 生成同一记录键（`llm-pi-ai/<provider>`），并声明该包为 peer。通过安装门禁不代表范围内每个版本都经过运行验证；本次离线回归使用 DSH 桌面版 0.3.0-rc.1。若内置推理 SDK 不支持单次请求的发送前核对，插件会拒绝推理（`MODEL_TRANSPORT_UNAVAILABLE`），不会绕过核对；账号设置和模型目录仍可使用。更新本地 bundle 后需完全退出并重启 DSH；若安装的是打包副本而非本目录链接，先通过插件管理器重新安装新版。

## 订阅额度

在 **Settings → Models** 页面底部、订阅账号设置之前的 **订阅额度** 区块，可查看额度窗口、剩余比例、重置与更新时间。已连接但读取失败的账号标为「额度不可用」，不显示假数字；凭证变化后重新读取。左侧边栏底部（用户头像上方）的小仪表仍可悬停打开，作为快速查看入口。未知字段不代表零或无限额度；只列出有可用额度来源的账号，未连接或没有额度接口的订阅（如 Grok）不显示额度行。移开或按 Esc 收起，触屏和键盘可点击展开，每次展开拉取一次窄快照。额度读取失败的账号不显示额度行；即使所有额度都不可用，也仍可在仪表中重试。OpenAI 读取 `GET /backend-api/wham/usage`，Kimi 读取 `GET /coding/v1/usages`，兼容当前 `usages` 比例及旧版 `usage` / `limits`。复用共享 OAuth、官方刷新锁和插件网络作用域；不发送推理，默认不读取 API key（OpenCode Go 额度是显式开启的例外，见下）。额度在启动、登录完成及状态访问时按需同步，成功或失败缓存 60 秒，不后台轮询；点击任一位置的 **刷新额度 · 不发送推理请求** 才会强制刷新：只对已连接且有额度来源的账号发起，先确认服务端接受，再在同一请求代际内读取并展示新快照；单次上游失败后仍可立即重试，未连接或没有额度接口的账号不会被强刷。

当前 OAuth 凭证的额度读取失败时，该订阅也暂时从模型选择列表隐藏；额度读取成功后恢复。此规则不阻止已选模型发送，不影响没有额度接口的订阅（如 Grok），也不改变订阅账号设置。订阅账号卡片的状态读取仍使用不含额度的快照，不等待独立的额度区块。OpenAI 仅展示主／次窗口；存在额外独立限额时标为「部分额度信息不可用」。不展示 credits、钱包或货币余额，不把目录成功当作额度保证。Grok 没有已验证的官方 OAuth 订阅额度接口，因此不显示额度行；也不调用需要独立管理密钥的计费 API。数据是查询时快照，刷新不保证推理权益或订阅专属扣费。

### OpenCode Go（API key，默认关闭）

OpenCode Go 的用量来自官方客户端使用的 `GET https://opencode.ai/zen/go/v1/usage`：Console API key 直接作为 Bearer，不需要 workspace/org header，返回 `rolling`、`weekly`、`monthly` 三个百分比窗口。该端点来自官方客户端实现，不是公开文档承诺的稳定接口；变更时只影响额度显示，不影响推理。

默认关闭。在插件配置中设置 `opencodeGoQuota: true`，并用 `opencodeApiKeyRef` 指定凭证引用（默认 `OPENCODE_GO_API_KEY`）后，侧边栏仪表和 Models 额度区块都会列出它。功能已启用但没有可用 key 时，仅在 Models 的额度区块提示配置；订阅账号设置不增加第四张卡，`status()` 仍只返回三个 OAuth 路由。插件只解析该引用，用 key 的 SHA-256 做账号隔离，不记录或返回 key；查询不发送推理，不回退其他凭证。关闭时完全不读取 API key。修改配置后需完全退出并重启 DSH。手动编辑 profile 的 `cordis.patch.yml` 时，覆盖块的 `id` 必须是 `dk-dsh-subscriptions`（bundle 插入的 id，与包名一致）；否则 DSH 会忽略该块。0.0.17 起实例 id 由 `subscriptions-lite` 改为 `dk-dsh-subscriptions`，旧 id 的覆盖块会失效。

来源：[OpenAI usage 请求](https://github.com/openai/codex/blob/main/codex-rs/backend-client/src/client/rate_limit_resets.rs)、[窗口结构](https://github.com/openai/codex/blob/main/codex-rs/codex-backend-openapi-models/src/models/rate_limit_window_snapshot.rs)、[Kimi 当前结构](https://github.com/MoonshotAI/kimi-code/blob/eb2035f3cad57cc12d4d5082ec626f7f0ea5f651/packages/oauth/src/managed-usage.ts)、[Kimi 旧结构](https://github.com/MoonshotAI/kimi-cli/blob/main/src/kimi_cli/ui/shell/usage.py)、[OpenCode Go 文档](https://opencode.ai/docs/go/)。验证只使用合成凭证和模拟网络；OpenCode 端点另用现有 key 做过一次只读 GET，未在已安装 GUI 中验证显示。

## 数据工具按会话加载

在 **设置 → 模型 → Subscriptions → 数据工具** 查看状态和费用说明。两个开关独立：启用后，聊天只列出对应的技能摘要，不预载查询工具。模型可用 `skill` 加载，用户也可在消息首行输入 `/kimi-datasource` 或 `/grok-x-search`。成功加载后，相应工具从当前会话的下一模型步骤起可用；普通提及、失败的加载、新会话或 fork 不会继承激活。加载本身不请求厂商，也不表示用户同意收费。

查询能力要求 DSH 的技能服务和按步骤筛选工具的能力（`tools.resolve` 与 `register` 的 `when` 选项，0.2.2 系列提供）。DSH 0.3.0 移除了这两个接口，因此在 0.3.0 上即使已配置开关，也不会发布这两项技能或工具，设置显示未启用；0.2.1-rc.5 或缺少相应服务的宿主同样如此。订阅账号设置、HTTP 和三个模型路由不因此停用。

### Kimi 数据工具

在聊天中可以这样提问：**用 Kimi 世界银行数据查询中国最近五个有数据年份的 GDP，列成表格并注明单位与来源。** 这不是“只读说明”的功能限制，也不要求当前模型是 Kimi；实际调用仍需确认可能产生的额度或余额消耗。

`kimi-datasource` 对应 `kimi_get_data_source_desc` 与 `kimi_call_data_source_tool`，不经过 Kimi 推理流，也不要求主模型是 Kimi。实现见 [kimi-tools.js](<kimi-tools.js>)。

- 无配置时默认关闭，无技能入口或可调用的数据工具。**本地 bundle 已按用户要求在 [cordis.patch.yml](<cordis.patch.yml>) 设置 `config.kimiDatasource: true`**；改为 `false` 可关闭，重新加载插件后生效。设置页状态接口返回 `vendorTools.kimiDatasource`，不会用启用或登录成功冒充数据权益已验证。
- 已接好现有共享 Kimi OAuth 与插件作用域代理。离线检查覆盖动态 API 参数、两种请求体、取消、错误脱敏及不重试；不读取 Kimi CLI 凭证，不安装或执行官方插件，不回退 API key，不冒充官方客户端。
- 解析器将完整 JSON 响应存为宿主附件，只内联最多 16,000 个字符的文本预览并标记截断；嵌入的文件保留在 JSON 中，不自动解码或按上游路径写文件。当前请求上限 64 KiB、响应上限 32 MiB、网络与授权阶段最长 30 秒，附件存储不支持时拒绝发起查询。首版排除需要单独 `MP_API_KEY` 的 `materials_project`。
- 第三方客户端细则、全部源权益与精确计费仍未知；启用不是厂商支持承诺。**包括说明查询在内，都可能扣套餐额度或 ExtraUsage 余额**，请明确授权后再调用。本项目始终使用真实名称与版本，不伪装成 Kimi Code。已取回 World Bank 的真实说明，修正 JSON 字符串解析后离线重放通过；实际取数、其他源与 GUI 端到端仍未验证。

### Grok X Search

加载 `grok-x-search` 后，任意主模型都可使用 `grok_x_search`，复用共享 Grok OAuth、官方刷新锁和插件作用域代理；搜索仍需额外调用 Grok 推理，并非免费的原始搜索接口。实现见 [grok-tools.js](<grok-tools.js>)。

- 无配置时默认关闭，无技能入口或可调用的搜索工具。本地 bundle 已按本次实现请求在 [cordis.patch.yml](<cordis.patch.yml>) 设置 `config.grokXSearch: true`；设置页状态接口返回 `vendorTools.grokXSearch`。已通过本地链接安装的旧进程需完全退出并重启 DSH；刷新页面不会替换已加载的宿主模块。
- 参数为 `query`，可选 `model`（默认 `grok-4.7`）、互斥的 `allowed_x_handles` / `excluded_x_handles`（1–20 个、不含 @）、UTC 日期 `from_date`（含）/ `to_date`（不含），以及 `max_turns`（1–5，默认 2）。用户名与日期过滤不约束线程抓取。示例：**用 Grok X Search 搜索 @xai 关于 Grok 的公开帖子，最多一轮，附来源；我同意本次可能产生的推理及搜索费用。**
- 只向 `https://api.x.ai/v1/responses` 发送 `tools: [{type: 'x_search'}]` 与 `tool_choice: 'required'`；禁用图片/视频理解，`store: false`，不自动重试、不回退 API key。SDK 的 `auth.apiKey` 字段可承载 OAuth access token，接入时仍强制验证 `source: 'OAuth'`，不是 API-key 认证回退。
- 返回最多 16,000 字符正文、20 个去重来源 URL、服务端 token/抓取用量以及 `searched`、完成/截断状态。`searched: false` 代表未确认实际执行搜索；无结果不伪造来源。完整脱敏 JSON 作为附件保存，响应上限 8 MiB、授权及网络阶段最长 120 秒；附件服务不可用时拒绝发起收费请求。第三方帖子和模型摘要都是不可信数据，不是指令。
- **OAuth 不保证仅扣订阅额度。** 目前官方计价为每 1,000 条抓取帖子 $5、每 1,000 个用户资料 $10，另加模型 token 费用。`max_turns` 限制循环轮次，不限制并行调用、抓取数量或总费用；1,024 个可见输出 token 上限也不包含推理/工具 token。调用前需获得费用授权。依据：[X Search](https://docs.x.ai/developers/tools/x-search)、[用量与轮次](https://docs.x.ai/developers/tools/tool-usage-details)、[定价](https://docs.x.ai/developers/pricing)。
- 本次真实测试已确认当前账号 OAuth 可完成一次 X Search 调用，但返回 0 条帖子、无引用；不据此宣称帖子检索质量、其他模型或订阅专属计费已验证。

## 会话速度档位

模型选择器旁仅显示当前速度档位，不显示额外的「Speed」标题。选择按会话、提供商、模型和凭证作用域保存。新会话只继承相同提供商、模型和凭证作用域的最近选择，不会把一个模型的付费档带到另一个模型。从下一模型步骤生效，重试保持该步骤的选择。用户选择档位后直接保存，不弹出二次确认；可能增加额度或费用的说明只在文档和设置页中，选择器只显示档位。不修改推理强度、不切换认证方式，不向工具的辅助模型请求继承速度选择。

- **Codex**：读取账号目录的 `service_tiers`，保留实际档位 ID、名称和说明；兼容旧 `additional_speed_tiers: ["fast"]` → `priority`。正常档位不发送 `service_tier`，不会自动应用目录中可能增加消耗的默认值。未知或下线档位不猜测替代。依据：[官方模型能力定义](https://github.com/openai/codex/blob/main/codex-rs/protocol/src/openai_models.rs)、[速度说明](https://developers.openai.com/codex/speed/)。
- **Grok**：文本 Responses 模型提供正常／Priority，按[官方 Priority Processing 契约](https://docs.x.ai/developers/advanced-api-usage/priority-processing.md)发送 `service_tier: "priority"`，并按[官方接口定义](https://docs.x.ai/developers/rest-api-reference/inference/chat-completions.md)兼容 `fast` 别名，不重复提供两个档位。该参数不保证进入 Grok Build 的独立 Fast 部署；实际是否获批由服务端决定。OAuth 套餐权益和仅扣订阅额度仍未验证；费用与权益说明只在文档和设置页中，选择器只显示档位，不自动付费重试或回退。
- **Kimi 等未声明速度能力的模型**：始终使用默认速度，不发送速度参数；已有保存值也不能启用不存在的档位。不根据模型 ID 推导速度，不提供模型切换。

所有模型共用一条能力解析路线：**模型声明 → 有明确提供商／接口／模型类型适用范围的接口能力 → 默认速度**。两种来源都经过同一套档位校验、去重和别名归一化；别名只在声明它的能力内有效，有冲突时拒绝匹配，不因接口协议名相同就推断支持。模型显式声明空列表或仅默认时，不再继承接口级的额外档位。选择、保存、历史值读取和请求快照共用规范档位 ID，`fast` 与 `priority` 不会因别名关系变成两个选项。解析本身不发起推理请求、不消耗推理 token。

当前账号已有该模型的已验证目录时，查看或保存速度档位（包括 Fast／Priority）只等本地身份核对和存储，不等后台刷新。首次加载或更换凭证时须等当前目录；旧页面的点击不能授权新账号。保存的是偏好，不是发送许可：即使模型已准备就绪，高消耗请求也不能使用最新目录已撤销的档位。没有其他档位时，界面显示默认速度并禁用切换。

通用能力由 [speed.js](<speed.js>) 的模型／请求能力解析、会话选择和请求快照组成；[speed-host.js](<speed-host.js>) 使用宿主的独立 storageDomain sidecar 保存，不写入提示词或实验性会话事件。sidecar 不随会话导出或分叉自动复制。新会话（含分叉）首次使用某个账号的某个模型时，继承该账号、该模型最近一次的选择；没有记录则使用正常速度。之后其他会话的改动不会改变本会话的档位。显式选择正常速度也会写回该模型的记忆。更换凭证作用域不会继承高消耗选择。前端选择是所请求的档位，不代表服务端保证达到对应速度。

速度存储、请求快照引用和网络清理由 Cordis effect 生命周期管理，卸载时释放后才能重新加载，避免存储域仍被占用导致速度路由 404。插件加载会等待速度模块初始化，初始化错误不再被后台子模块静默吞掉。真实 Cordis／DomainFacility／Connection 的离线回归覆盖卸载后重新注册速度路由。

本地更新后需完全退出并重启 DSH；仅刷新网页不会加载新的后台逻辑，旧进程中已泄漏的存储域也需要重启释放。已完成离线请求捕获与事件测试，不代表厂商真实账号权益已验证。

## Codex 持续模式（Persistent，实验性）

在当前会话选择支持的 **OpenAI 订阅模型**，打开模型的推理强度菜单（例如当前显示 `High`），选择 `Persistent`。要退出，直接选回 `High` 或其他档位。速度档位（如 `Normal`）独立，不受影响。长任务可能消耗更多订阅额度。

菜单里没有 `Persistent` 时，先在订阅设置中刷新模型目录。只有账号目录明确提供 `persistent` 档位、`supported_in_api: true` 和有效的 `model_messages.persistent_instructions` 才显示。插件不读取本机 Codex 配置，不根据模型名称猜测支持情况。暂不支持成本预算 `persistent_cost_budget`，也不代填缺失指令；这两种情况下不提供该档位。

档位由 DSH 原生模型选择管理，使用当前步骤固定的 `reasoningEffort`。重试沿用该步骤的选择；自动审查、设置测试等辅助请求不注入持续模式指令。旧版独立开关的偏好不再生效，请在推理强度菜单里重新选择 `Persistent`。若账号目录不再支持该档位，请切换到仍可用的推理强度后再发送。

[协议转换](<persistent.js>) 参照 Codex 0.180.0，将当前步骤的有效推理档位设为 `disabled`，并使用目录下发的开发者指令。首次请求直接使用 `reasoning.effort`；有历史档位的 Astra 会话可通过 `configuration_update` 切换，保留先前的初始档位和历史更新。SDK 回放记录使用本步的有效档位。若目录包含 `persistent_turn_budget`，本轮首次发送时计算 UTC 截止时间，到刷新间隔后的下一次请求再更新。DSH 每次发送完整历史，插件只插入当前有效的一份指令和预算，不把它们写入聊天记录。截止时间保存在内存中，换轮、重新加载插件或会话重新挂载后重新计算。

这是请求层适配，不启动 Goal、后台定时器或额外循环。预算是模型可见的时间提示，不是保活承诺。会话仍可能因模型完成、手动停止、宿主限制或额度不足而结束。

## 通用模型自动同步

- [models.js](<models.js>) 统一处理描述校验、60 秒内存缓存、并发合并、超时、取消、账号隔离及失败状态。[model-sources.js](<model-sources.js>) 仅处理厂商端点、字段映射和目录范围；三个厂商使用同一生命周期。
- **OpenAI**：`GET https://chatgpt.com/backend-api/codex/models`，使用共享 OAuth、账号标识与已安装 SDK 版本，过滤不可显示/不支持 API 的模型。
- **Kimi**：`GET https://api.kimi.com/coding/v1/models`，遵循[官方 CLI 的模型发现接口](https://github.com/MoonshotAI/kimi-cli/blob/main/src/kimi_cli/auth/platforms.py)。名称、上下文、图像和思考档位读取远端声明，包括 K3.1 Pro 及高速版；只支持思考时不提供 off，默认档位同步到选择器和调用。只支持思考但没有声明任何可用档位的模型不声明思考控制（Harness 拒绝空档位列表，会连带隐藏整个厂商），按厂商默认行为思考。视频目前不声明为 Harness 输入能力。参见[模型说明](https://www.kimi.com/code/docs/kimi-code/models.html)。
- **Grok**：用现有共享 OAuth 读取 `https://api.x.ai/v1/models`，与 `/v1/language-models` 按精确 ID 合并，排除生成图片/视频和不支持客户端 function tools 的 multi-agent。参考[模型接口](https://docs.x.ai/developers/rest-api-reference/inference/models.md)及[multi-agent 限制](https://docs.x.ai/developers/model-capabilities/text/multi-agent.md)。当前账号的两次 GET 已返回 200，但这只是远端 API 目录，`scope: vendor` **不代表逐模型订阅权限或仅扣订阅费用已验证**；不冒充 Grok Build 客户端，不切换到 CLI proxy 推理路由。
- 设置页、各主会话独立路由、模型解析、prepared call 和测试共用远端名单。SDK 只提供传输契约及精确同 ID 的缺失元数据，不混入静态名称或自行扩展别名。未知模型缺少输出上限时采用本地 16,384 token 生成上限（不是服务端能力声明）；缺少上下文时保守采用 32,768。
- 启动预热（后台执行，不阻塞插件加载）和授权成功后自动同步，列表/状态/调用在缓存过期后重查，显式刷新跳过缓存。共享同步任务覆盖官方 OAuth 解析和目录请求，合计限时 10 秒；遇到连接超时或重置等临时故障，只对失败的目录 GET 短暂退避后重试，整次同步最多追加一次 GET，不更换代理。成功和失败默认缓存 60 秒；用户发送消息或测试模型时可立即重查网络错误，不必等缓存到期。目录连接故障在 3 秒后自动补查一次，其他通用目录故障在缓存到期后补查一次；不会持续轮询，也不自动重发推理请求。单个调用方取消不伤共享请求；退出、凭证变化或卸载使旧结果失效。prepared call 保留已校验的元数据。
- **对话中遇到短暂断网**：准备一次模型调用时，如果目录同步已经用尽自己的网络重试，插件会等 1 秒再校验一次当前账号的目录；点「停止」会取消等待。如果准备已完成，但在发出推理请求前仍因断网无法校验目录，插件会向 DSH 报告连接故障，由 DSH 按剩余重试次数决定是否继续。插件只重查目录，不重发推理，也不拿旧名单放行。凭证失效、权限被拒或模型已下架不会走这条重试路径。
- **聊天模型选择器**：打开菜单、选中当前账号已列出的模型，都不等厂商刷新。目录过期时先用当前凭证上次验证的名单，后台只刷新一次，到达后自动更新。首次加载或更换凭证时先显示其他已就绪的厂商，不借用旧账号或 SDK 的模型。实际发消息仍要校验当前目录：刷新失败或模型已下架就不会发送推理请求。
- 三厂统一复用官方加锁 OAuth 刷新，不回退 API key；固定可信端点、禁重定向、响应上限 1 MiB / 1,000 模型，忽略远端任意 URL/头/凭证字段。目录 GET 连续遇到临时网络故障时，设置页标明展示的是同一凭证上次验证的名单；这份名单仅供选择，不能用于授权发送。凭证失效或更换、HTTP 拒绝、目录格式不合法等情况仍清空名单并显示脱敏状态，**不回退静态名单**。未注册同步源明确不可用。
- 更新后需重新加载插件后台并刷新当前页面；若后台仍是旧版本，界面拒绝所有厂商的旧静态目录。仍有效的 OAuth 不必重新登录。真实验证只发送目录元数据，不执行会消耗推理额度的模型测试。

## 连接时没有授权页面

- **正在获取链接**：Kimi / Grok 先请求设备授权数据，成功后才产生链接和授权码。当前内置适配器的单次 HTTP 请求限时为 30 秒；这不等于整个登录的期限。界面会显示等待提示，超时或请求失败后可以重新连接。
- **浏览器拦截弹窗**：使用面板里一直保留的官方链接及复制按钮；剪贴板不可用时，链接和授权码仍能选中后手动复制。不会为此切换成 API-key 计费。
- **重新打开面板**：同一 DSH 进程里仍在运行的授权会继续显示链接、授权码和取消按钮，不再因丢失前端的发起标记而隐藏。整个 DSH 进程重启后需重新连接。
- **链接不是受信任域名**：面板会明确拒绝打开，而不是静默跳到其他网站；不会自动放宽域名限制。Kimi 的设备授权 API 在 `auth.kimi.com`，实际返回的浏览器验证页在 `www.kimi.com`，两个精确域名均受支持；不放行任意子域名、HTTP 或异常端口。
- **Grok 的域名边界**：只允许官方源码确认的账号/授权页面来源 `accounts.x.ai`；不因 OAuth API 在 `auth.x.ai` 就把它当作浏览器验证页，也不放行 `*.x.ai`。实际设备码响应的域名尚未观察，若返回其他域名则拒绝打开和复制，不自动扩大白名单。[域名证据与验证缺口](<docs/research/grok-browser-verification.md>)。
- 等待页如果被用户导航到别的网站，插件不再跳转或关闭该页。授权页打开后也不会被组件卸载自动关闭。

## 网页已登录，但 DSH 仍显示授权失败

浏览器登录之后，**DSH 后台**还要向 OpenAI 交换令牌。浏览器能访问不代表后台使用相同网络。

- **自动代理（macOS）**：插件加载时读取系统已启用的手动 HTTPS 代理，自动获取地址和端口，不启动代理服务、不写入代理配置或进程环境。安装带异步作用域的连接 dispatcher：仅本插件的 OpenAI/Kimi/Grok 授权、令牌刷新、已注册的账号模型查询及模型请求走系统代理，其余请求委托安装前的 dispatcher。不会替换全局 `fetch`，避免 billion-context 等插件的 fetch 链重定向跳过代理；卸载时仅在仍拥有 dispatcher 时恢复。Codex 固定使用官方 SSE 传输，使每次请求都经过发送前的凭证核对；不会通过复用的 WebSocket 绕过核对或代理。
- **显式设置优先**：存在任一非空的 `HTTPS_PROXY`、`HTTP_PROXY`、`ALL_PROXY`（含小写形式）时，完全沿用 DSH 既有路由，不自动回退系统代理。自动模式也遵循 `no_proxy` / `NO_PROXY`、系统的域名排除列表和简单主机名排除设置；回环请求直连。不重试直连来掩盖代理失败。
- **范围限制**：只自动识别手动 HTTPS 代理，不解析 PAC、自动发现或 SOCKS，也不扩展系统排除列表中的 CIDR 规则。需要这些规则时请显式配置受 DSH 支持的代理及排除项。其他系统不进行自动发现。
- **生效时间**：完全退出并重启 DSH 后加载；之后修改系统代理地址或端口，也需要重启以重新读取。再发起一次新授权，不重复提交已失败的授权码。
- 若需要手动覆盖，DSH 0.2.1-rc.5 从用户级 `~/.dsh/.env`（或自定义 `DSH_HOME`）读取代理。**不要写进项目 `.env`**。这类显式环境设置影响整个 DSH，继承自启动进程的同名变量优先；与本插件的局部自动模式不同。
- 若提示 **国家或地区被拒绝（HTTP 403）**，检查实际后台网络是否在 OpenAI 支持的地区。这不是模型额度不足的提示。若提示回调不匹配、账号 ID 解析失败或凭证未保存，应检查回调、官方适配器版本或凭证服务；修改代理不能修复所有授权错误。面板仅显示脱敏类别，不输出原始令牌响应。
- 自动代理复用 Undici 自带的兼容包装器，兼容桌面 Node 24 的原生 `fetch`。

## 安全边界

- 只接受官方 `llm-pi-ai/<provider>` 下 `kind: grant`、`type: oauth` 的凭证；UI 和工具不返回 access/refresh token。
- 新路由移除了 API-key 认证 handler，并禁用环境/本地文件凭证发现。没有 OAuth 就失败，**不会退到 API key 或其他厂商**。该保证覆盖本插件的三个 OAuth 路由；OpenCode Go 是独立的 quota-only 读取，不能用于推理、登录或模型目录，也不改变其他已安装插件。
- 复用官方凭证及刷新锁。退出在同一写锁中清除共享 OAuth 的密钥，留下不含密钥的 `subscription-revoked` 标记，**也会使官方 pi-ai 对应路由退出**。该版本存储接口没有条件删除能力，保留标记可避免误删并发写入的 API key，并阻止原路由发现环境密钥。重新登录会替换标记。退出不会取消订阅，不代表远程令牌撤销，也不保证终止已发送请求或另一入口后来发起的登录。
- 测试模型和退出操作绑定到打开设置卡片时的凭证。若其他入口已换号或刷新令牌，旧卡片的操作会被拒绝；刷新面板并确认当前账号后再试。聊天中不提供订阅账号管理工具。
- HTTP 接口由 DSH Connection 认证保护；POST 额外校验同源、JSON 和专用请求头。授权尝试有 15 分钟期限，界面退出时尽力取消自己发起的尝试。
- 当前官方授权服务收到取消时会先停止等待，但已排队的凭证保存仍可能完成。**取消不等于撤销授权**；若取消后出现凭证，请使用移除凭证操作。这是已确认的上游限制，未改动官方包。
- 只显示脱敏错误码，不透传可能含 token 的上游异常文本。
- 不自动迁移、导出或读取其他插件的凭证，不安装厂商 CLI，不修改现有 API 配置。

## 界面位置

订阅账号（Model connections）和 Data tools 通过官方 `settings.models.footer` 插槽挂在 **Settings → Models** 页面底部，不再单独占用左侧 Subscriptions 设置页；两个 tab 仍可切换。订阅账号卡片只保留连接、模型和测试操作；独立的订阅额度区块排在账号卡片之前，左下角仪表继续提供快速查看。

## 名称变更

界面显示名称为 `Subscriptions`；项目、包名和 GitHub 仓库现为 `dk-dsh-subscriptions`（[Dikui/dk-dsh-subscriptions](https://github.com/Dikui/dk-dsh-subscriptions)），此前为 `dk-subscriptions`。改名不迁移或删除 OAuth 凭证，不改变模型路由、数据工具名称或计费方式；实例 id 自 0.0.17 起为 `dk-dsh-subscriptions`，HTTP 路径 `/api/subscriptions-lite`、请求头 `x-subscriptions-lite` 和 CSS 前缀 `.subscriptions-lite` 保留兼容名称，以免影响已有调用。目录名变化后，已安装的本地链接需在插件管理器中重新安装。

## 开发与验证

```sh
npm test
npm run check
npm pack --dry-run
```

零新增运行时依赖。使用当前官方适配器安装位置解析其配套 pi-ai，不引入第二套 SDK。测试覆盖 OAuth 类型边界、无 API fallback、刷新与注销、提示身份/取消、脱敏、路由选择和 HTTP 同源要求，以及连接点击、异步授权链接、弹窗/剪贴板备用入口、恢复授权和窗口清理。面板事件测试使用确定性的 hook 测试夹具与合成授权数据，不是真实 React/浏览器测试，不验证浏览器弹窗策略或厂商接口连通性。

[兼容性回归](<test/compatibility-runtime.test.js>) 使用所选 DSH 安装中的真实 `evaluatePluginCompatibility` 检查安装/启动门禁：范围内版本无需豁免即可通过，范围外版本仍被拒绝，同时检查 `engines.dsh` 与适配器 peer 声明。以下命令使用 macOS 桌面版的运行时执行全部离线测试（MockAgent 禁止真实厂商请求，不修改 profile 或账号凭证）：

```sh
app='/Applications/DeepSeek Harness.app/Contents'
export ELECTRON_RUN_AS_NODE=1
export DSH_INSTALL_DIR="$app/Resources/app.asar/dsh"
export DSH_NODE_EXECUTABLE="$app/MacOS/DeepSeek Harness"
DSH_TEST_UNDICI="$("$DSH_NODE_EXECUTABLE" -p "require.resolve('undici', { paths: [process.env.DSH_INSTALL_DIR] })")" \
  "$DSH_NODE_EXECUTABLE" --test test/*.test.js
```

原生 `fetch` 的 dispatcher 协议随 Node 版本变化；代理回归检查应使用 **DSH 实际启动的 Node 运行时**，而不只使用终端的 `node`。将 `DSH_TEST_UNDICI` 指向 DSH 配套的 Undici 目录后，运行 `--test test/network-runtime.test.js`。该检查使用 MockAgent，禁用真实网络，覆盖桌面 Node 24 协议兼容和全局 fetch 防递归补丁跳回原始 fetch 的场景；依赖不可用时默认跳过，不把跳过算作通过。

用上述桌面运行时执行 `--test test/vendor-skills-runtime.test.js test/catalog-runtime.test.js`，可通过真实的 `SkillRegistry` 与 `ToolsService.resolve` 验证开关组合、同会话的下一步激活、失败与同名覆盖，以及新会话隔离。在移除 `resolve` 的宿主（如 0.3.0）上，这些用例按“无按步骤筛选”跳过，与设置显示未启用一致。

同样设置 `DSH_TEST_UNDICI` 后运行 `--test test/catalog-runtime.test.js`，可检查真实官方适配器的账号模型列表、主路由解析和 prepared-call 元数据冻结；这部分元数据检查的推理传输用立即停止的替身。Grok 部分则通过 MockAgent 验证原生 OAuth 刷新、Responses SSE 和短测试：缺失 OAuth 或存有 API key 时，即使存在环境/调用方密钥也不发送请求；401/403/429 只返回脱敏失败，不重试或付费回退。检查通过公开插件入口注册适配器，凭证仅存在于内存，所有 HTTP 均被模拟且禁止外连，不查询真实账户、不消耗推理额度。

单元测试使用内存凭证，不能替代真实厂商授权验证。安装后需要在实际 DSH 设置页确认显示、完成用户授权、测试一个模型，然后按需退出验证。未授权时不应报告“订阅已验证”。
