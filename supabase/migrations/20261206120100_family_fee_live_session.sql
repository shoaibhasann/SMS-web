-- Security audit run 1 (FAMILY-LIVE): family fee ledger, receipt, credit and fee adjustment readers
-- need a live native session, matching the raw family fee reads (20261111180900). Office access is unchanged.
-- fee-fixture: complete-replay-only (needs auth.jwt and has_live_school_session; covered by tests/database/audit-run1-hardening.test.ts).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create or replace function app_private.can_read_family_fee_student(p_student_id uuid)
returns boolean language sql stable set search_path=''
as $$
  select (select app_private.has_live_school_session()) and exists(select 1 from public.students student where student.id=p_student_id and (
    exists(select 1 from public.profiles profile join public.user_roles membership on membership.user_id=profile.id
      and membership.school_id=student.school_id and membership.role='student'
      where profile.id=student.profile_id and profile.id=auth.uid() and profile.is_active and profile.school_id=student.school_id)
    or exists(select 1 from public.student_parents link join public.parents guardian on guardian.id=link.parent_id and guardian.school_id=student.school_id
      join public.profiles profile on profile.id=guardian.profile_id and profile.is_active and profile.school_id=student.school_id
      join public.user_roles membership on membership.user_id=profile.id and membership.school_id=student.school_id and membership.role='parent'
      where link.student_id=student.id and profile.id=auth.uid())));
$$;
revoke all on function app_private.can_read_family_fee_student(uuid) from public,anon,authenticated,service_role;

create or replace function app_private.can_read_fee_adjustment(
  p_school_id uuid,
  p_student_id uuid,
  p_student_fee_id uuid,
  p_payment_id uuid
)
returns boolean language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and p_school_id is not null
    and exists (select 1 from public.profiles actor
      where actor.id = auth.uid() and actor.is_active)
    and (app_private.can_manage_office_fees(p_school_id) or ((select app_private.has_live_school_session()) and exists (
      select 1
      from public.student_fees fee
      join public.students pupil on pupil.id = fee.student_id and pupil.school_id = fee.school_id
      left join public.fee_structures structure on structure.id = fee.fee_structure_id
      where fee.school_id = p_school_id
        and (fee.fee_structure_id is null or structure.school_id = fee.school_id)
        and (
          (p_payment_id is null and fee.id = p_student_fee_id and fee.student_id = p_student_id)
          or (p_payment_id is not null and p_student_id is null and p_student_fee_id is null
            and exists (select 1 from public.fee_payments payment
              where payment.id = p_payment_id and payment.school_id = fee.school_id
                and payment.student_fee_id = fee.id and payment.student_id = fee.student_id))
        )
        and (
          (pupil.profile_id = auth.uid() and exists (
            select 1 from public.user_roles membership where membership.user_id = auth.uid()
              and membership.school_id = fee.school_id and membership.role = 'student'::public.app_role
          ))
          or exists (
            select 1 from public.student_parents link
            join public.parents guardian on guardian.id = link.parent_id and guardian.school_id = fee.school_id
            join public.user_roles membership on membership.user_id = guardian.profile_id
              and membership.school_id = guardian.school_id and membership.role = 'parent'::public.app_role
            where link.student_id = pupil.id and guardian.profile_id = auth.uid()
          )
        )
    )));
$$;
revoke all on function app_private.can_read_fee_adjustment(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function app_private.can_read_fee_adjustment(uuid, uuid, uuid, uuid) to authenticated;

do $postcondition$
begin
  if pg_get_functiondef('app_private.can_read_family_fee_student(uuid)'::regprocedure) !~ 'has_live_school_session'
    or pg_get_functiondef('app_private.can_read_fee_adjustment(uuid,uuid,uuid,uuid)'::regprocedure) !~ 'has_live_school_session' then
    raise exception 'family fee live-session check did not apply';
  end if;
end;
$postcondition$;

notify pgrst, 'reload schema';
commit;
