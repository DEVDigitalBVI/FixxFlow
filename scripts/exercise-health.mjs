// Direct calls to the real handlers. The Supabase adapter never opens a socket.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

import { createClient } from '@supabase/supabase-js';

import { load } from '../tests/helpers/load-module.mjs';

const secret = randomUUID();
process.env.HEALTH_CHECK_SECRET = secret;
let offline = false;
let active = 0,
  peak = 0,
  calls = 0;
const requests = [];
const failures = new Set();
const db = createClient('https://database.invalid', 'fixture-key', {
  auth: { persistSession: false, autoRefreshToken: false },
  global: {
    fetch: async (url, init) => {
      calls++;
      requests.push([
        init.method,
        new URL(url).searchParams.get('limit'),
        new Headers(init.headers).get('prefer'),
      ]);
      active++;
      peak = Math.max(peak, active);
      try {
        await delay(5, undefined, { signal: init.signal });
        return new Response(null, { status: offline ? 503 : 200 });
      } finally {
        active--;
      }
    },
  },
});
const live = load('src/app/api/health/live/route.ts').GET;
const ready = load('src/app/api/health/ready/route.ts', {
  '@/lib/supabase/admin': { createAdminClient: () => db },
  '@/lib/server-errors': {
    reportServerError: () => {
      const ref = randomUUID();
      failures.add(ref);
      return ref;
    },
  },
}).GET;
const probe = () =>
  ready(
    new Request('https://local.invalid/api/health/ready', {
      headers: { authorization: 'Bearer ' + secret },
    }),
  );
const phases = [];
async function exercise(phase, total, concurrency, unavailable) {
  offline = unavailable;
  peak = 0;
  const times = [];
  let next = 0;
  const before = calls;
  const worker = async () => {
    while (next++ < total) {
      const started = performance.now();
      const response = await probe();
      times.push(performance.now() - started);
      assert.equal(response.status, unavailable ? 503 : 200);
      assert.equal(live().status, 200);
      const data = await response.json();
      if (unavailable) {
        assert.equal(data.status, 'unavailable');
        assert.ok(failures.delete(data.reference));
        assert.equal(response.headers.get('x-correlation-id'), data.reference);
      } else assert.equal(data.status, 'ready');
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  assert.equal(times.length, total);
  assert.equal(calls - before, total);
  assert.ok(peak <= concurrency);
  assert.equal(active, 0);
  assert.equal(failures.size, 0);
  times.sort((a, b) => a - b);
  const percentile = (p) => Number(times[Math.ceil(total * p) - 1].toFixed(2));
  phases.push({
    phase,
    total,
    peak,
    dbRequests: calls - before,
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    p99Ms: percentile(0.99),
  });
}
await exercise('baseline', 100, 5, false);
await exercise('burst', 500, 25, false);
await exercise('outage', 25, 5, true);
await exercise('recovered', 100, 10, false);
for (const [method, limit, prefer] of requests) {
  assert.equal(method, 'HEAD');
  assert.equal(limit, '1');
  assert.doesNotMatch(prefer ?? '', /count=/);
}
console.log(JSON.stringify({ mode: 'in-process', simulatedDelayMs: 5, phases }, null, 2));
