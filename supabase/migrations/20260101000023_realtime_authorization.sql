-- ---------------------------------------------------------------------------
-- Realtime Authorization for private broadcast/presence channels.
-- postgres_changes (row-change events on public tables) already inherit the
-- RLS policies from migration 0014 with zero extra code -- this migration is
-- only needed for broadcast/presence channels, which Supabase authorizes
-- against realtime.messages the same way any other table is authorized:
-- ordinary RLS policies, evaluated per-topic via realtime.topic().
--
-- Topic naming convention (see docs/authentication.md for the full writeup):
--   organization:{organization_id}   -- broadcast to everyone in an org
--   user:{user_id}                  -- broadcast to exactly one user
--   associate:{associate_id}        -- broadcast to one associate's own scope
--     (readable by that associate, or anyone whose org_unit scope covers them)
--
-- Not wired into the frontend yet -- deliberately out of scope for "don't
-- touch the UI" in this phase (see docs/events-and-automations.md) -- but
-- this makes the moment it is wired in safe by construction: a client can
-- only ever subscribe to a topic this policy actually grants, regardless of
-- what it asks for.
-- ---------------------------------------------------------------------------

-- On hosted Supabase, `realtime.messages` is owned by an internal platform
-- role and already has RLS enabled by default -- the migration role can't
-- (and doesn't need to) toggle it itself; ownership-error confirmed against
-- the real production project. Policy creation is what Supabase specifically
-- grants the migration role privileges for, so only that runs here.

create policy realtime_messages_select on realtime.messages for select to authenticated using (
  realtime.topic() = 'user:' || auth.uid()::text
  or realtime.topic() = 'organization:' || app.current_organization_id()::text
  or (
    realtime.topic() like 'associate:%'
    and split_part(realtime.topic(), ':', 2) = auth.uid()::text
  )
  or (
    realtime.topic() like 'associate:%'
    and app.can_access_org_unit(
      (select org_unit_id from associate_profiles where user_id = split_part(realtime.topic(), ':', 2)::uuid),
      app.current_organization_id()
    )
  )
);

-- Only admin+ (broadcasting an org-wide announcement) or a user broadcasting
-- to their own private topic (e.g. "I'm online") may publish.
create policy realtime_messages_insert on realtime.messages for insert to authenticated with check (
  (realtime.topic() = 'organization:' || app.current_organization_id()::text and app.is_admin_or_above())
  or realtime.topic() = 'user:' || auth.uid()::text
);
