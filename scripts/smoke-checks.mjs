import { isDeepStrictEqual } from 'node:util';

function checkPage(path, response, https) {
  const headers = response.headers;
  if (path === '/' && headers.get('location') !== '/login') return 'redirect';
  if (headers.get('x-content-type-options') !== 'nosniff') return 'content-type-options';
  if (headers.get('x-frame-options') !== 'DENY') return 'frame-options';
  if (headers.get('referrer-policy') !== 'strict-origin-when-cross-origin')
    return 'referrer-policy';
  if (!/camera=\(\)/.test(headers.get('permissions-policy') ?? '')) return 'permissions-policy';
  if (https && !/max-age=/.test(headers.get('strict-transport-security') ?? '')) return 'hsts';
}

async function checkResponse(path, response, base, expectedRelease) {
  if (response.status !== (path === '/' ? 307 : 200)) return 'http';
  if (!path.startsWith('/api/')) return checkPage(path, response, base.protocol === 'https:');
  const payload = await response.json();
  if (path === '/api/health/live')
    return isDeepStrictEqual(payload, { status: 'ok' }) ? undefined : 'liveness';
  if (
    payload?.status !== 'ready' ||
    !isDeepStrictEqual(payload.checks, { configuration: 'ok', database: 'ok' })
  )
    return 'readiness';
  if (expectedRelease && payload.release !== expectedRelease) return 'release-mismatch';
}

/** Keep independent checks running and record only fixed labels and bounded metadata. */
export async function checkDeployment(
  { base, readinessToken, expectedRelease, bypass, timeout },
  request = fetch,
) {
  const evidence = { target: base.origin, checkedAt: new Date().toISOString(), checks: [] };
  const paths = [
    '/api/health/live',
    ...(readinessToken ? ['/api/health/ready'] : []),
    '/',
    '/login',
  ];
  for (const path of paths) {
    const started = performance.now();
    const check = { path, status: null };
    const headers = new Headers();
    if (bypass) headers.set('x-vercel-protection-bypass', bypass);
    if (path === '/api/health/ready') headers.set('authorization', `Bearer ${readinessToken}`);
    const signal = AbortSignal.timeout(timeout);
    try {
      const response = await request(new URL(path, base), { headers, redirect: 'manual', signal });
      check.status = response.status;
      const reference = response.headers.get('x-correlation-id');
      if (reference && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(reference))
        check.correlationId = reference;
      try {
        const failure = await checkResponse(path, response, base, expectedRelease);
        if (failure) check.failure = failure;
        if (!failure && path === '/api/health/ready' && expectedRelease)
          check.release = expectedRelease;
      } finally {
        if (!response.bodyUsed) await response.body?.cancel();
      }
    } catch (error) {
      check.failure =
        signal.aborted || error?.name === 'TimeoutError'
          ? 'timeout'
          : error instanceof SyntaxError
            ? 'invalid-json'
            : 'transport';
    }
    check.durationMs = Math.round(performance.now() - started);
    evidence.checks.push(check);
  }
  evidence.passed = evidence.checks.every((check) => !check.failure);
  return evidence;
}
