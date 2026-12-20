import 'server-only';

import { profileLabels } from '@/features/lookups/labels';
import type { Viewer } from '@/lib/auth/viewer';
import { isUuid } from '@/lib/ids';
import { pageNumber } from '@/lib/pagination';
import { reportServerError } from '@/lib/server-errors';
import { createClient } from '@/lib/supabase/server';
import type { TicketPriority, TicketStatus } from '@/types/database';

import { ticketPriorities, ticketStatuses } from './presentation';
import { queueCursor } from './queue-cursor';
import { normalizeQueueFilters } from './queue-filters';
import { activeTicketStatuses } from './queue-status';
import { normalizeTag } from './tags';

export type TicketQueueFilters = {
  ticket?: string;
  page?: string;
  after?: string;
  kind?: string;
  type?: string;
  view?: string;
  team?: string;
  status?: string;
  priority?: string;
  q?: string;
  sort?: string;
  overdue?: string;
  sla?: string;
  hold?: string;
  tag?: string;
  success?: string;
  error?: string;
};

export async function loadTicketQueue(viewer: Viewer, filters: TicketQueueFilters) {
  const supabase = await createClient();
  const { view, sort, search } = normalizeQueueFilters(filters);
  const page = pageNumber(filters.page, 10000);
  const source = search
    ? supabase.rpc('search_tickets', {
        target_organization_id: viewer.organizationId,
        search_text: search,
      })
    : supabase.from('tickets');
  const tag = viewer.role === 'end_user' ? null : normalizeTag(filters.tag);
  const columns =
    'id, ticket_number, request_kind, ticket_type, title, requester_id, assigned_technician_id, team_id, priority, status, due_at, created_at, updated_at, first_response_at, first_response_kind, resolved_at, closed_at, response_sla_due_at, resolution_sla_due_at, sla_next_due_at, sla_timezone, sla_schedule, resolution_sla_paused_at, resolution_sla_remaining_seconds, hold_reason, hold_review_at, tags:ticket_tags(tag)';
  // The empty embed filters by one tag without duplicating all visible tag values.
  let query = (
    tag ? source.select(`${columns}, tag_match:ticket_tags()`) : source.select(columns)
  ).eq('organization_id', viewer.organizationId);
  if (viewer.role === 'end_user' && filters.kind !== 'inventory')
    query = query.eq('requester_id', viewer.id);
  if (filters.kind === 'inventory') query = query.eq('request_kind', 'inventory');
  if (viewer.role !== 'end_user') {
    if (filters.type === 'incident' || filters.type === 'support')
      query = query.eq('ticket_type', filters.type);
    if (view === 'mine')
      query = query.eq('assigned_technician_id', viewer.id).in('status', activeTicketStatuses);
    if (view === 'unassigned')
      query = query.is('assigned_technician_id', null).in('status', activeTicketStatuses);
    if (view === 'team')
      query = query.not('team_id', 'is', null).in('status', activeTicketStatuses);
    if (filters.team && isUuid(filters.team)) query = query.eq('team_id', filters.team);
    if (filters.hold === 'review')
      query = query
        .eq('status', 'on_hold')
        .or(`hold_review_at.lte.${new Date().toISOString()},hold_review_at.is.null`);
    if (filters.sla === 'breached') query = query.lte('sla_next_due_at', new Date().toISOString());
    if (filters.overdue === '1')
      query = query.lt('due_at', new Date().toISOString()).in('status', activeTicketStatuses);
  }
  if (filters.status && filters.status in ticketStatuses)
    query = query.eq('status', filters.status as TicketStatus);
  if (filters.priority && filters.priority in ticketPriorities)
    query = query.eq('priority', filters.priority as TicketPriority);
  const savedViews = Promise.resolve(
    viewer.role === 'end_user'
      ? { data: [] as { id: string; name: string; query: string }[], error: null }
      : supabase
          .from('saved_queue_views')
          .select('id, name, query')
          .eq('organization_id', viewer.organizationId)
          .eq('user_id', viewer.id)
          .order('name'),
  );
  // Started now so it runs alongside the queue query instead of after it.
  const suggestions = Promise.resolve(
    viewer.role === 'end_user'
      ? { data: [], error: null }
      : supabase.rpc('ticket_tag_suggestions', { org: viewer.organizationId }),
  );
  if (tag) query = query.eq('tag_match.tag', tag).not('tag_match', 'is', null);
  if (sort === 'oldest') query = query.order('updated_at', { ascending: true });
  else if (sort === 'newest') query = query.order('created_at', { ascending: false });
  else if (sort === 'sla')
    query = query.order('sla_next_due_at', { ascending: true, nullsFirst: false });
  else if (sort === 'due') query = query.order('due_at', { ascending: true, nullsFirst: false });
  else if (sort === 'priority')
    query = query.order('priority', { ascending: false }).order('updated_at', { ascending: false });
  else query = query.order('updated_at', { ascending: false });
  const seek = sort === 'updated' && !search && filters.hold !== 'review';
  const cursor = seek && page > 1 ? queueCursor(filters.after) : null;
  if (cursor) {
    const { time, id } = cursor;
    query = query
      .lte('updated_at', time)
      .or(`updated_at.lt.${time},and(updated_at.eq.${time},id.gt.${id})`);
  }
  const offset = cursor ? 0 : (page - 1) * 50;
  const { data: rows, error } = await query.order('id').range(offset, offset + 50);
  const last = rows?.[49];
  const visible = error ? [] : (rows ?? []).slice(0, 50);
  const teamIds = [...new Set(visible.flatMap((row) => (row.team_id ? [row.team_id] : [])))];
  const [profiles, teamResult] =
    viewer.role === 'end_user'
      ? [[], { data: [], error: null }]
      : await Promise.all([
          profileLabels(
            supabase,
            viewer.organizationId,
            visible.flatMap((row) => [row.requester_id, row.assigned_technician_id]),
          ),
          teamIds.length
            ? supabase
                .from('teams')
                .select('id, name')
                .eq('organization_id', viewer.organizationId)
                .in('id', teamIds)
            : { data: [], error: null },
        ]);
  if (teamResult.error) {
    reportServerError('ticket.references', teamResult.error);
  }
  const teams = teamResult.data ?? [];
  const tags = await suggestions;
  if (tags.error) reportServerError('ticket.references', tags.error);
  const tagOptions = (tags.data ?? []).map((row) => row.tag);
  const views = await savedViews;
  return {
    view,
    sort,
    search,
    page,
    rows,
    after: cursor ? filters.after : undefined,
    nextAfter:
      seek && last && rows && rows.length > 50 ? `${last.updated_at}|${last.id}` : undefined,
    error,
    profiles,
    teams,
    tag,
    teamNamesError: Boolean(teamResult.error),
    tagOptions,
    savedViews: views.data ?? [],
    savedViewsError: Boolean(views.error),
  };
}
