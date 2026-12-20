import assert from 'node:assert/strict';
import test from 'node:test';

import { load } from '../../../tests/helpers/load-module.mjs';

function queue(failure = null, failedTable = 'profiles') {
  const calls = [],
    logged = [];
  const rows = Array.from({ length: 51 }, (_, n) => ({
    id: `ticket-${n}`,
    requester_id: `person-${n}`,
    assigned_technician_id: 'worker',
    team_id: `team-${n % 2}`,
  }));
  const db = {
    rpc(name, args) {
      calls.push([name, args]);
      return { data: [{ tag: 'vpn' }], error: null };
    },
    from(table) {
      calls.push([table]);
      const query = new Proxy(
        {},
        {
          get: (_, key) =>
            key === 'then'
              ? (resolve) =>
                  Promise.resolve({
                    data: table === 'tickets' ? rows : [],
                    error: table === failedTable ? failure : null,
                  }).then(resolve)
              : (...args) => {
                  calls.push([table, key, ...args]);
                  return query;
                },
        },
      );
      return query;
    },
  };
  const mocks = {
    '@/lib/supabase/server': { createClient: async () => db },
    '@/lib/server-errors': { reportServerError: (...args) => logged.push(args) },
  };
  return { ...load('src/features/tickets/data.ts', mocks), calls, logged };
}

test('queue display names and teams are scoped to the visible page, excluding lookahead rows', async () => {
  const q = queue();
  await q.loadTicketQueue({ role: 'technician', organizationId: 'verified-org' }, {});
  const names = q.calls.find((c) => c[0] === 'profiles' && c[1] === 'in')[3];
  assert.equal(names.length, 51);
  assert.ok(names.includes('worker'));
  assert.ok(names.includes('person-49'));
  assert.ok(!names.includes('person-50'));
  assert.deepEqual(q.calls.find((c) => c[0] === 'teams' && c[1] === 'in')[3], ['team-0', 'team-1']);
  assert.ok(
    q.calls.some(
      (c) =>
        c[0] === 'profiles' &&
        c[1] === 'eq' &&
        c[2] === 'organization_id' &&
        c[3] === 'verified-org',
    ),
  );
  assert.ok(!q.calls.some((c) => c[0] === 'organization_memberships'));
});

test('profile lookup outages cannot silently turn known queue names into missing names', async () => {
  const q = queue({ code: '08006' });
  await assert.rejects(
    q.loadTicketQueue({ role: 'technician', organizationId: 'verified-org' }, {}),
    /Names could not load/,
  );
  assert.equal(q.logged[0][0], 'ticket.references');
});

test('inventory queue keeps staff filters and employee support ownership distinct', async () => {
  const staff = queue();
  await staff.loadTicketQueue(
    { role: 'technician', id: 'worker', organizationId: 'verified-org' },
    { kind: 'inventory', view: 'mine', overdue: '1' },
  );
  assert.ok(
    staff.calls.some((c) => c[1] === 'eq' && c[2] === 'request_kind' && c[3] === 'inventory'),
  );
  assert.ok(
    staff.calls.some(
      (c) => c[1] === 'eq' && c[2] === 'assigned_technician_id' && c[3] === 'worker',
    ),
  );
  assert.ok(staff.calls.some((c) => c[1] === 'lt' && c[2] === 'due_at'));
  const support = queue();
  await support.loadTicketQueue(
    { role: 'end_user', id: 'employee', organizationId: 'verified-org' },
    { view: 'mine' },
  );
  assert.ok(
    support.calls.some((c) => c[1] === 'eq' && c[2] === 'requester_id' && c[3] === 'employee'),
  );
  assert.ok(!support.calls.some((c) => c[1] === 'eq' && c[2] === 'assigned_technician_id'));
  const inventory = queue();
  await inventory.loadTicketQueue(
    { role: 'end_user', id: 'employee', organizationId: 'verified-org' },
    { kind: 'inventory' },
  );
  assert.ok(
    inventory.calls.some((c) => c[1] === 'eq' && c[2] === 'request_kind' && c[3] === 'inventory'),
  );
  assert.ok(!inventory.calls.some((c) => c[1] === 'eq' && c[2] === 'requester_id'));
});

test('team lookup errors preserve queue rows and expose a retry state', async () => {
  const q = queue({ code: '08006' }, 'teams');
  const viewer = { role: 'technician', organizationId: 'verified-org' };
  const result = await q.loadTicketQueue(viewer, {});
  assert.equal(result.rows.length, 51);
  assert.equal(result.teamNamesError, true);
  assert.deepEqual(result.teams, []);
  assert.equal(q.logged[0][0], 'ticket.references');
});

test('queue loads ranked staff suggestions and only embeds a tag filter when needed', async () => {
  for (const role of ['technician', 'end_user']) {
    for (const tag of [undefined, 'vpn']) {
      const q = queue();
      const data = await q.loadTicketQueue({ role, organizationId: 'org' }, { tag });
      const staff = role === 'technician';
      assert.deepEqual(data.tagOptions, staff ? ['vpn'] : []);
      assert.equal(
        q.calls.some((c) => c[0] === 'ticket_tag_suggestions' && c[1].org === 'org'),
        staff,
      );
      const columns = q.calls.find((c) => c[0] === 'tickets' && c[1] === 'select')[2];
      assert.equal(columns.includes('tag_match:ticket_tags()'), staff && !!tag);
      assert.equal(
        q.calls.some((c) => c[2] === 'tag_match.tag'),
        staff && !!tag,
      );
    }
  }
});

test('updated queue seeks by precise timestamp and UUID and falls back for invalid or unrelated cursors', async () => {
  const viewer = { role: 'technician', organizationId: 'org' };
  const time = '2026-12-01T00:00:00.123456+00:00';
  const id = '30000000-0000-0000-0000-000000000401';
  const after = `${time}|${id}`;
  const q = queue();
  const result = await q.loadTicketQueue(viewer, { page: '10', after });
  assert.equal(result.after, after);
  assert.ok(
    q.calls.some(
      (c) =>
        c[1] === 'or' && c[2] === `updated_at.lt.${time},and(updated_at.eq.${time},id.gt.${id})`,
    ),
  );
  assert.deepEqual(q.calls.find((c) => c[1] === 'range').slice(2), [0, 50]);
  for (const filters of [
    { after: after + ',extra' },
    { after, sort: 'sla' },
    { after: after.replace('12-01', '02-30') },
    { after, hold: 'review' },
  ]) {
    const fallback = queue();
    const data = await fallback.loadTicketQueue(viewer, { page: '10', ...filters });
    assert.equal(data.after, undefined);
    assert.deepEqual(fallback.calls.find((c) => c[1] === 'range').slice(2), [450, 500]);
  }
});
