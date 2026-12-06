begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

drop policy admin_hr_employees_all on public.hr_employees;
drop policy hr_employees_school_admin_all on public.hr_employees;
drop policy admin_hr_payroll_all on public.hr_payroll;
drop policy hr_payroll_school_admin_all on public.hr_payroll;
drop policy admin_leave_requests_all on public.staff_leave_requests;
drop policy staff_leave_school_admin_all on public.staff_leave_requests;
revoke all on public.hr_employees, public.hr_payroll, public.staff_leave_requests from public, anon, authenticated;

create index school_hr_employee_list on public.hr_employees(school_id, full_name, id);
create index school_hr_payroll_period on public.hr_payroll(school_id, payroll_month, id);
create index school_staff_leave_list on public.staff_leave_requests(school_id, created_at desc, id desc);
create index own_staff_leave_list on public.staff_leave_requests(school_id, requested_by, created_at desc, id desc);

create function app_private.list_school_hr_employees(p_school_id uuid, p_query text, p_offset integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.gate_office_actor(p_school_id);
  if p_offset is null or p_offset < 0 or char_length(p_query) > 120 then
    raise exception 'Enter a valid search and page.' using errcode = '22023';
  end if;
  return (select jsonb_agg(to_jsonb(e) order by e.full_name, e.id) from (
    select id, employee_id, full_name, department, designation, salary, status, updated_at
    from public.hr_employees
    where school_id = p_school_id and (coalesce(p_query, '') = ''
      or strpos(lower(full_name), lower(p_query)) > 0 or strpos(lower(employee_id), lower(p_query)) > 0)
    order by full_name, id limit 26 offset p_offset
  ) e);
end;
$$;

create function app_private.save_school_hr_employee(p_school_id uuid, p_id uuid, p_employee_id text, p_full_name text,
  p_department text, p_designation text, p_salary numeric, p_status text, p_expected_updated_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare
  employee public.hr_employees;
  employee_code text := btrim(p_employee_id);
  employee_name text := btrim(p_full_name);
begin
  perform app_private.gate_office_actor(p_school_id);
  if p_id is null or employee_code is null or char_length(employee_code) not between 1 and 40
    or employee_name is null or char_length(employee_name) not between 1 and 120
    or char_length(p_department) > 100 or char_length(p_designation) > 100
    or p_salary is null or p_salary not between 0 and 9999999999.99 or p_salary <> round(p_salary, 2)
    or p_status is null or p_status not in ('active', 'inactive', 'on_leave') then
    raise exception 'Enter valid employee details and a salary with up to two decimal places.' using errcode = '22023';
  end if;
  if p_expected_updated_at is null then
    insert into public.hr_employees(id, school_id, employee_id, full_name, department, designation, salary, status)
      values(p_id, p_school_id, employee_code, employee_name, p_department, p_designation, p_salary, p_status)
      on conflict (id) do nothing;
    if found then return; end if;
  end if;
  select * into employee from public.hr_employees where id = p_id and school_id = p_school_id for update;
  if not found then raise exception 'The employee is unavailable.' using errcode = 'PT409'; end if;
  if row(employee.employee_id, employee.full_name, employee.department, employee.designation, employee.salary, employee.status)
    is not distinct from row(employee_code, employee_name, p_department, p_designation, p_salary, p_status) then return; end if;
  if employee.updated_at is distinct from p_expected_updated_at then
    raise exception 'This employee record changed. Reload it before editing.' using errcode = 'PT409';
  end if;
  update public.hr_employees set employee_id = employee_code, full_name = employee_name, department = p_department,
    designation = p_designation, salary = p_salary, status = p_status where id = p_id;
exception when unique_violation then
  raise exception 'That employee code is already in use.' using errcode = 'PT409';
end;
$$;

create function app_private.list_school_hr_payroll(p_school_id uuid, p_month date, p_offset integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.gate_office_actor(p_school_id);
  if p_month is null or not isfinite(p_month) or extract(day from p_month) <> 1 or p_offset is null or p_offset < 0 then
    raise exception 'Choose a valid payroll month.' using errcode = '22023';
  end if;
  return (select jsonb_agg(to_jsonb(pay) order by pay.id) from (
    select p.id, p.employee_id, e.full_name, p.gross_salary, p.deductions, p.net_salary, p.status, p.updated_at
    from public.hr_payroll p join public.hr_employees e on e.id = p.employee_id and e.school_id = p.school_id
    where p.school_id = p_school_id and p.payroll_month >= p_month and p.payroll_month < p_month + interval '1 month'
    order by p.id limit 26 offset p_offset
  ) pay);
end;
$$;

create function app_private.save_school_hr_payroll(p_school_id uuid, p_id uuid, p_employee_id uuid, p_month date,
  p_gross numeric, p_deductions numeric, p_expected_updated_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := app_private.gate_office_actor(p_school_id);
  payroll public.hr_payroll;
begin
  if p_id is null or p_employee_id is null or p_month is null or p_month not between date '1900-01-01' and date '9999-12-01'
    or extract(day from p_month) <> 1 or p_gross is null or p_gross not between 0 and 9999999999.99
    or p_gross <> round(p_gross, 2) or p_deductions is null or p_deductions not between 0 and p_gross
    or p_deductions <> round(p_deductions, 2) then
    raise exception 'Enter a valid month, gross amount and deductions up to the gross amount.' using errcode = '22023';
  end if;
  -- A row lock serializes this employee's monthly creation, including legacy day-of-month entries.
  perform 1 from public.hr_employees where id = p_employee_id and school_id = p_school_id
    and (p_expected_updated_at is not null or status = 'active') for update;
  if not found then raise exception 'Choose an available employee.' using errcode = '22023'; end if;
  select * into payroll from public.hr_payroll where id = p_id and school_id = p_school_id
    and employee_id = p_employee_id and payroll_month >= p_month and payroll_month < p_month + interval '1 month' for update;
  if found then
    if p_expected_updated_at is null and payroll.created_by is distinct from actor then
      raise exception 'This payroll record already exists.' using errcode = 'PT409';
    end if;
    if payroll.gross_salary = p_gross and payroll.deductions = p_deductions then return; end if;
    if payroll.status <> 'draft' or payroll.updated_at is distinct from p_expected_updated_at then
      raise exception 'This payroll record changed. Reload it before editing.' using errcode = 'PT409';
    end if;
    update public.hr_payroll set gross_salary = p_gross, deductions = p_deductions where id = p_id;
  else
    if p_expected_updated_at is not null or exists (select 1 from public.hr_payroll
      where employee_id = p_employee_id and payroll_month >= p_month and payroll_month < p_month + interval '1 month') then
      raise exception 'This employee already has a payroll record for that month.' using errcode = 'PT409';
    end if;
    insert into public.hr_payroll(id, school_id, employee_id, payroll_month, gross_salary, deductions, created_by)
      values(p_id, p_school_id, p_employee_id, p_month, p_gross, p_deductions, actor);
  end if;
exception when unique_violation then
  raise exception 'This payroll record already exists.' using errcode = 'PT409';
end;
$$;

create function app_private.transition_school_hr_payroll(p_school_id uuid, p_id uuid, p_status text, p_expected_updated_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare
  payroll public.hr_payroll;
begin
  perform app_private.gate_office_actor(p_school_id);
  select p.* into payroll from public.hr_payroll p join public.hr_employees e
    on e.id = p.employee_id and e.school_id = p.school_id
    where p.id = p_id and p.school_id = p_school_id for update of p;
  if not found or p_status is null or p_status not in ('processed', 'paid') then
    raise exception 'Choose an available payroll record and action.' using errcode = '22023';
  end if;
  if payroll.updated_at is distinct from p_expected_updated_at or not (
    (payroll.status = 'draft' and p_status = 'processed') or (payroll.status = 'processed' and p_status = 'paid')) then
    raise exception 'This payroll record changed. Reload it before updating the status.' using errcode = 'PT409';
  end if;
  update public.hr_payroll set status = p_status, paid_at = case when p_status = 'paid' then statement_timestamp() end where id = p_id;
end;
$$;

create function app_private.staff_leave_teacher() returns public.teachers
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  teacher public.teachers;
begin
  if not app_private.has_live_school_session() or not app_private.staff_mfa_allowed() then
    raise exception 'Sign in to an active school account.' using errcode = '42501';
  end if;
  select t.* into teacher from public.teachers t
    join public.profiles p on p.id = t.profile_id and p.school_id = t.school_id and p.is_active
    join public.schools s on s.id = t.school_id and s.is_active
    join public.user_roles r on r.user_id = p.id and r.school_id = s.id and r.role = 'teacher'
    where t.profile_id = actor order by t.id limit 1 for share of t, p, s, r;
  if not found then raise exception 'Your teacher record is unavailable.' using errcode = '42501'; end if;
  return teacher;
end;
$$;

create function app_private.list_school_staff_leave(p_school_id uuid, p_offset integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  scoped_school uuid := p_school_id;
  teacher_id uuid;
begin
  if p_school_id is null then
    select t.school_id, t.profile_id into scoped_school, teacher_id from app_private.staff_leave_teacher() t;
  else
    perform app_private.gate_office_actor(p_school_id);
  end if;
  if p_offset is null or p_offset < 0 then raise exception 'Choose a valid page.' using errcode = '22023'; end if;
  return (select jsonb_agg(to_jsonb(r) order by r.created_at desc, r.id desc) from (
    select l.id, l.requested_by, l.leave_type, l.from_date, l.to_date, l.reason, l.status, l.review_note, l.created_at,
      coalesce(e.full_name, p.full_name, 'Staff member') as full_name
    from public.staff_leave_requests l
    left join public.hr_employees e on e.id = l.employee_id and e.school_id = scoped_school
    left join public.profiles p on p.id = l.requested_by and p.school_id = scoped_school
    where l.school_id = scoped_school and (p_school_id is not null or l.requested_by = teacher_id)
    order by l.created_at desc, l.id desc limit 26 offset p_offset
  ) r);
end;
$$;

create function app_private.submit_school_staff_leave(p_id uuid, p_type text, p_from date, p_to date, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  teacher public.teachers := app_private.staff_leave_teacher();
  request public.staff_leave_requests;
  reason_text text := btrim(p_reason);
begin
  if p_id is null or p_type is null or p_type not in ('casual', 'sick', 'other') or p_from is null or p_to is null
    or p_from not between date '1900-01-01' and date '9999-12-31' or p_to not between p_from and date '9999-12-31'
    or reason_text is null or char_length(reason_text) not between 1 and 1000 then
    raise exception 'Enter a leave type, date range and reason.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('staff-leave:' || teacher.profile_id::text, 0));
  select * into request from public.staff_leave_requests where id = p_id;
  if found then
    if request.school_id = teacher.school_id and request.requested_by = teacher.profile_id and
      row(request.leave_type, request.from_date, request.to_date, request.reason) = row(p_type, p_from, p_to, reason_text) then return; end if;
    raise exception 'This request could not be saved.' using errcode = 'PT409';
  end if;
  if exists (select 1 from public.staff_leave_requests where school_id = teacher.school_id and requested_by = teacher.profile_id
    and status in ('pending', 'approved') and from_date <= p_to and to_date >= p_from) then
    raise exception 'A pending or approved request already covers these dates.' using errcode = 'PT409';
  end if;
  insert into public.staff_leave_requests(id, school_id, employee_id, requested_by, leave_type, from_date, to_date, reason)
    values(p_id, teacher.school_id, (select e.id from public.hr_employees e where e.school_id = teacher.school_id
      and e.employee_id = teacher.employee_id and e.status <> 'inactive'), teacher.profile_id, p_type, p_from, p_to, reason_text);
exception when unique_violation then
  raise exception 'This request could not be saved.' using errcode = 'PT409';
end;
$$;

create function app_private.decide_school_staff_leave(p_school_id uuid, p_id uuid, p_status text, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  scoped_school uuid := p_school_id;
  teacher public.teachers;
begin
  if p_school_id is null then
    teacher := app_private.staff_leave_teacher();
    actor := teacher.profile_id;
    scoped_school := teacher.school_id;
    if p_status is distinct from 'cancelled' or p_note is not null then
      raise exception 'Teachers can cancel their own pending requests.' using errcode = '42501';
    end if;
  else
    actor := app_private.gate_office_actor(p_school_id);
    if p_status is null or p_status not in ('approved', 'rejected') or char_length(p_note) > 1000
      or (p_status = 'rejected' and nullif(btrim(p_note), '') is null) then
      raise exception 'Choose a decision and enter a reason when rejecting.' using errcode = '22023';
    end if;
  end if;
  update public.staff_leave_requests set status = p_status, review_note = nullif(btrim(p_note), ''),
    reviewed_by = case when p_status <> 'cancelled' then actor end,
    reviewed_at = case when p_status <> 'cancelled' then statement_timestamp() end
    where id = p_id and school_id = scoped_school and status = 'pending' and ((p_status = 'cancelled' and requested_by = actor)
      or (p_status <> 'cancelled' and requested_by is distinct from actor));
  if not found then raise exception 'This pending request cannot be changed.' using errcode = 'PT409'; end if;
end;
$$;

create function public.list_school_hr_employees(p_school_id uuid, p_query text, p_offset integer)
returns jsonb language sql security invoker set search_path = ''
as $$ select app_private.list_school_hr_employees(p_school_id, p_query, p_offset); $$;
create function public.save_school_hr_employee(p_school_id uuid, p_id uuid, p_employee_id text, p_full_name text,
  p_department text, p_designation text, p_salary numeric, p_status text, p_expected_updated_at timestamptz)
returns void language sql security invoker set search_path = ''
as $$ select app_private.save_school_hr_employee(p_school_id, p_id, p_employee_id, p_full_name, p_department,
  p_designation, p_salary, p_status, p_expected_updated_at); $$;
create function public.list_school_hr_payroll(p_school_id uuid, p_month date, p_offset integer)
returns jsonb language sql security invoker set search_path = ''
as $$ select app_private.list_school_hr_payroll(p_school_id, p_month, p_offset); $$;
create function public.save_school_hr_payroll(p_school_id uuid, p_id uuid, p_employee_id uuid, p_month date,
  p_gross numeric, p_deductions numeric, p_expected_updated_at timestamptz)
returns void language sql security invoker set search_path = ''
as $$ select app_private.save_school_hr_payroll(p_school_id, p_id, p_employee_id, p_month, p_gross,
  p_deductions, p_expected_updated_at); $$;
create function public.transition_school_hr_payroll(p_school_id uuid, p_id uuid, p_status text, p_expected_updated_at timestamptz)
returns void language sql security invoker set search_path = ''
as $$ select app_private.transition_school_hr_payroll(p_school_id, p_id, p_status, p_expected_updated_at); $$;
create function public.list_school_staff_leave(p_school_id uuid, p_offset integer)
returns jsonb language sql security invoker set search_path = ''
as $$ select app_private.list_school_staff_leave(p_school_id, p_offset); $$;
create function public.submit_school_staff_leave(p_id uuid, p_type text, p_from date, p_to date, p_reason text)
returns void language sql security invoker set search_path = ''
as $$ select app_private.submit_school_staff_leave(p_id, p_type, p_from, p_to, p_reason); $$;
create function public.decide_school_staff_leave(p_school_id uuid, p_id uuid, p_status text, p_note text)
returns void language sql security invoker set search_path = ''
as $$ select app_private.decide_school_staff_leave(p_school_id, p_id, p_status, p_note); $$;

revoke all on function app_private.staff_leave_teacher() from public, anon, authenticated;
do $$
declare signature text;
begin
  foreach signature in array array[
    'list_school_hr_employees(uuid,text,integer)', 'save_school_hr_employee(uuid,uuid,text,text,text,text,numeric,text,timestamptz)',
    'list_school_hr_payroll(uuid,date,integer)', 'save_school_hr_payroll(uuid,uuid,uuid,date,numeric,numeric,timestamptz)',
    'transition_school_hr_payroll(uuid,uuid,text,timestamptz)', 'list_school_staff_leave(uuid,integer)',
    'submit_school_staff_leave(uuid,text,date,date,text)', 'decide_school_staff_leave(uuid,uuid,text,text)'
  ] loop
    execute 'revoke all on function app_private.' || signature || ' from public, anon, authenticated';
    execute 'revoke all on function public.' || signature || ' from public, anon, authenticated';
    execute 'grant execute on function app_private.' || signature || ' to authenticated';
    execute 'grant execute on function public.' || signature || ' to authenticated';
  end loop;
end;
$$;
commit;
