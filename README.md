# 许知言 · 知识星图（v1.1.1）

面向「许知言」知识图谱的 3D 交互界面、开源情感认知引擎与本地全栈服务：内置全量 **5,043 个节点 / 16,637 条有向关系** 与 11 KB Blood WASM 计算内核，**默认直连许知言官方服务器作答，无需配置任何 API Key，双击即用**；同时支持在右上角「接口设置」自由切换自定义 API（OpenAI 兼容 / OpenAI Responses / Anthropic / Gemini，支持自定义请求头、附加参数与提示词覆盖），并提供远程多租户 **Streamable HTTP `/mcp`**（默认暴露 **6 大高层级专业情感顾问服务**并兼容旧 10 工具）、配套 Skill、专业评测套件与**运行自动更新**能力。

## 保存与升级

[查看 v1.1.1 更新说明](docs/CHANGELOG_v1.1.md)。升级后请重启网页服务和使用同一目录的 MCP 客户端。

本版的报告修订、跨进程恢复、旧客户端兼容与发布校验见[保存和恢复](docs/RELIABILITY.md)。正常问答只在获得完整回答后入档。长期变化只比较明确选择的记录。已保存的内容与本机运行文件分开管理。

## 核心亮点

- **全量知识星图与星辰光雕美学**
  - 完整加载 **5,043 个节点 / 16,637 条有向关系**（不含任何本地虚构演示案例）。
  - 宽阔薄荷青底座、蔚蓝悬浮中盘、香槟金收腰星核与横贯倾斜细芒、湛蓝双曲上锥与星冠；点击底部「树图」一键俯视为 **1:1 正圆七枝素问星树**（七大领域极简发光文字，无遮挡无裁剪）。
  - **四元数全自由 360° 球面旋转**（无俯仰角锁死、无万向节死锁），支持惯性阻尼、光标中心缩放、Shift/右键平移、点空白返回整体视图、悬停/点击实时多跳溯源。
  - **正常 Alpha 碎钻粒子渲染**：缩小或手机小屏下依然清晰锐利，不发白糊团。
- **Blood WASM 计算内核（11 KB）**
  - 源码位于 `blood-kernel/src/xzy_graph_wasm.blood`，编译产物 `graph_kernel.wasm`（同时内联于 `graph_kernel_loader.js`）。
  - 负责 3×3 正交矩阵 3D 投影、16,637 边双向 CSR 多跳 BFS 因果追踪与三值逻辑求值。
- **便携独立 + 可选挂载本地公开知识库**
  - 无需额外数据库，克隆或下载解压即可直接用内置全量图谱 + 计算内核运行。
  - 若本机备有公开知识库目录（`XZY_CARITAS_ROOT`）与 Python 3.12 环境，启动时会自动只读挂载并预热 BGE-Large 语义检索。
- **开源情感认知引擎（四大支柱）**
  - 位于 `server/cognition_engine.mjs` 与 `server/eval_suite.mjs`，围绕 **知识体系 / 伦理原则（6 条）/ 推理框架（6 类）/ 专业评测（24 场景 7 维评分卡）** 构建透明可审计的情感关系推理底座。
  - 内置确定性安全信号识别（`none` / `attention` / `high`），在高危暴力、威胁、跟踪、严重控制或自伤风险时自动注入温和克制的安全守护提醒；提供程序化输出自检，拦截禁词、技术词泄漏与命令式劝分劝合。
