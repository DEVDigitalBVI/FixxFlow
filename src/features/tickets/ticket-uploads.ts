import { createClient } from '@/lib/supabase/client';
import { attachmentMetadata, uploadAndRegister, type UploadResult } from '@/lib/uploads';

type TicketTarget = { organizationId: string; ticketId: string; userId: string };

export async function uploadTicketAttachment({
  organizationId,
  ticketId,
  userId,
  file,
}: TicketTarget & { file: File }): Promise<UploadResult> {
  const db = createClient();
  const metadata = attachmentMetadata(organizationId, ticketId, userId, file);
  const bucket = db.storage.from('ticket-attachments');
  return uploadAndRegister({
    upload: () =>
      bucket.upload(metadata.storage_path, file, { contentType: file.type, upsert: false }),
    register: () => db.from('ticket_attachments').insert({ ...metadata, ticket_id: ticketId }),
    remove: () => bucket.remove([metadata.storage_path]),
  });
}

/** Share one iterator between two workers. Report failures in selection order. */
export async function uploadInitialAttachments(
  files: readonly File[],
  upload: (file: File) => Promise<UploadResult>,
  onProgress: (completed: number) => void,
) {
  const results: UploadResult[] = [];
  const pending = files.entries();
  let completed = 0;
  async function worker() {
    for (const [index, file] of pending) {
      try {
        results[index] = await upload(file);
      } catch {
        results[index] = 'unconfirmed';
      }
      onProgress(++completed);
    }
  }
  await Promise.all([worker(), worker()]);
  const failed: string[] = [];
  const uncertain: string[] = [];
  results.forEach((result, index) => {
    if (result === 'unconfirmed') uncertain.push(files[index].name);
    else if (result !== 'saved') failed.push(files[index].name);
  });
  return { failed, uncertain };
}
