-- ===========================================================================
-- Development seed data. Realistic Indian names/numbers/amounts throughout --
-- no lorem ipsum, no "John Doe", no $ amounts. Every id below is a fixed
-- literal uuid so this file is safe to re-run (supabase db reset) and so the
-- ids are easy to reference from docs/local-development.md and manual testing.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Auth users + profiles. Password for every seed user is "zinmatt123".
-- ---------------------------------------------------------------------------

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  ('00000000-0000-0000-0000-000000000000', '10000000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'superadmin@zinmatt.dev', extensions.crypt('zinmatt123', extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Ananya Iyer"}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '10000000-0000-0000-0000-000000000002', 'authenticated', 'authenticated', 'admin@zinmatt.dev',      extensions.crypt('zinmatt123', extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Priya Kapoor"}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '10000000-0000-0000-0000-000000000003', 'authenticated', 'authenticated', 'franchise@zinmatt.dev',  extensions.crypt('zinmatt123', extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Rohit Sharma"}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '10000000-0000-0000-0000-000000000004', 'authenticated', 'authenticated', 'subfranchise@zinmatt.dev', extensions.crypt('zinmatt123', extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Manish Tiwari"}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '10000000-0000-0000-0000-000000000010', 'authenticated', 'authenticated', 'vikram.patel@zinmatt.dev', extensions.crypt('zinmatt123', extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Vikram Patel"}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '10000000-0000-0000-0000-000000000011', 'authenticated', 'authenticated', 'sunita.yadav@zinmatt.dev', extensions.crypt('zinmatt123', extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Sunita Yadav"}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '10000000-0000-0000-0000-000000000012', 'authenticated', 'authenticated', 'rohit.kumar@zinmatt.dev',  extensions.crypt('zinmatt123', extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Rohit Kumar"}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '10000000-0000-0000-0000-000000000013', 'authenticated', 'authenticated', 'deepika.nair@zinmatt.dev', extensions.crypt('zinmatt123', extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Deepika Nair"}', now(), now())
on conflict (id) do nothing;

-- The auth.users insert above already fires app.handle_new_auth_user() and
-- creates matching `profiles` rows -- nothing to do here except tag phones on.
update profiles set phone = v.phone from (values
  ('10000000-0000-0000-0000-000000000001', '+91 90000 00001'),
  ('10000000-0000-0000-0000-000000000002', '+91 90000 00002'),
  ('10000000-0000-0000-0000-000000000003', '+91 90000 00003'),
  ('10000000-0000-0000-0000-000000000004', '+91 90000 00004'),
  ('10000000-0000-0000-0000-000000000010', '+91 98765 43210'),
  ('10000000-0000-0000-0000-000000000011', '+91 87654 32109'),
  ('10000000-0000-0000-0000-000000000012', '+91 76543 21098'),
  ('10000000-0000-0000-0000-000000000013', '+91 65432 10987')
) as v(id, phone) where profiles.id = v.id::uuid;

-- ---------------------------------------------------------------------------
-- Organization + hierarchy
-- ---------------------------------------------------------------------------

insert into organizations (id, name, slug) values
  ('20000000-0000-0000-0000-000000000001', 'Zinmatt', 'zinmatt');

insert into org_units (id, organization_id, parent_id, node_type, name, code) values
  ('20000000-0000-0000-0000-000000000010', '20000000-0000-0000-0000-000000000001', null, 'organization', 'Zinmatt HQ', 'HQ'),
  ('20000000-0000-0000-0000-000000000011', '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000010', 'franchise', 'Rajasthan Franchise', 'RJ'),
  ('20000000-0000-0000-0000-000000000012', '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000011', 'sub_franchise', 'Jaipur Sub-Franchise', 'JAIPUR');

insert into franchise_profiles (org_unit_id, owner_user_id, contact_phone, contact_email, address) values
  ('20000000-0000-0000-0000-000000000011', '10000000-0000-0000-0000-000000000003', '+91 90000 00003', 'franchise@zinmatt.dev', 'Rajasthan, India');

insert into sub_franchise_profiles (org_unit_id, owner_user_id, contact_phone, contact_email, address) values
  ('20000000-0000-0000-0000-000000000012', '10000000-0000-0000-0000-000000000004', '+91 90000 00004', 'subfranchise@zinmatt.dev', 'Jaipur, Rajasthan');

insert into organization_members (user_id, organization_id, org_unit_id, role) values
  ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000010', 'super_admin'),
  ('10000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000010', 'admin'),
  ('10000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000011', 'franchise'),
  ('10000000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000012', 'sub_franchise'),
  ('10000000-0000-0000-0000-000000000010', '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000012', 'associate'),
  ('10000000-0000-0000-0000-000000000011', '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000012', 'associate'),
  ('10000000-0000-0000-0000-000000000012', '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000012', 'associate'),
  ('10000000-0000-0000-0000-000000000013', '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000012', 'associate');

insert into associate_profiles (user_id, org_unit_id, employee_code, bio, location, work_area, experience_years, tagline, socials, availability, joined_date) values
  ('10000000-0000-0000-0000-000000000010', '20000000-0000-0000-0000-000000000012', 'ZM-1001', 'Helping students build better careers through digital skills.', 'Jaipur, Rajasthan', 'Lead Generation', 2, 'Continuous learning today, better opportunities tomorrow.', '{}'::jsonb, '{"working_hours":"09:00-18:00","working_days":["Mon","Tue","Wed","Thu","Fri"]}'::jsonb, '2024-08-15'),
  ('10000000-0000-0000-0000-000000000011', '20000000-0000-0000-0000-000000000012', 'ZM-1002', 'Focused on webinar-to-enrollment conversion.', 'Jaipur, Rajasthan', 'Webinar Hosting', 3, 'Every webinar is a classroom.', '{}'::jsonb, '{"working_hours":"10:00-19:00","working_days":["Mon","Tue","Wed","Thu","Fri","Sat"]}'::jsonb, '2023-11-02'),
  ('10000000-0000-0000-0000-000000000012', '20000000-0000-0000-0000-000000000012', 'ZM-1003', 'Student success and retention specialist.', 'Jaipur, Rajasthan', 'Student Success', 1.5, 'Small steps, real progress.', '{}'::jsonb, '{"working_hours":"09:00-18:00","working_days":["Mon","Tue","Wed","Thu","Fri"]}'::jsonb, '2025-01-20'),
  ('10000000-0000-0000-0000-000000000013', '20000000-0000-0000-0000-000000000012', 'ZM-1004', 'New associate, ramping up on lead follow-up.', 'Jaipur, Rajasthan', 'Sales & Conversion', 0.5, 'Ready to learn and grow.', '{}'::jsonb, '{"working_hours":"09:00-18:00","working_days":["Mon","Tue","Wed","Thu","Fri"]}'::jsonb, '2026-06-01');

-- ---------------------------------------------------------------------------
-- Courses + curriculum + batches
-- ---------------------------------------------------------------------------

insert into courses (id, organization_id, name, tier, default_fee, duration_weeks) values
  ('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Digital Marketing Basic', 'Basic', 19000, 8),
  ('30000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', 'Digital Marketing Pro', 'Pro', 29000, 12),
  ('30000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000001', 'Digital Marketing Premium', 'Premium', 49000, 16);

insert into course_curriculum_modules (course_id, position, title, sessions_total)
select c.id, m.position, m.title, 8
from courses c
cross join (values
  (1, 'Fundamentals of Digital Marketing'),
  (2, 'Social Media Marketing'),
  (3, 'Google Ads'),
  (4, 'SEO'),
  (5, 'Content Marketing'),
  (6, 'Analytics & Reporting')
) as m(position, title)
where c.organization_id = '20000000-0000-0000-0000-000000000001';

insert into batches (id, course_id, name, start_date, end_date, mentor_user_id) values
  ('30000000-0000-0000-0000-000000000011', '30000000-0000-0000-0000-000000000001', 'Batch 12', '2026-07-16', '2026-09-09', '10000000-0000-0000-0000-000000000012'),
  ('30000000-0000-0000-0000-000000000012', '30000000-0000-0000-0000-000000000002', 'Batch 13', '2026-08-01', '2026-10-24', '10000000-0000-0000-0000-000000000011'),
  ('30000000-0000-0000-0000-000000000013', '30000000-0000-0000-0000-000000000002', 'Batch 14', '2026-10-05', '2026-12-28', '10000000-0000-0000-0000-000000000012'),
  ('30000000-0000-0000-0000-000000000014', '30000000-0000-0000-0000-000000000003', 'Batch 15', '2026-10-19', '2027-02-08', '10000000-0000-0000-0000-000000000011');

-- ---------------------------------------------------------------------------
-- Leads
-- ---------------------------------------------------------------------------

insert into leads (id, organization_id, org_unit_id, assigned_to, name, phone, email, source_id, campaign, status, temperature, batch, call_attempts, last_contact_at, next_follow_up_at, created_by)
select
  l.id::uuid, '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000012', l.assigned_to::uuid,
  l.name, l.phone, l.email, (select id from lead_sources where name = l.source), l.campaign,
  l.status::lead_status, l.temperature::lead_temperature, l.batch, l.call_attempts,
  l.last_contact_at::timestamptz, l.next_follow_up_at::timestamptz, l.assigned_to::uuid
