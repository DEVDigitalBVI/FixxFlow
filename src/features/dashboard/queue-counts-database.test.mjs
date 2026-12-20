import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { migratedPostgres } from '../../../tests/helpers/postgres.mjs';

const org = '20000000-0000-0000-0000-000000000401',
  admin = '10000000-0000-0000-0000-000000000401',
  employee = '10000000-0000-0000-0000-000000000404',
  outsider = '10000000-0000-0000-0000-000000000402';
async function identity(db, id) {
  await db.exec('reset role');
  await db.query('select pg_temp.set_test_session($1,false)', [
    JSON.stringify({ sub: id, role: 'authenticated', aal: 'aal1' }),
  ]);
  await db.exec('set role authenticated');
}
test('dashboard counters use the current staff member and reject employees and other tenants', async () => {
  const db = await migratedPostgres();
  try {
    await db.exec(await readFile('tests/fixtures/domain-events.sql', 'utf8'));
    await db.query(
      "insert into public.chat_conversations(organization_id,requester_id,topic) values ($1,$2,'Test conversation')",
      [org, employee],
    );
    await identity(db, admin);
    const counts = async () =>
      (await db.query('select * from public.dashboard_queue_counts($1)', [org])).rows[0];
    assert.deepEqual(await counts(), { mine: 0, unassigned: 0, overdue: 0, chats: 1 });
    await db.query(
      "insert into public.tickets(organization_id,requester_id,title,description,assigned_technician_id) values ($1,$2,'Unassigned','Help',null),($1,$2,'Assigned','Help',$3)",
      [org, employee, admin],
    );
    assert.deepEqual(await counts(), { mine: 1, unassigned: 1, overdue: 0, chats: 1 });
    await identity(db, '10000000-0000-0000-0000-000000000403');
    assert.deepEqual(await counts(), { mine: 0, unassigned: 1, overdue: 0, chats: 1 });
    for (const id of [employee, outsider]) {
      await identity(db, id);
      await assert.rejects(counts(), { code: '42501' });
    }
  } finally {
    await db.close();
  }
});
