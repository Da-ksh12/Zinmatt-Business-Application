-- app.audit_row_change() (defined in migration 12) is deliberately NOT
-- attached to every table -- see docs/database-schema.md "Activity vs.
-- audit". Attached here to the tables where a before/after diff is actually
-- worth the extra write: role/ownership changes and money.

create trigger audit_organization_members
  after insert or update or delete on organization_members
  for each row execute function app.audit_row_change();

create trigger audit_leads
  after update on leads
  for each row execute function app.audit_row_change();

create trigger audit_students
  after update on students
  for each row execute function app.audit_row_change();

create trigger audit_payments
  after insert or update on payments
  for each row execute function app.audit_row_change();

create trigger audit_refunds
  after insert or update on refunds
  for each row execute function app.audit_row_change();

create trigger audit_commission_rules
  after insert or update or delete on commission_rules
  for each row execute function app.audit_row_change();
