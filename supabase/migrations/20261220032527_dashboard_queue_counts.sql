-- Read all four dashboard counters in the caller's snapshot under existing RLS.
create function public.dashboard_queue_counts(org uuid)
returns table (mine bigint, unassigned bigint, overdue bigint, chats bigint)
language plpgsql stable security invoker set search_path = '' as $$
begin
  if private.can_work_tickets(org) is not true then
    raise exception 'Ticket staff access required' using errcode = '42501';
  end if;
  return query
    select count(*) filter (where t.assigned_technician_id = (select auth.uid())),
           count(*) filter (where t.assigned_technician_id is null),
           count(*) filter (where t.sla_next_due_at <= now()),
           (select count(*) from public.chat_conversations c
            where c.organization_id = org and c.status = 'open'
              and c.assigned_technician_id is null)
    from public.tickets t
    where t.organization_id = org
      and t.status in ('new', 'open', 'in_progress', 'waiting_on_user', 'on_hold');
end $$;

revoke all on function public.dashboard_queue_counts(uuid) from public, anon, service_role;
grant execute on function public.dashboard_queue_counts(uuid) to authenticated;
