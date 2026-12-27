#!/usr/bin/env node
// 许知言远程 Streamable HTTP MCP 冒烟校验脚本（零外部依赖，仅用 Node 内置 fetch）
// 用法：
//   node examples/mcp/smoke_mcp_client.mjs --url http://127.0.0.1:18790/mcp --token <TOKEN>
//   或通过环境变量 XZY_MCP_URL / XZY_MCP_TOKEN 传入；
//   若服务端启用了 XZY_MCP_LEGACY_TOOLS=1，可加 --allow-legacy。

const EXPECTED_PRIMARY_TOOLS = [
  'analyze_relationship',
  'analyze_conflict',
  'answer_relationship_question',
  'generate_relationship_report',
  'review_decision',
  'evaluate_relationship_change',
];

const EXPECTED_ENGINE_RESOURCES = [
  'xuzhiyan://engine/ethics',
  'xuzhiyan://engine/framework',
];

const EXPECTED_PROMPTS = [
  'xuzhiyan_relation_intake',
  'xuzhiyan_conflict_debrief',
  'xuzhiyan_decision_review',
  'xuzhiyan_change_checkin',
];

function parseArgs(argv) {
  const opts = {
    url: process.env.XZY_MCP_URL || '',
    token: process.env.XZY_MCP_TOKEN || '',
    allowLegacy: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--allow-legacy') {
      opts.allowLegacy = true;
    } else if (arg === '--url' && argv[i + 1]) {
      opts.url = argv[++i];
    } else if (arg.startsWith('--url=')) {
      opts.url = arg.slice('--url='.length);
    } else if (arg === '--token' && argv[i + 1]) {
      opts.token = argv[++i];
    } else if (arg.startsWith('--token=')) {
      opts.token = arg.slice('--token='.length);
    }
  }
  return opts;
}

function assert(cond, msg) {
  if (!cond) {
    throw new Error(msg);
  }
}

async function rpcCall(state, id, method, params = {}) {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  if (state.token) {
    headers.Authorization = `Bearer ${state.token}`;
  }
  if (state.sessionId) {
    headers['Mcp-Session-Id'] = state.sessionId;
  }

  const body = id === null
    ? { jsonrpc: '2.0', method, params }
    : { jsonrpc: '2.0', id, method, params };

  const res = await fetch(state.url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  const sid = res.headers.get('mcp-session-id');
  if (sid) {
    state.sessionId = sid;
  }

  if (id === null && (res.status === 202 || res.status === 204)) {
    return null;
  }

  const text = await res.text();
  assert(res.ok, `${method} HTTP 失败：${res.status} ${text.slice(0, 200)}`);

  if (!text.trim()) {
    return null;
  }
  const json = JSON.parse(text);
  assert(!json.error, `${method} JSON-RPC 错误：${json.error?.code} ${json.error?.message}`);
  return json.result;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.url) {
    console.log(
      '用法: node examples/mcp/smoke_mcp_client.mjs --url <MCP_URL> [--token <TOKEN>] [--allow-legacy]\n' +
      '也可通过环境变量 XZY_MCP_URL / XZY_MCP_TOKEN 提供参数。'
    );
    process.exitCode = opts.help ? 0 : 1;
    return;
  }

  const state = {
    url: opts.url.trim(),
    token: opts.token.trim(),
    sessionId: null,
  };

  let nextId = 1;

  // 1. initialize
  const initRes = await rpcCall(state, nextId++, 'initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'xzy-smoke-client', version: '1.0.0' },
  });
  assert(initRes && initRes.serverInfo?.name, 'initialize 缺少 serverInfo.name');
  console.log(`[PASS] initialize -> ${initRes.serverInfo.name}@${initRes.serverInfo.version} (protocol=${initRes.protocolVersion}, session=${Boolean(state.sessionId)})`);

  // notification (容忍 202/204)
  await rpcCall(state, null, 'notifications/initialized', {});

  // 2. tools/list
  const toolsRes = await rpcCall(state, nextId++, 'tools/list', {});
  const toolNames = (toolsRes?.tools || []).map((t) => t.name);
  for (const name of EXPECTED_PRIMARY_TOOLS) {
    assert(toolNames.includes(name), `tools/list 缺少高层工具：${name}`);
  }
  if (!opts.allowLegacy) {
    assert(
      toolNames.length === EXPECTED_PRIMARY_TOOLS.length,
      `tools/list 默认应返回 ${EXPECTED_PRIMARY_TOOLS.length} 个工具，实际返回 ${toolNames.length} 个：${toolNames.join(', ')}`
    );
  }
  console.log(`[PASS] tools/list -> ${toolNames.length} 个工具 (${toolNames.join(', ')})`);

  // 3. resources/list
  const resList = await rpcCall(state, nextId++, 'resources/list', {});
  const resUris = (resList?.resources || []).map((r) => r.uri);
  for (const uri of EXPECTED_ENGINE_RESOURCES) {
    assert(resUris.includes(uri), `resources/list 缺少公开引擎资源：${uri}`);
  }
  console.log(`[PASS] resources/list -> 含 2 个公开引擎资源（总计 ${resUris.length} 项）`);

  // 4. prompts/list
  const promptsRes = await rpcCall(state, nextId++, 'prompts/list', {});
  const promptNames = (promptsRes?.prompts || []).map((p) => p.name);
  for (const name of EXPECTED_PROMPTS) {
    assert(promptNames.includes(name), `prompts/list 缺少模板：${name}`);
  }
  assert(
    promptNames.length === EXPECTED_PROMPTS.length,
    `prompts/list 期望 ${EXPECTED_PROMPTS.length} 个模板，实际 ${promptNames.length} 个：${promptNames.join(', ')}`
  );
  console.log(`[PASS] prompts/list -> ${promptNames.length} 个模板 (${promptNames.join(', ')})`);

  // 5. 旧工具 xuzhiyan_trace_axioms 兼容验证
  const traceRes = await rpcCall(state, nextId++, 'tools/call', {
    name: 'xuzhiyan_trace_axioms',
    arguments: {
      query: '边界与信任',
      maxDepth: 2,
      maxVisited: 20,
    },
  });
  const textContent = traceRes?.content?.find((item) => item?.type === 'text')?.text;
  assert(typeof textContent === 'string' && textContent.trim().length > 0, 'xuzhiyan_trace_axioms 未返回文本内容');
  const parsedTrace = JSON.parse(textContent);
  assert(parsedTrace && typeof parsedTrace === 'object', 'xuzhiyan_trace_axioms 返回值不是有效 JSON 对象');
  console.log(`[PASS] tools/call xuzhiyan_trace_axioms -> visited=${parsedTrace.visitedCount ?? 0}, reachesCore=${Boolean(parsedTrace.reachesCore)}`);

  console.log('SMOKE_MCP_CLIENT_PASS');
}

main().catch((err) => {
  console.error('[FAIL]', err?.message || err);
  process.exitCode = 1;
});
