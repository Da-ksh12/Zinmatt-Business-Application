-- ---------------------------------------------------------------------------
-- Tools Department: a dedicated operational role, separate from Finance and
-- Admin (brief section 5: "Do NOT make Tools Department an Admin role...
-- Do NOT give it Finance permissions unnecessarily"). Its own migration
-- because Postgres will not let a new enum value be used in the same
-- transaction that creates it (same reason migration 0109 was standalone).
-- ---------------------------------------------------------------------------

alter type app_role add value 'tools_department';
