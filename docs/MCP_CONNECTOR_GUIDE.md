# 许知言远程 MCP 接入指南

本指南面向希望将「许知言」情感认知能力接入个人 AI 助理（如 Muse、Claude Desktop、Cursor 或任意通用 Streamable HTTP 客户端）的开发者与自部署团队。

所有工具名、参数、资源 URI、提示词模板、权限作用域与环境变量均严格对应服务端源码（`server/mcp_core.mjs`、`server/mcp_http.mjs`、`server/mcp_server.mjs`、`server/auth_store.mjs`）。

- 服务标识：`xuzhiyan-relation-mcp`（版本 `1.1.1`）
- 协议版本支持：`2024-11-05`、`2025-03-26`、`2025-06-18`（默认）、`2025-11-25`
- 传输协议：**Streamable HTTP `/mcp`**（推荐），同时保留零依赖 stdio 桥接 `server/mcp_server.mjs`

---

## 1. 端点与发现元数据

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| `GET` | `/.well-known/oauth-protected-resource` | 无需 | 返回受保护资源 URL、`bearer_methods_supported: ["header"]`、`scopes_supported` |
| `POST` | `/mcp` | `Authorization: Bearer <TOKEN>` | JSON-RPC 2.0 请求入口（支持单条与最多 50 条批量请求）；`initialize` 会返回 `Mcp-Session-Id` 响应头 |
| `GET` | `/mcp` | `Authorization: Bearer <TOKEN>` | 建立 SSE 长连接流（15s 心跳 `: ping`）；令牌吊销或会话过期时自动关闭连接 |
| `DELETE` | `/mcp` | `Authorization: Bearer <TOKEN>` | 注销 `Mcp-Session-Id` 对应会话并断开其 SSE 流 |
| `GET` | `/api/mcp/tokens` | 管理鉴权 | 列出已签发令牌摘要（不含明文） |
| `POST` | `/api/mcp/tokens` | 管理鉴权 | 为指定 `userId` 签发新令牌（明文仅返回一次） |
| `DELETE` | `/api/mcp/tokens/:id` | 管理鉴权 | 吊销指定令牌并立即关闭该令牌关联的 SSE 连接 |
| `GET` | `/api/reports/:id/export?format=md\|json` | 报告鉴权 + 严格同源 | 一键导出当前用户报告的脱敏 Markdown（高危顶部前置安全提醒）或 JSON 档案（`attachment` 下载、`Cache-Control: no-store`） |

---

## 2. 六大高层情感顾问工具（默认暴露）

支持写操作号 operationId、报告修订号 revision 与更新前置条件 expectedRevision。调用方在重试时保留同一操作号。详情见[保存和恢复](RELIABILITY.md)。

默认情况下，`tools/list` 仅暴露以下 **6 个高层级专业情感顾问工具**，保持个人 AI 助理的工具列表清爽聚焦：

### 2.1 `analyze_relationship`
对一段关系进行系统性认知分析，梳理客观事实、隐含期待、核心张力、未知项与后续确认方向。
- 所需作用域：`reports:read`
- 参数：
  - `relationshipContext`（string，**必填**）：关系背景、关键经历与当前困惑
  - `participants`（string[]，可选）：涉及的角色称呼
  - `duration`（string，可选）：关系持续时长
  - `focusQuestions`（string[]，可选）：希望重点厘清的问题
  - `includeHistory`（boolean，可选）：是否参考当前用户已有的历史报告摘要（最多取本人最近 5 条）
  - `sessionId`（string，可选）：关联当前用户的已有会话 ID

### 2.2 `analyze_conflict`
复盘具体冲突事件的触发点、对话语境、升级路径与潜在成因，避免简单归责单一对象。
- 所需作用域：`chat:ask`
- 参数：
  - `incidentDescription`（string，**必填**）：冲突事件的客观经过描述
  - `dialogueQuotes`（string[]，可选）：冲突中的关键原话切片
  - `relationshipStage`（string，可选）：双方当前所处的关系阶段
  - `goal`（string，可选）：希望通过复盘达成的目标
  - `sessionId`（string，可选）：关联当前用户的已有会话 ID

### 2.3 `answer_relationship_question`
回答具体的情感与关系疑问，支持多轮会话延续并自动保存当前用户的会话记录。
- 所需作用域：`chat:ask`
- 参数：
  - `question`（string，**必填**）：需要解答的情感或关系问题
  - `background`（string，可选）：补充背景信息
  - `sessionId`（string，可选）：已有会话 ID；不传时自动创建新会话
  - `depth`（`"concise" | "deep"`，默认 `"concise"`）：回答深度

