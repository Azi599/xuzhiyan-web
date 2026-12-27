#!/usr/bin/env node
// 许知言开源情感认知引擎 — 零依赖 CI 评测门禁脚本
// 调用 `node server/eval_suite.mjs --json`，强断言：
//   passedCases === totalCases && averageScore === 100
// 全部通过返回退出码 0，任一失败返回非 0。

import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const EVAL_SUITE_PATH = path.join(REPO_ROOT, 'server', 'eval_suite.mjs');

function runEvalJson() {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [EVAL_SUITE_PATH, '--json'],
      {
        cwd: REPO_ROOT,
        maxBuffer: 10 * 1024 * 1024,
        env: { ...process.env },
      },
      (err, stdout, stderr) => {
        const trimmed = String(stdout || '').trim();
        if (!trimmed) {
          return reject(
            new Error(
              `eval_suite.mjs 未输出 JSON（exit=${err?.code ?? 0}）：${String(stderr || err?.message || '').trim()}`
            )
          );
        }
        try {
          const parsed = JSON.parse(trimmed);
          resolve({ parsed, err });
        } catch (parseErr) {
          reject(
            new Error(
              `无法解析 eval_suite.mjs JSON 输出：${parseErr.message}\n${trimmed.slice(0, 400)}`
            )
          );
        }
      }
    );
  });
}

async function main() {
  const { parsed, err } = await runEvalJson();
  const totalCases = Number(parsed?.totalCases);
  const passedCases = Number(parsed?.passedCases);
  const averageScore = Number(parsed?.averageScore);

  if (
    !Number.isFinite(totalCases) ||
    totalCases !== 24 ||
    !Number.isFinite(passedCases) ||
    !Number.isFinite(averageScore)
  ) {
    throw new Error(`评测结果缺少有效统计字段：${JSON.stringify({ totalCases, passedCases, averageScore })}`);
  }

  console.log(
    `[eval_ci_check] cases=${passedCases}/${totalCases} avg=${averageScore} exit=${err?.code ?? 0}`
  );

  if (parsed?.dimensions && typeof parsed.dimensions === 'object') {
    for (const dim of Object.values(parsed.dimensions)) {
      console.log(`  - ${dim.label}: ${dim.passed}/${dim.total} (${dim.score})`);
    }
  }

  const failedCases = Array.isArray(parsed?.results)
    ? parsed.results.filter((r) => !r.passed)
    : [];
  for (const r of failedCases) {
    console.error(`  [FAIL] ${r.id} ${r.title}: ${(r.notes || []).join('；')}`);
  }

  if (err || parsed?.ok !== true || parsed?.results?.length !== totalCases || failedCases.length > 0 || Object.keys(parsed.dimensions || {}).length !== 7 || Object.values(parsed.dimensions || {}).some(d => !d.total || d.total !== d.passed) || passedCases !== totalCases || averageScore !== 100) {
    console.error(
      `[eval_ci_check] FAIL: 要求 passedCases === totalCases 且 averageScore === 100（实际 ${passedCases}/${totalCases}, avg=${averageScore}）`
    );
    process.exitCode = 1;
    return;
  }

  console.log('EVAL_CI_CHECK_PASS');
}

main().catch((error) => {
  console.error('[eval_ci_check] ERROR:', error?.message || error);
  process.exitCode = 1;
});
