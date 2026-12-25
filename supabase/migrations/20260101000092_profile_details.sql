-- ---------------------------------------------------------------------------
-- Real persistence for the optional "My Profile" fields (bio, location,
-- experience, socials, availability, ...). Previously the page's Save button
-- was a timer + success toast that stored nothing (found in final UAT).
--
-- One jsonb column rather than a dozen nullable columns: these are free-form,
-- display-only fields the admin reads, never filtered/joined on. The owner may
-- write only this column plus full_name/phone/avatar_url (column-level grant,
-- see migration 0091) -- never status/role/anything that carries permission.
-- The existing profiles_update_self / profiles_select_scoped RLS policies
-- already scope who can write/read the row.
-- ---------------------------------------------------------------------------

alter table public.profiles add column if not exists details jsonb not null default '{}'::jsonb;

grant update (details) on public.profiles to authenticated;
