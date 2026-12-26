# 许知言 · 知识星图

面向「许知言」知识图谱的 3D 交互界面与本地全栈服务：内置全量 **5,043 个节点 / 16,637 条有向关系** 与 11 KB Blood WASM 计算内核，**默认直连许知言官方服务器作答，无需配置任何 API Key，双击即用**；同时支持在右上角「接口设置」自由切换自定义 API（OpenAI 兼容 / OpenAI Responses / Anthropic / Gemini，支持自定义请求头、附加参数与提示词覆盖），并提供标准 **stdio MCP Server**、配套 Skill 与**运行自动更新**能力。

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
- **后台深度关系脉络分析（长任务 + SSE）**
  - 支持「快速梳理 / 深度溯源」两档，按 4 个阶段持续推进：**事实与破口拆解 → 迭代公理库溯源 → 长期隐患脉络织网 → 解读报告与 AI 交接包成稿**。
  - 报告持久化在本地 `data/reports/`（不入 Git），点击任意破口卡片即可在星图上点亮对应的因果脉络。
- **远程多租户 MCP + 配套 Skill**
  - 原生提供 **Streamable HTTP `/mcp`**（Bearer 令牌鉴权、工具级作用域、OAuth 发现端点 `/.well-known/oauth-protected-resource` 与跨用户所有权强守卫），任何远程或个人 AI 助理都能安全代表特定用户咨询、读取其本人历史会话、提交与读取深度报告。
  - 同时保留 `server/mcp_server.mjs`（支持本地直连或透传远端 `XZY_MCP_REMOTE_URL` + `XZY_MCP_TOKEN`）。
  - 暴露 7 个工具：`xuzhiyan_ask`、`xuzhiyan_list_sessions`、`xuzhiyan_read_session`、`xuzhiyan_submit_relation_analysis`、`xuzhiyan_get_analysis_status`、`xuzhiyan_get_analysis_report`、`xuzhiyan_trace_axioms`。
  - 配套 Skill：`server/skill/xuzhiyan-relation-intake/SKILL.md`。
- **运行自动更新**
  - 每次启动本地服务或 MCP 时，后台自动静默检查 GitHub 最新版本并更新（零阻塞，1 小时缓存，排他锁防并发，WASM 魔数与核心文件校验，保护本地 `data/`、`.env` 与未提交的 Git 修改）。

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

- 启动 `server/report_server.mjs` 或 `server/mcp_server.mjs` 时会在独立后台子进程中自动检查更新（1 小时缓存，主进程零阻塞；MCP 下 `stdio: 'ignore'` 不影响协议输出）。
- **Git 克隆用户**：工作区干净时自动 `fetch` + `pull --ff-only`；检测到未提交修改时自动跳过以保护你的改动。
- **ZIP 解压用户**：自动拉取最新源码包，校验核心文件与 `graph_kernel.wasm` 魔数后原子替换，严格跳过并保留本地 `data/`、`.env`、`.git` 与 `node_modules/`。
- 手动操作命令：
  ```bash
  # 仅检查是否有新版本（不修改文件）
  node server/auto_update.mjs --check

  # 立即校验并更新到最新版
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
│   ├── report_server.mjs       # 静态托管 + SSE 流式问答 + 长任务服务
│   ├── analyzer.mjs            # 4 阶段深度关系脉络分析器
│   ├── kb_index.mjs            # 全量公开图谱 + Blood WASM 索引器
│   ├── mcp_server.mjs          # 标准 stdio MCP Server
│   └── skill/xuzhiyan-relation-intake/SKILL.md
├── 启动许知言.cmd               # Windows 一键启动脚本
└── verify.cjs                  # 自动化验收脚本
```

## 自动化验证

```bash
# 离线 7 门禁（禁词/隐私/密钥、Blood WASM、渲染契约、SSE 协议、MCP stdio、自动更新安全、多协议接口）
node verify.cjs

# 含本地外部知识库 Worker 联调的 8 门禁
node verify.cjs --live
```

## 隐私与安全说明

- 仓库不含任何 API 密钥、私人穿透地址、本机目录路径、`.env`、用户历史记录、会员专属文章、数据库文件、录屏文件或 ONNX 大权重。
- 本地分析报告、更新状态与缓存均写入 `data/` 并已被 `.gitignore` 排除。
- 可选本地 Worker 以 `mode=ro` + `PRAGMA query_only=ON` 只读方式访问本机公开知识库与原文镜像，不会修改任何外部目录。
