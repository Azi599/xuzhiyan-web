import { getKnowledgeIndex } from './kb_index.mjs';
import {
  createReportJob,
  listJobs,
  loadJob,
  requireReportOwner,
} from './analyzer.mjs';
import { callOfficialTerminal } from './llm_client.mjs';
import {
  AuthError,
  requireScope,
  createOrAppendSession,
  listUserSessions,
  readUserSession,
  requireSessionOwner,
} from './auth_store.mjs';

export const SERVER_INFO = Object.freeze({
  name: 'xuzhiyan-relation-mcp',
  version: '1.0.2',
});

const DEFAULT_PROTOCOL_VERSION = '2025-06-18';

const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  '2024-11-05',
  '2025-03-26',
  '2025-06-18',
  '2025-11-25',
]);

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }
  return value;
}

export const MCP_TOOLS = deepFreeze([
  {
    name: 'xuzhiyan_ask',
    description:
      '向关系分析终端提问，支持基于已有会话进行连续对话，并自动保存当前用户的会话历史。',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          minLength: 1,
          description: '需要咨询的问题或关系情境。',
        },
        sessionId: {
          type: 'string',
          minLength: 1,
          description: '已有会话 ID；不传时创建新会话。',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'xuzhiyan_list_sessions',
    description: '列出当前用户的会话，不包含其他用户的会话。',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          default: 30,
          description: '最多返回的会话数量，默认 30。',
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'xuzhiyan_read_session',
    description: '读取当前用户指定会话的历史消息及会话摘要。',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: {
          type: 'string',
          minLength: 1,
          description: '需要读取的会话 ID。',
        },
      },
      required: ['sessionId'],
      additionalProperties: false,
    },
  },
  {
    name: 'xuzhiyan_submit_relation_analysis',
    description:
      '提交异步关系分析任务，生成归属于当前用户的关系分析报告。',
    inputSchema: {
      type: 'object',
      properties: {
        context: {
          type: 'string',
          minLength: 1,
          description: '关系背景、互动经历及需要分析的具体情境。',
        },
        focusQuestions: {
          type: 'array',
          items: {
            type: 'string',
            minLength: 1,
          },
          description: '希望报告重点回答的问题列表。',
        },
        depth: {
          type: 'string',
          minLength: 1,
          description: '分析深度，不传时使用分析器的默认深度。',
        },
      },
      required: ['context'],
      additionalProperties: false,
    },
  },
  {
    name: 'xuzhiyan_get_analysis_status',
    description: '查询当前用户关系分析任务的执行状态、进度及阶段信息。',
    inputSchema: {
      type: 'object',
      properties: {
        jobId: {
          type: 'string',
          minLength: 1,
          description: '关系分析任务 ID。',
        },
      },
      required: ['jobId'],
      additionalProperties: false,
    },
  },
  {
    name: 'xuzhiyan_get_analysis_report',
    description: '获取当前用户的关系分析报告，支持 Markdown 和 JSON 格式。',
    inputSchema: {
      type: 'object',
      properties: {
        jobId: {
          type: 'string',
          minLength: 1,
          description: '关系分析任务 ID。',
        },
        format: {
          type: 'string',
          enum: ['markdown', 'json', 'both'],
          default: 'both',
          description: '报告输出格式，默认同时返回 Markdown 和 JSON。',
        },
      },
      required: ['jobId'],
      additionalProperties: false,
    },
  },
  {
    name: 'xuzhiyan_trace_axioms',
    description:
      '检索公开知识库中的相关主张与公理节点，沿因果图谱溯源并返回分层路径及核心公理可达性。',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          minLength: 1,
          description: '用于检索和溯源的问题或关键词。',
        },
        maxDepth: {
          type: 'integer',
          minimum: 1,
          maximum: 10,
          default: 2,
          description: '因果路径最大遍历深度，默认 2。',
        },
        maxVisited: {
          type: 'integer',
          minimum: 1,
          maximum: 500,
          default: 40,
          description: '最大访问节点数量，默认 40。',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
]);

