# Grok X Search 实现与验证

验证时间：2026-11-08（本地时间）。

## 已实现

- 独立工具 `grok_x_search`，不依赖当前主模型。默认无配置时关闭，本地 bundle 显式设置 `grokXSearch: true`。
- 使用共享 Grok OAuth、官方刷新锁和插件作用域代理。SDK 将 OAuth access token 放在 `auth.apiKey` 中，仍须验证 `source === 'OAuth'`；没有 API-key 回退。
- 固定 xAI Responses 地址，唯一服务端工具为 `x_search`，要求实际调用工具；禁用图片/视频理解，不自动重试。
- 参数验证、取消/超时、错误脱敏、响应大小限制；摘要携带来源与用量，完整脱敏 JSON 存为附件。
- 设置页“数据工具”增加中英文 Grok 卡片、共享连接状态及额外费用提示，不增加自动搜索行为。

## 离线回归

使用桌面 DSH 的 Node 24.21.0、随应用分发的官方 adapter/SDK/undici，而非另装依赖：

```sh
npm run check
ELECTRON_RUN_AS_NODE=1 \
DSH_TEST_UNDICI='/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules/undici' \
'/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' --test test/*.test.js
git diff --check
```

结果：**91 个测试通过，0 失败、0 跳过**；语法与 diff 检查通过。覆盖默认关闭、输入边界、共享原生 OAuth 刷新、API-key 拒绝、固定 origin、HTTP 错误不重试、完整附件、来源去重、未确认搜索与部分结果状态、取消/大小限制，以及两种语言的设置页行为。

新增工具定义（名称、描述和参数）序列化为 1,404 字符；既有 Kimi 工具定义为 1,866 字符，合计 3,271 字符。未引入新依赖。

## 唯一一次真实搜索

通过公开 `apply()` 注册实现调用，使用官方 `LocalCredentialProvider` 加载现有共享 OAuth，经过实际授权解析、刷新机制和代理网络；仅注册容器/附件存储用本地测试夹具替代。不读取或输出原始凭证，不登录、不回退 API key、不追加收费重试。

参数：`model: grok-4.7`、`allowed_x_handles: ['xai']`、`max_turns: 1`。查询要求仅搜索一条 @xai 关于 Grok 的公开帖子，不抓取用户资料或线程。服务端实际记录：`x_keyword_search`，参数 `{"query":"from:xai Grok","limit":"1","mode":"Latest"}`，状态 `completed`。

| 观测项 | 结果 |
| --- | --- |
| 耗时 | 9,482 ms |
| 搜索状态 | `completed`，`searched: true` |
| `x_search_calls` | 1 |
| `x_posts_fetched` | 0 |
| `x_users_fetched` | 0 |
| 输入 / 输出 / 合计 token | 5,980 / 797 / 6,777 |
| 摘要 | `No public post from @xai about Grok was found.` |
| 来源引用 | 0 |

结论：**当前账号的 OAuth 已完成一次真实 X Search 调用，但没有检索到帖子**。没有据此验证帖子抓取及引用质量、其他模型/账号权限或仅扣订阅额度。实际账单未查询；即使无帖子，模型 token 仍可能计费。`max_turns` 不是调用数量、抓取数量或费用的硬上限。

完整响应仅保留于本机临时目录，文件权限 0600，未纳入仓库；不提交账号相关原始响应。

## 本机安装状态与限制

已安装 bundle 为 `link:~/Project/dk-subscriptions`，解析后的包目录确认为本仓库。再次安装返回 `already-installed`，未删除或重装现有 bundle。

当前运行中的宿主 `Tool.listTools` 尚无 `grok_x_search`，说明没有加载这次宿主代码。**须完全退出并重启 DSH；仅刷新页面不够。** 重启后的实际 GUI 渲染与工具注册尚未验证，不声称已经上线生效。设置页仅通过合成组件测试验证，Client Inspect 当时未连接成功。

## 官方依据

- [X Search](https://docs.x.ai/developers/tools/x-search)
- [工具选择](https://docs.x.ai/developers/tools/function-calling#tool-choice)
- [用量与轮次](https://docs.x.ai/developers/tools/tool-usage-details#limiting-tool-call-turns)
- [引用结构](https://docs.x.ai/developers/tools/citations)
- [Responses API](https://docs.x.ai/developers/rest-api-reference/inference/responses)
- [定价](https://docs.x.ai/developers/pricing)
