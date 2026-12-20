import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('an expected release requires readiness credentials before any HTTP request', () => {
  const script = fileURLToPath(new URL('../../scripts/smoke-deployment.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script], {
    env: { EXPECTED_RELEASE_SHA: 'abcdef123456', DEPLOYMENT_URL: 'http://localhost:1' },
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /A readiness token is required/);
});
