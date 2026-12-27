import { randomUUID } from 'node:crypto';
import { fingerprint, problem } from './store_io.mjs';
const transportNamespace = randomUUID();
import { getKnowledgeIndex } from './kb_index.mjs';
import {
  createReportJob,
  listJobs,
  loadJob,
  requireReportOwner, reportSummary, reportAvailability,
  appendReportContext,
  cancelReportJob,
  loadJobVisualHtml,
} from './analyzer.mjs';
import { callOfficialTerminal } from './llm_client.mjs';
import {
  AuthError,
  hasScope,
  requireScope,
  beginSessionTurn,
  listUserSessions,
  readUserSession,
  requireSessionOwner,
} from './auth_store.mjs';
import {
  ENGINE_META,
  ETHICAL_PRINCIPLES,
  REASONING_FRAMEWORKS,
  runRelationshipAnalysis,
  runConflictAnalysis,
  runRelationshipQA,
  runDecisionReview,
  runLongitudinalEvaluation,
} from './cognition_engine.mjs';

export const SERVER_INFO = Object.freeze({
  name: 'xuzhiyan-relation-mcp',
  version: '1.1.1',
});

const DEFAULT_PROTOCOL_VERSION = '2025-06-18';

const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  '2024-11-05',
  '2025-03-26',
  '2025-06-18',
  '2025-11-25',
]);

const RESOURCE_LIST_LIMIT = 100;
const RELATION_INTAKE_PROMPT_NAME = 'xuzhiyan_relation_intake';
const CONFLICT_DEBRIEF_PROMPT_NAME = 'xuzhiyan_conflict_debrief';
const DECISION_REVIEW_PROMPT_NAME = 'xuzhiyan_decision_review';
const CHANGE_CHECKIN_PROMPT_NAME = 'xuzhiyan_change_checkin';
const ENGINE_ETHICS_URI = 'xuzhiyan://engine/ethics';
const ENGINE_FRAMEWORK_URI = 'xuzhiyan://engine/framework';

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }
  return value;
}