- **后台深度关系脉络分析（四大场景 + 6 阶段长任务 + 可视化报告 + SSE）**
  - 新建分析支持四种场景意图 `analysisMode`：**关系脉络（`relationship`）/ 冲突复盘（`conflict`）/ 重大决策（`decision`）/ 长期变化（`change`）**，并在报告详情与离线 10 屏可视化报告眉标中自适应呈现。
  - 支持「快速梳理 / 深度溯源」两档，按 6 个阶段持续推进：**事实与时间轴拆解 → 迭代公理库溯源 → 脉络与双镜建模 → 双路径与话术成稿 → 独立质检 → 报告与可视化成稿**。
  - 报告持久化在本地 `data/reports/`（不入 Git），支持**打开离线交互式可视化报告**（零外链、严格 CSP 隔离、内置浏览器**打印导出 PDF** 白底排版、按风险等级按需展示安全守护提示条）、**补充新情况深化分析**、**取消任务**、**异常中断恢复**与**本人鉴权删除报告**（`DELETE /api/reports/:id`，同步清理 `.json` 与 `.html`）。
  - 点击任意破口卡片即可在星图上点亮对应的因果脉络。
- **远程多租户 MCP（6 大高层专业服务）+ 资源与提示词 + 配套 Skill**
  - 原生提供 **Streamable HTTP `/mcp`**（Bearer 令牌鉴权、支持可选过期时间与实时 SSE 吊销断开、工具级作用域、OAuth 发现端点 `/.well-known/oauth-protected-resource` 与跨用户所有权强守卫），同时保留 `server/mcp_server.mjs`（支持本地直连或透传远端 `XZY_MCP_REMOTE_URL` + `XZY_MCP_TOKEN`）。
  - 默认 `tools/list` 清爽暴露 **6 大高层级专业情感顾问工具**：`analyze_relationship`（关系系统性分析）、`analyze_conflict`（冲突及潜在成因复盘）、`answer_relationship_question`（情感答疑）、`generate_relationship_report`（报告任务全生命周期 `create|status|get|append|list|cancel`）、`review_decision`（重大关系决策评估）、`evaluate_relationship_change`（长期变化对比评估，严格校验本人历史归属）。
  - **向后兼容**：`tools/call` 继续无缝支持旧版 10 个 `xuzhiyan_*` 工具名；设 `XZY_MCP_LEGACY_TOOLS=1` 时，`tools/list` 会额外附带旧别名。
  - 支持标准 **`resources/list` / `resources/read`**：新增公开只读引擎资源 `xuzhiyan://engine/ethics` 与 `xuzhiyan://engine/framework`，并保留按租户隔离的报告正文、交互式可视化报告与会话记录。
  - 支持标准 **`prompts/list` / `prompts/get`**：提供 4 个场景化引导模板 **`xuzhiyan_relation_intake`**、**`xuzhiyan_conflict_debrief`**、**`xuzhiyan_decision_review`**、**`xuzhiyan_change_checkin`**。
  - 历史报告详情支持「复制摘要」与「导出全文」。报告所有者可通过 `GET /api/reports/:id/export?format=md|json` 下载。
  - 配套 Skill：`server/skill/xuzhiyan-relation-intake/SKILL.md`。
- **运行自动更新**
  - 每次启动本地主服务或手动执行 CLI 时，后台自动静默检查 GitHub 最新版本并更新（零阻塞，1 小时缓存，排他锁防并发，WASM 魔数与核心文件校验，保护本地 `data/`、`.env` 与未提交的 Git 修改）；`mcp_server.mjs` 不触发自动更新，避免污染协议输出。

## 快速启动

环境要求：**Node.js 18+**（可选：Python 3.12 用于挂载本地外部知识库）。

1. 获取代码（Git 克隆或直接下载 ZIP 解压）：
   ```bash
   git clone https://github.com/Azi599/xuzhiyan-web.git
   cd xuzhiyan-web
   ```
