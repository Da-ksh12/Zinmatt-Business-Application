-- ---------------------------------------------------------------------------
-- Bug found in final UAT (real browser, associate with several leads queued):
-- public.get_current_call_session() returned HTTP 500 ("more than one row
-- returned by a subquery used as an expression") as soon as the session had 3
-- or more pending queue items and none in progress -- i.e. the normal state
-- right after "Add to Dialer" on a few leads, so the whole Calls page failed.
--
-- The 'next_up' value is a scalar subquery, but its LIMIT was
-- `case when exists (in_progress) then 1 else 2 end` -- with nothing in
-- progress that is LIMIT 2 OFFSET 1, which yields two rows whenever there are
-- 3+ pending items. The intent is one row either way: the FIRST pending item
-- when a call is in progress, otherwise the SECOND pending item (the first is
-- the one about to be called). Everything else is unchanged.
-- ---------------------------------------------------------------------------

create or replace function public.get_current_call_session()
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with session as (
    select * from call_sessions
    where associate_id = app.current_user_id() and status in ('active', 'paused')
    order by created_at desc limit 1
  ),
  queue as (
    select
      cq.id, cq.lead_id, cq.position, cq.status, cq.started_at, cq.completed_at, cq.skipped_at, cq.removed_at,
      l.name, l.phone, l.status as lead_status, l.temperature, l.webinar_id, w.title as webinar_title,
      l.source_id, src.name as source_name, l.last_contact_at, l.next_follow_up_at, l.call_attempts,
      app.compute_lead_next_action(l.id, l.status) as next_action
    from call_queue cq
    join leads l on l.id = cq.lead_id
    left join webinars w on w.id = l.webinar_id
    left join lead_sources src on src.id = l.source_id
    where cq.session_id = (select id from session)
      and cq.status <> 'removed'
    order by cq.position asc
  )
  select case when (select id from session) is null then
    jsonb_build_object('session', null, 'queue', '[]'::jsonb, 'current', null, 'next', null, 'remaining', 0)
  else
    jsonb_build_object(
      'session', (select to_jsonb(session) from session),
      'queue', coalesce((select jsonb_agg(to_jsonb(queue) order by queue.position) from queue), '[]'::jsonb),
      'current', (
        select to_jsonb(queue) from queue where status = 'in_progress' order by position limit 1
      ),
      'next_up', (
        select to_jsonb(queue) from queue where status = 'pending' order by position
        limit 1
        offset case when exists (select 1 from queue where status = 'in_progress') then 0 else 1 end
      ),
      'remaining', (select count(*)::int from queue where status = 'pending')
    )
  end;
$$;