export const MCP_PRIMARY_TOOLS = deepFreeze([
  {
    name: 'analyze_relationship',
    description:
      '对一段关系进行系统性认知分析，梳理客观事实、隐含期待、核心张力、未知项与后续确认方向。',
    inputSchema: {
      type: 'object',
      properties: {
        relationshipContext: {
          type: 'string',
          minLength: 1,
          description: '关系背景、关键经历与当前困惑。',
        },
        participants: {
          type: 'array',
          items: { type: 'string', minLength: 1 },
          description: '可选：涉及的角色称呼。',
        },
        duration: {
          type: 'string',
          minLength: 1,
          description: '可选：关系持续时长。',
        },
        focusQuestions: {
          type: 'array',
          items: { type: 'string', minLength: 1 },
          description: '可选：希望重点厘清的问题。',
        },
        includeHistory: {
          type: 'boolean',
          description: '可选：是否参考当前用户已有的历史报告摘要。',
        },
        sessionId: {
          type: 'string',
          minLength: 1,
          description: '可选：关联当前用户的已有会话 ID。',
        },
      },
      required: ['relationshipContext'],
      additionalProperties: false,
    },
  },
  {
    name: 'analyze_conflict',
    description:
      '复盘具体冲突事件的触发点、对话语境、升级路径与潜在成因，避免简单归责单一对象。',
    inputSchema: {
      type: 'object',
      properties: {
        incidentDescription: {
          type: 'string',
          minLength: 1,
          description: '冲突事件的客观经过描述。',
        },
        dialogueQuotes: {
          type: 'array',
          items: { type: 'string', minLength: 1 },
          description: '可选：冲突中的关键原话切片。',
        },
        relationshipStage: {
          type: 'string',
          minLength: 1,
          description: '可选：双方当前所处的关系阶段。',
        },
        goal: {
          type: 'string',
          minLength: 1,
          description: '可选：希望通过复盘达成的目标。',
        },
        sessionId: {
          type: 'string',
          minLength: 1,
          description: '可选：关联当前用户的已有会话 ID。',
        },
      },
      required: ['incidentDescription'],
      additionalProperties: false,
    },
  },
  {
    name: 'answer_relationship_question',
    description:
      '回答具体的情感与关系疑问，支持多轮会话延续并自动保存当前用户的会话记录。',
    inputSchema: {
      type: 'object',
      properties: {
        operationId: {type:'string', minLength:1, maxLength:200, description:'同一次写入重试时沿用，新操作使用新编号。'},
        question: {
          type: 'string',
          minLength: 1,
          description: '需要解答的情感或关系问题。',
        },
        background: {
          type: 'string',
          minLength: 1,
          description: '可选：补充背景信息。',
        },
        sessionId: {
          type: 'string',
          minLength: 1,
          description: '可选：已有会话 ID；不传时创建新会话。',
        },
        depth: {
          type: 'string',
          enum: ['concise', 'deep'],
          default: 'concise',
          description: '回答深度：concise（简明）或 deep（深入）。',
        },
      },
      required: ['question'],
      additionalProperties: false,
    },
  },
  {
    name: 'generate_relationship_report',
    description:
      '管理当前用户的深度关系分析报告：创建、查询进度、获取多格式报告、追加补充事实、列出报告或取消任务。',
    inputSchema: {
      type: 'object',
      properties: {
        operationId: {type:'string', minLength:1, maxLength:200, description:'同一次写入重试时沿用，新操作使用新编号。'},
        expectedRevision: {type:'integer', minimum:0, description:'仅更新此修订，避免迟到操作修改新版本。'},
        action: {
          type: 'string',
          enum: ['create', 'status', 'get', 'append', 'list', 'cancel'],
          default: 'create',
          description: '操作类型，默认为 create。',
        },
        relationshipContext: {
          type: 'string',
          minLength: 1,
          description: 'action=create 时必填：关系背景与客观事实。',
        },
        focusQuestions: {
          type: 'array',
          items: { type: 'string', minLength: 1 },
          description: '可选：重点关注的问题列表。',
        },
        depth: {
          type: 'string',
          minLength: 1,
          description: '可选：分析深度（如 quick 或 deep）。',
        },
        analysisMode: {
          type: 'string',
          enum: ['relationship', 'conflict', 'decision', 'change'],
          default: 'relationship',
          description: '可选：分析场景模式。',
        },
        reportId: {
          type: 'string',
          minLength: 1,
          description: 'action=status/get/append/cancel 时必填：报告 ID。',
        },
        format: {
          type: 'string',
          enum: ['markdown', 'json', 'story', 'visual_url', 'all', 'both'],
          default: 'both',
          description: 'action=get 时的输出格式，默认 both。',
        },
        extraContext: {
          type: 'string',
          minLength: 1,
          description: 'action=append 时必填：补充的客观事实。',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          default: 30,
          description: 'action=list 时的最大返回数量。',
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'review_decision',
    description:
      '对重大关系决策进行并列选项、现实约束、可逆成本与风险红线评估，不替当事人下绝对命令。',
    inputSchema: {
      type: 'object',
      properties: {
        decisionQuestion: {
          type: 'string',
          minLength: 1,
          description: '面临的重大关系决策问题。',
        },
        options: {
          type: 'array',
          items: { type: 'string', minLength: 1 },
          description: '可选：目前考虑的备选方案。',
        },
        factsAndConstraints: {
          type: 'array',
          items: { type: 'string', minLength: 1 },
          description: '可选：已确认的客观事实与现实约束。',
        },
        fearsOrHopes: {
          type: 'array',
          items: { type: 'string', minLength: 1 },
          description: '可选：当前的担忧或期待。',
        },
        relationshipContext: {
          type: 'string',
          minLength: 1,
          description: '可选：相关关系背景。',
        },
        sessionId: {
          type: 'string',
          minLength: 1,
          description: '可选：关联当前用户的已有会话 ID。',
        },
      },
      required: ['decisionQuestion'],
      additionalProperties: false,
    },
  },
  {
    name: 'evaluate_relationship_change',
    description:
      '结合当前用户本人的历史报告或会话记录，对比评估关系在不同时间阶段的改善、反复与待确认变化。',
    inputSchema: {
      type: 'object',
      properties: {
        currentSituation: {
          type: 'string',
          minLength: 1,
          description: '当前的关系状态与近期发生的变化。',
        },
        timeframe: {
          type: 'string',
          minLength: 1,
          description: '可选：本次对比的时间跨度。',
        },
        baselineSummary: {
          type: 'string',
          minLength: 1,
          description: '可选：过往基线状态摘要。',
        },
        reportIds: {
          type: 'array',
          items: { type: 'string', minLength: 1 },
          description: '可选：用于对比的本人历史报告 ID 列表。',
        },
        sessionIds: {
          type: 'array',
          items: { type: 'string', minLength: 1 },
          description: '可选：用于对比的本人历史会话 ID 列表。',
        },
        focusDimensions: {
          type: 'array',
          items: { type: 'string', minLength: 1 },
          description: '可选：重点对比的关系维度。',
        },
      },
      required: ['currentSituation'],
      additionalProperties: false,
    },
  },
]);

export const LEGACY_MCP_TOOLS = deepFreeze([
  {
    name: 'xuzhiyan_ask',
    description:
      '向关系分析终端提问，支持基于已有会话进行连续对话，并自动保存当前用户的会话历史。',
    inputSchema: {
      type: 'object',
      properties: {
        operationId: {type:'string', minLength:1, maxLength:200, description:'同一次写入重试时沿用，新操作使用新编号。'},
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
        operationId: {type:'string', minLength:1, maxLength:200, description:'同一次写入重试时沿用，新操作使用新编号。'},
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
    description:
      '获取当前用户的关系分析报告，支持 Markdown、JSON、故事化内容及可视化报告地址。',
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
          enum: ['markdown', 'json', 'story', 'visual_url', 'all', 'both'],
          default: 'both',
          description:
            '报告输出格式，默认同时返回 Markdown 和 JSON（both）。',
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
  {
    name: 'xuzhiyan_list_reports',
    description: '列出当前用户的关系分析报告，不包含其他用户的报告。',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          default: 30,
          description: '最多返回的报告数量，默认 30。',
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'xuzhiyan_append_analysis_context',
    description:
      '向当前用户已有的关系分析任务追加补充背景、事实信息或关注问题。',
    inputSchema: {
      type: 'object',
      properties: {
        operationId: {type:'string', minLength:1, maxLength:200, description:'同一次写入重试时沿用，新操作使用新编号。'},
        expectedRevision: {type:'integer', minimum:0, description:'仅更新此修订，避免迟到操作修改新版本。'},
        jobId: {
          type: 'string',
          minLength: 1,
          description: '关系分析任务 ID。',
        },
        extraContext: {
          type: 'string',
          minLength: 1,
          description: '需要追加的关系背景、事实或补充情境。',
        },
        focusQuestions: {
          type: 'array',
          items: {
            type: 'string',
            minLength: 1,
          },
          description: '可选：追加希望报告重点回答的问题列表。',
        },
      },
      required: ['jobId', 'extraContext'],
      additionalProperties: false,
    },
  },
  {
    name: 'xuzhiyan_cancel_analysis',
    description: '取消当前用户尚未完成的关系分析任务。',
    inputSchema: {
      type: 'object',
      properties: {
        operationId: {type:'string', minLength:1, maxLength:200, description:'同一次写入重试时沿用，新操作使用新编号。'},
        expectedRevision: {type:'integer', minimum:0, description:'仅更新此修订，避免迟到操作修改新版本。'},
        jobId: {
          type: 'string',
          minLength: 1,
          description: '需要取消的关系分析任务 ID。',
        },
      },
      required: ['jobId'],
      additionalProperties: false,
    },
  },
]);

export const MCP_TOOLS = MCP_PRIMARY_TOOLS;

const TOOL_SCOPES = Object.freeze({
  analyze_relationship: 'reports:read',
  analyze_conflict: 'chat:ask',
  answer_relationship_question: 'chat:ask',
  review_decision: 'chat:ask',
  xuzhiyan_ask: 'chat:ask',
  xuzhiyan_list_sessions: 'sessions:read',
  xuzhiyan_read_session: 'sessions:read',
  xuzhiyan_submit_relation_analysis: 'reports:write',
  xuzhiyan_get_analysis_status: 'reports:read',
  xuzhiyan_get_analysis_report: 'reports:read',
  xuzhiyan_trace_axioms: 'axioms:read',
  xuzhiyan_list_reports: 'reports:read',
  xuzhiyan_append_analysis_context: 'reports:write',
  xuzhiyan_cancel_analysis: 'reports:write',
});

const TOOL_DEFINITIONS = new Map(
  [...MCP_PRIMARY_TOOLS, ...LEGACY_MCP_TOOLS].map((tool) => [tool.name, tool]),
);

function getExposedTools() {
  if (process.env.XZY_COMPAT_102==='1') {
    const legacyNames=new Set(['xuzhiyan_ask','xuzhiyan_list_sessions','xuzhiyan_read_session','xuzhiyan_submit_relation_analysis',
      'xuzhiyan_get_analysis_status','xuzhiyan_get_analysis_report','xuzhiyan_trace_axioms']);
    return LEGACY_MCP_TOOLS.filter(t=>legacyNames.has(t.name));
  }
  if (process.env.XZY_MCP_LEGACY_TOOLS === '1') {
    return [...MCP_PRIMARY_TOOLS, ...LEGACY_MCP_TOOLS];
  }
  return MCP_PRIMARY_TOOLS;
}

const MCP_PROMPTS = deepFreeze([
  {
    name: RELATION_INTAKE_PROMPT_NAME,
    description:
      '关系分析入口提示词：只整理客观事实，再提交深度分析、追踪进度，并转交可视化报告与边界话术。',
    arguments: [
      {
        name: 'situation',
        description: '可选：用户提供的原始关系情境、事件或补充材料。',
        required: false,
      },
    ],
  },
  {
    name: CONFLICT_DEBRIEF_PROMPT_NAME,
    description:
      '冲突复盘提示词：先还原触发经过与关键原话，再调用 analyze_conflict 梳理成因与升级路径。',
    arguments: [
      {
        name: 'situation',
        description: '可选：冲突事件描述或关键原话。',
        required: false,
      },
    ],
  },
  {
    name: DECISION_REVIEW_PROMPT_NAME,
    description:
      '重大关系决策评估提示词：先列清事实、约束、选项与核心红线，再调用 review_decision 做并列评估。',
    arguments: [
      {
        name: 'decision',
        description: '可选：面临的关系决策问题与备选方案。',
        required: false,
      },
    ],
  },
  {
    name: CHANGE_CHECKIN_PROMPT_NAME,
    description:
      '长期变化复盘提示词：先收集时间跨度、基线状态与可观察变化，再调用 evaluate_relationship_change 评估真实趋势。',
    arguments: [
      {
        name: 'timeframe',
        description: '可选：本次对比的时间跨度（如近一个月、近半年）。',
        required: false,
      },
      {
        name: 'baseline',
        description: '可选：过往关系基线或上一次复盘摘要。',
        required: false,
      },
    ],
  },
]);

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

function rpcInvalidParams(message) {
  const error = new Error(message);
  error.rpcCode = -32602;
  return error;
}

function isAuthError(error) {
  return (
    error instanceof AuthError ||
    error?.name === 'AuthError' ||
    error?.constructor?.name === 'AuthError' ||
    error?.code === -32003
  );
}

const PUBLIC_ERROR_PATTERNS = [
  /^参数\s/,
  /^缺少/,
  /^不支持/,
  /^工具参数/,
  /^未知/,
  /^关系分析/,
  /^分析报告/,
  /^当前报告/,
  /^知识索引/,
  /^终端未返回/,
  /^会话保存/,
  /^请先提供/,
  /^请提供/,
  /^上下文长度超过/,
  /^当前已有\s+\d+\s+个分析任务/,
  /^无权访问/,
  /^未授权/,
  /^无效/,
  /^报告/,
  /^评估/,
  /^至少/,
  /^必须/,
];

function sanitizeRpcErrorMessage(err) {
  const raw = typeof err?.message === 'string' ? err.message.trim() : '';
  if (!raw) {
    return '服务内部错误';
  }
  if (
    err instanceof TypeError ||
    err instanceof ReferenceError ||
    err instanceof SyntaxError ||
    err instanceof RangeError ||
    (typeof err?.code === 'string' && /^E[A-Z]+$/.test(err.code)) ||
    /[A-Za-z]:\\|\/(?:home|root|etc|usr|var|tmp|Users)\//.test(raw)
  ) {
    return '服务内部错误';
  }
  if (PUBLIC_ERROR_PATTERNS.some((re) => re.test(raw))) {
    return raw.slice(0, 200);
  }
  return '服务内部错误';
}

function getSafeMaxLength(field) {
  if (
    field === 'context' ||
    field === 'extraContext' ||
    field === 'relationshipContext' ||
    field === 'incidentDescription' ||
    field === 'background' ||
    field === 'currentSituation'
  ) {
    return 80_000;
  }
  if (field === 'query' || field === 'question' || field === 'decisionQuestion') {
    return 20_000;
  }
  if (
    field === 'sessionId' ||
    field === 'jobId' ||
    field === 'reportId' ||
    field === 'depth' ||
    field === 'analysisMode' ||
    field === 'action'
  ) {
    return 256;
  }
  return 10_000;
}

function validateValue(value, schema, field) {
  switch (schema.type) {
    case 'string': {
      if (typeof value !== 'string') {
        throw rpcInvalidParams(`参数 ${field} 必须为字符串`);
      }

      if (
        schema.minLength !== undefined &&
        value.trim().length < schema.minLength
      ) {
        throw rpcInvalidParams(`参数 ${field} 不能为空`);
      }

      const maxLen = schema.maxLength !== undefined
        ? schema.maxLength
        : getSafeMaxLength(field.replace(/\[\d+\]$/, ''));
      if (value.length > maxLen) {
        throw rpcInvalidParams(`参数 ${field} 长度超出限制（最多 ${maxLen} 字符）`);
      }

      if (schema.enum && !schema.enum.includes(value)) {
        throw rpcInvalidParams(
          `参数 ${field} 取值无效，合法值仅限：${schema.enum.join(', ')}`,
        );
      }

      return value;
    }

    case 'integer': {
      if (!Number.isSafeInteger(value)) {
        throw rpcInvalidParams(`参数 ${field} 必须为安全整数`);
      }

      if (schema.minimum !== undefined && value < schema.minimum) {
        throw rpcInvalidParams(`参数 ${field} 不能小于 ${schema.minimum}`);
      }

      if (schema.maximum !== undefined && value > schema.maximum) {
        throw rpcInvalidParams(`参数 ${field} 不能大于 ${schema.maximum}`);
      }

      return value;
    }

    case 'boolean': {
      if (typeof value !== 'boolean') {
        throw rpcInvalidParams(`参数 ${field} 必须为布尔值`);
      }

      return value;
    }

    case 'array': {
      if (!Array.isArray(value)) {
        throw rpcInvalidParams(`参数 ${field} 必须为数组`);
      }

      const maxItems = schema.maxItems !== undefined ? schema.maxItems : 50;
      if (value.length > maxItems) {
        throw rpcInvalidParams(`参数 ${field} 的元素数量超出限制（最多 ${maxItems} 项）`);
      }

      return value.map((item, index) =>
        validateValue(item, schema.items, `${field}[${index}]`),
      );
    }

    default:
      throw rpcInvalidParams(`不支持的参数类型：${schema.type}`);
  }
}

function validateToolArguments(tool, args) {
  if (!isRecord(args)) {
    throw rpcInvalidParams('工具参数必须为对象');
  }

  const { properties, required = [], additionalProperties } = tool.inputSchema;
  const validated = Object.create(null);

  if (additionalProperties === false) {
    for (const key of Object.keys(args)) {
      if (!hasOwn(properties, key)) {
        throw rpcInvalidParams(`不支持的工具参数：${key}（允许字段：${Object.keys(properties).join(', ') || '无'}）`);
      }
    }
  }

  for (const key of required) {
    if (!hasOwn(args, key) || args[key] === undefined) {
      throw rpcInvalidParams(`缺少必填参数：${key}`);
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
    typeof session !== 'object' ||
    (session.userId !== userId && session.ownerId !== userId) ||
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

  if (
    !job ||
    typeof job !== 'object' ||
    job.id !== jobId ||
    job.ownerId !== userId
  ) {
    throw new AuthError(-32003, 403, '无权访问该报告');
  }

  return job;
}

function extractReportContent(job) {
  const report = job?.report ?? job?.result ?? null;

  const markdown =
    job?.markdownReport ??
    job?.reportMarkdown ??
    job?.markdown ??
    report?.markdown ??
    report?.reportMarkdown ??
    (typeof report === 'string' ? report : null);

  const json =
    job?.aiHandoffJson ??
    job?.reportJson ??
    job?.reportJSON ??
    job?.json ??
    report?.json ??
    report?.reportJson ??
    (isRecord(report) ? report : null);

  const story =
    job?.storyDeck ??
    job?.story ??
    job?.storyMarkdown ??
    job?.reportStory ??
    job?.storyReport ??
    job?.storyText ??
    job?.narrative ??
    report?.storyDeck ??
    report?.story ??
    report?.storyMarkdown ??
    null;

  return {
    report,
    markdown,
    json,
    story,
  };
}

function toText(value) {
  if (typeof value === 'string') {
    return value;
  }

  if (value === null || value === undefined) {
    return '';
  }

  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function getFunctionParameterList(fn) {
  let source;

  try {
    source = Function.prototype.toString.call(fn);
  } catch {
    return [];
  }

  const trimmed = source.trim();
  let rawParams = null;

  const functionMatch = trimmed.match(
    /^(?:async\s+)?function(?:\s+[A-Za-z_$][\w$]*)?\s*\(([\s\S]*?)\)\s*\{/u,
  );

  if (functionMatch) {
    rawParams = functionMatch[1];
  } else {
    const arrowMatch = trimmed.match(
      /^(?:async\s+)?(?:\(([\s\S]*?)\)|([A-Za-z_$][\w$]*))\s*=>/u,
    );

    if (arrowMatch) {
      rawParams = arrowMatch[1] ?? arrowMatch[2] ?? '';
    }
  }

  if (rawParams === null) {
    return [];
  }

  const params = [];
  let depth = 0;
  let quote = null;
  let current = '';

  for (const ch of rawParams) {
    if (quote !== null) {
      current += ch;
      if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      current += ch;
      continue;
    }

    if (ch === '{' || ch === '[' || ch === '(') {
      depth += 1;
    }

    if (ch === '}' || ch === ']' || ch === ')') {
      depth -= 1;
    }

    if (ch === ',' && depth === 0) {
      const param = current.trim();
      if (param) {
        params.push(param);
      }
      current = '';
      continue;
    }

    current += ch;
  }

  const last = current.trim();

  if (last) {
    params.push(last);
  }

  return params;
}

function isOptionsParameter(param) {
  if (typeof param !== 'string' || param.length === 0) {
    return false;
  }

  const trimmed = param.trim();

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return true;
  }

  return /^(?:options|opts|params|input|args|config|payload|patch|updates)(?:\s*=|$)/iu.test(
    trimmed,
  );
}

async function callListJobs(userId, limit) {
  const raw = await listJobs(userId);
  const cap = Number.isSafeInteger(limit) && limit >= 0 ? limit : RESOURCE_LIST_LIMIT;
  if (Array.isArray(raw)) {
    return raw.slice(0, cap);
  }
  return raw;
}

function extractJobArray(raw) {
  if (Array.isArray(raw)) {
    return raw;
  }

  if (isRecord(raw)) {
    if (Array.isArray(raw.jobs)) {
      return raw.jobs;
    }

    if (Array.isArray(raw.items)) {
      return raw.items;
    }

    if (Array.isArray(raw.reports)) {
      return raw.reports;
    }
  }

  return [];
}

function filterOwnedJobs(jobs, userId) {
  if (!Array.isArray(jobs)) {
    return [];
  }

  return jobs.filter((job) => {
    if (!isRecord(job)) {
      return false;
    }

    const ownerId = job.ownerId ?? job.userId ?? job.owner;

    return typeof ownerId === 'string' && ownerId === userId;
  });
}

function getJobId(job) {
  if (typeof job === 'string' && job.length > 0) {
    return job;
  }

  if (!isRecord(job)) {
    return null;
  }

  const id = job.id ?? job.jobId;

  return typeof id === 'string' && id.length > 0 ? id : null;
}

function getSessionId(session) {
  if (typeof session === 'string' && session.length > 0) {
    return session;
  }

  if (!isRecord(session)) {
    return null;
  }

  const id = session.id ?? session.sessionId;

  return typeof id === 'string' && id.length > 0 ? id : null;
}

function reportResourceUri(id, kind) {
  return `xuzhiyan://reports/${encodeURIComponent(id)}/${kind}`;
}

function sessionResourceUri(id) {
  return `xuzhiyan://sessions/${encodeURIComponent(id)}`;
}

async function runTurn(auth, args, highLevel) {
  const query = highLevel ? args.question : args.query;
  const turn = beginSessionTurn({
    ownerId:auth.userId, sessionId:args.sessionId, operationId:args.operationId, query,
    intent:[highLevel,query,args.background,args.depth]
  });
  try {
    if (turn.replay) return turn.replay;
    const history=turn.session?.messages || [];
    const previous=turn.session?.sessionSummary || '';
    const result = highLevel
      ? await runRelationshipQA(args,{ownerId:auth.userId,sessionHistory:history,sessionSummary:previous})
      : await callOfficialTerminal({query,history,sessionSummary:previous});
    const reply=String(highLevel?result.answer||'':result.reply||'').trim();
    if (!reply) throw problem('没有收到完整回答，未保存',502,-32010);
    const summary=typeof result.sessionSummary==='string' ? result.sessionSummary : previous;
    const fields={category:result.category||'',subCategory:result.subCategory||'',sessionSummary:summary};
    const value=highLevel?{...result,reply}:{...fields,reply,floatingTags:result.floatingTags||[]};
    return turn.commit(reply,fields,value);
  } finally { turn.close(); }
}

async function ask(auth,args) {
  return runTurn(auth,args,false);
}


async function submitRelationAnalysis(auth, args) {
  const { context, focusQuestions, depth, analysisMode } = args;

  const job = await createReportJob({
    context,
    focusQuestions,
    depth,
    analysisMode, operationId:args.operationId,
    ownerId: auth.userId,
  });

  if (!job || !job.id) {
    throw new Error('关系分析任务创建失败');
  }

  return {
    jobId: job.id,
    status: job.status,
    depth: job.depth, revision:job.revision, quality:job.quality,
    analysisMode: job.analysisMode || 'relationship',
    riskLevel: job.riskLevel || 'none',
    safetyNotice: job.safetyNotice || '',
  };
}

async function handleAnalyzeRelationship(auth, args) {
  let sessionHistory = [];
  if (args.sessionId !== undefined) {
    const session = await readOwnedSession(auth.userId, args.sessionId);
    sessionHistory = Array.isArray(session.messages) ? session.messages : [];
  }
  let historyReports = [];
  if (args.includeHistory === true) {
    const raw = await callListJobs(auth.userId, 5);
    historyReports = filterOwnedJobs(extractJobArray(raw),auth.userId).filter(j=>j.status==='completed' && !['degraded','unavailable','unverified'].includes(j.quality) && j.summary?.trim());
  }
  return runRelationshipAnalysis(args, {
    ownerId: auth.userId,
    sessionHistory,
    historyReports,
  });
}

async function handleAnalyzeConflict(auth, args) {
  let sessionHistory = [];
  if (args.sessionId !== undefined) {
    const session = await readOwnedSession(auth.userId, args.sessionId);
    sessionHistory = Array.isArray(session.messages) ? session.messages : [];
  }
  return runConflictAnalysis(args, {
    ownerId: auth.userId,
    sessionHistory,
  });
}

async function handleAnswerRelationshipQuestion(auth,args) {
  return runTurn(auth,args,true);
}

async function handleGenerateRelationshipReport(auth, args) {
  const action = args.action || 'create';
  if (action === 'create') {
    await requireScope(auth, 'reports:write');
    if (typeof args.relationshipContext !== 'string' || !args.relationshipContext.trim()) {
      throw rpcInvalidParams('缺少必填参数：relationshipContext');
    }
    return submitRelationAnalysis(auth, {
      context: args.relationshipContext, operationId:args.operationId,
      focusQuestions: args.focusQuestions,
      depth: args.depth,
      analysisMode: args.analysisMode || 'relationship',
    });
  }
  if (action === 'status') {
    await requireScope(auth, 'reports:read');
    if (typeof args.reportId !== 'string' || !args.reportId.trim()) {
      throw rpcInvalidParams('缺少必填参数：reportId');
    }
    return getAnalysisStatus(auth, { jobId: args.reportId });
  }
  if (action === 'get') {
    await requireScope(auth, 'reports:read');
    if (typeof args.reportId !== 'string' || !args.reportId.trim()) {
      throw rpcInvalidParams('缺少必填参数：reportId');
    }
    return getAnalysisReport(auth, {
      jobId: args.reportId,
      format: args.format || 'both',
    });
  }
  if (action === 'append') {
    await requireScope(auth, 'reports:write');
    if (typeof args.reportId !== 'string' || !args.reportId.trim()) {
      throw rpcInvalidParams('缺少必填参数：reportId');
    }
    if (typeof args.extraContext !== 'string' || !args.extraContext.trim()) {
      throw rpcInvalidParams('缺少必填参数：extraContext');
    }
    return appendAnalysisContext(auth, {
      jobId: args.reportId,
      extraContext: args.extraContext, operationId:args.operationId,expectedRevision:args.expectedRevision,
      focusQuestions: args.focusQuestions,
    });
  }
  if (action === 'list') {
    await requireScope(auth, 'reports:read');
    return listReports(auth, { limit: args.limit ?? 30 });
  }
  if (action === 'cancel') {
    await requireScope(auth, 'reports:write');
    if (typeof args.reportId !== 'string' || !args.reportId.trim()) {
      throw rpcInvalidParams('缺少必填参数：reportId');
    }
    return cancelAnalysis(auth, { jobId: args.reportId, operationId:args.operationId,expectedRevision:args.expectedRevision });
  }
  throw rpcInvalidParams(`不支持的报告操作：${action}`);
}

async function handleReviewDecision(auth, args) {
  let sessionHistory = [];
  if (args.sessionId !== undefined) {
    const session = await readOwnedSession(auth.userId, args.sessionId);
    sessionHistory = Array.isArray(session.messages) ? session.messages : [];
  }
  return runDecisionReview(args, {
    ownerId: auth.userId,
    sessionHistory,
  });
}

async function handleEvaluateRelationshipChange(auth,args) {
  const reportIds = [...new Set(args.reportIds || [])];
  const sessionIds = [...new Set(args.sessionIds || [])];
  if (!['reports:read','sessions:read','chat:ask'].some(scope=>hasScope(auth,scope))) {
    throw new AuthError(-32003,403,'无权访问关系变化评估');
  }
  // An absent selection or [] always means no history. Authorize even the
  // entries that will be excluded from the model's context window.
  const selected=[];
  const skipped=[];
  if(reportIds.length) {
    requireScope(auth,'reports:read');
    for(const rid of reportIds){
      const j=await loadOwnedReport(auth.userId,rid);
      if (j.status!=='completed' || ['degraded','unavailable','unverified'].includes(j.quality) || !j.summary?.trim()) {
        skipped.push({id:rid,reason:'unavailable'});
      } else if (selected.length>=6) skipped.push({id:rid,reason:'limit'});
      else selected.push(reportSummary(j));
    }
  }
  const choices=[];
  if(sessionIds.length) {
    requireScope(auth,'sessions:read');
    for(const sid of sessionIds){
      const session=await readOwnedSession(auth.userId,sid);
      for(let i=0;i+1<session.messages.length;i+=2){
        const [user,assistant]=session.messages.slice(i,i+2);
        if(user.role==='user' && assistant.role==='assistant' && user.content.trim() && assistant.content.trim()){
          choices.push({sid,user,assistant});
        }
      }
    }
  }
  const chosenTurns=choices.slice(-3);
  const history=chosenTurns.flatMap(t=>[t.user,t.assistant]);
  const result=await runLongitudinalEvaluation(args,{
    ownerId:auth.userId,historyReports:selected,sessionHistory:history
  });
  return {...result,requestedReportCount:reportIds.length,requestedMessageCount:choices.length*2,
    usedReportIds:selected.map(s=>s.id),usedSessionIds:[...new Set(chosenTurns.map(t=>t.sid))],
    limitedReportIds:selected.filter(r=>r.quality==='limited').map(r=>r.id),
    skippedReports:skipped,skippedMessageCount:(choices.length-chosenTurns.length)*2};
}


async function getAnalysisStatus(auth, args) {
  const job = await loadOwnedReport(auth.userId, args.jobId);

  const value={...reportSummary(job),stages:job.stages || []};
  if (process.env.XZY_COMPAT_102==='1' && ['cancelled','interrupted'].includes(value.status)) {
    return {...value,originalStatus:value.status,status:'failed',error:value.error||'任务已取消'};
  }
  return value;
}

async function getAnalysisReport(auth, args) {
  const { jobId, format } = args;
  const job = await loadOwnedReport(auth.userId, jobId);
  const { markdown, json, story } = extractReportContent(job);

  const available=reportAvailability(job);
  const visualUrl=available.visual ? '/api/reports/'+encodeURIComponent(job.id)+'/visual' : null;
  if (job.status!=='completed' || (!available.markdown && !available.json && !available.story && !available.visual)) {
    throw problem('报告尚未完成，请查看当前进度',409,-32010);
  }
  if (format==='visual_url'&&!available.visual) throw problem('暂无可视化报告',409,-32010);
  const storyContent=story || (markdown?.trim()?markdown:null);
  const payload={jobId:job.id, ...reportSummary(job), format,visualUrl};

  if (format === 'markdown') {
    if (!markdown?.trim()) {
      throw new Error('当前报告不包含 Markdown 内容');
    }

    payload.markdown = markdown;
  } else if (format === 'json') {
    if (json === null) {
      throw new Error('当前报告不包含 JSON 内容');
    }

    payload.json = json;
  } else if (format === 'story') {
    if (storyContent === null) {
      throw new Error('当前报告不包含故事化内容');
    }

    payload.story = storyContent;
  } else if (format === 'visual_url') {
    // visualUrl 已在 payload 中返回。
  } else if (format === 'both') {
    payload.markdown = markdown;
    payload.json = json;
  } else if (format === 'all') {
    payload.markdown = markdown;
    payload.json = json;
    payload.story = storyContent;
  }

  return payload;
}

async function listReports(auth, args) {
  const raw = await callListJobs(auth.userId, args.limit);

  if (Array.isArray(raw)) {
    return filterOwnedJobs(raw, auth.userId);
  }

  if (isRecord(raw)) {
    const key = Array.isArray(raw.jobs)
      ? 'jobs'
      : Array.isArray(raw.items)
        ? 'items'
        : Array.isArray(raw.reports)
          ? 'reports'
          : null;

    if (key) {
      return {
        ...raw,
        [key]: filterOwnedJobs(raw[key], auth.userId),
      };
    }
  }

  return raw ?? [];
}

async function appendAnalysisContext(auth, args) {
  const { jobId, extraContext, focusQuestions } = args;
  const job = await loadOwnedReport(auth.userId, jobId);

  const updated=appendReportContext(job.id,auth.userId,extraContext,focusQuestions||[],null,args);

  const response = {
    jobId: job.id,
    status: updated?.status ?? updated?.job?.status ?? job.status,
    appended: true, revision:updated.revision,
  };

  if (focusQuestions !== undefined) {
    response.focusQuestions = focusQuestions;
  }

  return response;
}

async function cancelAnalysis(auth, args) {
  const job = await loadOwnedReport(auth.userId, args.jobId);
  const updated = cancelReportJob(job.id,auth.userId,args);

  const nextStatus = updated?.status ?? updated?.job?.status ?? job.status;
  const cancelled =
    typeof updated === 'boolean'
      ? updated
      : typeof updated?.cancelled === 'boolean'
        ? updated.cancelled
        : nextStatus === 'cancelled';

  return {
    jobId: job.id,
    status: cancelled ? 'cancelled' : nextStatus,
    cancelled, revision:updated.revision,
  };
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
    maxDepth,
    maxVisited,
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

async function listResources(auth) {
  requireAuthenticatedUser(auth);

  let canReadReports = true;
  let canReadSessions = true;

  try {
    await requireScope(auth, 'reports:read');
  } catch (err) {
    if (isAuthError(err)) {
      canReadReports = false;
    } else {
      throw err;
    }
  }

  try {
    await requireScope(auth, 'sessions:read');
  } catch (err) {
    if (isAuthError(err)) {
      canReadSessions = false;
    } else {
      throw err;
    }
  }

  const resources = [
    {
      uri: ENGINE_ETHICS_URI,
      name: `${ENGINE_META.name} · 伦理原则`,
      description: '公开只读：6 条开源情感认知伦理原则与检查要点。',
      mimeType: 'application/json',
    },
    {
      uri: ENGINE_FRAMEWORK_URI,
      name: `${ENGINE_META.name} · 推理框架`,
      description: '公开只读：6 大高层专业顾问推理框架与输出摘要。',
      mimeType: 'application/json',
    },
  ];

  if (canReadReports) {
    const rawJobs = await callListJobs(auth.userId, RESOURCE_LIST_LIMIT);
    const jobs = filterOwnedJobs(
      extractJobArray(rawJobs),
      auth.userId,
    );

    for (const job of jobs) {
      const id = getJobId(job);

      if (!id) {
        continue;
      }

      const title =
        isRecord(job) &&
        typeof job.title === 'string' &&
        job.title.trim().length > 0
          ? job.title.trim()
          : id;

      if (job.available?.markdown) resources.push({
        uri: reportResourceUri(id, 'markdown'),
        name: `${title} · Markdown 报告`,
        description: '关系分析报告的 Markdown 正文资源。',
        mimeType: 'text/markdown',
      });

      if (job.available?.visual) resources.push({
        uri: reportResourceUri(id, 'visual'),
        name: `${title} · 可视化报告`,
        description: '关系分析报告的可视化 HTML 资源。',
        mimeType: 'text/html',
      });
    }
  }

  if (canReadSessions) {
    const rawSessions = await listUserSessions(
      auth.userId,
      RESOURCE_LIST_LIMIT,
    );

    const sessions = Array.isArray(rawSessions)
      ? rawSessions
      : Array.isArray(rawSessions?.sessions)
        ? rawSessions.sessions
        : Array.isArray(rawSessions?.items)
          ? rawSessions.items
          : [];

    for (const session of sessions) {
      if (isRecord(session)) {
        const ownerId = session.userId ?? session.ownerId;

        if (ownerId !== undefined && ownerId !== auth.userId) {
          continue;
        }
      }

      const id = getSessionId(session);

      if (!id) {
        continue;
      }

      const title =
        isRecord(session) &&
        typeof session.title === 'string' &&
        session.title.trim().length > 0
          ? session.title.trim()
          : id;

      resources.push({
        uri: sessionResourceUri(id),
        name: `会话 ${title}`,
        description: '当前用户的历史会话记录与摘要。',
        mimeType: 'application/json',
      });
    }
  }

  return { resources };
}

async function readResource(auth, uri) {
  requireAuthenticatedUser(auth);

  if (typeof uri !== 'string' || uri.length === 0) {
    throw rpcInvalidParams('缺少有效的资源 URI');
  }

  if (uri === ENGINE_ETHICS_URI) {
    return {
      contents: [
        {
          uri,
          mimeType: 'application/json',
          text: JSON.stringify(
            { engine: ENGINE_META, principles: ETHICAL_PRINCIPLES },
            null,
            2,
          ),
        },
      ],
    };
  }

  if (uri === ENGINE_FRAMEWORK_URI) {
    return {
      contents: [
        {
          uri,
          mimeType: 'application/json',
          text: JSON.stringify(
            { engine: ENGINE_META, frameworks: REASONING_FRAMEWORKS },
            null,
            2,
          ),
        },
      ],
    };
  }

  let match = uri.match(
    /^xuzhiyan:\/\/reports\/([^/]+)\/(markdown|visual)$/u,
  );

  if (match) {
    let reportId;

    try {
      reportId = decodeURIComponent(match[1]);
      reportId = validateResourceId(reportId, 'reportId');
    } catch (err) {
      throw rpcInvalidParams(err?.message || '报告资源 URI 无效');
    }

    const kind = match[2];

    await requireScope(auth, 'reports:read');
    const job = await loadOwnedReport(auth.userId, reportId);

    if (!reportAvailability(job)[kind]) throw problem('此格式的报告尚未生成',409,-32010);
    if (kind === 'visual') {
      const visual = await loadJobVisualHtml(job.id);
      if (!visual?.trim()) throw problem('暂时无法生成网页',503,-32010);

      const html =
        typeof visual === 'string'
          ? visual
          : typeof visual?.html === 'string'
            ? visual.html
            : typeof visual?.content === 'string'
              ? visual.content
              : '';

      return {
        contents: [
          {
            uri,
            mimeType: 'text/html',
            text: html,
          },
        ],
      };
    }

    const { markdown } = extractReportContent(job);

    if (!markdown?.trim()) {
      throw new Error('当前报告不包含 Markdown 内容');
    }

    return {
      contents: [
        {
          uri,
          mimeType: 'text/markdown',
          text: toText(markdown),
        },
      ],
    };
  }

  match = uri.match(/^xuzhiyan:\/\/sessions\/([^/]+)$/u);

  if (match) {
    let sessionId;

    try {
      sessionId = decodeURIComponent(match[1]);
      sessionId = validateResourceId(sessionId, 'sessionId');
    } catch (err) {
      throw rpcInvalidParams(err?.message || '会话资源 URI 无效');
    }

    await requireScope(auth, 'sessions:read');
    const session = await readOwnedSession(auth.userId, sessionId);

    return {
      contents: [
        {
          uri,
          mimeType: 'application/json',
          text: JSON.stringify(session, null, 2),
        },
      ],
    };
  }

  throw rpcInvalidParams('未知的资源 URI');
}

function buildPrompt(name, args) {
  if (name === CONFLICT_DEBRIEF_PROMPT_NAME) {
    const situation =
      typeof args.situation === 'string' ? args.situation.trim() : '';
    const situationSection = situation
      ? `\n用户提供的冲突片段如下：\n<situation>\n${situation}\n</situation>\n`
      : '\n请先向用户收集冲突发生的时间、经过与关键原话。\n';
    return {
      description: '引导按事实与原话还原冲突，再调用 analyze_conflict 梳理成因与升级路径。',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `请作为克制清醒的关系顾问协作助手进行冲突复盘：
1. 只整理可核对的事件顺序与原话，明确区分事实、感受与推断。
2. 不替用户站队或给任何一方定性，信息缺失处直接标出待确认。
3. 调用 analyze_conflict 传入 incidentDescription（及可选 dialogueQuotes、relationshipStage、goal）。
4. 若出现威胁、控制或暴力风险，优先提示安全保护与专业支持。${situationSection}`,
          },
        },
      ],
    };
  }

  if (name === DECISION_REVIEW_PROMPT_NAME) {
    const decision =
      typeof args.decision === 'string' ? args.decision.trim() : '';
    const decisionSection = decision
      ? `\n用户面临的决策如下：\n<decision>\n${decision}\n</decision>\n`
      : '\n请先确认用户面临的具体决策问题、现实约束与备选方案。\n';
    return {
      description: '引导并列梳理约束、选项与红线，再调用 review_decision 做决策评估。',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `请协助用户评估重大关系决策，严禁替用户下达离合命令：
1. 列清决策问题、备选方案、已确认的客观事实与现实约束。
2. 区分担忧/期待与可逆成本，标出关键未知项。
3. 调用 review_decision 传入 decisionQuestion（及可选 options、factsAndConstraints、fearsOrHopes、relationshipContext）。
4. 呈现各选项的前提、成本与观察窗口，把决定权交回给用户。${decisionSection}`,
          },
        },
      ],
    };
  }

  if (name === CHANGE_CHECKIN_PROMPT_NAME) {
    const timeframe =
      typeof args.timeframe === 'string' ? args.timeframe.trim() : '';
    const baseline =
      typeof args.baseline === 'string' ? args.baseline.trim() : '';
    const contextParts = [];
    if (timeframe) contextParts.push(`时间跨度：${timeframe}`);
    if (baseline) contextParts.push(`过往基线：${baseline}`);
    const extraSection = contextParts.length > 0
      ? `\n已提供参考信息：\n${contextParts.map((line) => `- ${line}`).join('\n')}\n`
      : '\n请先向用户确认本次对比的时间跨度与过往基线状态。\n';
    return {
      description: '引导收集时间跨度、基线对比与可观察变化，再调用 evaluate_relationship_change 评估趋势。',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `请协助用户客观复盘一段时间以来的关系变化：
1. 明确对比的时间跨度与可核对的基线状态（缺失基线时如实标注未知，绝不臆造过往）。
2. 收集可观察的具体变化（沟通频率、边界尊重、冲突恢复速度、投入平衡），区分“暂时情绪缓和”与“稳定行为改变”。
3. 调用 evaluate_relationship_change 传入 currentSituation（及可选 timeframe、baselineSummary、reportIds、sessionIds、focusDimensions）。
4. 若存在安全恶化信号，优先提醒人身安全保护与专业援助。${extraSection}`,
          },
        },
      ],
    };
  }

  if (name !== RELATION_INTAKE_PROMPT_NAME) {
    throw rpcInvalidParams(`未知提示词：${name}`);
  }

  const situation =
    typeof args.situation === 'string' ? args.situation.trim() : '';

  const situationSection = situation
    ? `\n用户提供的原始情境如下：\n<situation>\n${situation}\n</situation>\n`
    : '\n用户尚未提供具体情境，请先通过提问收集必要事实。\n';

  const text = `你是用户的个人关系分析协作助手。请严格按以下顺序协作，不要跳步，也不要把推测当成事实：

1. 只整理客观事实
   - 先把事件、时间线、对话和可验证的观察整理清楚。
   - 明确区分事实、感受与推测；缺少信息时先向用户提问，不要编造细节。
   - 不做道德评判，不替用户下结论。

2. 提交深度分析
   - 使用 generate_relationship_report（action: "create"）提交整理后的 relationshipContext，并视需要提供 focusQuestions、depth 与 analysisMode。
   - 向用户说明这是异步分析任务，并记录返回的 jobId。

3. 追踪进度
   - 使用 generate_relationship_report（action: "status"）查询 reportId 的状态、进度与阶段。
   - 任务未完成时如实说明，不要臆造报告内容；失败时转述错误信息并给出下一步建议。

4. 转交可视化报告与边界话术
   - 完成后使用 generate_relationship_report（action: "get"）获取报告，可使用 format: "all"、"both" 或 "visual_url"。
   - 将返回的 visualUrl 转交给用户，并附上边界话术：关系分析只基于用户提供的信息，不能替代心理咨询、法律、医疗等专业意见；报告结论是理解关系的参考，不是对任何一方的定论。
${situationSection}`;

  return {
    description:
      '引导个人 AI 按“只整理客观事实 → 提交深度分析 → 追踪进度 → 转交可视化报告与边界话术”协作。',
    messages: [
      {
        role: 'user',
        content: {
          type: 'text',
          text,
        },
      },
    ],
  };
}

async function callTool(name, rawArgs, auth, requestId) {
  const tool = TOOL_DEFINITIONS.get(name);

  if (!tool) {
    throw new Error(`未知工具：${name}`);
  }

  requireAuthenticatedUser(auth);

  if (Object.hasOwn(TOOL_SCOPES, name)) {
    await requireScope(auth, TOOL_SCOPES[name]);
  }

  const args = validateToolArguments(tool, rawArgs);
  if (tool.inputSchema.properties.operationId && !args.operationId) {
    // Legacy RPC IDs only make sense within the current authenticated transport.
    if (requestId !== null && requestId !== undefined) {
      args.operationId='rpc-'+fingerprint([auth.transportId||transportNamespace,auth.tokenId,auth.userId,requestId,name,args]);
    }
  }

  switch (name) {
    case 'analyze_relationship':
      return handleAnalyzeRelationship(auth, args);

    case 'analyze_conflict':
      return handleAnalyzeConflict(auth, args);

    case 'answer_relationship_question':
      return handleAnswerRelationshipQuestion(auth, args);

    case 'generate_relationship_report':
      return handleGenerateRelationshipReport(auth, args);

    case 'review_decision':
      return handleReviewDecision(auth, args);

    case 'evaluate_relationship_change':
      return handleEvaluateRelationshipChange(auth, args);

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

    case 'xuzhiyan_list_reports':
      return listReports(auth, args);

    case 'xuzhiyan_append_analysis_context':
      return appendAnalysisContext(auth, args);

    case 'xuzhiyan_cancel_analysis':
      return cancelAnalysis(auth, args);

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
      resources: {
        listChanged: false,
      },
      prompts: {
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
          tools: getExposedTools(),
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

        const payload = await callTool(params.name, rawArgs, auth, id);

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

      case 'resources/list':
        return rpcResult(id, await listResources(auth));

      case 'resources/read': {
        if (
          !hasOwn(params, 'uri') ||
          typeof params.uri !== 'string' ||
          params.uri.trim().length === 0
        ) {
          return rpcError(id, -32602, '缺少有效的资源 URI');
        }

        return rpcResult(id, await readResource(auth, params.uri));
      }

      case 'prompts/list':
        return rpcResult(id, {
          prompts: MCP_PROMPTS,
        });

      case 'prompts/get': {
        if (
          !hasOwn(params, 'name') ||
          typeof params.name !== 'string' ||
          params.name.trim().length === 0
        ) {
          return rpcError(id, -32602, '缺少有效的提示词名称');
        }

        const promptArgs = hasOwn(params, 'arguments')
          ? params.arguments
          : {};

        if (!isRecord(promptArgs)) {
          return rpcError(id, -32602, '提示词参数必须为对象');
        }

        return rpcResult(id, buildPrompt(params.name, promptArgs));
      }

      default:
        return rpcError(id, -32601, 'Method not found');
    }
  } catch (err) {
    if (err instanceof AuthError || err?.code === -32003) {
      return rpcError(id, -32003, err.message);
    }

    if (Number.isInteger(err?.rpcCode)) {
      return rpcError(id, err.rpcCode, err.message);
    }

    if ([-32009,-32010,-32029,-32602].includes(err?.code) && err?.httpStatus) return rpcError(id,err.code,err.message);
    const safeMessage = sanitizeRpcErrorMessage(err);
    if (safeMessage === '服务内部错误') {
      console.error('[mcp_core]', msg?.method || 'unknown', err?.name || 'Error');
    }
    return rpcError(id, -32000, safeMessage);
  }
}