2. （可选）无需配置即可直接启动，默认使用许知言官方服务器作答。如需改用自己的大模型，启动后点击右上角 **「接口设置」** 切换为「自定义 API」，支持：
   - **OpenAI 兼容**（DeepSeek / SiliconFlow / OpenRouter / 本地 Ollama / vLLM 等）
   - **OpenAI Responses**、**Anthropic**、**Gemini**
   - 自由配置：接口地址、API Key（可留空）、模型名、认证方式（`auto` / `Bearer` / `x-api-key` / `none`）、`Temperature`、`Max Tokens`、`reasoning_effort`、自定义请求头 JSON、附加请求体参数 JSON、系统提示词（追加/覆盖）。
   - 配置仅保存在本地浏览器 `localStorage`，也可通过环境变量提供默认配置：
     ```powershell
     [Environment]::SetEnvironmentVariable("XZY_PROVIDER", "custom", "User")
     [Environment]::SetEnvironmentVariable("XZY_LLM_ENDPOINT", "https://api.openai.com/v1/chat/completions", "User")
     [Environment]::SetEnvironmentVariable("XZY_LLM_API_KEY", "<你的密钥>", "User")
     [Environment]::SetEnvironmentVariable("XZY_LLM_MODEL", "gpt-4o-mini", "User")
     ```
3. Windows 用户直接双击 **`启动许知言.cmd`**，或在终端运行：
   ```bash
   node server/report_server.mjs
   ```
4. 浏览器访问：`http://127.0.0.1:18790/`

### 常用环境变量

| 变量名 | 默认值 | 说明 |
|---|---|---|
| `XZY_LLM_ENDPOINT` | 自动读取 `OPENAI_BASE_URL` 或 OpenAI 默认地址 | 对话与分析模型接口地址（OpenAI 兼容 `/chat/completions`） |
| `XZY_LLM_API_KEY` | 回退读取 `OPENAI_API_KEY` | 模型 API 密钥 |
| `XZY_LLM_MODEL` | `gpt-4o-mini` | 模型名称 |
| `PORT` | `18790` | 主服务 HTTP/SSE 端口 |
| `XZY_BLOCK_LOCAL_LLM_ENDPOINTS` | 未设置 | 设为 `1` 时禁止自定义 API 访问或解析到本机/私网地址 |
| `XZY_DATA_ROOT` | `data` | 可选：覆盖本地报告、会话与令牌存储根目录 |
| `XZY_MAX_ACTIVE_JOBS_PER_OWNER` | 默认限流 | 可选：限制单用户并发分析任务上限（超额返回 429） |
| `XZY_MCP_ADMIN_SECRET` | 空 | 可选：远程管理签发/吊销 `/api/mcp/tokens` 时使用的管理密钥 |
| `XZY_MCP_LEGACY_TOOLS` | 未设置 | 设为 `1` 时 `tools/list` 在 6 大高层工具外额外附带旧 10 个 `xuzhiyan_*` 别名 |
| `XZY_NO_AUTO_UPDATE` | 未设置 | 设为 `1` 关闭后台自动更新 |
| `XZY_UPDATE_REPO` | `Azi599/xuzhiyan-web` | 自动更新追踪的 GitHub 仓库 |
| `XZY_UPDATE_BRANCH` | `main` | 自动更新追踪的分支 |
| `XZY_ADVISOR_PORT` | `18791` | 可选 Python 本地知识库 Worker 端口 |
| `XZY_DISABLE_ADVISOR` | 未设置 | 设为 `1` 强制跳过 Python Worker |
| `XZY_PYTHON` | 自动探测 | 指定 Python 3 可执行文件路径 |
| `XZY_CARITAS_ROOT` | 空 | 可选：本地只读公开知识库根目录 |
| `XZY_KNOWLEDGE_DB` | 空 | 可选：指定公开 `knowledge.db` 路径 |
| `XZY_MIRROR_DB` | `~/.cache/zhihu-mirror/all.db` | 可选：只读原文镜像路径 |
| `XZY_BGE_DIR` | 空 | 可选：BGE-Large 量化 ONNX 模型目录 |
| `XZY_EXTRA_PYTHONPATH` | 空 | 可选：附加 Python 包搜索路径 |

## 自动更新