const TOOL_SCOPES = Object.freeze({
  xuzhiyan_ask: 'chat:ask',
  xuzhiyan_list_sessions: 'sessions:read',
  xuzhiyan_read_session: 'sessions:read',
  xuzhiyan_submit_relation_analysis: 'reports:write',
  xuzhiyan_get_analysis_status: 'reports:read',
  xuzhiyan_get_analysis_report: 'reports:read',
  xuzhiyan_trace_axioms: 'axioms:read',
});

const TOOL_DEFINITIONS = new Map(
  MCP_TOOLS.map((tool) => [tool.name, tool]),
);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function rpcResult(id, result) {
  return {
    jsonrpc: '2.0',
    id,
    result,
  };
}

function rpcError(id, code, message) {
  return {
    jsonrpc: '2.0',
    id,
    error: {
      code,
      message,
    },
  };
}

function validateValue(value, schema, field) {
  switch (schema.type) {
    case 'string': {
      if (typeof value !== 'string') {
        throw new Error(`参数 ${field} 必须为字符串`);
      }

      if (
        schema.minLength !== undefined &&
        value.trim().length < schema.minLength
      ) {
        throw new Error(`参数 ${field} 不能为空`);
      }

      if (
        schema.maxLength !== undefined &&
        value.length > schema.maxLength
      ) {
        throw new Error(`参数 ${field} 长度超出限制`);
      }

      if (schema.enum && !schema.enum.includes(value)) {
        throw new Error(
          `参数 ${field} 必须为以下值之一：${schema.enum.join(', ')}`,
        );
      }

      return value;
    }

    case 'integer': {
      if (!Number.isSafeInteger(value)) {
        throw new Error(`参数 ${field} 必须为安全整数`);
      }

      if (schema.minimum !== undefined && value < schema.minimum) {
        throw new Error(`参数 ${field} 不能小于 ${schema.minimum}`);
      }

      if (schema.maximum !== undefined && value > schema.maximum) {
        throw new Error(`参数 ${field} 不能大于 ${schema.maximum}`);
      }

      return value;
    }

    case 'array': {
      if (!Array.isArray(value)) {
        throw new Error(`参数 ${field} 必须为数组`);
      }

      if (schema.maxItems !== undefined && value.length > schema.maxItems) {
        throw new Error(`参数 ${field} 的元素数量超出限制`);
      }

      return value.map((item, index) =>
        validateValue(item, schema.items, `${field}[${index}]`),
      );
    }

    default:
      throw new Error(`不支持的参数类型：${schema.type}`);
  }
}

function validateToolArguments(tool, args) {
  if (!isRecord(args)) {
    throw new Error('工具参数必须为对象');
  }

  const { properties, required = [], additionalProperties } = tool.inputSchema;
  const validated = Object.create(null);

  if (additionalProperties === false) {
    for (const key of Object.keys(args)) {
      if (!hasOwn(properties, key)) {
        throw new Error(`不支持的工具参数：${key}`);
      }
    }
  }

  for (const key of required) {
    if (!hasOwn(args, key) || args[key] === undefined) {
      throw new Error(`缺少必填参数：${key}`);
    }
  }

  for (const [key, schema] of Object.entries(properties)) {
    if (hasOwn(args, key) && args[key] !== undefined) {
      validated[key] = validateValue(args[key], schema, key);
    } else if (hasOwn(schema, 'default')) {
      validated[key] = schema.default;
    }
  }

  return validated;
}

function validateResourceId(value, field) {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > 256 ||
    value !== value.trim() ||
    value === '.' ||
    value === '..' ||
    /[/\\\u0000-\u001f\u007f]/u.test(value)
  ) {
    throw new Error(`参数 ${field} 无效`);
  }

  return value;
}

function requireAuthenticatedUser(auth) {
  if (
    !isRecord(auth) ||
    !hasOwn(auth, 'userId') ||
    typeof auth.userId !== 'string' ||
    auth.userId.trim().length === 0
  ) {
    throw new AuthError(-32003, 403, '未授权访问');
  }
}

