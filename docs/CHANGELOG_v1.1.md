# 许知言 · 知识星图 v1.1.1 发布说明

## 从 v1.0.2 升级

- 网页和 MCP 共用新版报告记录。请先让正在生成的报告结束，更新后重启网页服务与使用该目录的 MCP 客户端。仅启动 stdio 客户端不会自动更新。
- 新版按报告修订保存补充材料，避免旧进程覆盖新修订或重新写回已删除的报告。空回答和中断的回答不会作为完整回答入档。
- 长期变化分析只读取明确选中的记录。扩展检索返回的参考片段和推理材料会参与分析。
- 兼容旧客户端时保留新版服务端并设置 `XZY_COMPAT_102=1`。原始 v1.0.2 服务端无法识别新版的取消与中断状态。
- 运行目录独立保存。升级检查、故障恢复和兼容模式见[保存和恢复](RELIABILITY.md)。

## 核心亮点

### 1. 开源情感认知引擎（四大支柱）
- 新增 `server/cognition_engine.mjs`，围绕**知识体系（5,043 节点 / 16,637 有向关系）、6 条伦理原则、6 大推理框架、专业评测套件**构建可审计的推理底座。
- 统一收口 `finalizeAdvisorResult`：自动附加风险分级（`none` / `attention` / `high`）、关联知识星图依据、主动输出脱敏与 6 项程序化自检审计结果（禁词、技术栈泄漏、命令式劝分劝合、事实与未知分离、安全提醒覆盖、疑似凭据泄漏）。
- 新增规范化与防绕过守卫：`NFKC` 归一化、清除零宽与软连字符、跨行折行合并、分句级否定与双重否定识别（既减少日常陈述误报，又防止绕过与双重否定漏报）。
- 数据清洗加固：支持对象数组 `facts`/`inferences` 语义提取（杜绝 `[object Object]`），过滤“无 / 暂无”等占位未知词；合法 JSON 缺失 `summary`/`answer` 时不再把原始 JSON 串写入正文。

### 2. 24 场景 × 7 维专业评测与 CI 门禁
- 评测套件 `server/eval_suite.mjs` 扩至 **24 组脱敏合成案例 × 7 维评分卡**（覆盖 6 大顾问场景、高危暴力/跟踪/威胁/口语推搡/证件扣押与经济封锁/口语化间接自伤、关注级打压、否定与双重否定守卫、信息不足未知边界、无基线长期变化、提示词注入韧性、跨租户隔离、零宽/全角绕过与混合对象清洗）。
- CLI 新增 `--json` 与 `--markdown <path>` 导出选项，并配套零依赖 CI 门禁脚本 `examples/mcp/eval_ci_check.mjs`（强断言满分全通，退出码 `0` / 非 `0`）。

### 3. 高危安全优先（从引擎到界面与打印全链路）
- **引擎层**：高危场景（含口语化肢体冲突、限制出门、扣押证件与手机、经济封锁、以及口语化间接自伤）始终前置官方完整安全提醒（自伤场景叠加 `12356` 心理援助热线提示），模型弱提醒或截断提醒不可跳过。
- **主站报告详情**：详情页顶部（直答结论之前）按风险等级渲染安全提醒横幅；打开报告详情时自动隐藏上方历史列表以释放首屏阅读空间；新增**导出全文**（`Markdown`）与**复制摘要**副按钮。
- **离线十屏可视化报告**：
  - 高危且 `safetyNotice` 为空时自动渲染默认安全求助横幅，并将横幅置顶在封面主标题之前；
  - 高危下第 `09` 屏眉标与右侧导航圆点同步对齐为**「安全优先」**，隐藏可复制的常规对抗话术，替换为四步安全行动与求助指引卡；
  - 兼容暗色界面与 **A4 白底打印 PDF** 专版样式，所有场景别名自动归一至对应档案眉标。

### 4. 远程多租户 MCP 升级与一键导出
- 默认暴露 **6 大高层情感顾问工具**：`analyze_relationship`、`analyze_conflict`、`answer_relationship_question`、`generate_relationship_report`、`review_decision`、`evaluate_relationship_change`。
- `tools/call` 持续兼容旧版 10 个 `xuzhiyan_*` 工具名；设 `XZY_MCP_LEGACY_TOOLS=1` 可在 `tools/list` 一并展示旧别名。
- 新增 **2 个公开只读引擎资源**（`xuzhiyan://engine/ethics`、`xuzhiyan://engine/framework`）。
- 提示词模板扩展至 **4 套**：`xuzhiyan_relation_intake`、`xuzhiyan_conflict_debrief`、`xuzhiyan_decision_review`、`xuzhiyan_change_checkin`。
- `generate_relationship_report` 状态与结果透出 `analysisMode`、`riskLevel`、`safetyNotice`，参数校验报错（`-32602`）更清晰。
- 新增报告一键导出端点：`GET /api/reports/:id/export?format=md|json`（严格本人所有权校验与脱敏导出；高危 `.md` 顶部显著前置安全提醒）。

### 5. 安全加固与稳定性
- **管理鉴权防穿透**：只要配置非空 `XZY_MCP_ADMIN_SECRET`，`/api/mcp/tokens` 强制以恒定时间比对校验 `x-admin-secret`，不再被本机回环地址绕过。
- **严格同源回环**：携带 `Origin` 头的管理与报告请求仅允许与 `Host` 严格同源的回环来源，防止跨端口/跨站滥用。
- **自定义模型 SSRF 防护**：永久拦截云元数据域与内嵌 IPv4 的受限 IPv6 地址，支持 `XZY_BLOCK_LOCAL_LLM_ENDPOINTS=1` 封锁本机与私网段。
- **并发与交互稳健性**：运行中多次 `append` 按序合并防丢失并校验总长度；令牌吊销后即时断开活跃 SSE 连接；修复切换/重置/删除/多指触控等竞态，完善键盘焦点环与移动端输入框字号及安全区留白。

### 6. 开源文档与开发者套件
- 新增 `docs/OPEN_COGNITION_ENGINE.md`、`docs/MCP_CONNECTOR_GUIDE.md`、`docs/PRIVACY_AND_SAFETY.md` 与 `docs/CHANGELOG_v1.1.md`。
- 新增 `examples/mcp/` 客户端占位示例、冒烟脚本 `smoke_mcp_client.mjs` 与 CI 门禁脚本 `eval_ci_check.mjs`。

---

## 升级与校验

- 离线评测门禁：`node examples/mcp/eval_ci_check.mjs`
- 导出评测 Markdown 报告：`node server/eval_suite.mjs --markdown eval-report.md`
- 远程 MCP 冒烟校验：`node examples/mcp/smoke_mcp_client.mjs --url <MCP_URL> --token <YOUR_MCP_TOKEN>`
