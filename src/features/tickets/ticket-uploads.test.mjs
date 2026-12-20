import assert from 'node:assert/strict';
import test from 'node:test';

import { load } from '../../../tests/helpers/load-module.mjs';

test('ticket uploads distinguish confirmed failures from lost responses across a five-file batch', async () => {
  const { uploadInitialAttachments } = load('src/features/tickets/ticket-uploads.ts');
  const files = ['a', 'b', 'c', 'd', 'e'].map((name) => new File([name], name));
  const progress = [];
  let inFlight = 0,
    peak = 0;
  const result = await uploadInitialAttachments(
    files,
    async (file) => {
      peak = Math.max(peak, ++inFlight);
      await new Promise((resolve) => setImmediate(resolve));
      inFlight--;
      if (file.name === 'c') throw Error('offline');
      return { a: 'registration-failed', b: 'saved', d: 'unconfirmed', e: 'upload-failed' }[
        file.name
      ];
    },
    (n) => progress.push(n),
  );
  assert.equal(peak, 2);
  assert.deepEqual(progress, [1, 2, 3, 4, 5]);
  assert.deepEqual(result, { failed: ['a', 'e'], uncertain: ['c', 'd'] });
});

test('ticket registration uses the uploaded object path and preserves the display name', async () => {
  let uploaded, registered;
  const db = {
    storage: {
      from: (bucket) => {
        assert.equal(bucket, 'ticket-attachments');
        return {
          upload(path) {
            uploaded = path;
            return { error: null };
          },
        };
      },
    },
    from: (table) => {
      assert.equal(table, 'ticket_attachments');
      return {
        insert(row) {
          registered = row;
          return { error: null };
        },
      };
    },
  };
  const { uploadTicketAttachment } = load('src/features/tickets/ticket-uploads.ts', {
    '@/lib/supabase/client': { createClient: () => db },
  });
  const file = new File(['hello'], 'test report.txt', { type: 'text/plain' });
  assert.equal(
    await uploadTicketAttachment({
      organizationId: 'org',
      ticketId: 'ticket',
      userId: 'worker',
      file,
    }),
    'saved',
  );
  assert.match(uploaded, /^org\/ticket\/worker\/[a-f0-9-]+-test-report\.txt$/);
  assert.deepEqual(registered, {
    organization_id: 'org',
    ticket_id: 'ticket',
    uploaded_by: 'worker',
    file_name: file.name,
    storage_path: uploaded,
    content_type: file.type,
    size_bytes: file.size,
  });
});