async function readOwnedSession(userId, sessionId) {
  validateResourceId(sessionId, 'sessionId');

  let session;

  try {
    session = await readUserSession(userId, sessionId);
  } catch (err) {
    if (
      err instanceof AuthError ||
      err?.code === -32003 ||
      err?.code === 'ENOENT'
    ) {
      throw new AuthError(-32003, 403, '无权访问该会话');
    }

    throw err;
  }

  try {
    await requireSessionOwner(session, userId);
  } catch (err) {
    if (!session || err instanceof AuthError || err?.code === -32003) {
      throw new AuthError(-32003, 403, '无权访问该会话');
    }

    throw err;
  }

  if (
    !session ||
    (session.userId !== undefined && session.userId !== userId) ||
    (session.ownerId !== undefined && session.ownerId !== userId)
  ) {
    throw new AuthError(-32003, 403, '无权访问该会话');
  }

  return session;
}

async function loadOwnedReport(userId, jobId) {
  validateResourceId(jobId, 'jobId');

  let job;

  try {
    job = await loadJob(jobId);
    await requireReportOwner(job, userId);
  } catch (err) {
    if (err?.code === 'ENOENT') {
      throw new AuthError(-32003, 403, '无权访问该报告');
    }

    throw err;
  }

  if (!job || (job.ownerId !== undefined && job.ownerId !== userId)) {
    throw new AuthError(-32003, 403, '无权访问该报告');
  }

  return job;
}

async function ask(auth, args) {
  const { query, sessionId } = args;

  let history = [];
  let sessionSummary = '';

  if (sessionId !== undefined) {
    const session = await readOwnedSession(auth.userId, sessionId);

    history = Array.isArray(session.messages)
      ? session.messages
      : Array.isArray(session.history)
        ? session.history
        : [];

    sessionSummary = session.sessionSummary ?? session.summary ?? '';
  }

  const answer = await callOfficialTerminal({
    query,
    history,
    sessionSummary,
  });

  if (!isRecord(answer) || typeof answer.reply !== 'string') {
    throw new Error('终端未返回有效回复');
  }

  const reply = answer.reply;
  const category = answer.category ?? null;
  const subCategory = answer.subCategory ?? null;
  const floatingTags = Array.isArray(answer.floatingTags)
    ? answer.floatingTags
    : [];

  const nextSummary = answer.sessionSummary ?? sessionSummary;

  const savedSession = await createOrAppendSession(auth.userId, {
    sessionId,
    query,
    reply,
    category,
    subCategory,
    floatingTags,
    sessionSummary: nextSummary,
  });

  const savedSessionId =
    typeof savedSession === 'string'
      ? savedSession
      : savedSession?.id ?? savedSession?.sessionId ?? sessionId;

  if (typeof savedSessionId !== 'string' || !savedSessionId.trim()) {
    throw new Error('会话保存失败');
  }

  return {
    sessionId: savedSessionId,
    reply,
    category,
    subCategory,
    floatingTags,
    sessionSummary:
      savedSession?.sessionSummary ??
      savedSession?.summary ??
      nextSummary,
  };
}

async function submitRelationAnalysis(auth, args) {
  const { context, focusQuestions, depth } = args;

  const job = await createReportJob({
    context,
    focusQuestions,
    depth,
    ownerId: auth.userId,
  });

  if (!job || !job.id) {
    throw new Error('关系分析任务创建失败');
  }

  return {
    jobId: job.id,
    status: job.status,
    depth: job.depth,
  };
}

async function getAnalysisStatus(auth, args) {
  const job = await loadOwnedReport(auth.userId, args.jobId);

  return {
    id: job.id,
    title: job.title ?? null,
    status: job.status,
    progress: job.progress ?? 0,
    stages: job.stages ?? [],
    breachCount: job.breachCount ?? 0,
    error: job.error ?? null,
  };
}