### 2.4 `generate_relationship_report`
统一管理当前用户的深度关系分析报告（异步 6 阶段长任务与离线十屏可视化报告）。
- 权限作用域：按 `action` 动态校验
  - `create` / `append` / `cancel`：`reports:write`
  - `status` / `get` / `list`：`reports:read`
- 参数：
  - `action`（`"create" | "status" | "get" | "append" | "list" | "cancel"`，默认 `"create"`）
  - `relationshipContext`（string，`create` 时必填）：关系背景与客观事实
  - `focusQuestions`（string[]，可选）：重点关注问题列表
  - `depth`（string，可选）：分析深度（如 `quick` 或 `deep`）
  - `analysisMode`（`"relationship" | "conflict" | "decision" | "change"`，默认 `"relationship"`）
  - `reportId`（string，`status`/`get`/`append`/`cancel` 时必填）：报告 ID
  - `format`（`"markdown" | "json" | "story" | "visual_url" | "all" | "both"`，默认 `"both"`）：`get` 返回格式
  - `extraContext`（string，`append` 时必填）：追加的客观事实
  - `limit`（integer，`1..100`，默认 `30`）：`list` 最大返回数量
- 状态与结果摘要会透出 `analysisMode`、`riskLevel`、`safetyNotice`，便于接入方在 UI 中第一时间呈现安全提示；缺少必填字段或枚举值非法时返回清晰的 `-32602` 错误说明。

### 2.5 `review_decision`
对重大关系决策进行并列选项、现实约束、可逆成本与风险红线评估，不替当事人下绝对命令。
- 所需作用域：`chat:ask`
- 参数：
  - `decisionQuestion`（string，**必填**）：面临的重大关系决策问题
  - `options`（string[]，可选）：备选方案
  - `factsAndConstraints`（string[]，可选）：已确认的客观事实与现实约束
  - `fearsOrHopes`（string[]，可选）：当前的担忧或期待
  - `relationshipContext`（string，可选）：相关关系背景
  - `sessionId`（string，可选）：关联当前用户的已有会话 ID

### 2.6 `evaluate_relationship_change`

只使用显式选择的历史记录。两个列表分别独立，缺省或空列表均不自动添加任何记录。已选择的报告最多使用 6 份有效摘要，对话最多取最后 3 对完整消息。结果中的实际采用数按进入请求的范围计算。
结合当前用户本人的历史报告或会话记录，对比评估关系在不同时间阶段的改善、反复与待确认变化。
- 所需作用域：具备 `reports:read`、`sessions:read` 或 `chat:ask` 之一即可调用；当显式传入 `reportIds` 时强制校验 `reports:read`，显式传入 `sessionIds` 时强制校验 `sessions:read`，且逐条核对所有权。
- 参数：
  - `currentSituation`（string，**必填**）：当前的关系状态与近期发生的变化
  - `timeframe`（string，可选）：本次对比的时间跨度
  - `baselineSummary`（string，可选）：过往基线状态摘要
  - `reportIds`（string[]，可选）：用于对比的本人历史报告 ID 列表
  - `sessionIds`（string[]，可选）：用于对比的本人历史会话 ID 列表
  - `focusDimensions`（string[]，可选）：重点对比的关系维度

---

## 3. 旧版 10 工具向后兼容

为了不影响已有工作流，服务端在 `tools/call` 中始终兼容旧版 10 个 `xuzhiyan_*` 工具名；如需在 `tools/list` 中一并列出这些旧工具别名，请设置环境变量：

```bash
XZY_MCP_LEGACY_TOOLS=1 node server/report_server.mjs
```

兼容工具清单及所需作用域：

| 旧工具名 | 所需作用域 | 说明 |
|---|---|---|
| `xuzhiyan_ask` | `chat:ask` | 连续对话提问 |
| `xuzhiyan_list_sessions` | `sessions:read` | 列出当前用户会话 |
| `xuzhiyan_read_session` | `sessions:read` | 读取当前用户指定会话 |
| `xuzhiyan_submit_relation_analysis` | `reports:write` | 提交异步关系分析任务 |
| `xuzhiyan_get_analysis_status` | `reports:read` | 查询任务进度与阶段 |
| `xuzhiyan_get_analysis_report` | `reports:read` | 获取 Markdown / JSON / 故事化 / 可视化地址 |
| `xuzhiyan_trace_axioms` | `axioms:read` | 公开知识库与因果图谱多跳溯源 |
| `xuzhiyan_list_reports` | `reports:read` | 列出当前用户报告 |
| `xuzhiyan_append_analysis_context` | `reports:write` | 追加分析补充事实 |
| `xuzhiyan_cancel_analysis` | `reports:write` | 取消尚未完成的任务 |