from (values
  ('40000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010', 'Rahul Sharma',   '+91 98765 43210', 'rahul.sharma@gmail.com',  'Facebook Ad', 'Oct_DM_Pro',  'payment_pending', 'hot',  'Batch 14', 3, now() - interval '2 days', now() + interval '1 day'),
  ('40000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000010', 'Aman Gupta',     '+91 76543 21098', 'aman.gupta@gmail.com',    'WhatsApp',    'Oct_DM_Pro',  'interested',      'hot',  'Batch 14', 2, now() - interval '1 day', now() + interval '2 days'),
  ('40000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000012', 'Karan Malhotra', '+91 84321 09876', 'karan.malhotra@gmail.com','YouTube',     'Oct_DM_Pro',  'webinar_attended','warm', 'Batch 14', 1, now() - interval '3 days', now() + interval '3 days'),
  ('40000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000013', 'Deepika Nair',   '+91 95432 10987', 'deepika.nair@gmail.com',  'Instagram',   'Oct_DM_Pro',  'follow_up',       'warm', 'Batch 14', 1, now() - interval '4 days', now() + interval '4 hours'),
  ('40000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000010', 'Vikash Singh',   '+91 54321 09876', 'vikash.singh@gmail.com',  'Facebook Ad', 'Oct_DM_Pro',  'new',             'cold', null,       0, null, now() + interval '3 days'),
  ('40000000-0000-0000-0000-000000000006', '10000000-0000-0000-0000-000000000011', 'Priya Verma',    '+91 88765 44321', 'priya.verma@gmail.com',   'Google Ad',   'Sept_DM_Basic','payment_pending','hot',  'Batch 12', 4, now() - interval '1 day', now() + interval '1 day'),
  ('40000000-0000-0000-0000-000000000007', '10000000-0000-0000-0000-000000000012', 'Anjali Mehta',   '+91 51098 76543', 'anjali.mehta@gmail.com',  'Google Ad',   'Oct_DM_Pro',  'contacted',       'warm', 'Batch 14', 2, now() - interval '2 days', now() + interval '2 days'),
  ('40000000-0000-0000-0000-000000000008', '10000000-0000-0000-0000-000000000013', 'Kavita Malhotra','+91 82594 74951', 'kavita.malhotra@gmail.com','Referral',   'Oct_DM_Premium','no_answer',      'cold', 'Batch 15', 2, now() - interval '6 days', now() + interval '1 day')
) as l(id, assigned_to, name, phone, email, source, campaign, status, temperature, batch, call_attempts, last_contact_at, next_follow_up_at);

insert into lead_notes (lead_id, author_id, body) values
  ('40000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010', 'Discuss EMI options. He was ready but needed bank details.'),
  ('40000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000010', 'He said he''ll confirm by today whether UPI or bank transfer.');

insert into lead_assignments (lead_id, assigned_to, assigned_by) values
  ('40000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010', '10000000-0000-0000-0000-000000000002'),
  ('40000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000010', '10000000-0000-0000-0000-000000000002'),
  ('40000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000012', '10000000-0000-0000-0000-000000000002'),
  ('40000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000013', '10000000-0000-0000-0000-000000000002'),
  ('40000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000010', '10000000-0000-0000-0000-000000000002'),
  ('40000000-0000-0000-0000-000000000006', '10000000-0000-0000-0000-000000000011', '10000000-0000-0000-0000-000000000002'),
  ('40000000-0000-0000-0000-000000000007', '10000000-0000-0000-0000-000000000012', '10000000-0000-0000-0000-000000000002'),
  ('40000000-0000-0000-0000-000000000008', '10000000-0000-0000-0000-000000000013', '10000000-0000-0000-0000-000000000002');

-- ---------------------------------------------------------------------------
-- Calling history (Phase 8) -- real `calls`/`call_attempts` rows matching
-- each lead's own seeded call_attempts counter above, demonstrating the Lead
-- Profile communication timeline with multiple preserved attempts per lead
-- (never overwritten -- brief section 10). Local dev only. duration_seconds/
-- recording_url are left null throughout, same as the real app ever
-- produces for a native/device call (never fabricated -- brief section 18/29).
-- ---------------------------------------------------------------------------

