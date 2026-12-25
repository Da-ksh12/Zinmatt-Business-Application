-- ---------------------------------------------------------------------------
-- Finance: a dedicated operational role, NOT a copy of admin. Added as its
-- own migration because Postgres will not let a new enum value be used in
-- the same transaction that creates it.
-- ---------------------------------------------------------------------------

alter type app_role add value 'finance';
