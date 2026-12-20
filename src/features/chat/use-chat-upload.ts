import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';

import { HISTORY_PAGE_SIZE } from '@/features/conversations/history';

import { saveChatAttachment, type ChatRoomTarget } from './chat-writes';
import { validChatAttachment } from './media';
import type { RoomAttachment } from './message-model';

type UploadOptions = {
  room: ChatRoomTarget;
  open: boolean;
  noteMode: boolean;
  followLatest: () => void;
  setFeedback: (message: string) => void;
};
export function useChatUpload({ room, open, noteMode, followLatest, setFeedback }: UploadOptions) {
  const [liveAttachments, setLiveAttachments] = useState<RoomAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadName, setUploadName] = useState('');
  const [failedUpload, setFailedUpload] = useState<File | null>(null);
  const router = useRouter();
  const uploadInFlight = useRef(false);
  async function upload(file: File | undefined) {
    if (!file || !open || noteMode || uploadInFlight.current) return;
    if (!validChatAttachment(file)) {
      setFeedback(
        'Choose a nonempty photo, MP4, WebM, MOV, audio, PDF, text, Word, or Excel file up to 10 MB.',
      );
      return;
    }
    uploadInFlight.current = true;
    followLatest();
    setUploading(true);
    setUploadName(file.name);
    setFailedUpload(null);
    setFeedback(`Uploading ${file.name}…`);
    try {
      const { result, attachment } = await saveChatAttachment(room, file);
      if (result === 'saved') {
        if (attachment) {
          setLiveAttachments((current) =>
            [...current.filter((item) => item.id !== attachment.id), attachment].slice(
              -HISTORY_PAGE_SIZE,
            ),
          );
        }
        setFeedback('Attachment added.');
        router.refresh();
      } else if (result === 'unconfirmed')
        setFeedback('We could not confirm the attachment. Refresh the file list before retrying.');
      else {
        setFailedUpload(file);
        setFeedback('The attachment could not be saved. Retry the upload or choose another file.');
      }
    } catch {
      setFeedback('The upload could not be confirmed. Refresh the file list before trying again.');
    } finally {
      uploadInFlight.current = false;
      setUploading(false);
    }
  }

  return { upload, uploading, uploadName, failedUpload, liveAttachments };
}
