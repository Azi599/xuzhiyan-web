// 许知言标准 MCP Server（JSON-RPC 2.0 over stdio，零外部依赖）
// 让任意外部 AI（Codex / DSH / Claude / 反重力）都能把整理好的关系上下文提交给许知言后台深度分析。
import readline from 'node:readline';
import { getKnowledgeIndex } from './kb_index.mjs';
import { createReportJob, loadJob } from './analyzer.mjs';
import { scheduleBackgroundAutoUpdate } from './auto_update.mjs';

// 零阻塞后台静默自动更新（独立子进程，stdio: ignore，绝不污染 MCP JSON-RPC 输出）
scheduleBackgroundAutoUpdate({ silent: true });

const SERVER_INFO = {
  name: 'xuzhiyan-relation-mcp',
  version: '1.0.0'
};

const TOOLS = [
  {
    name: 'xuzhiyan_submit_relation_analysis',
    description: '把用户 AI 整理好的客观事实描述与关系问题提交给许知言后台，启动多阶段迭代公理库溯源长任务（可能运行数分钟至二十分钟），立即返回 jobId 与可视化报告网址。',
    inputSchema: {
      type: 'object',
      properties: {
        context: { type: 'string', description: '由宿主 AI 整理好的客观事实、时间线、原有约定与当下困惑（不包含臆测）。' },
        focusQuestions: {
          type: 'array',
          items: { type: 'string' },
          description: '可选：希望重点核查的具体关系问题清单。'
        },
        depth: {
          type: 'string',
          enum: ['quick', 'deep'],
          description: '分析深度：quick（聚焦 2-3 个核心破口快速出脉络）或 deep（多轮递进深挖 4-6 个破口，默认 deep）。'
        }
      },
      required: ['context']
    }
  },
  {
    name: 'xuzhiyan_get_analysis_status',
    description: '查询后台深度关系分析任务的实时阶段、进度百分比、已拆解破口数量与是否完成。',
    inputSchema: {
      type: 'object',
      properties: {
        jobId: { type: 'string', description: '提交分析时返回的 jobId。' }
      },
      required: ['jobId']
    }
  },
  {
    name: 'xuzhiyan_get_analysis_report',
    description: '读取已完成（或进行中已产出部分）的许知言关系解读分析报告与结构化 AI 接续脉络包，方便转交给用户自己的 AI。',
    inputSchema: {
      type: 'object',
      properties: {
        jobId: { type: 'string', description: '报告任务 ID。' },
        format: {
          type: 'string',
          enum: ['markdown', 'json', 'both'],
          description: '返回格式，默认 both。'
        }
      },
      required: ['jobId']
    }
  },
  {
    name: 'xuzhiyan_trace_axioms',
    description: '即时调用 Blood WASM 在许知言全量 5,043 节点 / 16,637 条关系公开知识星图上执行多跳因果溯源，找出与某个关系问题相关的公开公理、命题与概念脉络。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '关系问题描述或短主题词。' },
        maxDepth: { type: 'integer', minimum: 1, maximum: 5, description: '图谱多跳追踪深度，默认 3。' }
      },
      required: ['query']
    }
  }
];

function writeMsg(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function sendResult(id, result) {
  writeMsg({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message) {
  writeMsg({ jsonrpc: '2.0', id, error: { code, message } });
}

async function handleToolCall(name, args = {}) {
  if (name === 'xuzhiyan_submit_relation_analysis') {
    const job = createReportJob({
      context: args.context,
      focusQuestions: args.focusQuestions,
      depth: args.depth || 'deep'
    });
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          jobId: job.id,
          status: job.status,
          depth: job.depth,
          webUrl: `http://127.0.0.1:18790/?view=deep&report=${job.id}`,
          tip: '任务已在后台启动，请隔一段时间调用 xuzhiyan_get_analysis_status 查询进度，完成后调用 xuzhiyan_get_analysis_report 拉取报告。'
        }, null, 2)
      }]
    };
  }

  if (name === 'xuzhiyan_get_analysis_status') {
    const job = loadJob(args.jobId);
    if (!job) {
      return { isError: true, content: [{ type: 'text', text: `未找到任务 ${args.jobId}` }] };
    }
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          jobId: job.id,
          title: job.title,
          status: job.status,
          depth: job.depth,
          progress: job.progress,
          breachCount: job.breaches?.length || 0,
          stages: job.stages,
          error: job.error || null,
          updatedAt: job.updatedAt
        }, null, 2)
      }]
    };
  }

  if (name === 'xuzhiyan_get_analysis_report') {
    const job = loadJob(args.jobId);
    if (!job) {
      return { isError: true, content: [{ type: 'text', text: `未找到任务 ${args.jobId}` }] };
    }
    const fmt = args.format || 'both';
    const out = {};
    if (fmt === 'markdown' || fmt === 'both') out.markdownReport = job.markdownReport || '';
    if (fmt === 'json' || fmt === 'both') out.aiHandoffJson = job.aiHandoffJson || {
      status: job.status,
      progress: job.progress,
      summary: job.summary,
      breaches: job.breaches
    };
    return {
      content: [{
        type: 'text',
        text: fmt === 'markdown' ? (job.markdownReport || `任务当前状态：${job.status}（${job.progress}%）`) : JSON.stringify(out, null, 2)
      }]
    };
  }

  if (name === 'xuzhiyan_trace_axioms') {
    const kb = await getKnowledgeIndex();
    const hits = kb.searchPublicKnowledge(String(args.query || ''), 6);
    const seedIds = hits.nodes.map(n => n.id);
    const traced = kb.traceCausalPaths(seedIds, args.maxDepth || 3, 48);
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          query: args.query,
          usedWasm: traced.usedWasm,
          graphScale: { nodes: traced.nodeCount, edges: traced.edgeCount },
          reachesCore: traced.reachesCore,
          matchedClaims: hits.claims,
          matchedAxiomNodes: hits.nodes,
          tracedByLayer: traced.byLayer,
          samplePaths: traced.edgePairs.slice(0, 24)
        }, null, 2)
      }]
    };
  }

  throw new Error(`未知工具: ${name}`);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async line => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return sendError(null, -32700, 'Parse error');
  }
  const { id, method, params } = req;
  try {
    if (method === 'initialize') {
      return sendResult(id, {
        protocolVersion: params?.protocolVersion || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO
      });
    }
    if (method === 'notifications/initialized' || method === 'initialized') return;
    if (method === 'ping') return sendResult(id, {});
    if (method === 'tools/list') return sendResult(id, { tools: TOOLS });
    if (method === 'tools/call') {
      const result = await handleToolCall(params?.name, params?.arguments || {});
      return sendResult(id, result);
    }
    if (id !== undefined) sendError(id, -32601, `Method not found: ${method}`);
  } catch (err) {
    if (id !== undefined) sendError(id, -32000, err?.message || String(err));
  }
});
