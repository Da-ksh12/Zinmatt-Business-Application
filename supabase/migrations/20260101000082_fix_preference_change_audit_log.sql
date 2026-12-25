-- ---------------------------------------------------------------------------
-- public.set_notification_preference (migration 0080) logged to
-- activity_logs -- inconsistent with every other Phase 9 action (warning
-- issued, template saved, push subscription saved/removed), all of which
-- correctly went to audit_logs per the brief's own section 30 ("Audit:
-- notification preference changes ... push subscription changes"). Moved
-- here before activity_logs.action gained a value the frontend's exhaustive
-- ActivityAction union would otherwise have needed to grow for, with no
-- real benefit (a preference toggle isn't part of anyone's business
-- activity timeline).
-- ---------------------------------------------------------------------------

create or replace function public.set_notification_preference(p_category text, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_category not in ('leads', 'followups', 'payments', 'webinars', 'calls', 'students') then
    raise exception 'INVALID_CATEGORY: % is not a configurable notification category', p_category;
  end if;

  insert into notification_preferences (user_id, event_type, channel, enabled)
  values (auth.uid(), p_category, 'in_app', p_enabled), (auth.uid(), p_category, 'push', p_enabled)
  on conflict (user_id, event_type, channel) do update set enabled = excluded.enabled;

  insert into audit_logs (organization_id, actor_id, action, table_name, new_values)
  values (app.current_organization_id(), auth.uid(), 'NOTIFICATION_PREFERENCE_CHANGED', 'notification_preferences',
    jsonb_build_object('category', p_category, 'enabled', p_enabled));
end;
$$;
