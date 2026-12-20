# Chat and ticket writes

## Where to make changes

| Change | Start here |
| --- | --- |
| Message retry identity, optimistic display and draft clearing | [use-chat-send.ts](../../src/features/chat/use-chat-send.ts) |
| Public attachment eligibility, retry button and progress | [use-chat-upload.ts](../../src/features/chat/use-chat-upload.ts) |
| Message inserts, recovery reads, chat file registration and URL signing | [chat-writes.ts](../../src/features/chat/chat-writes.ts) |
| Ticket file registration and initial batch concurrency | [ticket-uploads.ts](../../src/features/tickets/ticket-uploads.ts) |
| Storage paths, file metadata and registration outcomes | [uploads.ts](../../src/lib/uploads.ts) |
| Active ticket states used by the queue, table and dashboard fallback | [queue-status.ts](../../src/features/tickets/queue-status.ts) |

## Retry rules

A failed chat send retains the draft and pending message ID. An immediate retry with the same text and audience reuses the ID. After an insert error, accept an existing message only when its organization, conversation, ID, author, audience and body match. Clear only the submitted draft if its text is unchanged. A newer realtime edit takes precedence over an older send response.

Chat attachments are visible to the employee. Keep file uploads disabled for internal notes. A signed URL can be renewed after the file is saved.

When registration is uncertain, keep the stored object and ask the user to check the list before retrying. A confirmed rejection allows best-effort cleanup. Initial ticket uploads process two files at a time and report problems in selection order. A failed upload does not undo ticket creation.

## Verification

Run the focused tests from the repository root with Node 26.

```sh
node --test src/lib/uploads.test.mjs src/features/chat/chat-writes.test.mjs src/features/chat/chat-room.test.mjs src/features/tickets/ticket-uploads.test.mjs src/features/tickets/new-ticket-form.test.mjs
```

When changing active states, also check the database function `public.dashboard_queue_counts` against the queue filters. Use a new migration for any SQL change.
