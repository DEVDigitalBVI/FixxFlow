-- Match the default queue ordering, including the UUID tie-breaker.
create index tickets_org_updated_page_idx on public.tickets (organization_id, updated_at desc, id);
