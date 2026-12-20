import type { createClient } from '@/lib/supabase/client';
import { attachmentMetadata, uploadAndRegister } from '@/lib/uploads';

import type { RoomAttachment, RoomMessage } from './message-model';

export type ChatRoomTarget = {
  supabase: ReturnType<typeof createClient>;
  organizationId: string;
  conversationId: string;
  viewerId: string;
};

export type PendingMessage = Pick<RoomMessage, 'id' | 'kind' | 'body'>;
const messageColumns = 'id, author_id, kind, body, created_at';

/** An insert may have committed even if the client never received its response. */
export async function saveChatMessage(
  { supabase, organizationId, conversationId, viewerId }: ChatRoomTarget,
  pending: PendingMessage,
): Promise<RoomMessage> {
  const { data, error } = await supabase
    .from('chat_messages')
    .insert({
      id: pending.id,
      kind: pending.kind,
      body: pending.body,
      organization_id: organizationId,
      conversation_id: conversationId,
      author_id: viewerId,
    })
    .select(messageColumns)
    .single();
  if (!error && data) return data;

  const { data: existing, error: lookupError } = await supabase
    .from('chat_messages')
    .select(messageColumns)
    .eq('id', pending.id)
    .eq('organization_id', organizationId)
    .eq('conversation_id', conversationId)
    .maybeSingle();
  if (
    lookupError ||
    !existing ||
    existing.id !== pending.id ||
    existing.author_id !== viewerId ||
    existing.kind !== pending.kind ||
    existing.body !== pending.body
  )
    throw error ?? lookupError ?? new Error('Chat message was not confirmed');
  return existing;
}

export async function saveChatAttachment(
  { supabase, organizationId, conversationId, viewerId }: ChatRoomTarget,
  file: File,
) {
  const metadata = attachmentMetadata(organizationId, conversationId, viewerId, file);
  const path = metadata.storage_path;
  const bucket = supabase.storage.from('chat-attachments');
  let attachment: RoomAttachment | undefined;
  const result = await uploadAndRegister({
    upload: () => bucket.upload(path, file, { contentType: file.type, upsert: false }),
    register: async () => {
      const response = await supabase
        .from('chat_attachments')
        .insert({ ...metadata, conversation_id: conversationId })
        .select('id, file_name, size_bytes, created_at, storage_path, content_type, uploaded_by')
        .single();
      if (response.data) attachment = response.data;
      return response;
    },
    remove: () => bucket.remove([path]),
  });
  if (result === 'saved' && attachment) {
    try {
      const { data } = await bucket.createSignedUrl(path, 3600);
      attachment = { ...attachment, url: data?.signedUrl };
    } catch {
      // A saved file can renew its URL from the media control.
    }
  }
  return { result, attachment };
}