async function getAnalysisReport(auth, args) {
  const { jobId, format } = args;
  const job = await loadOwnedReport(auth.userId, jobId);

  const report = job.report ?? job.result ?? null;

  const markdown =
    job.reportMarkdown ??
    job.markdown ??
    report?.markdown ??
    report?.reportMarkdown ??
    (typeof report === 'string' ? report : null);

  const json =
    job.reportJson ??
    job.reportJSON ??
    job.json ??
    report?.json ??
    report?.reportJson ??
    (isRecord(report) ? report : null);

  if (markdown === null && json === null) {
    if (job.status === 'failed' || job.status === 'error') {
      throw new Error('关系分析任务执行失败，暂无可用报告');
    }

    throw new Error('分析报告尚未生成');
  }

  const payload = {
    jobId: job.id,
    status: job.status,
    format,
  };

  if (format === 'markdown' || format === 'both') {
    if (format === 'markdown' && markdown === null) {
      throw new Error('当前报告不包含 Markdown 内容');
    }

    payload.markdown = markdown;
  }

  if (format === 'json' || format === 'both') {
    if (format === 'json' && json === null) {
      throw new Error('当前报告不包含 JSON 内容');
    }

    payload.json = json;
  }

  return payload;
}

function collectionSize(value) {
  if (Array.isArray(value)) {
    return value.length;
  }

  if (value instanceof Map || value instanceof Set) {
    return value.size;
  }

  if (Number.isSafeInteger(value) && value >= 0) {
    return value;
  }

  if (isRecord(value)) {
    return Object.keys(value).length;
  }

  return 0;
}

function toArray(value) {
  if (Array.isArray(value)) {
    return value;
  }

  if (value instanceof Set || value instanceof Map) {
    return Array.from(value.values());
  }

  return [];
}

function extractNodeIds(nodes) {
  const ids = new Set();

  for (const node of nodes) {
    const id =
      typeof node === 'string' || typeof node === 'number'
        ? node
        : node?.id ?? node?.nodeId ?? node?.axiomId;

    if (
      (typeof id === 'string' && id.length > 0) ||
      Number.isSafeInteger(id)
    ) {
      ids.add(id);
    }
  }

  return Array.from(ids);
}

async function traceAxioms(args) {
  const { query, maxDepth, maxVisited } = args;

  const kb = await getKnowledgeIndex();

  if (
    !kb ||
    typeof kb.searchPublicKnowledge !== 'function' ||
    typeof kb.traceCausalPaths !== 'function'
  ) {
    throw new Error('知识索引暂不可用');
  }

  const search = await kb.searchPublicKnowledge(query);

  const matchedClaims = toArray(
    search?.matchedClaims ??
      search?.claims ??
      (Array.isArray(search) ? search : []),
  );

  const matchedAxiomNodes = toArray(
    search?.matchedAxiomNodes ??
      search?.axiomNodes ??
      search?.nodes,
  );

  const startNodeIds = extractNodeIds(matchedAxiomNodes);

  if (startNodeIds.length === 0) {
    const claimNodeIds = new Set();

    for (const claim of matchedClaims) {
      const relatedNodes = toArray(
        claim?.axiomNodeIds ??
          claim?.axiomIds ??
          claim?.nodeIds ??
          claim?.axiomNodes,
      );

      for (const id of extractNodeIds(relatedNodes)) {
        claimNodeIds.add(id);
      }

      const directId = claim?.axiomId ?? claim?.nodeId;

      if (
        (typeof directId === 'string' && directId.length > 0) ||
        Number.isSafeInteger(directId)
      ) {
        claimNodeIds.add(directId);
      }
    }

    startNodeIds.push(...claimNodeIds);
  }

  const trace = await kb.traceCausalPaths(
    startNodeIds.slice(0, maxVisited),
    {
      maxDepth,
      maxVisited,
    },
  );

  const graph = kb.graph ?? kb.causalGraph ?? {};
  const graphScale =
    trace?.graphScale ??
    search?.graphScale ??
    kb.graphScale ??
    kb.stats ??
    {};

  const byLayer = trace?.byLayer ?? [];
  const edgePairs = toArray(trace?.edgePairs ?? trace?.edges);

  return {
    usedWasm: Boolean(
      trace?.usedWasm ??
        search?.usedWasm ??
        kb.usedWasm ??
        false,
    ),
    graphScale: {
      nodes: collectionSize(
        graphScale.nodes ??
          graphScale.nodeCount ??
          graph.nodes ??
          kb.nodes ??
          kb.axiomNodes,
      ),
      edges: collectionSize(
        graphScale.edges ??
          graphScale.edgeCount ??
          graph.edges ??
          kb.edges,
      ),
    },
    matchedClaims,
    matchedAxiomNodes,
    visitedCount:
      trace?.visitedCount ??
      collectionSize(trace?.visited ?? trace?.visitedNodes),
    reachesCore: Boolean(trace?.reachesCore),
    byLayer:
      byLayer instanceof Map
        ? Object.fromEntries(byLayer)
        : byLayer,
    edgePairs,
  };
}

