-- ---------------------------------------------------------------------------
-- Phase 10.5 UAT bug fix: associates could never actually complete a bulk
-- lead import.
--
-- src/pages/associate/Leads.tsx has always rendered an unconditional
-- "Import CSV" button (opening ImportLeadsModal -> createLeadImport() ->
-- public.create_lead_import()) for every associate -- there is no admin
-- equivalent screen anywhere in the app; this was clearly built as an
-- associate self-service feature (migration 0032's own comment: "Requires
-- leads.import (Phase 2)"), and commit_lead_import() creates each row via
-- public.create_lead() with no explicit p_assigned_to, so imported leads
-- correctly self-assign to the importing associate, same as a manual add.
--
-- But migration 0020's original role_permissions seed only ever granted
-- leads.import to super_admin/admin/franchise -- never associate. The result:
-- every real associate who has ever clicked "Import CSV" got a hard failure
-- ("UNAUTHORIZED_ASSIGNMENT: missing leads.import permission") from
-- create_lead_import()'s own explicit app.has_permission('leads.import')
-- check. Confirmed live against production during Phase 10.5 UAT with a
-- real associate test account before this fix.
--
-- leads.export/leads.assign/leads.delete remain admin+/franchise-only,
-- unchanged -- those really are administrative bulk operations with no
-- broken associate-facing UI depending on them (CSV export on the associate
-- Leads page works client-side off data already fetched via search_leads,
-- never calls a permission-gated RPC).
-- ---------------------------------------------------------------------------

insert into role_permissions (role, permission_key)
values ('associate', 'leads.import')
on conflict do nothing;
