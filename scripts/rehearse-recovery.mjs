// Disposable in-memory PostgreSQL only. No hosted credentials, files or project URLs.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';

import { PGlite } from '@electric-sql/pglite';
import { pgtap } from '@electric-sql/pglite-pgtap';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';

import { migratedPostgres } from '../tests/helpers/postgres.mjs';

const org = '20000000-0000-0000-0000-000000000401';
const owner = '10000000-0000-0000-0000-000000000401';
const outsider = '10000000-0000-0000-0000-000000000402';
async function asUser(db, user) {
  await db.exec('reset role');
  await db.query('select pg_temp.set_test_session($1,false)', [
    JSON.stringify({ sub: user, role: 'authenticated', aal: 'aal2' }),
  ]);
  await db.exec('set role authenticated');
}
async function inspect(db) {
  await asUser(db, owner);
  const tickets = (
    await db.query(
      'select id,title,description from public.tickets where organization_id=$1 order by id',
      [org],
    )
  ).rows;
  const counts = (await db.query('select * from public.dashboard_queue_counts($1)', [org])).rows[0];
  await asUser(db, outsider);
  assert.equal(
    (await db.query('select id from public.tickets where organization_id=$1', [org])).rows.length,
    0,
  );
  await assert.rejects(db.query('select * from public.dashboard_queue_counts($1)', [org]), {
    code: '42501',
  });
  await db.exec('reset role');
  return { tickets, counts };
}

const source = await migratedPostgres();
let snapshot, expected;
try {
  await source.exec(await readFile('tests/fixtures/domain-events.sql', 'utf8'));
  await asUser(source, owner);
  await source.query(
    "insert into public.tickets(organization_id,requester_id,title,description) select $1,$2,'Drill '||i,'Synthetic request' from generate_series(1,25) i",
    [org, '10000000-0000-0000-0000-000000000404'],
  );
  expected = await inspect(source);
  assert.equal(expected.tickets.length, 25);
  assert.equal(expected.counts.unassigned, 25);
  snapshot = await source.dumpDataDir();
  // A later write must be absent from the recovery point.
  await asUser(source, owner);
  await source.query(
    "insert into public.tickets(organization_id,requester_id,title,description) values ($1,$2,'After snapshot','Synthetic request')",
    [org, '10000000-0000-0000-0000-000000000404'],
  );
  assert.equal((await inspect(source)).tickets.length, 26);
} finally {
  await source.close();
}
const started = performance.now();
const restored = new PGlite({ loadDataDir: snapshot, extensions: { pg_trgm, pgtap } });
try {
  await restored.exec(await readFile('tests/fixtures/auth-session.sql', 'utf8'));
  assert.deepEqual(await inspect(restored), expected);
  const restoreAndVerifyMs = Math.round(performance.now() - started);
  console.log(
    JSON.stringify({
      drill: 'local-pglite',
      migrations: (await readdir('supabase/migrations')).filter((name) => name.endsWith('.sql'))
        .length,
      tickets: expected.tickets.length,
      lateWriteExcluded: true,
      tenantIsolation: true,
      restoreAndVerifyMs,
    }),
  );
} finally {
  await restored.close();
}
