import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { checkDeployment } from '../../scripts/smoke-checks.mjs';

test('an expected release requires readiness credentials before any HTTP request', () => {
  const script = fileURLToPath(new URL('../../scripts/smoke-deployment.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script], {
    env: { EXPECTED_RELEASE_SHA: 'abcdef123456', DEPLOYMENT_URL: 'http://localhost:1' },
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /A readiness token is required/);
});

const config = {
  base: new URL('https://example.test/?secret=private'),
  readinessToken: 'sensitive-value',
  expectedRelease: 'abcdef123456',
  timeout: 5000,
};
function healthy(path) {
  if (path === '/api/health/live') return Response.json({ status: 'ok' });
  if (path === '/api/health/ready')
    return Response.json({
      status: 'ready',
      checks: { configuration: 'ok', database: 'ok' },
      release: config.expectedRelease,
    });
  return new Response(null, {
    status: path === '/' ? 307 : 200,
    headers: {
      location: '/login',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'permissions-policy': 'camera=()',
      'strict-transport-security': 'max-age=31536000',
    },
  });
}

test('failed probes retain correlation and independent checks without leaking response data', async () => {
  const id = '6b402b56-768e-43a6-85e6-060b6916c423';
  const evidence = await checkDeployment(config, async ({ pathname }) => {
    if (pathname === '/api/health/live') throw new Error('private provider details');
    if (pathname === '/api/health/ready')
      return new Response('private ticket', { status: 503, headers: { 'x-correlation-id': id } });
    if (pathname === '/')
      return new Response(null, { status: 307, headers: { location: '/private' } });
    return healthy(pathname);
  });
  assert.equal(evidence.passed, false);
  assert.deepEqual(
    evidence.checks.map((c) => c.failure),
    ['transport', 'http', 'redirect', undefined],
  );
  assert.equal(evidence.checks[1].correlationId, id);
  assert.doesNotMatch(JSON.stringify(evidence), /private|secret|sensitive-value/);
});

test('smoke distinguishes timeouts, malformed health responses and stale releases', async () => {
  for (const [expected, respond] of [
    [
      'timeout',
      () => {
        throw new DOMException('late', 'TimeoutError');
      },
    ],
    ['invalid-json', () => new Response('not-json')],
    [
      'release-mismatch',
      () =>
        Response.json({
          status: 'ready',
          checks: { configuration: 'ok', database: 'ok' },
          release: 'old',
        }),
    ],
  ]) {
    const evidence = await checkDeployment(config, async ({ pathname }) =>
      pathname.endsWith('/ready') ? respond() : healthy(pathname),
    );
    assert.equal(evidence.passed, false);
    assert.equal(evidence.checks[1].failure, expected);
    assert.equal(evidence.checks.length, 4);
  }
});

test('healthy smoke confirms release and limits bearer credentials to readiness', async () => {
  const calls = [];
  const report = await checkDeployment(config, async ({ pathname }, options) => {
    calls.push([pathname, options.headers.get('authorization'), options.redirect]);
    return healthy(pathname);
  });
  assert.equal(report.passed, true);
  assert.equal(report.checks[1].release, config.expectedRelease);
  assert.deepEqual(calls, [
    ['/api/health/live', null, 'manual'],
    ['/api/health/ready', 'Bearer sensitive-value', 'manual'],
    ['/', null, 'manual'],
    ['/login', null, 'manual'],
  ]);
});
