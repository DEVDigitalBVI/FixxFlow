import assert from 'node:assert/strict';
import test from 'node:test';

import { load } from '../../../tests/helpers/load-module.mjs';

const { saveChatMessage, saveChatAttachment } = load('src/features/chat/chat-writes.ts');
const room = { organizationId: 'org', conversationId: 'room', viewerId: 'worker' };
const pending = { id: 'pending', kind: 'internal_note', body: 'Call back' };
const saved = { ...pending, author_id: room.viewerId, created_at: '2026-12-01T12:00:00Z' };

function interruptedInsert(existing, error = Error('lost response')) {
  const filters = [];
  const query = {
    insert(row) {
      assert.deepEqual(row, {
        ...pending,
        organization_id: 'org',
        conversation_id: 'room',
        author_id: 'worker',
      });
      return this;
    },
    select() {
      return this;
    },
    single: async () => ({ data: null, error }),
    eq(key, value) {
      filters.push([key, value]);
      return this;
    },
    maybeSingle: async () => ({ data: existing, error: null }),
  };
  return {
    target: {
      ...room,
      supabase: {
        from(table) {
          assert.equal(table, 'chat_messages');
          return query;
        },
      },
    },
    filters,
  };
}

test('chat recovery confirms the same message in the same organization and conversation', async () => {
  const { target, filters } = interruptedInsert(saved);
  assert.deepEqual(await saveChatMessage(target, pending), saved);
  assert.deepEqual(filters, [
    ['id', 'pending'],
    ['organization_id', 'org'],
    ['conversation_id', 'room'],
  ]);
});

test('chat recovery rejects missing rows and mismatched authors, audiences, IDs or bodies', async () => {
  for (const change of [
    { author_id: 'other' },
    { kind: 'message' },
    { id: 'other' },
    { body: 'changed' },
  ]) {
    await assert.rejects(
      saveChatMessage(interruptedInsert({ ...saved, ...change }).target, pending),
      /lost response/,
    );
  }
  await assert.rejects(
    saveChatMessage(interruptedInsert(null, null).target, pending),
    /not confirmed/,
  );
});

test('chat attachment remains saved if URL signing fails', async () => {
  const file = new File(['hello'], 'test report.txt', { type: 'text/plain' });
  let uploaded;
  const bucket = {
    upload(path) {
      uploaded = path;
      return { error: null };
    },
    createSignedUrl() {
      throw Error('signing unavailable');
    },
  };
  const supabase = {
    storage: { from: () => bucket },
    from: () => ({
      insert: (row) => ({
        select: () => ({ single: async () => ({ data: { ...row, id: 'file' }, error: null }) }),
      }),
    }),
  };
  const { result, attachment } = await saveChatAttachment({ ...room, supabase }, file);
  assert.equal(result, 'saved');
  assert.equal(attachment.storage_path, uploaded);
  assert.match(uploaded, /^org\/room\/worker\/[a-f0-9-]+-test-report\.txt$/);
  assert.equal(attachment.file_name, file.name);
  assert.equal(attachment.url, undefined);
});
