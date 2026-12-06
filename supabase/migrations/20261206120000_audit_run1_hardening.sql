-- Security audit run 1 (2026-12-06) source-confirmed fixes.
-- AUTH-THROTTLE: a request subject bucket keyed only on the email let anyone suppress another
--   person's recovery or admin email with three forged requests every 15 minutes. Request actions
--   now count per (email, client network); provider send limits still cap mail volume.
-- FAMILY-LIVE: family notice, timetable and absence-alert readers now need a live native session,
--   matching the raw family reads (20261111180900). Family fee readers: 20261206120100.
-- NOTICE-BACKDATE: a teacher could backdate published_at so the audience resolved from a former
--   year's assignments. Teacher-written notices can no longer be dated before now.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create or replace function public.consume_auth_endpoint_attempt(p_action text,p_ip_hash text,p_subject text)
returns boolean language plpgsql security definer set search_path=''
as $$
declare
  instant timestamptz; ip_digest bytea; subject_digest bytea; lock_key bigint;
  request_action boolean:=p_action in ('admin_email_request','recovery_request');
  subject_limit integer:=case when p_action in ('admin_email_request','recovery_request') then 3 else 10 end;
begin
  if p_action is null or p_action not in ('admin_email_request','admin_email_verify','recovery_request','recovery_mfa')
    or (p_ip_hash is not null and p_ip_hash!~'^[a-f0-9]{64}$')
    or p_subject is null or pg_catalog.btrim(p_subject)='' or pg_catalog.length(p_subject)>320 then
    raise exception 'Invalid auth throttle request.' using errcode='22023';
  end if;
  ip_digest:=pg_catalog.decode(p_ip_hash,'hex');
  -- A request bucket is per (subject, client network) so one network cannot exhaust another person's budget.
  -- Verify actions keep the global subject bucket: it bounds guessing of a code across networks.
  subject_digest:=pg_catalog.sha256(pg_catalog.convert_to(
    case when request_action and p_ip_hash is not null
      then 'subject-ip:'||pg_catalog.lower(pg_catalog.btrim(p_subject))||':'||p_ip_hash
      else 'subject:'||pg_catalog.lower(pg_catalog.btrim(p_subject)) end,'UTF8'));
  for lock_key in select distinct pg_catalog.hashtextextended('auth-endpoint-throttle:'||p_action||':'||pg_catalog.encode(keys.digest,'hex'),0)
    from (values(ip_digest),(subject_digest)) keys(digest) where keys.digest is not null order by 1 loop
    perform pg_catalog.pg_advisory_xact_lock(lock_key);
  end loop;
  instant:=clock_timestamp();
  with expired as(select a.id from app_private.auth_endpoint_attempts a
    where a.attempted_at<instant-interval '1 day' order by a.attempted_at limit 500 for update skip locked)
    delete from app_private.auth_endpoint_attempts a using expired where a.id=expired.id;
  if (ip_digest is not null and (select count(*) from app_private.auth_endpoint_attempts a
        where a.action=p_action and a.subject_hash=ip_digest and a.attempted_at>instant-interval '15 minutes')>=10)
    or (select count(*) from app_private.auth_endpoint_attempts a
        where a.action=p_action and a.subject_hash=subject_digest and a.attempted_at>instant-interval '15 minutes')>=subject_limit then
    return false;
  end if;
  insert into app_private.auth_endpoint_attempts(action,subject_hash,attempted_at)
    select p_action,digest,instant from (values(ip_digest),(subject_digest)) keys(digest) where digest is not null;
  return true;