- 启动 `server/report_server.mjs` 时会在独立后台子进程中自动检查更新（1 小时缓存，主进程零阻塞；`server/mcp_server.mjs` 不触发自动更新）。
- **Git 克隆用户**：工作区干净时获取固定提交、校验清单，再执行 `merge --ff-only`；检测到未提交修改时自动跳过以保护你的改动。
- **ZIP 解压用户**：自动拉取最新源码包，校验核心文件与 `graph_kernel.wasm` 魔数后原子替换，严格跳过并保留本地 `data/`、`.env`、`.git` 与 `node_modules/`。
- 手动操作命令：
  ```bash
  # 仅检查是否有新版本（不修改文件）
  node server/auto_update.mjs --check

  # 检查固定提交、验证版本与运行文件后更新
  node server/auto_update.mjs

  # 关闭自动更新
  XZY_NO_AUTO_UPDATE=1 node server/report_server.mjs
  ```

## 接入 MCP（远程 Streamable HTTP 推荐 / 也支持 stdio 桥接）

- **远程 MCP 端点**：`http://<your-host>:18790/mcp`（须携带 `Authorization: Bearer <用户令牌>`，自动发现元数据位于 `/.well-known/oauth-protected-resource`）。
- **本机签发用户令牌**（仅限本机 `127.0.0.1` 或携带 `XZY_MCP_ADMIN_SECRET` 管理密钥）：
  ```bash
  curl -X POST http://127.0.0.1:18790/api/mcp/tokens \
    -H "Content-Type: application/json" \
    -d '{"userId":"alice","label":"my-assistant"}'
  ```
  令牌明文仅在签发时返回一次，服务端仅保存 SHA-256 哈希；每位用户的会话与报告严格隔离，禁止跨用户读取。
- **如客户端仅支持 stdio**，可用透明桥接连向远端 `/mcp`（自动更新仅在服务端启动与 CLI 命令下运行）：
  ```json
  {
    "mcpServers": {
      "xuzhiyan": {
        "command": "node",
        "args": ["<path-to-xuzhiyan-web>/server/mcp_server.mjs"],
        "env": {
          "XZY_MCP_REMOTE_URL": "https://<your-host>/mcp",
          "XZY_MCP_TOKEN": "<你的用户令牌>"
        }
      }
    }
  }
  ```

## 目录结构

```text
xuzhiyan-web/
├── index.html                  # 主界面
├── styles.css                  # 视觉样式与响应式布局
├── app.js                      # 前端主控（流式问答 / 深度脉络 / 交互）
├── graph_engine.js             # 3D 渲染引擎（自由旋转 / 树图）
├── graph_data.js               # 5,043 节点 / 16,637 关系公开脱敏全量数据
├── graph_kernel.wasm           # Blood 编译的 11 KB 投影与溯源内核
├── graph_kernel_loader.js      # 内联 WASM 加载器
├── version.json                # 当前版本信息
├── blood-kernel/               # Blood WASM 内核源码与包定义
├── server/
│   ├── llm_client.mjs          # 官方后端与多协议自定义 API 统一适配层
│   ├── auto_update.mjs         # 零阻塞运行自动更新器
│   ├── xzy_advisor_bridge.py   # 可选只读本地知识库 Worker
│   ├── report_server.mjs       # 静态托管 + SSE 流式问答 + 长任务与可视化报告服务
│   ├── analyzer.mjs            # 6 阶段深度关系脉络分析器（含取消/补充/中断恢复）
│   ├── visual_report_renderer.mjs # 通用 10 屏离线交互式可视化报告渲染器（含场景眉标与安全提示条）
│   ├── cognition_engine.mjs    # 开源情感认知引擎（伦理原则/推理框架/安全识别/输出自检/5 项高层执行器）
│   ├── eval_suite.mjs          # 24 场景 7 维专业评测套件（支持 CLI 直跑）
│   ├── mcp_core.mjs            # 统一 MCP 核心（6 大高层工具 + 旧 10 工具兼容 / resources / 4 prompts）
│   ├── mcp_http.mjs            # 远程多租户 Streamable HTTP /mcp
│   ├── auth_store.mjs          # 令牌哈希存储与用户会话隔离
│   ├── kb_index.mjs            # 全量公开图谱 + Blood WASM 索引器
│   ├── mcp_server.mjs          # 标准 stdio MCP Server
│   └── skill/xuzhiyan-relation-intake/SKILL.md
├── 启动许知言.cmd               # Windows 一键启动脚本
└── verify.cjs                  # 自动化验收脚本
```