---

## 4. 资源（`resources/list` & `resources/read`）

### 4.1 公开只读引擎资源（所有已认证用户可读）

| URI | MIME 类型 | 说明 |
|---|---|---|
| `xuzhiyan://engine/ethics` | `application/json` | 公开只读：引擎元信息与 6 条开源情感认知伦理原则及检查要点 |
| `xuzhiyan://engine/framework` | `application/json` | 公开只读：引擎元信息与 6 大高层专业顾问推理框架及输出摘要 |

### 4.2 租户隔离私有资源（按作用域动态列出）

- `xuzhiyan://reports/{reportId}/markdown`（`text/markdown`，需 `reports:read` 且归属本人）
- `xuzhiyan://reports/{reportId}/visual`（`text/html`，需 `reports:read` 且归属本人）
- `xuzhiyan://sessions/{sessionId}`（`application/json`，需 `sessions:read` 且归属本人）

---

## 5. 提示词模板（`prompts/list` & `prompts/get`）

| 模板名 | 可选参数 | 引导流程 |
|---|---|---|
| `xuzhiyan_relation_intake` | `situation` | 只整理客观事实 → 调用 `generate_relationship_report`（`create`）→ 追踪进度（`status`）→ 转交可视化报告与边界话术 |
| `xuzhiyan_conflict_debrief` | `situation` | 按事实与原话还原冲突 → 标出待确认信息 → 调用 `analyze_conflict` 复盘成因与升级路径（高危优先提示安全保护） |
| `xuzhiyan_decision_review` | `decision` | 列清决策问题、备选方案、约束与未知项 → 调用 `review_decision` 并列评估，把决定权交回给用户 |
| `xuzhiyan_change_checkin` | `timeframe`、`baseline`（均可选） | 配合 `evaluate_relationship_change`，引导收集时间跨度、基线对比与可观察变化，区分短期缓和与稳定改变 |

---

## 6. OAuth / Bearer 多租户权限边界

服务端支持的作用域（`ALL_SCOPES`）：

- `chat:ask`
- `sessions:read`
- `reports:write`
- `reports:read`
- `axioms:read`

签发令牌时支持指定 `userId`、`label`、`scopes`（也支持 `"*"` 通配）以及可选过期参数 `expiresAt` / `ttlSeconds` / `ttlMs`。

### 6.1 强隔离保障

- 令牌明文仅在签发时返回一次，磁盘文件 `data/mcp_tokens.json` 仅存 **SHA-256 哈希**。
- 所有会话、报告与 SSE 连接均强绑定 `userId`：跨用户读写 `Mcp-Session-Id`、报告或会话资源一律返回 `403` 或 JSON-RPC `-32003`。
- `DELETE /api/mcp/tokens/:id` 吊销令牌后，服务端会立即关闭该令牌关联的所有活跃 SSE 流，后续请求返回 `401` 并带 `WWW-Authenticate: Bearer realm="xuzhiyan-mcp"`。
- 单用户并发保护：默认限制每用户最多 `100` 个 MCP 会话、`20` 条活跃 SSE 连接（全局上限分别为 `100000` / `2000`）。

---

## 7. 客户端接入示例

### 7.1 通用 Streamable HTTP 客户端（Muse / Cursor / 自研 Agent）

参考 [streamable_http_client.example.json](../examples/mcp/streamable_http_client.example.json)，将占位符替换为你的服务地址与个人令牌：

```json
{
  "mcpServers": {
    "xuzhiyan": {
      "transport": "streamable-http",
      "url": "https://your-host.example.com/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_MCP_TOKEN>"
      }
    }
  }
}
```

### 7.2 Claude Desktop（stdio 桥接远程或本地模式）

参考 [claude_desktop_config.example.json](../examples/mcp/claude_desktop_config.example.json)。`server/mcp_server.mjs` 在配置了 `XZY_MCP_REMOTE_URL` 与 `XZY_MCP_TOKEN` 时自动作为远程 `/mcp` 的透明 stdio 桥接；留空则以本地单用户模式运行（可选 `XZY_MCP_LOCAL_USER` 覆盖本地默认用户 `local`）。且 stdio 桥接进程不会触发自动更新，避免污染协议输出。

### 7.3 一键冒烟验证

使用仓库自带的零依赖验证脚本 [smoke_mcp_client.mjs](../examples/mcp/smoke_mcp_client.mjs)：

