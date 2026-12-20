import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';

import { checkDeployment } from './smoke-checks.mjs';

function argument(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const rawUrl = argument('url') ?? process.env.DEPLOYMENT_URL;
assert.ok(rawUrl, 'Provide --url or DEPLOYMENT_URL');
const base = new URL(rawUrl);
assert.ok(
  base.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(base.hostname),
  'Deployment URL must use HTTPS',
);

const readinessToken = argument('token') ?? process.env.SMOKE_READINESS_TOKEN;
const expectedRelease = process.env.EXPECTED_RELEASE_SHA?.trim().slice(0, 12);
const requireReadiness =
  Boolean(expectedRelease) ||
  process.env.REQUIRE_READINESS === 'true' ||
  process.argv.includes('--require-ready');
if (requireReadiness) assert.ok(readinessToken, 'A readiness token is required');
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
const timeout = Number(process.env.SMOKE_TIMEOUT_MS ?? 10000);
assert.ok(
  Number.isSafeInteger(timeout) && timeout > 0 && timeout <= 60000,
  'Invalid smoke timeout',
);
if (expectedRelease) assert.match(expectedRelease, /^[0-9a-f]{12}$/i, 'Expected a commit SHA');
const evidence = await checkDeployment({ base, readinessToken, expectedRelease, bypass, timeout });
const output = argument('output') ?? process.env.SMOKE_EVIDENCE_PATH;
if (output) await writeFile(output, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
console.log(JSON.stringify(evidence));
if (!evidence.passed) process.exitCode = 1;