end;
$$;
revoke all on function public.consume_auth_endpoint_attempt(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.consume_auth_endpoint_attempt(text,text,text) to service_role;

create or replace function app_private.can_read_notice_audience(p_school_id uuid, p_audience jsonb, p_published_at timestamptz)
returns boolean
language plpgsql stable security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  roles jsonb := p_audience->'roles';
  target_class_id uuid;
  target_section_id uuid;
  target_teacher_id uuid;
  audience_year_id uuid;
  family_live boolean;
begin
  if actor_id is null or not app_private.notice_audience_is_valid(p_school_id, p_audience) then
    return false;
  end if;
  if p_audience = '[]'::jsonb then
    roles := '["student","parent","teacher","staff"]'::jsonb;
  end if;
  -- Family readers need a live native session, like the raw family reads. Staff are gated by the pre-request hook.
  family_live := app_private.has_live_school_session();

  if not exists (
    select 1 from public.user_roles ur
    where ur.user_id = actor_id and ur.school_id = p_school_id and (
      (ur.role = 'teacher' and roles ? 'teacher')
      or (ur.role in ('student', 'parent') and roles ? ur.role::text and family_live)
      or (ur.role in ('accountant', 'reception_staff') and roles ? 'staff')
    )
  ) then
    return false;
  end if;

  target_class_id := (p_audience->>'class_id')::uuid;
  target_section_id := (p_audience->>'section_id')::uuid;
  target_teacher_id := (p_audience->>'teacher_id')::uuid;
  if target_class_id is null and target_section_id is null and target_teacher_id is null then
    return true;
  end if;
  if not family_live then
    return false;
  end if;
  audience_year_id := app_private.notice_audience_year(p_school_id, p_published_at);

  return exists (
    select 1
    from public.students s
    join public.enrollments e on e.student_id = s.id and e.status = 'active'
    join public.academic_years y on y.id = e.academic_year_id and y.school_id = s.school_id
      and y.id = audience_year_id
    join public.classes c on c.id = e.class_id and c.school_id = s.school_id
    left join public.sections section on section.id = e.section_id
      and section.school_id = s.school_id and section.class_id = e.class_id
    where s.school_id = p_school_id and s.status = 'active'
      and (e.section_id is null or section.id is not null)
      and exists (
        select 1 from public.enrollments ce
        join public.academic_years cy on cy.id = ce.academic_year_id and cy.school_id = s.school_id and cy.is_current
        where ce.student_id = s.id and ce.status = 'active'
      )
      and (target_class_id is null or e.class_id = target_class_id)
      and (target_section_id is null or e.section_id = target_section_id)
      and (target_teacher_id is null or exists (
        select 1 from public.teacher_subject_assignments a
        where a.teacher_id = target_teacher_id and a.academic_year_id = y.id and a.class_id = e.class_id
          and (a.section_id is null or a.section_id = e.section_id)
      ))
      and (
        (roles ? 'student' and s.profile_id = actor_id
          and app_private.has_school_roles(p_school_id, array['student']::public.app_role[]))
        or (roles ? 'parent'
          and app_private.has_school_roles(p_school_id, array['parent']::public.app_role[])
          and exists (
            select 1
            from public.student_parents link
            join public.parents p on p.id = link.parent_id and p.school_id = s.school_id
            where link.student_id = s.id and p.profile_id = actor_id
          ))
      )
  );
end;
$$;
revoke all on function app_private.can_read_notice_audience(uuid, jsonb, timestamptz)
from public, anon, authenticated, service_role;
grant execute on function app_private.can_read_notice_audience(uuid, jsonb, timestamptz) to authenticated;

do $family_live_patches$
declare definition text; signature text;
begin
  signature := 'app_private.get_family_timetable(uuid)';
  definition := pg_get_functiondef(to_regprocedure(signature));
  if position('if not found then raise exception ''You cannot view this student timetable.''' in definition) = 0 then
    raise exception 'Review get_family_timetable before adding the live-session check.';
  end if;
  definition := replace(definition, 'if not found then raise exception ''You cannot view this student timetable.''',
    'if not found or not app_private.has_live_school_session() then raise exception ''You cannot view this student timetable.''');
  execute definition;

  signature := 'app_private.eligible_guardian_absence_alerts(uuid)';
  definition := pg_get_functiondef(to_regprocedure(signature));
  if position('guardian.profile_id = (select auth.uid())' in definition) = 0 then
    raise exception 'Review eligible_guardian_absence_alerts before adding the live-session check.';
  end if;
  definition := replace(definition, 'guardian.profile_id = (select auth.uid())',
    'guardian.profile_id = (select auth.uid()) and (select app_private.has_live_school_session())');
  execute definition;
end;
$family_live_patches$;

-- Teacher-written notices cannot be dated before now: the audience year is resolved from published_at.
create function app_private.guard_teacher_notice_date()
returns trigger language plpgsql security invoker set search_path = ''
as $function$
begin
  if current_user in ('authenticated', 'anon')
    and new.published_at is not null
    and (tg_op = 'INSERT' or new.published_at is distinct from old.published_at)
    and new.published_at < pg_catalog.statement_timestamp() - interval '30 minutes'
    and not app_private.has_school_roles(new.school_id, array['school_admin', 'principal']::public.app_role[]) then
    raise exception 'A teacher notice cannot be dated in the past. Publish it now or schedule it.' using errcode = '42501';
  end if;
  return new;
end;
$function$;
revoke all on function app_private.guard_teacher_notice_date() from public, anon, authenticated, service_role;
create trigger guard_teacher_notice_date before insert or update of published_at on public.notices
for each row execute function app_private.guard_teacher_notice_date();

do $postcondition$
begin
  if pg_get_functiondef('app_private.can_read_notice_audience(uuid,jsonb,timestamptz)'::regprocedure) !~ 'has_live_school_session'
    or pg_get_functiondef('app_private.get_family_timetable(uuid)'::regprocedure) !~ 'has_live_school_session'
    or pg_get_functiondef('app_private.eligible_guardian_absence_alerts(uuid)'::regprocedure) !~ 'has_live_school_session'
    or pg_get_functiondef('public.consume_auth_endpoint_attempt(text,text,text)'::regprocedure) !~ 'subject-ip:'
    or not exists (select 1 from pg_trigger where tgname = 'guard_teacher_notice_date' and tgrelid = 'public.notices'::regclass) then
    raise exception 'audit run 1 hardening did not apply';
  end if;
end;
$postcondition$;

notify pgrst, 'reload schema';
commit;