async function callTool(name, rawArgs, auth) {
  const tool = TOOL_DEFINITIONS.get(name);

  if (!tool) {
    throw new Error(`未知工具：${name}`);
  }

  requireAuthenticatedUser(auth);
  await requireScope(auth, TOOL_SCOPES[name]);

  const args = validateToolArguments(tool, rawArgs);

  switch (name) {
    case 'xuzhiyan_ask':
      return ask(auth, args);

    case 'xuzhiyan_list_sessions':
      return listUserSessions(auth.userId, args.limit);

    case 'xuzhiyan_read_session':
      return readOwnedSession(auth.userId, args.sessionId);

    case 'xuzhiyan_submit_relation_analysis':
      return submitRelationAnalysis(auth, args);

    case 'xuzhiyan_get_analysis_status':
      return getAnalysisStatus(auth, args);

    case 'xuzhiyan_get_analysis_report':
      return getAnalysisReport(auth, args);

    case 'xuzhiyan_trace_axioms':
      return traceAxioms(args);

    default:
      throw new Error(`未知工具：${name}`);
  }
}

function initialize(params) {
  const requestedVersion = params?.protocolVersion;

  const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion)
    ? requestedVersion
    : DEFAULT_PROTOCOL_VERSION;

  return {
    protocolVersion,
    capabilities: {
      tools: {
        listChanged: false,
      },
    },
    serverInfo: SERVER_INFO,
  };
}

export async function handleMcpRpcMessage(msg, auth) {
  if (!isRecord(msg)) {
    return rpcError(null, -32600, 'Invalid Request');
  }

  const hasId = hasOwn(msg, 'id');
  const id = hasId ? msg.id : null;

  if (
    hasId &&
    id !== null &&
    typeof id !== 'string' &&
    !(typeof id === 'number' && Number.isFinite(id))
  ) {
    return rpcError(null, -32600, 'Invalid Request');
  }

  if (
    msg.jsonrpc !== '2.0' ||
    typeof msg.method !== 'string' ||
    msg.method.length === 0
  ) {
    return rpcError(id, -32600, 'Invalid Request');
  }

  const isNotification = !hasId;

  if (isNotification) {
    return null;
  }

  try {
    if (hasOwn(msg, 'params') && !isRecord(msg.params)) {
      return rpcError(id, -32602, 'Invalid params');
    }

    const params = msg.params ?? {};

    switch (msg.method) {
      case 'initialize':
        return rpcResult(id, initialize(params));

      case 'notifications/initialized':
      case 'initialized':
      case 'ping':
        return rpcResult(id, {});

      case 'tools/list':
        return rpcResult(id, {
          tools: MCP_TOOLS,
        });

      case 'tools/call': {
        if (
          !hasOwn(params, 'name') ||
          typeof params.name !== 'string' ||
          params.name.trim().length === 0
        ) {
          return rpcError(id, -32602, '缺少有效的工具名称');
        }

        const rawArgs = hasOwn(params, 'arguments')
          ? params.arguments
          : {};

        if (!isRecord(rawArgs)) {
          return rpcError(id, -32602, '工具参数必须为对象');
        }

        const payload = await callTool(params.name, rawArgs, auth);

        if (payload === undefined) {
          throw new Error('工具未返回有效结果');
        }

        return rpcResult(id, {
          content: [
            {
              type: 'text',
              text: JSON.stringify(payload, null, 2),
            },
          ],
        });
      }

      default:
        return rpcError(id, -32601, 'Method not found');
    }
  } catch (err) {
    if (err instanceof AuthError || err?.code === -32003) {
      return rpcError(id, -32003, err.message);
    }

    return rpcError(id, -32000, err?.message || String(err));
  }
}
