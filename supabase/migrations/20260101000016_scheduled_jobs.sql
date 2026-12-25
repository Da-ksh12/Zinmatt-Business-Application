-- ---------------------------------------------------------------------------
-- Scheduled jobs (pg_cron). Everything time-based in this schema (installments
-- aging into overdue, follow-ups aging into overdue) is swept here instead of
-- an external scheduler -- keeps the "no Make/Zapier/n8n" rule honest.
-- ---------------------------------------------------------------------------

create extension if not exists pg_cron with schema extensions;

create function app.sweep_installment_due_dates()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
begin
  for r in update installments set status = 'due' where status = 'upcoming' and due_date <= current_date returning * loop
    perform events.emit('emi.due', jsonb_build_object(
      'installment_id', r.id, 'payment_plan_id', r.payment_plan_id, 'amount', r.amount, 'due_date', r.due_date
    ));
  end loop;

  for r in update installments set status = 'overdue' where status = 'due' and due_date < current_date returning * loop
    perform events.emit('emi.overdue', jsonb_build_object(
      'installment_id', r.id, 'payment_plan_id', r.payment_plan_id, 'amount', r.amount, 'due_date', r.due_date
    ));
  end loop;
end;
$$;

create function app.sweep_followup_overdue()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
begin
  for r in update followups set status = 'overdue', updated_at = now()
             where status = 'pending' and scheduled_at < now() returning * loop
    perform events.emit('followup.overdue', jsonb_build_object(
      'followup_id', r.id, 'associate_id', r.associate_id, 'lead_id', r.lead_id, 'student_id', r.student_id
    ));
  end loop;
end;
$$;

select cron.schedule('sweep-installment-due-dates', '5 * * * *', $$select app.sweep_installment_due_dates();$$);
select cron.schedule('sweep-followup-overdue',       '*/15 * * * *', $$select app.sweep_followup_overdue();$$);

comment on extension pg_cron is 'Drives every scheduled sweep in this schema. Nothing in Phase 1 depends on an external scheduler/automation platform.';