insert into calls (id, organization_id, associate_id, lead_id, provider, direction, to_number, started_at, ended_at, status, outcome, notes) values
  ('90100000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010', '40000000-0000-0000-0000-000000000001', 'native_device', 'outbound', '+91 98765 43210', now() - interval '6 days', now() - interval '6 days' + interval '30 seconds', 'ended', 'no_answer', null),
  ('90100000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010', '40000000-0000-0000-0000-000000000001', 'native_device', 'outbound', '+91 98765 43210', now() - interval '4 days', now() - interval '4 days' + interval '95 seconds', 'ended', 'call_back', 'Asked to call back after work hours.'),
  ('90100000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010', '40000000-0000-0000-0000-000000000001', 'native_device', 'outbound', '+91 98765 43210', now() - interval '2 days', now() - interval '2 days' + interval '134 seconds', 'ended', 'interested', 'Discuss EMI options. He was ready but needed bank details.'),
  ('90100000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010', '40000000-0000-0000-0000-000000000002', 'native_device', 'outbound', '+91 76543 21098', now() - interval '3 days', now() - interval '3 days' + interval '20 seconds', 'ended', 'no_answer', null),
  ('90100000-0000-0000-0000-000000000005', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010', '40000000-0000-0000-0000-000000000002', 'native_device', 'outbound', '+91 76543 21098', now() - interval '1 day', now() - interval '1 day' + interval '87 seconds', 'ended', 'interested', 'He said he''ll confirm by today whether UPI or bank transfer.');

insert into call_attempts (id, lead_id, associate_id, call_id, outcome, notes, attempted_at, organization_id) values
  ('90200000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010', '90100000-0000-0000-0000-000000000001', 'no_answer', null, now() - interval '6 days', '20000000-0000-0000-0000-000000000001'),
  ('90200000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010', '90100000-0000-0000-0000-000000000002', 'call_back', 'Asked to call back after work hours.', now() - interval '4 days', '20000000-0000-0000-0000-000000000001'),
  ('90200000-0000-0000-0000-000000000003', '40000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010', '90100000-0000-0000-0000-000000000003', 'interested', 'Discuss EMI options. He was ready but needed bank details.', now() - interval '2 days', '20000000-0000-0000-0000-000000000001'),
  ('90200000-0000-0000-0000-000000000004', '40000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000010', '90100000-0000-0000-0000-000000000004', 'no_answer', null, now() - interval '3 days', '20000000-0000-0000-0000-000000000001'),
  ('90200000-0000-0000-0000-000000000005', '40000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000010', '90100000-0000-0000-0000-000000000005', 'interested', 'He said he''ll confirm by today whether UPI or bank transfer.', now() - interval '1 day', '20000000-0000-0000-0000-000000000001');

-- ---------------------------------------------------------------------------
-- Phase 3: 44 more leads (52 total) so search/filter/sort/pagination have
-- something real to exercise -- every status, every temperature, every
-- source, a spread of creation dates over the last 60 days. Generated via
-- parallel arrays (not hand-typed one by one) but still real Indian names,
-- not lorem-ipsum -- see docs/lead-management.md for the exact generation
-- rule if this dataset needs extending later. call_attempts/last_contact_at/
-- next_follow_up_at are internally consistent with each row's own status
-- (e.g. a 'lost' lead never gets a next_follow_up_at).
-- ---------------------------------------------------------------------------

insert into leads (
  id, organization_id, org_unit_id, assigned_to, name, phone, email, source_id, campaign,
  status, temperature, batch, call_attempts, last_contact_at, next_follow_up_at, created_at, updated_at, created_by
)
select
  ('40000000-0000-0000-0000-' || lpad((9 + gs)::text, 12, '0'))::uuid,
  '20000000-0000-0000-0000-000000000001'::uuid,
  '20000000-0000-0000-0000-000000000012'::uuid,
  assoc_ids[1 + (gs % array_length(assoc_ids, 1))],
  full_names[1 + gs],
  '+91 ' || substring(phone_digits, 1, 5) || ' ' || substring(phone_digits, 6, 5),
  lower(regexp_replace(full_names[1 + gs], '\s+', '.', 'g')) || '@gmail.com',
  (select id from lead_sources order by name limit 1 offset (gs % 13)),
  campaigns[1 + (gs % array_length(campaigns, 1))],
  row_status,
  temperatures[1 + (gs % array_length(temperatures, 1))]::lead_temperature,
  case when gs % 4 = 0 then null else batches[1 + (gs % array_length(batches, 1))] end,
  gs % 5,
  case when gs % 6 = 0 then null else now() - ((gs % 20) || ' days')::interval end,
  case when row_status in ('converted', 'not_interested', 'lost', 'wrong_number') then null
       else now() + ((1 + gs % 10) || ' days')::interval end,
  now() - ((gs % 60) || ' days')::interval,
  now() - ((gs % 60) || ' days')::interval,
  assoc_ids[1 + (gs % array_length(assoc_ids, 1))]
from generate_series(0, 43) as gs
cross join lateral (values (array[
  'Amit Kumar','Sneha Reddy','Rajesh Iyer','Pooja Sharma','Vivek Menon','Divya Krishnan','Suresh Pillai',
  'Ritu Bhatia','Manoj Tripathi','Kavya Rao','Ashok Verma','Nisha Joshi','Ramesh Chandra','Swati Deshmukh',
  'Gaurav Saxena','Meera Nambiar','Sanjay Bose','Shreya Kapoor','Vinay Chauhan','Anita Goswami','Rakesh Yadav',
  'Preeti Malhotra','Naveen Kapadia','Sunidhi Shah','Arvind Prasad','Lakshmi Narayan','Harish Kumar',
  'Neelam Agarwal','Dinesh Rathi','Sonal Mehta','Prakash Jain','Kirti Bansal','Mahesh Nair','Poonam Chawla',
  'Rohan Kulkarni','Ishita Sinha','Tarun Oberoi','Vandana Rawat','Yogesh Pandey','Alka Thakur',
  'Sameer Khanna','Radhika Suri','Nikhil Bhatt','Jyoti Ranganathan'
])) as fn(full_names)
cross join lateral (values (array[
  '10000000-0000-0000-0000-000000000010'::uuid, '10000000-0000-0000-0000-000000000011'::uuid,
  '10000000-0000-0000-0000-000000000012'::uuid, '10000000-0000-0000-0000-000000000013'::uuid,
  '10000000-0000-0000-0000-000000000014'::uuid
])) as a(assoc_ids)
cross join lateral (values (array[
  'new','community_joined','webinar_assigned','webinar_attended','contacted','interested','follow_up',
  'payment_pending','converted','not_interested','no_answer','wrong_number','lost'
])) as s(statuses)
cross join lateral (values (statuses[1 + (gs % array_length(statuses, 1))]::lead_status)) as rs(row_status)
cross join lateral (values (array['hot','warm','cold'])) as t(temperatures)
cross join lateral (values (array['Batch 14','Batch 15','Batch 16'])) as b(batches)
cross join lateral (values (array['Oct_DM_Pro','Nov_DM_Advanced','Festive_Combo','Referral_Drive','Webinar_Retargeting'])) as c(campaigns)
cross join lateral (values ('9' || lpad((800000000 + gs)::text, 9, '0'))) as p(phone_digits);

insert into lead_assignments (lead_id, assigned_to, assigned_by)
select id, assigned_to, '10000000-0000-0000-0000-000000000002'
from leads
where id between '40000000-0000-0000-0000-000000000009' and '40000000-0000-0000-0000-000000000052';

-- A few of the new leads already joined the community, and a few are linked
-- directly to a webinar (exercising leads.webinar_id itself, not just the
-- webinar_registrations path the original 8 leads use -- see Webinars below).
update leads set community_joined = true, community_joined_at = created_at + interval '1 day'
where id in (
  '40000000-0000-0000-0000-000000000010', '40000000-0000-0000-0000-000000000015',
  '40000000-0000-0000-0000-000000000022', '40000000-0000-0000-0000-000000000030'
);

insert into tags (organization_id, name, color) values
  ('20000000-0000-0000-0000-000000000001', 'High Intent', '#ea4a0e'),
  ('20000000-0000-0000-0000-000000000001', 'Webinar Attended', '#2563eb'),
  ('20000000-0000-0000-0000-000000000001', 'Call Back', '#f59e0b'),
  ('20000000-0000-0000-0000-000000000001', 'EMI Interest', '#16a34a'),
  ('20000000-0000-0000-0000-000000000001', 'Digital Marketing', '#7c3aed'),
  ('20000000-0000-0000-0000-000000000001', 'Referral', '#0891b2'),
  ('20000000-0000-0000-0000-000000000001', 'Hot Lead', '#dc2626');

insert into lead_tags (lead_id, tag_id)
select l.id, t.id from leads l, tags t
where t.organization_id = '20000000-0000-0000-0000-000000000001'
  and (
    (t.name = 'High Intent' and l.id in ('40000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000012'))
    or (t.name = 'Hot Lead' and l.temperature = 'hot' and l.id between '40000000-0000-0000-0000-000000000009' and '40000000-0000-0000-0000-000000000020')
    or (t.name = 'EMI Interest' and l.id in ('40000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000006'))
    or (t.name = 'Referral' and l.id = '40000000-0000-0000-0000-000000000008')
    or (t.name = 'Call Back' and l.status = 'follow_up' and l.id between '40000000-0000-0000-0000-000000000009' and '40000000-0000-0000-0000-000000000030')
  );

insert into lead_notes (lead_id, author_id, body) values
  ('40000000-0000-0000-0000-000000000009', '10000000-0000-0000-0000-000000000010', 'Asked to be called after 6pm on weekdays.'),
  ('40000000-0000-0000-0000-000000000015', '10000000-0000-0000-0000-000000000011', 'Very interested in the EMI plan, sent brochure over WhatsApp.'),
  ('40000000-0000-0000-0000-000000000022', '10000000-0000-0000-0000-000000000012', 'Wants to compare with another institute before deciding.');

-- ---------------------------------------------------------------------------
-- Webinars
-- ---------------------------------------------------------------------------

insert into webinars (
  id, organization_id, title, topic, status, mode, platform, batch,
  scheduled_date, scheduled_time, end_time, timezone, capacity, live_link, published_at, created_by
) values
  ('50000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Evening Power Batch',  'Digital Marketing Masterclass — Pro Edition', 'completed', 'online', 'Zoom',         'Batch 14', '2026-10-03', '19:30', '21:00', 'Asia/Kolkata', 60,  'https://zoom.us/j/1000000001', '2026-09-25 10:00+05:30', '10000000-0000-0000-0000-000000000002'),
  ('50000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', 'Morning Mastery Batch','Digital Marketing Fundamentals — Batch 13',   'completed', 'online', 'Zoom',         'Batch 13', '2026-09-28', '08:00', '09:30', 'Asia/Kolkata', 60,  'https://zoom.us/j/1000000002', '2026-09-20 10:00+05:30', '10000000-0000-0000-0000-000000000002'),
  ('50000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000001', 'Advanced Growth Strategies', 'For Working Professionals',             'published', 'online', 'Zoom',         'Batch 15', '2026-10-15', '19:00', '20:30', 'Asia/Kolkata', 80,  'https://zoom.us/j/1000000003', '2026-10-01 10:00+05:30', '10000000-0000-0000-0000-000000000002'),
  ('50000000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000001', 'Freelancing to Freedom','Earn Online with Digital Skills',            'published', 'online', 'YouTube Live', 'Batch 15', '2026-10-22', '20:00', '21:30', 'Asia/Kolkata', 150, 'https://youtube.com/live/1000000004', '2026-10-01 10:00+05:30', '10000000-0000-0000-0000-000000000002'),
  ('50000000-0000-0000-0000-000000000005', '20000000-0000-0000-0000-000000000001', 'Batch 16 Kickoff Webinar', 'Digital Marketing Fundamentals — Batch 16', 'draft', 'online', 'Zoom',         'Batch 16', '2026-11-05', '19:00', '20:30', 'Asia/Kolkata', 100, 'https://zoom.us/j/1000000005', null, '10000000-0000-0000-0000-000000000002'),
  ('50000000-0000-0000-0000-000000000006', '20000000-0000-0000-0000-000000000001', 'Night Owl Growth Session', 'Digital Marketing for Working Professionals', 'live', 'online', 'Google Meet', 'Batch 15', current_date, '21:00', '22:30', 'Asia/Kolkata', 60, 'https://meet.google.com/xyz-1000006', current_date - 3, '10000000-0000-0000-0000-000000000002'),
  ('50000000-0000-0000-0000-000000000007', '20000000-0000-0000-0000-000000000001', 'Festive Offer Webinar', 'Festive Combo — Limited Seats', 'cancelled', 'online', 'Zoom',         'Batch 15', '2026-10-20', '18:00', '19:30', 'Asia/Kolkata', 50,  'https://zoom.us/j/1000000007', '2026-10-05 10:00+05:30', '10000000-0000-0000-0000-000000000002'),
  ('50000000-0000-0000-0000-000000000008', '20000000-0000-0000-0000-000000000001', 'Weekend Warrior Batch', 'Digital Marketing Fundamentals — Batch 12', 'completed', 'online', 'Zoom',         'Batch 12', '2026-09-14', '11:00', '12:30', 'Asia/Kolkata', 60,  'https://zoom.us/j/1000000008', '2026-09-05 10:00+05:30', '10000000-0000-0000-0000-000000000002'),
  ('50000000-0000-0000-0000-000000000009', '20000000-0000-0000-0000-000000000001', 'Lunch & Learn Launch', 'Digital Marketing Fundamentals — Batch 14', 'completed', 'online', 'YouTube Live', 'Batch 14', '2026-09-30', '13:00', '14:00', 'Asia/Kolkata', 100, 'https://youtube.com/live/1000000009', '2026-09-22 10:00+05:30', '10000000-0000-0000-0000-000000000002'),
  ('50000000-0000-0000-0000-000000000010', '20000000-0000-0000-0000-000000000001', 'Offline Meetup — Jaipur', 'In-person Digital Marketing Workshop', 'published', 'offline', 'Zinmatt Office, Jaipur', 'Batch 16', '2026-11-12', '10:00', '13:00', 'Asia/Kolkata', 40, null, '2026-10-10 10:00+05:30', '10000000-0000-0000-0000-000000000002');

insert into webinar_registrations (webinar_id, lead_id, status, attended_at) values
  ('50000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000003', 'attended', '2026-10-03 19:35+05:30'),
  ('50000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000007', 'attended', '2026-10-03 19:40+05:30'),
  ('50000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000006', 'attended', '2026-09-28 08:05+05:30');

-- ---------------------------------------------------------------------------
-- Bulk registrations across the 52 Phase 3 seed leads, sliced into
-- non-overlapping ranges per webinar -- every count get_webinar_analytics()
-- reports back for these webinars reconciles exactly against these rows,
-- nothing is a separately hand-typed "registered = 50"-style number.
-- ---------------------------------------------------------------------------

with pool as (
  select id, row_number() over (order by id) as rn
  from leads where organization_id = '20000000-0000-0000-0000-000000000001'
)
insert into webinar_registrations (webinar_id, lead_id, status, registered_at)
select '50000000-0000-0000-0000-000000000003', id, 'registered', now() - ((rn % 10) || ' days')::interval
from pool where rn <= 20;

with pool as (
  select id, row_number() over (order by id) as rn
  from leads where organization_id = '20000000-0000-0000-0000-000000000001'
)
insert into webinar_registrations (webinar_id, lead_id, status, attended_at, registered_at)
select
  '50000000-0000-0000-0000-000000000006', id,
  (case when rn % 3 = 0 then 'no_show' when rn % 3 = 1 then 'attended' else 'confirmed' end)::registration_status,
  case when rn % 3 = 1 then now() - interval '10 minutes' else null end,
  now() - interval '2 days'
from pool where rn > 20 and rn <= 35;

with pool as (
  select id, row_number() over (order by id) as rn
  from leads where organization_id = '20000000-0000-0000-0000-000000000001'
)
insert into webinar_registrations (webinar_id, lead_id, status, attended_at, registered_at)
select
  '50000000-0000-0000-0000-000000000009', id,
  (case when rn % 4 = 0 then 'no_show' else 'attended' end)::registration_status,
  case when rn % 4 <> 0 then '2026-09-30 13:05:00+05:30'::timestamptz else null end,
  '2026-09-25 10:00:00+05:30'::timestamptz
from pool where rn > 35 and rn <= 45;

with pool as (
  select id, row_number() over (order by id) as rn
  from leads where organization_id = '20000000-0000-0000-0000-000000000001'
)
insert into webinar_registrations (webinar_id, lead_id, status, registered_at)
select '50000000-0000-0000-0000-000000000010', id, 'invited', now() - interval '1 day'
from pool where rn > 45 and rn <= 52;

-- Only 'attended' registrations get an attendance row -- Phase 4 added many
-- more registrations in a mix of statuses (registered/confirmed/no_show/
-- invited), and a no_show/registered row getting a joined_at would silently
-- contradict its own registration status (metrics must reconcile).
insert into webinar_attendance (registration_id, joined_at, left_at, duration_minutes, interest_marked)
select r.id, w.scheduled_date + w.scheduled_time, w.scheduled_date + w.scheduled_time + interval '75 minutes', 75, true
from webinar_registrations r join webinars w on w.id = r.webinar_id
where r.status = 'attended';

-- A few of the Phase 3 generated leads are linked directly via leads.webinar_id
-- (exercising that FK itself, distinct from the registration-based path above).
update leads set webinar_id = '50000000-0000-0000-0000-000000000003'
where id in ('40000000-0000-0000-0000-000000000011', '40000000-0000-0000-0000-000000000018');
update leads set webinar_id = '50000000-0000-0000-0000-000000000004'
where id = '40000000-0000-0000-0000-000000000025';

-- ---------------------------------------------------------------------------
-- Webinar work sessions -- Vikram is actively working the published
-- "Advanced Growth Strategies" webinar; Sunita paused her session on the
-- live "Night Owl Growth Session" webinar. Exercises "Resume Work" (Sunita)
-- vs. a fresh "Start Working" (any other associate on either webinar).
-- ---------------------------------------------------------------------------

insert into webinar_work_sessions (webinar_id, associate_id, status, started_at, last_activity_at) values
  ('50000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000010', 'active', now() - interval '25 minutes', now() - interval '2 minutes'),
  ('50000000-0000-0000-0000-000000000006', '10000000-0000-0000-0000-000000000011', 'paused', now() - interval '1 hour', now() - interval '20 minutes');

insert into associate_current_webinar (user_id, webinar_id, selected_at) values
  ('10000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000003', now() - interval '25 minutes'),
  ('10000000-0000-0000-0000-000000000011', '50000000-0000-0000-0000-000000000006', now() - interval '1 hour');

-- ---------------------------------------------------------------------------
-- Students (already converted from a subset of the leads above) + payments
-- ---------------------------------------------------------------------------

insert into students (id, organization_id, org_unit_id, associate_id, source_lead_id, name, phone, email, status) values
  ('60000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000012', '10000000-0000-0000-0000-000000000010', null, 'Neha Singh',    '+91 65432 10987', 'neha.singh@gmail.com',    'completed'),
  ('60000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000012', '10000000-0000-0000-0000-000000000010', null, 'Rahul Sharma2', '+91 98123 45678', 'rahul.s2@gmail.com',      'active'),
  ('60000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000012', '10000000-0000-0000-0000-000000000011', null, 'Sunita Yadav',  '+91 73210 98765', 'sunita.yadav2@gmail.com', 'completed'),
  ('60000000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000012', '10000000-0000-0000-0000-000000000012', null, 'Karan Malhotra2','+91 99887 66554','karan.m2@gmail.com',      'active'),
  ('60000000-0000-0000-0000-000000000005', '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000012', '10000000-0000-0000-0000-000000000010', null, 'Priya Verma2',  '+91 88765 44322', 'priya.v2@gmail.com',      'active'),
  ('60000000-0000-0000-0000-000000000006', '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000012', '10000000-0000-0000-0000-000000000011', null, 'Vikash Nair',   '+91 90613 44321', 'vikash.nair@gmail.com',   'active');

-- organization_id/associate_id/created_by (Phase 6, migration 0057) match
-- each student's own organization_id/associate_id above; source_lead_id is
-- null throughout -- these six are seeded as already-enrolled students, not
-- run through public.enroll_student()/app.convert_lead_to_student(), so
-- there is no lead to attribute them to (mirrors students.source_lead_id
-- above, which is null for the same reason).
insert into student_courses (id, student_id, course_id, batch_id, course_fee, amount_paid, progress_percent, status, enrolled_at, organization_id, associate_id, created_by) values
  ('70000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000013', 29000, 29000, 100, 'completed', '2024-10-05', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010', '10000000-0000-0000-0000-000000000010'),
  ('70000000-0000-0000-0000-000000000002', '60000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000013', 29000, 10000, 35,  'active',    '2026-10-10', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010', '10000000-0000-0000-0000-000000000010'),
  ('70000000-0000-0000-0000-000000000003', '60000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000011', 19000, 19000, 100, 'completed', '2024-09-22', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000011', '10000000-0000-0000-0000-000000000011'),
  ('70000000-0000-0000-0000-000000000004', '60000000-0000-0000-0000-000000000004', '30000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000013', 29000, 0,     10,  'active',    '2026-11-11', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000012', '10000000-0000-0000-0000-000000000012'),
  ('70000000-0000-0000-0000-000000000005', '60000000-0000-0000-0000-000000000005', '30000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000011', 19000, 5000,  40,  'active',    '2024-09-25', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010', '10000000-0000-0000-0000-000000000010'),
  ('70000000-0000-0000-0000-000000000006', '60000000-0000-0000-0000-000000000006', '30000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000014', 49000, 12500, 20,  'active',    '2026-09-03', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000011', '10000000-0000-0000-0000-000000000011');

insert into payment_plans (id, student_course_id, total_amount, status) values
  ('80000000-0000-0000-0000-000000000002', '70000000-0000-0000-0000-000000000002', 29000, 'active'),
  ('80000000-0000-0000-0000-000000000004', '70000000-0000-0000-0000-000000000004', 29000, 'active'),
  ('80000000-0000-0000-0000-000000000005', '70000000-0000-0000-0000-000000000005', 19000, 'active'),
  ('80000000-0000-0000-0000-000000000006', '70000000-0000-0000-0000-000000000006', 49000, 'active');

insert into installments (payment_plan_id, position, label, amount, due_date, status, paid_at) values
  ('80000000-0000-0000-0000-000000000002', 1, 'Installment 1', 10000, '2026-10-10', 'paid', '2026-10-10'),
  ('80000000-0000-0000-0000-000000000002', 2, 'Installment 2', 9500,  '2026-11-10', 'due',  null),
  ('80000000-0000-0000-0000-000000000002', 3, 'Installment 3', 9500,  '2026-12-10', 'upcoming', null),
  ('80000000-0000-0000-0000-000000000004', 1, 'Installment 1', 9700,  '2026-11-20', 'overdue', null),
  ('80000000-0000-0000-0000-000000000004', 2, 'Installment 2', 9650,  '2026-12-20', 'upcoming', null),
  ('80000000-0000-0000-0000-000000000004', 3, 'Installment 3', 9650,  '2027-01-20', 'upcoming', null),
  ('80000000-0000-0000-0000-000000000005', 1, 'Installment 1', 5000,  '2024-10-25', 'paid', '2024-10-25'),
  ('80000000-0000-0000-0000-000000000005', 2, 'Installment 2', 14000, '2025-10-25', 'overdue', null),
  ('80000000-0000-0000-0000-000000000006', 1, 'Installment 1', 12500, '2026-09-11', 'paid', '2026-09-11'),
  ('80000000-0000-0000-0000-000000000006', 2, 'Installment 2', 18250, '2026-10-11', 'due',  null),
  ('80000000-0000-0000-0000-000000000006', 3, 'Installment 3', 18250, '2026-11-11', 'upcoming', null);

-- organization_id/associate_id (Phase 6, migration 0057) -- literal org id
-- plus the same associate as each row's own recorded_by.
insert into payments (student_course_id, installment_id, amount, method, recorded_by, reference, occurred_at, organization_id, associate_id)
select '70000000-0000-0000-0000-000000000001', null, 29000, 'upi', '10000000-0000-0000-0000-000000000010', 'UPI712283', '2024-10-11', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010'
union all select '70000000-0000-0000-0000-000000000002', i.id, 10000, 'upi', '10000000-0000-0000-0000-000000000010', 'UPI889001', '2026-10-10', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010' from installments i where i.payment_plan_id = '80000000-0000-0000-0000-000000000002' and i.position = 1
union all select '70000000-0000-0000-0000-000000000003', null, 19000, 'upi', '10000000-0000-0000-0000-000000000011', 'UPI556214', '2024-09-25', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000011'
union all select '70000000-0000-0000-0000-000000000005', i.id, 5000,  'cash', '10000000-0000-0000-0000-000000000010', null, '2024-10-25', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010' from installments i where i.payment_plan_id = '80000000-0000-0000-0000-000000000005' and i.position = 1
union all select '70000000-0000-0000-0000-000000000006', i.id, 12500, 'upi', '10000000-0000-0000-0000-000000000011', 'UPI991244', '2026-09-11', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000011' from installments i where i.payment_plan_id = '80000000-0000-0000-0000-000000000006' and i.position = 1;

-- ---------------------------------------------------------------------------
-- Razorpay payment links + a couple of not-yet-reconciled incoming payments
-- (Phase 6). Local dev only -- obviously-fake rzp.io URLs and provider ids,
-- never real Razorpay identifiers. Demonstrates the associate Payments
-- screen's "New Payments" section (supabase/functions/razorpay-webhook would
-- normally create these rows; seeded directly here since there's no live
-- webhook to replay locally).
-- ---------------------------------------------------------------------------

insert into razorpay_payment_links (id, organization_id, associate_id, payment_link_url, provider_payment_link_id, status, created_by) values
  ('90000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010', 'https://rzp.io/l/demo-vikram-patel', 'plink_DEMOVIKRAM01', 'active', '10000000-0000-0000-0000-000000000002'),
  ('90000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000011', 'https://rzp.io/l/demo-sunita-yadav', 'plink_DEMOSUNITA01', 'active', '10000000-0000-0000-0000-000000000002');

insert into payments (organization_id, associate_id, provider, provider_payment_id, payment_link_id, amount, method, status, occurred_at) values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010', 'razorpay', 'pay_DEMO0000000001', '90000000-0000-0000-0000-000000000001', 8000, 'razorpay', 'paid', now() - interval '2 hours'),
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000011', 'razorpay', 'pay_DEMO0000000002', '90000000-0000-0000-0000-000000000002', 15000, 'razorpay', 'paid', now() - interval '1 day');

insert into payment_webhook_events (provider, provider_event_id, event_type, payload, organization_id, processing_status, processed_at, payment_id) values
  ('razorpay', 'evt_DEMO0000000001', 'payment.captured', '{"event": "payment.captured", "note": "seed fixture, not a real Razorpay payload"}'::jsonb, '20000000-0000-0000-0000-000000000001', 'processed', now() - interval '2 hours', (select id from payments where provider_payment_id = 'pay_DEMO0000000001')),
  ('razorpay', 'evt_DEMO0000000002', 'payment.captured', '{"event": "payment.captured", "note": "seed fixture, not a real Razorpay payload"}'::jsonb, '20000000-0000-0000-0000-000000000001', 'processed', now() - interval '1 day', (select id from payments where provider_payment_id = 'pay_DEMO0000000002'));

-- ---------------------------------------------------------------------------
-- Follow-ups (Phase 5 -- 52 rows spanning every bucket/priority/type/status/
-- associate the follow-up engine defines, connected to the Phase 3 leads and
-- Phase 1 students above). Local-dev only -- see docs/followup-engine.md,
-- "Never insert this into production." A plain INSERT (unlike an UPDATE)
-- never fires app.guard_followup_status_transition (it's `before update of
-- status`, not `before insert`), so a row can be seeded directly in any
-- terminal/in-progress state without walking the transition graph -- the
-- explicit timestamp columns below (completed_at, cancelled_at, etc.) are
-- set by hand instead, for the same reason the guard trigger would have set
-- them on a real transition.
-- ---------------------------------------------------------------------------

-- Today -- pending, the associate's actual work queue for right now.
insert into followups (organization_id, lead_id, student_id, associate_id, type, reason, description, scheduled_at, priority, status, source, created_by, assigned_by, assigned_at) values
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', null, '10000000-0000-0000-0000-000000000010', 'payment_reminder', 'Close Payment',             'Discuss EMI options. He was ready but needed bank details.', current_date + time '10:00', 'urgent', 'pending', 'manual', '10000000-0000-0000-0000-000000000010', '10000000-0000-0000-0000-000000000010', now() - interval '1 day'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000002', null, '10000000-0000-0000-0000-000000000010', 'payment_reminder', 'Payment Mode Confirmation', 'He said he''ll confirm by today whether UPI or bank transfer.', current_date + time '11:30', 'high', 'pending', 'manual', '10000000-0000-0000-0000-000000000010', '10000000-0000-0000-0000-000000000010', now() - interval '1 day'),
  ('20000000-0000-0000-0000-000000000001', null, '60000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000010', 'emi_collection',   'Payment Link Follow-up',    'Payment link was shared 3 days ago. Check if she needs help.', current_date + time '12:00', 'high', 'pending', 'manual', '10000000-0000-0000-0000-000000000010', '10000000-0000-0000-0000-000000000010', now() - interval '3 days'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000003', null, '10000000-0000-0000-0000-000000000012', 'webinar_followup', 'Webinar Follow-up',         'Very engaged, watched entire webinar. Ready to join.', current_date + time '15:00', 'medium', 'pending', 'manual', '10000000-0000-0000-0000-000000000012', '10000000-0000-0000-0000-000000000012', now() - interval '2 days'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000004', null, '10000000-0000-0000-0000-000000000013', 'call_back',        'Requested Callback',        null, current_date + time '17:00', 'medium', 'pending', 'manual', '10000000-0000-0000-0000-000000000013', '10000000-0000-0000-0000-000000000013', now() - interval '4 hours'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000007', null, '10000000-0000-0000-0000-000000000012', 'payment_reminder', 'Send Payment Link',         null, current_date + time '13:00', 'medium', 'pending', 'manual', '10000000-0000-0000-0000-000000000012', '10000000-0000-0000-0000-000000000012', now() - interval '2 days'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000012', null, '10000000-0000-0000-0000-000000000010', 'call',             'Interested — Share Curriculum PDF', null, current_date + time '09:30', 'low', 'pending', 'manual', '10000000-0000-0000-0000-000000000010', '10000000-0000-0000-0000-000000000010', now() - interval '1 day'),
  ('20000000-0000-0000-0000-000000000001', null, '60000000-0000-0000-0000-000000000006', '10000000-0000-0000-0000-000000000011', 'emi_collection',   'EMI Due Today',             null, current_date + time '16:00', 'high', 'pending', 'manual', '10000000-0000-0000-0000-000000000011', '10000000-0000-0000-0000-000000000011', now() - interval '1 day');

-- Upcoming -- pending, 1-9 days out.
insert into followups (organization_id, lead_id, student_id, associate_id, type, reason, scheduled_at, priority, status, source, created_by) values
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000013', null, '10000000-0000-0000-0000-000000000010', 'call',              'First Contact Attempt',        current_date + interval '1 day' + time '10:00', 'low',    'pending', 'manual', '10000000-0000-0000-0000-000000000010'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000014', null, '10000000-0000-0000-0000-000000000011', 'webinar_reminder',  'Confirm Webinar Attendance',    current_date + interval '2 days' + time '16:00', 'low',    'pending', 'manual', '10000000-0000-0000-0000-000000000011'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000015', null, '10000000-0000-0000-0000-000000000012', 'call',              'Second Contact Attempt',        current_date + interval '2 days' + time '11:00', 'medium', 'pending', 'manual', '10000000-0000-0000-0000-000000000012'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000016', null, '10000000-0000-0000-0000-000000000013', 'whatsapp',          'Send Brochure',                 current_date + interval '3 days' + time '14:00', 'medium', 'pending', 'manual', '10000000-0000-0000-0000-000000000013'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000017', null, '10000000-0000-0000-0000-000000000010', 'document_collection','Collect ID Proof',              current_date + interval '4 days' + time '10:30', 'low',    'pending', 'manual', '10000000-0000-0000-0000-000000000010'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000011', null, '10000000-0000-0000-0000-000000000010', 'webinar_reminder',  'Remind — Registered for Growth Webinar', current_date + interval '5 days' + time '18:30', 'medium', 'pending', 'manual', '10000000-0000-0000-0000-000000000010'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000018', null, '10000000-0000-0000-0000-000000000011', 'webinar_reminder',  'Remind — Registered for Growth Webinar', current_date + interval '5 days' + time '18:30', 'medium', 'pending', 'manual', '10000000-0000-0000-0000-000000000011'),
  ('20000000-0000-0000-0000-000000000001', null, '60000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000012', 'emi_collection',    'EMI Reminder — 3 Days Ahead',   current_date + interval '3 days' + time '11:00', 'high',   'pending', 'manual', '10000000-0000-0000-0000-000000000012'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000020', null, '10000000-0000-0000-0000-000000000013', 'call_back',         'Callback Requested Next Week',  current_date + interval '7 days' + time '10:00', 'low',    'pending', 'manual', '10000000-0000-0000-0000-000000000013'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000025', null, '10000000-0000-0000-0000-000000000010', 'webinar_reminder',  'Remind — Freelancing Webinar',  current_date + interval '9 days' + time '20:00', 'medium', 'pending', 'manual', '10000000-0000-0000-0000-000000000010');

-- Overdue -- still genuinely 'pending'/'in_progress' (overdue is derived from
-- scheduled_at < now(), never a stored status -- see app.sweep_followup_overdue,
-- migration 0052). overdue_notified = true on a couple, showing the sweep has
-- already fired FOLLOWUP_OVERDUE for them without touching their status.
insert into followups (organization_id, lead_id, student_id, associate_id, type, reason, scheduled_at, priority, status, source, created_by, overdue_notified, started_at) values
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000021', null, '10000000-0000-0000-0000-000000000010', 'call',             'Retry — No Answer Twice',     current_date - interval '1 day' + time '09:00', 'high', 'pending', 'manual', '10000000-0000-0000-0000-000000000010', true, null),
  ('20000000-0000-0000-0000-000000000001', null, '60000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000010', 'emi_collection',   'Full Payment Overdue',        current_date - interval '2 days' + time '14:00', 'urgent', 'pending', 'manual', '10000000-0000-0000-0000-000000000010', true, null),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000022', null, '10000000-0000-0000-0000-000000000011', 'call_back',        'Missed Yesterday''s Callback', current_date - interval '1 day' + time '17:30', 'high', 'pending', 'manual', '10000000-0000-0000-0000-000000000011', false, null),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000023', null, '10000000-0000-0000-0000-000000000012', 'whatsapp',         'Follow up on Sent Brochure',  current_date - interval '3 days' + time '12:00', 'medium', 'in_progress', 'manual', '10000000-0000-0000-0000-000000000012', true, now() - interval '10 minutes'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000024', null, '10000000-0000-0000-0000-000000000013', 'document_collection','Aadhaar Copy Still Pending', current_date - interval '4 days' + time '10:00', 'low', 'pending', 'manual', '10000000-0000-0000-0000-000000000013', false, null);

-- In progress -- an associate has already tapped "Start" on these too.
insert into followups (organization_id, lead_id, associate_id, type, reason, scheduled_at, priority, status, source, created_by, started_at) values
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000026', '10000000-0000-0000-0000-000000000010', 'call', 'Warm Lead — Continue Conversation', current_date + time '14:30', 'high', 'in_progress', 'manual', '10000000-0000-0000-0000-000000000010', now() - interval '5 minutes'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000027', '10000000-0000-0000-0000-000000000011', 'call', 'Mid-call Notes Pending',            current_date + time '15:15', 'medium', 'in_progress', 'manual', '10000000-0000-0000-0000-000000000011', now() - interval '2 minutes');

-- Snoozed -- deliberately paused, scheduled_at moved forward, snooze_count
-- incremented (mirrors what public.snooze_followup does on a real snooze).
insert into followups (organization_id, lead_id, associate_id, type, reason, scheduled_at, priority, status, source, created_by, snoozed_at, snoozed_by, snooze_count) values
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000028', '10000000-0000-0000-0000-000000000012', 'call',      'Asked to Call Back Next Week',  now() + interval '5 days', 'low',    'snoozed', 'manual', '10000000-0000-0000-0000-000000000012', now() - interval '1 day', '10000000-0000-0000-0000-000000000012', 1),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000029', '10000000-0000-0000-0000-000000000013', 'call_back', 'Travelling — Call Next Week',    now() + interval '6 days', 'medium', 'snoozed', 'manual', '10000000-0000-0000-0000-000000000013', now() - interval '2 days', '10000000-0000-0000-0000-000000000013', 2),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000030', '10000000-0000-0000-0000-000000000010', 'whatsapp',  'Busy — Snoozed 1 Day',          now() + interval '1 day',  'medium', 'snoozed', 'manual', '10000000-0000-0000-0000-000000000010', now() - interval '3 hours', '10000000-0000-0000-0000-000000000010', 1);

-- Missed -- past the configurable grace period (app.sweep_followup_missed,
-- migration 0052) without being actioned; a real, terminal status change,
-- unlike the overdue rows above.
insert into followups (organization_id, lead_id, associate_id, type, reason, scheduled_at, priority, status, source, created_by, missed_at) values
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000031', '10000000-0000-0000-0000-000000000011', 'call',      'No Response After 3 Attempts', now() - interval '4 days', 'medium', 'missed', 'manual', '10000000-0000-0000-0000-000000000011', now() - interval '3 days'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000032', '10000000-0000-0000-0000-000000000012', 'call_back', 'Grace Period Elapsed',         now() - interval '5 days', 'low',    'missed', 'manual', '10000000-0000-0000-0000-000000000012', now() - interval '4 days');

-- Cancelled -- with a reason on record.
insert into followups (organization_id, lead_id, associate_id, type, reason, scheduled_at, priority, status, source, created_by, cancelled_at, cancelled_by, cancel_reason) values
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000033', '10000000-0000-0000-0000-000000000013', 'call',       'Duplicate of Another Task', now() - interval '2 days', 'low', 'cancelled', 'manual', '10000000-0000-0000-0000-000000000013', now() - interval '2 days', '10000000-0000-0000-0000-000000000013', 'Already contacted through another follow-up.'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000034', '10000000-0000-0000-0000-000000000010', 'whatsapp',   'No Longer Relevant',        now() - interval '1 day',  'low', 'cancelled', 'manual', '10000000-0000-0000-0000-000000000010', now() - interval '1 day', '10000000-0000-0000-0000-000000000010', 'Lead marked not interested.');

-- Completed -- outcome-tagged, a couple system_generated (created from an
-- earlier completed follow-up's confirmed next-step, mirroring
-- public.complete_followup's p_create_next path -- see docs/followup-engine.md).
insert into followups (organization_id, lead_id, student_id, associate_id, type, reason, scheduled_at, priority, status, source, created_by, completed_at, completed_by, outcome, notes) values
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000009', null, '10000000-0000-0000-0000-000000000010', 'call',      'Welcome Call',                    now() - interval '5 days', 'medium', 'completed', 'manual', '10000000-0000-0000-0000-000000000010', now() - interval '5 days', '10000000-0000-0000-0000-000000000010', 'interested',      'Good first conversation, wants to see the curriculum.'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000010', null, '10000000-0000-0000-0000-000000000010', 'general',   'Batch Orientation Reminder',      now() - interval '6 days', 'low',    'completed', 'manual', '10000000-0000-0000-0000-000000000010', now() - interval '6 days', '10000000-0000-0000-0000-000000000010', 'completed',       null),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000019', null, '10000000-0000-0000-0000-000000000011', 'payment_reminder', 'Payment 1 Confirmation',   now() - interval '8 days', 'medium', 'completed', 'manual', '10000000-0000-0000-0000-000000000011', now() - interval '8 days', '10000000-0000-0000-0000-000000000011', 'payment_received', 'Confirmed via UPI screenshot.'),
  ('20000000-0000-0000-0000-000000000001', null, '60000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010', 'emi_collection', 'Final Installment Reminder', now() - interval '10 days', 'high', 'completed', 'manual', '10000000-0000-0000-0000-000000000010', now() - interval '10 days', '10000000-0000-0000-0000-000000000010', 'payment_received', 'Course fully paid, marked completed.'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000035', null, '10000000-0000-0000-0000-000000000012', 'webinar_followup', 'Webinar No-show Check-in', now() - interval '3 days', 'medium', 'completed', 'manual', '10000000-0000-0000-0000-000000000012', now() - interval '3 days', '10000000-0000-0000-0000-000000000012', 'no_show', 'Rescheduled to next batch webinar.'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000036', null, '10000000-0000-0000-0000-000000000013', 'document_collection', 'Marksheet Collection', now() - interval '2 days', 'low', 'completed', 'manual', '10000000-0000-0000-0000-000000000013', now() - interval '2 days', '10000000-0000-0000-0000-000000000013', 'received', null),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000037', null, '10000000-0000-0000-0000-000000000010', 'call',      'Not Interested Confirmation',     now() - interval '4 days', 'medium', 'completed', 'manual', '10000000-0000-0000-0000-000000000010', now() - interval '4 days', '10000000-0000-0000-0000-000000000010', 'not_interested', 'Chose a competitor course.');

-- Explicit ::followup_type/::followup_priority/::followup_status casts below
-- are required, not decorative -- a bare text literal through a UNION ALL
-- SELECT does not auto-coerce to an enum column the way it does in a plain
-- VALUES list (the exact bug Phase 4.5 hit and fixed in migrations
-- 0020/0042; see supabase/migrations/20260101000020_permissions.sql).
with prev as (
  select id, lead_id, associate_id, organization_id from followups where reason = 'Welcome Call'
)
insert into followups (organization_id, lead_id, associate_id, type, reason, scheduled_at, priority, status, source, source_entity_id, created_by)
select organization_id, lead_id, associate_id, 'call'::followup_type, 'Follow up — interested', now() + interval '2 days', 'medium'::followup_priority, 'pending'::followup_status, 'system_generated', id, associate_id from prev
union all
select organization_id, lead_id, associate_id, 'payment_reminder'::followup_type, 'Payment follow-up', now() + interval '1 day', 'medium'::followup_priority, 'pending'::followup_status, 'system_generated', id, associate_id
from followups where reason = 'Payment 1 Confirmation';

-- A few more, rounding the set past 50 and using the remaining original
-- leads (005 Vikash Singh, 006 Priya Verma, 008 Kavita Malhotra) plus more of
-- the generated pool, so the full 001-052 lead range has some coverage.
insert into followups (organization_id, lead_id, associate_id, type, reason, scheduled_at, priority, status, source, created_by) values
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000010', 'call',             'First Contact Attempt',       current_date + time '09:00', 'low',    'pending', 'manual', '10000000-0000-0000-0000-000000000010'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000006', '10000000-0000-0000-0000-000000000011', 'payment_reminder', 'Confirm EMI Bank Details',    current_date + time '18:00', 'high',   'pending', 'manual', '10000000-0000-0000-0000-000000000011'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000008', '10000000-0000-0000-0000-000000000013', 'call_back',        'Retry After No Answer',       current_date + interval '1 day' + time '11:00', 'medium', 'pending', 'manual', '10000000-0000-0000-0000-000000000013'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000038', '10000000-0000-0000-0000-000000000010', 'call',             'Cold Lead — First Attempt',   current_date + interval '6 days' + time '10:00', 'low', 'pending', 'manual', '10000000-0000-0000-0000-000000000010'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000039', '10000000-0000-0000-0000-000000000011', 'whatsapp',         'Send Batch Schedule',         current_date + interval '2 days' + time '13:00', 'medium', 'pending', 'manual', '10000000-0000-0000-0000-000000000011'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000040', '10000000-0000-0000-0000-000000000012', 'general',          'General Check-in',            current_date + interval '4 days' + time '15:30', 'low', 'pending', 'manual', '10000000-0000-0000-0000-000000000012');

insert into followups (organization_id, lead_id, associate_id, type, reason, scheduled_at, priority, status, source, created_by, completed_at, completed_by, outcome, notes) values
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000041', '10000000-0000-0000-0000-000000000010', 'call',      'Interest Check Call',   now() - interval '7 days', 'medium', 'completed', 'manual', '10000000-0000-0000-0000-000000000010', now() - interval '7 days', '10000000-0000-0000-0000-000000000010', 'wrong_number', 'Number belongs to someone else.'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000042', '10000000-0000-0000-0000-000000000011', 'call_back', 'Requested Call Back',   now() - interval '9 days', 'medium', 'completed', 'manual', '10000000-0000-0000-0000-000000000011', now() - interval '9 days', '10000000-0000-0000-0000-000000000011', 'converted', 'Enrolled the same day.'),
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000043', '10000000-0000-0000-0000-000000000012', 'whatsapp',  'Curriculum Questions',  now() - interval '11 days', 'low', 'completed', 'manual', '10000000-0000-0000-0000-000000000012', now() - interval '11 days', '10000000-0000-0000-0000-000000000012', 'no_answer', null);

insert into followups (organization_id, lead_id, associate_id, type, reason, scheduled_at, priority, status, source, created_by, missed_at) values
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000044', '10000000-0000-0000-0000-000000000013', 'call', 'Unreachable for a Week', now() - interval '8 days', 'low', 'missed', 'manual', '10000000-0000-0000-0000-000000000013', now() - interval '6 days');

insert into followups (organization_id, lead_id, associate_id, type, reason, scheduled_at, priority, status, source, created_by, cancelled_at, cancelled_by, cancel_reason) values
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000045', '10000000-0000-0000-0000-000000000010', 'general', 'Placeholder Task', now() - interval '3 days', 'low', 'cancelled', 'manual', '10000000-0000-0000-0000-000000000010', now() - interval '3 days', '10000000-0000-0000-0000-000000000010', 'Created in error.');

insert into followups (organization_id, lead_id, associate_id, type, reason, scheduled_at, priority, status, source, created_by, snoozed_at, snoozed_by, snooze_count) values
  ('20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000046', '10000000-0000-0000-0000-000000000011', 'call', 'Asked for Next Monday', now() + interval '4 days', 'medium', 'snoozed', 'manual', '10000000-0000-0000-0000-000000000011', now() - interval '12 hours', '10000000-0000-0000-0000-000000000011', 1);

-- ---------------------------------------------------------------------------
-- Payment expectations (Phase 7) -- flexible, optional expected collections,
-- each a thin financial companion to its own linked followup row (never a
-- second follow-up system: same 'emi_collection'/'payment_reminder' types the
-- engine above already uses). Local-dev only. A plain INSERT never fires
-- app.on_followup_change's `before update of status` sync (same reasoning as
-- the terminal-state followups above), so each pair of rows below sets its
-- own status/timestamps by hand to demonstrate every state the real lifecycle
-- can reach: pending (not yet due), pending-but-in-the-past (displays as
-- OVERDUE -- derived, never stored), completed, cancelled, and snoozed.
-- Amounts are deliberately uneven (never a fixed/equal-installment split) to
-- match the brief's flexible-payment examples.
-- ---------------------------------------------------------------------------

insert into followups (id, organization_id, student_id, associate_id, type, reason, scheduled_at, due_at, priority, status, source, created_by, assigned_by, assigned_at) values
  ('aa000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000010', 'emi_collection', 'Collect Rs 9500', current_date + interval '2 days' + time '10:00', current_date + interval '2 days' + time '10:00', 'medium', 'pending', 'manual', '10000000-0000-0000-0000-000000000010', '10000000-0000-0000-0000-000000000010', now() - interval '1 day'),
  ('aa000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000010', 'emi_collection', 'Collect Rs 6000', current_date - interval '5 days' + time '10:00', current_date - interval '5 days' + time '10:00', 'high', 'pending', 'manual', '10000000-0000-0000-0000-000000000010', '10000000-0000-0000-0000-000000000010', now() - interval '8 days'),
  ('aa000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000012', 'emi_collection', 'Collect Rs 8000', current_date + interval '15 days' + time '10:00', current_date + interval '15 days' + time '10:00', 'medium', 'pending', 'manual', '10000000-0000-0000-0000-000000000012', '10000000-0000-0000-0000-000000000012', now() - interval '2 days');

insert into followups (id, organization_id, student_id, associate_id, type, reason, scheduled_at, due_at, priority, status, source, created_by, assigned_by, assigned_at, completed_at, completed_by, outcome) values
  ('aa000000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000006', '10000000-0000-0000-0000-000000000011', 'emi_collection', 'Collect Rs 18250', now() - interval '10 days', now() - interval '10 days', 'medium', 'completed', 'manual', '10000000-0000-0000-0000-000000000011', '10000000-0000-0000-0000-000000000011', now() - interval '18 days', now() - interval '9 days', '10000000-0000-0000-0000-000000000011', 'payment_received');

insert into followups (id, organization_id, student_id, associate_id, type, reason, scheduled_at, due_at, priority, status, source, created_by, assigned_by, assigned_at, cancelled_at, cancelled_by, cancel_reason) values
  ('aa000000-0000-0000-0000-000000000005', '20000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000010', 'emi_collection', 'Collect Rs 4000', now() - interval '3 days', now() - interval '3 days', 'low', 'cancelled', 'manual', '10000000-0000-0000-0000-000000000010', '10000000-0000-0000-0000-000000000010', now() - interval '6 days', now() - interval '2 days', '10000000-0000-0000-0000-000000000010', 'Student asked to push this to next month instead.');

insert into followups (id, organization_id, student_id, associate_id, type, reason, scheduled_at, due_at, priority, status, source, created_by, assigned_by, assigned_at, snoozed_at, snoozed_by, snooze_count) values
  ('aa000000-0000-0000-0000-000000000006', '20000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000010', 'emi_collection', 'Collect Rs 14000', now() + interval '3 days', now() + interval '3 days', 'medium', 'snoozed', 'manual', '10000000-0000-0000-0000-000000000010', '10000000-0000-0000-0000-000000000010', now() - interval '4 days', now() - interval '1 day', '10000000-0000-0000-0000-000000000010', 1);

insert into payment_expectations (organization_id, student_id, student_course_id, associate_id, followup_id, expected_amount, expected_date, status, reason, created_by) values
  ('20000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000002', '70000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000010', 'aa000000-0000-0000-0000-000000000001', 9500,  (current_date + interval '2 days')::date, 'pending',   'Collect Rs 9500', '10000000-0000-0000-0000-000000000010'),
  ('20000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000005', '70000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000010', 'aa000000-0000-0000-0000-000000000002', 6000,  (current_date - interval '5 days')::date, 'pending',   'Collect Rs 6000', '10000000-0000-0000-0000-000000000010'),
  ('20000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000004', '70000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000012', 'aa000000-0000-0000-0000-000000000003', 8000,  (current_date + interval '15 days')::date, 'pending',  'Collect Rs 8000', '10000000-0000-0000-0000-000000000012');

insert into payment_expectations (organization_id, student_id, student_course_id, associate_id, followup_id, expected_amount, expected_date, status, reason, created_by, completed_at) values
  ('20000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000006', '70000000-0000-0000-0000-000000000006', '10000000-0000-0000-0000-000000000011', 'aa000000-0000-0000-0000-000000000004', 18250, (current_date - interval '10 days')::date, 'completed', 'Collect Rs 18250', '10000000-0000-0000-0000-000000000011', now() - interval '9 days');

insert into payment_expectations (organization_id, student_id, student_course_id, associate_id, followup_id, expected_amount, expected_date, status, reason, created_by, cancelled_at) values
  ('20000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000002', '70000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000010', 'aa000000-0000-0000-0000-000000000005', 4000,  (current_date - interval '3 days')::date, 'cancelled', 'Collect Rs 4000', '10000000-0000-0000-0000-000000000010', now() - interval '2 days');

insert into payment_expectations (organization_id, student_id, student_course_id, associate_id, followup_id, expected_amount, expected_date, status, reason, created_by) values
  ('20000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000005', '70000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000010', 'aa000000-0000-0000-0000-000000000006', 14000, (current_date + interval '3 days')::date, 'snoozed',   'Collect Rs 14000', '10000000-0000-0000-0000-000000000010');

-- ---------------------------------------------------------------------------
-- Commission engine: one org-wide default rule (10% on each payment)
-- ---------------------------------------------------------------------------

insert into commission_rules (organization_id, name, basis, rate, trigger_event, created_by) values
  ('20000000-0000-0000-0000-000000000001', 'Default associate commission', 'percentage', 10.00, 'on_payment', '10000000-0000-0000-0000-000000000002');

-- ---------------------------------------------------------------------------
-- System settings
-- ---------------------------------------------------------------------------

insert into system_settings (organization_id, key, value) values
  (null, 'currency', '"INR"'::jsonb),
  ('20000000-0000-0000-0000-000000000001', 'default_installment_count', '3'::jsonb);

-- ---------------------------------------------------------------------------
-- Phase 2: account status + invitation fixtures, for exercising exactly the
-- flows docs/authentication.md walks through locally.
--
-- Naveen Singh -- a 5th associate, seeded SUSPENDED, so "log in as a
-- suspended user and confirm access is blocked" is testable without having
-- to suspend someone by hand first. Password is the same "zinmatt123" as
-- everyone else -- the auth session will still establish (GoTrue doesn't
-- know about our `profiles.status`), but app.current_membership() returns
-- nothing for this user, which is what every RLS policy is built on.
-- ---------------------------------------------------------------------------

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values
  ('00000000-0000-0000-0000-000000000000', '10000000-0000-0000-0000-000000000014', 'authenticated', 'authenticated', 'naveen.singh@zinmatt.dev', extensions.crypt('zinmatt123', extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Naveen Singh"}', now(), now())
on conflict (id) do nothing;

update profiles set phone = '+91 91234 56780' where id = '10000000-0000-0000-0000-000000000014';

insert into organization_members (user_id, organization_id, org_unit_id, role) values
  ('10000000-0000-0000-0000-000000000014', '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000012', 'associate');

insert into associate_profiles (user_id, org_unit_id, employee_code, bio, location, work_area, experience_years, tagline, socials, availability, joined_date) values
  ('10000000-0000-0000-0000-000000000014', '20000000-0000-0000-0000-000000000012', 'ZM-1004', 'Previously handled inbound webinar leads.', 'Jaipur, Rajasthan', 'Lead Generation', 1, 'On leave.', '{}'::jsonb, '{"working_hours":"09:00-18:00","working_days":["Mon","Tue","Wed","Thu","Fri"]}'::jsonb, '2024-06-10');

-- Suspend after the membership/profile rows exist, so the
-- profiles_audit_status_change trigger (migration 0022) fires and produces a
-- real USER_SUSPENDED audit_logs row from this seed run, not just a fixture.
update profiles set status = 'suspended' where id = '10000000-0000-0000-0000-000000000014';

-- ---------------------------------------------------------------------------
-- A pending invitation for someone who hasn't signed up yet. Raw token is a
-- literal on purpose (there's no email provider in local dev to deliver it)
-- -- see docs/authentication.md for the exact `accept_invitation` walkthrough
-- using this token.
-- ---------------------------------------------------------------------------

insert into invitations (organization_id, org_unit_id, email, role, invited_by, token_hash, status, expires_at) values
  (
    '20000000-0000-0000-0000-000000000001',
    '20000000-0000-0000-0000-000000000012',
    'kavita.rao@zinmatt.dev',
    'associate',
    '10000000-0000-0000-0000-000000000002',
    encode(extensions.digest('dev-invite-token-kavita-0001', 'sha256'), 'hex'),
    'pending',
    now() + interval '7 days'
  );

-- ---------------------------------------------------------------------------
-- Phase 9: notifications, message templates, and an associate warning --
-- spans every category/priority/read-state the Notification Center's tabs
-- need something real to show. Local dev only. Real usage creates these via
-- app.create_notification()/public.create_associate_warning(); seeded
-- directly here since there's no live event to replay locally.
-- ---------------------------------------------------------------------------

insert into notifications (organization_id, user_id, channel, status, type, title, body, entity_type, entity_id, priority, action_url, read_at, created_at) values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010', 'in_app', 'sent', 'PAYMENT_FOLLOWUP_DUE', 'Payment follow-up due', 'Rahul Sharma — Rs 6,000 expected today.', 'student', '60000000-0000-0000-0000-000000000002', 'high', '/app/students/60000000-0000-0000-0000-000000000002', null, now() - interval '1 hour'),
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010', 'in_app', 'sent', 'FOLLOWUP_OVERDUE', 'Follow-up overdue', 'Call Amit Verma regarding his pending follow-up.', 'lead', '40000000-0000-0000-0000-000000000002', 'high', '/app/leads/40000000-0000-0000-0000-000000000002', null, now() - interval '3 hours'),
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010', 'in_app', 'sent', 'WEBINAR_REMINDER', 'Webinar starting soon', 'Evening Digital Marketing starts within 30 minutes.', 'webinar', '50000000-0000-0000-0000-000000000003', 'normal', '/app/webinars/50000000-0000-0000-0000-000000000003', now() - interval '20 hours', now() - interval '1 day'),
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000010', 'in_app', 'sent', 'STUDENT_ENROLLED', 'Student enrolled', 'Neha Singh is now enrolled in Digital Marketing — Evening Batch.', 'student', '60000000-0000-0000-0000-000000000001', 'normal', '/app/students/60000000-0000-0000-0000-000000000001', now() - interval '2 days', now() - interval '2 days'),
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000011', 'in_app', 'sent', 'PAYMENT_RECEIVED', 'Payment recorded', 'Sunita Yadav — Rs 5,000 recorded.', 'student', '60000000-0000-0000-0000-000000000003', 'normal', '/app/students/60000000-0000-0000-0000-000000000003', null, now() - interval '5 hours');

insert into message_templates (organization_id, key, name, channel, body, variables, created_by) values
  ('20000000-0000-0000-0000-000000000001', 'PAYMENT_REMINDER', 'Payment Reminder', 'whatsapp',
    'Hi {student_name}, this is a reminder regarding your upcoming Zinmatt payment of {amount}, due {due_date}. Please contact us for further details.',
    array['student_name', 'amount', 'due_date'], '10000000-0000-0000-0000-000000000002'),
  ('20000000-0000-0000-0000-000000000001', 'WEBINAR_REMINDER', 'Webinar Reminder', 'whatsapp',
    'Hi {student_name}, your {webinar_name} webinar is on {webinar_date} at {webinar_time}. See you there!',
    array['student_name', 'webinar_name', 'webinar_date', 'webinar_time'], '10000000-0000-0000-0000-000000000002');

insert into associate_warnings (id, organization_id, associate_id, title, message, priority, created_by, created_at) values
  ('90300000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000012',
    'Low conversion rate', 'Your lead conversion rate has dropped over the last 30 days. Please review your follow-up discipline with your manager.',
    'urgent', '10000000-0000-0000-0000-000000000002', now() - interval '3 days');

insert into notifications (organization_id, user_id, channel, status, type, title, body, entity_type, entity_id, priority, action_url, read_at, created_at) values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000012', 'in_app', 'sent', 'ADMIN_WARNING', 'Low conversion rate',
    'Your lead conversion rate has dropped over the last 30 days. Please review your follow-up discipline with your manager.',
    'associate_warning', '90300000-0000-0000-0000-000000000001', 'urgent', '/app/profile', null, now() - interval '3 days');