## 常用报告接口

- `GET /api/reports` / `POST /api/reports`：列出或新建当前用户的深度分析任务（按用户隔离与并发限流）。
- `GET /api/reports/:id`：读取报告状态、阶段详情、Markdown 正文与结构化交接数据。
- `GET /api/reports/:id/visual`：返回离线 10 屏交互式可视化报告（响应附带严格 CSP、`X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`），支持浏览器直接**打印导出 PDF**。
- `GET /api/reports/:id/stream`：SSE 实时推送阶段进度、日志与终态事件。
- `POST /api/reports/:id/append` / `POST /api/reports/:id/cancel`：补充新情况并深化重跑，或幂等取消未完成任务。
- `DELETE /api/reports/:id`：按本人身份校验并同步删除 `.json` 与 `.html` 报告产物，拒绝非法编号（400）与跨用户越权请求（403/401）。

## 开发者文档与接入示例

- [开源情感认知引擎指南](docs/OPEN_COGNITION_ENGINE.md)：四大支柱、输出审计自检与 24 场景 7 维离线评测说明。
- [MCP 接入指南](docs/MCP_CONNECTOR_GUIDE.md)：6 大高层情感顾问工具、兼容开关、资源与提示词模板及多租户部署最佳实践。
- [隐私与安全说明](docs/PRIVACY_AND_SAFETY.md)：高危安全优先机制、多租户隔离、外部接口防线与离线报告打印。
- 冒烟脚本与配置示例：`examples/mcp/smoke_mcp_client.mjs`、`examples/mcp/claude_desktop_config.example.json`、`examples/mcp/streamable_http_client.example.json`。

## 自动化验证

```bash
# 离线 12 门禁（禁词/隐私/密钥、Blood WASM、渲染契约、SSE 协议、MCP stdio、自动更新安全、多协议接口与 SSRF/IPv6/DNS/头防线、多租户 HTTP MCP、通用视觉渲染器、MCP v2 全链路与隔离、6 阶段流水线端到端与删除隔离、开源情感认知引擎与 24 场景 7 维评测）
node verify.cjs

# 24 组离线逻辑回归使用固定输入与预设响应，只检查实现行为，不计作真实问答成绩
node server/eval_suite.mjs --json --markdown data/regression.md
node examples/mcp/eval_ci_check.mjs

# 含本地外部知识库 Worker 联调的 13 门禁
node verify.cjs --live
```

## 隐私与安全说明

- **自定义 API SSRF 防线**：仅允许 `http:` / `https:` 协议，拦截内嵌账号密码 URL、云元数据主机与链路本地/未指定/CGNAT 地址（含 IPv4 映射 IPv6 如 `::ffff:a9fe:a9fe` 与 `fe80::`），对域名执行 DNS 解析复核，并拦截 `Host`、`Content-Length`、`Transfer-Encoding`、`Proxy-*` 及含 CRLF/控制字符的受限请求头；公网多租户部署可开启 `XZY_BLOCK_LOCAL_LLM_ENDPOINTS=1` 一并阻断本机与私网地址。
- **报告与多租户隔离**：所有报告、可视化页、会话与 MCP 资源均严格按所有者校验权限，跨用户读写/取消/追加/删除一律拦截；离线可视化报告零外链并启用严格 CSP。
- 仓库不含任何 API 密钥、私人穿透地址、本机目录路径、`.env`、用户历史记录、会员专属文章、数据库文件、录屏文件或 ONNX 大权重。
- 本地分析报告、更新状态与缓存均写入 `data/` 并已被 `.gitignore` 排除。
- 可选本地 Worker 以 `mode=ro` + `PRAGMA query_only=ON` 只读方式访问本机公开知识库与原文镜像，不会修改任何外部目录。
