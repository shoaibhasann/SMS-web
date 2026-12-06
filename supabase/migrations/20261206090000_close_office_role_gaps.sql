-- Close office-role access gaps found in the December 2026 PRD review.
-- OFF-02: a pupil's login mapping (students.profile_id) changes only through activation.
-- SEC-03/OFF-03: Reception has no fee role; it loses raw fee, demand, receipt and order access.
-- ATT-1/SEC-06: Accountant and Reception lose raw school-wide attendance and academic reads.
-- OFF-06: one live fee structure per school, year, class scope, name and frequency.
-- OFF-04: a UPI/bank transfer reference records at most one live office payment per school.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create or replace function app_private.guard_student_identity()
returns trigger language plpgsql security invoker set search_path = ''
as $function$
begin
  if current_user in ('authenticated', 'anon')
    and (new.id, new.school_id, new.admission_no, new.status, new.dob, new.registered_mobile,
      new.first_name, new.middle_name, new.last_name, new.profile_id)
    is distinct from (old.id, old.school_id, old.admission_no, old.status, old.dob, old.registered_mobile,
      old.first_name, old.middle_name, old.last_name, old.profile_id) then
    raise exception 'Use the school pupil workflow to change identity, status or login.' using errcode = '42501';
  end if;
  return new;
end;
$function$;

revoke all on function app_private.guard_student_identity() from public, anon, authenticated, service_role;

alter policy fee_structures_admin_all on public.fee_structures
  using (app_private.has_school_roles(school_id, array['school_admin', 'principal', 'accountant']::public.app_role[]))
  with check (app_private.has_school_roles(school_id, array['school_admin', 'principal', 'accountant']::public.app_role[]));
alter policy student_fees_admin_all on public.student_fees
  using ((select app_private.caller_is_super_admin()) or school_id = any ((select app_private.caller_role_school_ids(array['school_admin', 'principal', 'accountant']::public.app_role[]))::uuid[]))
  with check ((select app_private.caller_is_super_admin()) or school_id = any ((select app_private.caller_role_school_ids(array['school_admin', 'principal', 'accountant']::public.app_role[]))::uuid[]));
alter policy fee_payments_admin_all on public.fee_payments
  using ((select app_private.caller_is_super_admin()) or school_id = any ((select app_private.caller_role_school_ids(array['school_admin', 'principal', 'accountant']::public.app_role[]))::uuid[]))
  with check ((select app_private.caller_is_super_admin()) or school_id = any ((select app_private.caller_role_school_ids(array['school_admin', 'principal', 'accountant']::public.app_role[]))::uuid[]));
alter policy payment_orders_office_manage on public.payment_orders
  using (app_private.has_school_roles(school_id, array['school_admin', 'principal', 'accountant']::public.app_role[]))
  with check (app_private.has_school_roles(school_id, array['school_admin', 'principal', 'accountant']::public.app_role[])
    and exists (select 1 from public.students s where s.id = payment_orders.student_id and s.school_id = payment_orders.school_id)
    and (payment_orders.student_fee_id is null or exists (select 1 from public.student_fees f
      where f.id = payment_orders.student_fee_id and f.student_id = payment_orders.student_id and f.school_id = payment_orders.school_id)));

alter policy attendance_staff_all on public.attendance
  using ((select app_private.caller_is_super_admin()) or school_id = any ((select app_private.caller_role_school_ids(array['school_admin', 'principal']::public.app_role[]))::uuid[]))
  with check ((select app_private.caller_is_super_admin()) or school_id = any ((select app_private.caller_role_school_ids(array['school_admin', 'principal']::public.app_role[]))::uuid[]));

create or replace function app_private.academic_office_read(p_school_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $function$
  select (select app_private.has_live_school_session()) and (
    exists (select 1 from public.user_roles membership
    join public.profiles profile on profile.id=membership.user_id and profile.is_active
    where membership.user_id=(select auth.uid()) and (
      (membership.school_id=p_school_id and membership.role in ('school_admin','principal'))
      or (membership.school_id is null and membership.role='super_admin')))
  );
$function$;

create unique index fee_structures_live_identity_key on public.fee_structures
  (school_id, academic_year_id, coalesce(class_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(btrim(name)), frequency)
  where amount > 0;

create unique index fee_payments_transfer_reference_key on public.fee_payments
  (school_id, lower(btrim(transaction_id)))
  where office_request_id is not null and payment_method in ('upi', 'bank_transfer')
    and transaction_id is not null and btrim(transaction_id) <> '';

do $postcondition$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
      and policyname in ('fee_structures_admin_all', 'student_fees_admin_all', 'fee_payments_admin_all', 'payment_orders_office_manage', 'attendance_staff_all')
      and (coalesce(qual, '') like '%reception_staff%' or coalesce(with_check, '') like '%reception_staff%'))
    or exists (select 1 from pg_policies where schemaname = 'public' and policyname = 'attendance_staff_all'
      and (coalesce(qual, '') like '%accountant%' or coalesce(with_check, '') like '%accountant%'))
    or pg_get_functiondef('app_private.academic_office_read(uuid)'::regprocedure) ~ '(accountant|reception_staff)'
    or pg_get_functiondef('app_private.guard_student_identity()'::regprocedure) !~ 'old\.profile_id' then
    raise exception 'office role gap closure did not apply';
  end if;
end;
$postcondition$;

notify pgrst, 'reload schema';
commit;
