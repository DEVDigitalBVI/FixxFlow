// Disposable PostgreSQL benchmark. No project credentials or network requests.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
try {
  const org = '20000000-0000-0000-0000-000000000401';
  const migration = await readFile(
    new URL(
      '../supabase/migrations/20261220032645_ticket_queue_updated_index.sql',
      import.meta.url,
    ),
    'utf8',
  );
  await db.exec(`
    create table public.tickets (id uuid primary key, organization_id uuid, updated_at timestamptz);
    insert into public.tickets
    select gen_random_uuid(), '${org}', timestamp '2026-01-01' - (n / 13) * interval '1 microsecond'
    from generate_series(1,100000) n;
    ${migration}
    analyze public.tickets;
  `);
  const query = `select id, updated_at::text as stamp from public.tickets where organization_id = '${org}'`;
  const order = 'order by updated_at desc, id limit 51';
  for (const offset of [50, 50000, 95000]) {
    const {
      rows: [anchor],
    } = await db.query(`${query} ${order} offset ${offset - 1}`);
    const numbered = `${query} ${order} offset ${offset}`;
    const cursor = `${query} and updated_at <= $1 and (updated_at < $1 or (updated_at = $1 and id > $2)) ${order}`;
    const args = [anchor.stamp, anchor.id];
    assert.deepEqual((await db.query(cursor, args)).rows, (await db.query(numbered)).rows);
    const times = [[], []];
    for (let i = 0; i < 14; i++) {
      const index = i % 2;
      const before = performance.now();
      if (index) await db.query(cursor, args);
      else await db.query(numbered);
      times[index].push(performance.now() - before);
    }
    const [offsetMs, cursorMs] = times.map((values) => values.sort((a, b) => a - b)[3].toFixed(2));
    console.log({ offset, offsetMs, cursorMs });
  }
} finally {
  await db.close();
}
