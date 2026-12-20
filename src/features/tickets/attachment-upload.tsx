'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';

import { buttonVariants } from '@/components/ui/button';
import { attachmentTypes, validAttachment } from '@/lib/uploads';

import { uploadTicketAttachment } from './ticket-uploads';

export function AttachmentUpload({
  organizationId,
  ticketId,
  userId,
}: {
  organizationId: string;
  ticketId: string;
  userId: string;
}) {
  const router = useRouter();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  async function upload(file: File | undefined) {
    if (!file || inFlight.current) return;
    if (!validAttachment(file)) {
      setMessage('Use a nonempty image, PDF, text, Word, or Excel file up to 10 MB.');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setMessage('');
    try {
      const result = await uploadTicketAttachment({ organizationId, ticketId, userId, file });
      if (result === 'saved') {
        setMessage('Attachment added.');
        router.refresh();
      } else if (result === 'unconfirmed')
        setMessage('We could not confirm the attachment. Refresh the file list before retrying.');
      else setMessage('The attachment could not be saved. Choose the file again to retry.');
    } catch {
      setMessage('Upload failed. Choose the file again to retry.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="attachment-upload">
      <label className={buttonVariants({ variant: 'secondary' })}>
        <input
          type="file"
          accept={attachmentTypes.join(',')}
          disabled={busy}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            void upload(file);
          }}
        />
        {busy ? 'Uploading…' : 'Add attachment'}
      </label>
      {message && <span role="status">{message}</span>}
    </div>
  );
}