```bash
node examples/mcp/smoke_mcp_client.mjs \
  --url http://127.0.0.1:18790/mcp \
  --token <YOUR_MCP_TOKEN>
```

也支持通过环境变量 `XZY_MCP_URL` 与 `XZY_MCP_TOKEN` 传参；若服务端开启了 `XZY_MCP_LEGACY_TOOLS=1`，可追加 `--allow-legacy` 允许 `tools/list` 包含旧别名。脚本会依次验证：
1. `initialize`（并记录 `Mcp-Session-Id`）
2. `tools/list`（6 大高层工具）
3. `resources/list`（至少含 2 个公开引擎资源）
4. `prompts/list`（4 个提示词模板）
5. 旧工具 `xuzhiyan_trace_axioms` 兼容调用

### 7.4 报告一键导出（HTTP）

主服务还提供面向网页与客户端的报告导出端点：

```bash
# 导出脱敏 Markdown 全文（高危报告文档最顶部显著前置安全提醒）
curl -OJ -H "Authorization: Bearer <YOUR_MCP_TOKEN>" \
  "http://127.0.0.1:18790/api/reports/<REPORT_ID>/export?format=md"

# 导出脱敏可携 JSON 档案（自动剔除内部临时键与任何密钥字段）
curl -OJ -H "Authorization: Bearer <YOUR_MCP_TOKEN>" \
  "http://127.0.0.1:18790/api/reports/<REPORT_ID>/export?format=json"
```

- 未授权返回 `401`，跨租户访问返回 `403`，报告不存在返回 `404`；
- 响应均带 `Cache-Control: no-store` 与 `Content-Disposition: attachment`。

---

## 8. 生产部署最佳实践

1. **强制设置 `XZY_MCP_ADMIN_SECRET`**：
   - 在反向代理或公网部署环境下，必须配置高强度随机 `XZY_MCP_ADMIN_SECRET`。
   - 一旦配置了非空 `XZY_MCP_ADMIN_SECRET`，管理路由（`/api/mcp/tokens`）会**强制**校验 `x-admin-secret` 请求头（采用 `crypto.timingSafeEqual` 恒定时间比对），**不会**再因来源是 `127.0.0.1` / `::1` 而放行（防止反向代理穿透）。
   - 未配置 `XZY_MCP_ADMIN_SECRET` 时，仅允许纯本机零配置 CLI 访问。
2. **严格同源回环策略**：
   - 只要请求携带了 `Origin` 请求头，管理路由与报告路由都要求 `Origin` 必须是回环主机（`127.0.0.1` / `localhost` / `::1`）且其 `host` 与 `req.headers.host` **严格同源**，防止跨端口或跨站页面盗用本地管理接口。无 `Origin` 的命令行工具继续正常兼容。
3. **签发令牌时坚持最小权限与有效期**：
   ```bash
   curl -X POST http://127.0.0.1:18790/api/mcp/tokens \
     -H "Content-Type: application/json" \
     -H "x-admin-secret: <YOUR_ADMIN_SECRET>" \
     -d '{
       "userId": "alice",
       "label": "personal-assistant",
       "scopes": ["chat:ask", "sessions:read", "reports:read", "reports:write", "axioms:read"],
       "ttlSeconds": 2592000
     }'
   ```
4. **启用 TLS 与反向代理透传**：
   - 公网必须通过 HTTPS 暴露 `/mcp`，在反向代理中正确设置 `X-Forwarded-Proto: https`（用于 `/.well-known/oauth-protected-resource` 返回正确的 `resource` URL）。
   - 对 `/mcp` 关闭响应缓冲（对应服务端响应头 `X-Accel-Buffering: no`），确保 SSE 心跳与事件实时到达。
5. **封锁自定义 LLM 内网探测**：
   - 公网多租户部署建议设置 `XZY_BLOCK_LOCAL_LLM_ENDPOINTS=1`，禁止用户自定义 LLM 接口解析到本机或私网地址。
6. **隔离数据目录与禁用不需要的扩展**：
   - 用 `XZY_DATA_ROOT` 将报告、会话与 `mcp_tokens.json` 指向独立持久化目录，并做好备份与权限控制（文件写入采用 `0o600` 原子替换）。
   - 仅在纯容器化无 Python Worker 场景下设置 `XZY_DISABLE_ADVISOR=1`，避免启动无效的延伸图请求。
   - 若通过受控版本管理部署，设置 `XZY_NO_AUTO_UPDATE=1` 关闭运行期后台自动更新。
