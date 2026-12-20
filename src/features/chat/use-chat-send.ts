import { useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';

import { HISTORY_PAGE_SIZE } from '@/features/conversations/history';

import { saveChatMessage, type ChatRoomTarget, type PendingMessage } from './chat-writes';
import { mergeChatMessages, type RoomMessage } from './message-model';

type SendOptions = {
  room: ChatRoomTarget;
  draft: string;
  kind: RoomMessage['kind'];
  open: boolean;
  isWorker: boolean;
  followLatest: () => void;
  stopTyping: () => void;
  setFeedback: (message: string) => void;
  setLiveMessages: Dispatch<SetStateAction<RoomMessage[]>>;
  setDrafts: Dispatch<SetStateAction<Record<RoomMessage['kind'], string>>>;
  refresh: () => void;
};
export function useChatSend({
  room,
  draft,
  kind,
  open,
  isWorker,
  followLatest,
  stopTyping,
  setFeedback,
  setLiveMessages,
  setDrafts,
  refresh,
}: SendOptions) {
  const [outgoing, setOutgoing] = useState<RoomMessage | null>(null);
  const [sending, setSending] = useState(false);
  const pendingMessage = useRef<PendingMessage | null>(null);
  const sendInFlight = useRef(false);
  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = draft.trim();
    if (!body || sendInFlight.current || !open) return;
    sendInFlight.current = true;
    const audience = isWorker ? kind : 'message';
    if (
      !pendingMessage.current ||
      pendingMessage.current.body !== body ||
      pendingMessage.current.kind !== audience
    ) {
      pendingMessage.current = { id: crypto.randomUUID(), body, kind: audience };
    }
    const pending = pendingMessage.current;
    followLatest();
    setOutgoing({ ...pending, author_id: room.viewerId, created_at: new Date().toISOString() });
    stopTyping();
    setSending(true);
    setFeedback('');
    try {
      const saved = await saveChatMessage(room, pending);
      setLiveMessages((current) => mergeChatMessages(current, [saved]).slice(-HISTORY_PAGE_SIZE));
      setDrafts((current) => ({
        ...current,
        [audience]: current[audience] === draft ? '' : current[audience],
      }));
      pendingMessage.current = null;
      refresh();
    } catch {
      setFeedback('Message not sent. Your draft is still here; try again.');
    } finally {
      setOutgoing(null);
      sendInFlight.current = false;
      setSending(false);
    }
  }

  return { sendMessage, sending, outgoing };
}
