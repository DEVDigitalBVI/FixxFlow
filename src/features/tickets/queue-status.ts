import type { TicketStatus } from '@/types/database';

export const activeTicketStatuses: readonly TicketStatus[] = [
  'new',
  'open',
  'in_progress',
  'waiting_on_user',
  'on_hold',
];
