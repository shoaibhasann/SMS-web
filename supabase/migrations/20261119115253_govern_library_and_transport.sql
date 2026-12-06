begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- The restored timestamp triggers need a column. Existing rows have no known last edit time.
alter table public.library_books add column revision integer not null default 1,
  add column updated_at timestamptz, alter column updated_at set default now();
alter table public.library_issues add column updated_at timestamptz, alter column updated_at set default now();
alter table public.transport_vehicles add column revision integer not null default 1;
alter table public.transport_routes add column revision integer not null default 1,
  add column updated_at timestamptz, alter column updated_at set default now(),
  add column vehicle_id uuid references public.transport_vehicles(id),
  add column stops text[];
alter table public.transport_assignments drop constraint transport_assignments_route_id_student_id_key;

create index library_issues_open_book on public.library_issues(book_id) where returned_at is null;
create index library_issues_pupil_page on public.library_issues(student_id, issued_at desc, id desc);
create index transport_assignments_pupil on public.transport_assignments(student_id, start_date desc, id desc);
create index transport_assignments_route on public.transport_assignments(route_id);
create index transport_allocations_pupil on public.transport_allocations(school_id, student_id);
create index transport_allocations_route on public.transport_allocations(route_id) where status = 'active';
create unique index transport_routes_linked_vehicle on public.transport_routes(vehicle_id) where vehicle_id is not null;

-- Keep the governed legacy office SELECT policies and close the remaining raw writes.
revoke insert, update, delete, truncate, references, trigger on public.library_books, public.library_issues,
  public.transport_routes, public.transport_assignments from public, anon, authenticated, service_role;
drop policy if exists transport_allocations_school_admin_all on public.transport_allocations;
drop policy if exists transport_vehicles_school_admin_all on public.transport_vehicles;
revoke all on public.transport_allocations, public.transport_vehicles from public, anon, authenticated, service_role;

create function app_private.school_operations_today()
returns date language sql stable set search_path = ''
as $$select (statement_timestamp() at time zone 'Asia/Kolkata')::date;$$;

create function app_private.school_operations_page(p_offset integer, p_limit integer)
returns void language plpgsql set search_path = ''
as $$begin
  if p_limit is null or p_limit not between 1 and 100 or p_offset is null or p_offset not between 0 and 1000000 then
    raise exception 'Choose a valid page.' using errcode = '22023';
  end if;
end;$$;

create function app_private.school_operations_rows(p_name text, p_values jsonb[], p_limit integer)
returns jsonb language sql immutable set search_path = ''
as $$select jsonb_build_object(p_name, coalesce(to_jsonb(p_values[:p_limit]), '[]'::jsonb),
  p_name || '_has_more', coalesce(cardinality(p_values) > p_limit, false));$$;

create function app_private.school_operations_family(p_role text, p_student_id uuid)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare school uuid := app_private.family_notification_student_school(p_role, p_student_id);
begin
  if not app_private.staff_mfa_allowed()
    or not exists (select 1 from public.schools where id = school and is_active) then
    raise exception 'Current family school access is required.' using errcode = '42501';
  end if;
  return school;
end;
$$;

create function app_private.school_library_book(p_book public.library_books)
returns jsonb language sql stable set search_path = ''
as $$select jsonb_build_object('id', p_book.id, 'isbn', p_book.isbn, 'title', p_book.title, 'author', p_book.author,
  'category', p_book.category, 'total_copies', p_book.total_copies, 'available_copies', p_book.available_copies,
  'revision', p_book.revision);$$;

create function app_private.school_library_issue(p_issue public.library_issues, p_title text, p_author text)
returns jsonb language sql stable set search_path = '' set timezone = 'UTC'
as $$select jsonb_build_object('id', p_issue.id, 'book_id', p_issue.book_id, 'title', p_title, 'author', p_author,
  'issued_at', p_issue.issued_at, 'due_date', p_issue.due_date, 'returned_at', p_issue.returned_at, 'fine', p_issue.fine,
  'status', case when p_issue.returned_at is not null then 'returned'
    when p_issue.due_date < app_private.school_operations_today() then 'overdue' else 'issued' end);$$;

create function app_private.school_library_office_issue(p_issue public.library_issues)
returns jsonb language sql stable set search_path = ''
as $$select app_private.school_library_issue(p_issue, b.title, b.author)
  || jsonb_build_object('student_id', s.id, 'student_name', case when s.id is not null
    then concat_ws(' ', s.first_name, nullif(s.middle_name, ''), nullif(s.last_name, '')) end)
  from public.library_books b
  left join public.students s on s.id = p_issue.student_id and s.school_id = p_issue.school_id
  where b.id = p_issue.book_id and b.school_id = p_issue.school_id;$$;

create function app_private.get_school_library(p_school_id uuid, p_offset integer, p_limit integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$begin
  perform app_private.gate_office_actor(p_school_id);
  perform app_private.school_operations_page(p_offset, p_limit);
  return
    (select app_private.school_operations_rows('books', array_agg(app_private.school_library_book(b.book) order by b.title, b.id), p_limit)
      from (select book, book.title, book.id from public.library_books book where book.school_id = p_school_id
        order by book.title, book.id offset p_offset limit p_limit + 1) b)
    || (select app_private.school_operations_rows('issues', array_agg(app_private.school_library_office_issue(i.issue)
      order by i.issued_at desc, i.id desc), p_limit)
      from (select i as issue, i.issued_at, i.id from public.library_issues i
        join public.library_books b on b.id = i.book_id and b.school_id = i.school_id
        where i.school_id = p_school_id order by i.issued_at desc, i.id desc offset p_offset limit p_limit + 1) i);
end;$$;

create function app_private.get_family_library(p_role text, p_student_id uuid, p_limit integer, p_offset integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare school uuid := app_private.school_operations_family(p_role, p_student_id); rows jsonb[];
begin
  perform app_private.school_operations_page(p_offset, p_limit);
  select array_agg(app_private.school_library_issue(i.issue, b.title, b.author) order by i.issued_at desc, i.id desc) into rows
  from (select i as issue, i.issued_at, i.id, i.book_id from public.library_issues i
    join public.library_books match on match.id = i.book_id and match.school_id = school
    where i.student_id = p_student_id and i.school_id = school
    order by i.issued_at desc, i.id desc offset p_offset limit p_limit + 1) i
  join public.library_books b on b.id = i.book_id and b.school_id = school;
  return jsonb_build_object('user_id', auth.uid(), 'school_id', school, 'student_id', p_student_id,
    'loans', coalesce(to_jsonb(rows[:p_limit]), '[]'::jsonb), 'has_more', coalesce(cardinality(rows) > p_limit, false));
end;
$$;

create function app_private.save_school_library_book(p_school_id uuid, p_book_id uuid, p_title text, p_author text,
  p_isbn text, p_category text, p_total_copies integer, p_expected_revision integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  title_value text := nullif(btrim(p_title), '');
  author_value text := nullif(btrim(p_author), '');
  isbn_value text := nullif(btrim(p_isbn), '');
  category_value text := nullif(btrim(p_category), '');
  book public.library_books;
  occupied bigint;
begin
  perform app_private.gate_office_actor(p_school_id);
  if p_book_id is null or title_value is null or char_length(title_value) > 180
    or char_length(author_value) > 120 or char_length(isbn_value) > 32 or char_length(category_value) > 100
    or concat(title_value, author_value, isbn_value, category_value) ~ '[[:cntrl:]]'
    or p_total_copies is null or p_total_copies not between 0 and 100000
    or p_expected_revision < 1 then
    raise exception 'Enter a book title and a valid catalogue quantity.' using errcode = '22023';
  end if;
  if p_expected_revision is null then
    insert into public.library_books(id, school_id, title, author, isbn, category, total_copies, available_copies)
    values(p_book_id, p_school_id, title_value, author_value, isbn_value, category_value, p_total_copies, p_total_copies)
    on conflict (id) do nothing returning * into book;
    if not found then
      select * into book from public.library_books where id = p_book_id and school_id = p_school_id
        and (title, author, isbn, category, total_copies) is not distinct from
          (title_value, author_value, isbn_value, category_value, p_total_copies);
      if not found then raise exception 'This book ID already records a different book.' using errcode = 'PT409'; end if;
    end if;
  else
    select * into book from public.library_books where id = p_book_id and school_id = p_school_id for update;
    if found and book.revision::bigint - 1 = p_expected_revision
      and (book.title, book.author, book.isbn, book.category, book.total_copies) is not distinct from
        (title_value, author_value, isbn_value, category_value, p_total_copies) then
      return app_private.school_library_book(book);
    end if;
    if book.revision is distinct from p_expected_revision then
      raise exception 'The catalogue changed. Reload the book.' using errcode = 'PT409';
    end if;
    select greatest(book.total_copies::bigint - book.available_copies, count(*)) into occupied
      from public.library_issues where book_id = book.id and school_id = p_school_id and returned_at is null;
    if p_total_copies < occupied then
      raise exception 'The total cannot be lower than the unavailable copies.' using errcode = 'PT409';
    end if;
    update public.library_books set title = title_value, author = author_value, isbn = isbn_value, category = category_value,
      total_copies = p_total_copies, available_copies = p_total_copies - occupied, revision = revision + 1
      where id = book.id returning * into book;
  end if;
  return app_private.school_library_book(book);
end;
$$;

create function app_private.issue_school_library_book(p_school_id uuid, p_issue_id uuid, p_book_id uuid,
  p_student_id uuid, p_due_date date)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare book public.library_books; loan public.library_issues; open_count integer;
begin
  perform app_private.gate_office_actor(p_school_id);
  if p_issue_id is null or p_book_id is null or p_student_id is null or p_due_date is null or not isfinite(p_due_date)
    or p_due_date > date '9999-12-31' then
    raise exception 'Choose a book, student and due date.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('library-issue:' || p_issue_id::text, 0));
  select * into loan from public.library_issues where id = p_issue_id;
  if found then
    if (loan.school_id, loan.book_id, loan.student_id, loan.due_date) is distinct from
        (p_school_id, p_book_id, p_student_id, p_due_date) then
      raise exception 'This issue ID already records a different loan.' using errcode = 'PT409';
    end if;
    return app_private.school_library_office_issue(loan);
  end if;
  if p_due_date < app_private.school_operations_today() then
    raise exception 'Choose a due date of today or later.' using errcode = '22023';
  end if;
  perform 1 from public.students where id = p_student_id and school_id = p_school_id and status = 'active' for share;
  if not found then raise exception 'Choose an active student at this school.' using errcode = '22023'; end if;
  select * into book from public.library_books where id = p_book_id and school_id = p_school_id for update;
  if not found then raise exception 'The book is unavailable.' using errcode = 'PT409'; end if;
  select count(*)::integer into open_count from public.library_issues
    where book_id = book.id and school_id = p_school_id and returned_at is null;
  if least(book.available_copies, book.total_copies - open_count) <= 0 then
    raise exception 'No copy is available to issue.' using errcode = 'PT409';
  end if;
  insert into public.library_issues(id, school_id, book_id, student_id, due_date)
    values(p_issue_id, p_school_id, book.id, p_student_id, p_due_date) returning * into loan;
  update public.library_books set available_copies = least(book.available_copies, book.total_copies - open_count) - 1
    where id = book.id;
  return app_private.school_library_office_issue(loan);
end;
$$;

create function app_private.return_school_library_book(p_school_id uuid, p_issue_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare loan public.library_issues; book public.library_books; open_count integer;
begin
  perform app_private.gate_office_actor(p_school_id);
  select * into loan from public.library_issues where id = p_issue_id and school_id = p_school_id;
  if not found then raise exception 'The loan is unavailable.' using errcode = 'PT409'; end if;
  select * into book from public.library_books where id = loan.book_id and school_id = p_school_id for update;
  if not found then raise exception 'The loan is unavailable.' using errcode = 'PT409'; end if;
  update public.library_issues set returned_at = clock_timestamp()
    where id = p_issue_id and school_id = p_school_id and returned_at is null returning * into loan;
  if found then
    select count(*)::integer into open_count from public.library_issues
      where book_id = book.id and school_id = p_school_id and returned_at is null;
    update public.library_books set available_copies = greatest(0, least(book.available_copies::bigint + 1, book.total_copies - open_count))
      where id = book.id;
  else
    select * into loan from public.library_issues where id = p_issue_id and school_id = p_school_id;
  end if;
  return app_private.school_library_office_issue(loan);
end;
$$;

alter table public.transport_allocations add column end_date date;

create function app_private.school_transport_vehicle(p_vehicle public.transport_vehicles)
returns jsonb language sql stable set search_path = ''
as $$select jsonb_build_object('id', p_vehicle.id, 'vehicle_number', p_vehicle.vehicle_number,
  'vehicle_type', p_vehicle.vehicle_type, 'capacity', p_vehicle.capacity, 'driver_name', p_vehicle.driver_name,
  'status', p_vehicle.status, 'revision', p_vehicle.revision);$$;

create function app_private.school_transport_route(p_route public.transport_routes)
returns jsonb language sql stable set search_path = ''
as $$
  select jsonb_build_object('id', p_route.id, 'name', p_route.name, 'vehicle_id', v.id,
    'vehicle_number', coalesce(v.vehicle_number, p_route.vehicle_no), 'revision', p_route.revision,
    'stops', coalesce(p_route.stops, (
      select array_agg(stop.name order by stop.position) filter (where stop.name is not null)
      from (
        select position, case jsonb_typeof(item) when 'string' then item #>> '{}'
          when 'object' then coalesce(item->>'name', item->>'stop_name') end as name
        from jsonb_array_elements(case when jsonb_typeof(p_route.route_details) = 'array'
          then p_route.route_details else '[]'::jsonb end) with ordinality as legacy(item, position)
      ) stop
    ), '{}'::text[]))
  from (select 1) base left join public.transport_vehicles v
    on v.id = p_route.vehicle_id and v.school_id = p_route.school_id;
$$;

create function app_private.school_transport_rows(p_school_id uuid, p_student_id uuid)
returns table(id uuid, source text, student_id uuid, student_name text, route_id uuid, route_name text,
  vehicle_number text, pickup_stop text, drop_stop text, start_date date, end_date date, status text)
language sql stable set search_path = ''
as $$
  select a.id, 'assignment', s.id, concat_ws(' ', s.first_name, nullif(s.middle_name, ''), nullif(s.last_name, '')),
    r.id, r.name, coalesce(v.vehicle_number, r.vehicle_no), a.pickup_stop, a.drop_stop, a.start_date, a.end_date,
    case when a.end_date <= app_private.school_operations_today() or a.end_date = a.start_date then 'ended'
      when a.start_date > app_private.school_operations_today() then 'upcoming' else 'active' end
  from public.transport_assignments a
  join public.transport_routes r on r.id = a.route_id and r.school_id = p_school_id
  join public.students s on s.id = a.student_id and s.school_id = p_school_id
  left join public.transport_vehicles v on v.id = r.vehicle_id and v.school_id = p_school_id
  where p_student_id is null or a.student_id = p_student_id
  union all
  select a.id, 'allocation', s.id, concat_ws(' ', s.first_name, nullif(s.middle_name, ''), nullif(s.last_name, '')),
    r.id, r.name, coalesce(v.vehicle_number, r.vehicle_no), a.stop_name, null,
    (a.created_at at time zone 'Asia/Kolkata')::date, a.end_date,
    case when a.status = 'active' then 'active' else 'ended' end
  from public.transport_allocations a
  join public.students s on s.id = a.student_id and s.school_id = a.school_id
  left join public.transport_routes r on r.id = a.route_id and r.school_id = a.school_id
  left join public.transport_vehicles v on v.id = r.vehicle_id and v.school_id = a.school_id
  where a.school_id = p_school_id and (p_student_id is null or a.student_id = p_student_id);
$$;

create function app_private.get_school_transport(p_school_id uuid, p_offset integer, p_limit integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$begin
  perform app_private.gate_office_actor(p_school_id);
  perform app_private.school_operations_page(p_offset, p_limit);
  return
    (select app_private.school_operations_rows('routes', array_agg(app_private.school_transport_route(r.route) order by r.name, r.id), p_limit)
      from (select route, route.name, route.id from public.transport_routes route where route.school_id = p_school_id
        order by route.name, route.id offset p_offset limit p_limit + 1) r)
    || (select app_private.school_operations_rows('vehicles',
      array_agg(app_private.school_transport_vehicle(v.vehicle) order by v.vehicle_number, v.id), p_limit)
      from (select vehicle, vehicle.vehicle_number, vehicle.id from public.transport_vehicles vehicle where vehicle.school_id = p_school_id
        order by vehicle.vehicle_number, vehicle.id offset p_offset limit p_limit + 1) v)
    || (select app_private.school_operations_rows('assignments', array_agg(to_jsonb(a)
       order by a.start_date desc nulls last, a.id desc, a.source), p_limit)
      from (select * from app_private.school_transport_rows(p_school_id, null)
        order by start_date desc nulls last, id desc, source offset p_offset limit p_limit + 1) a);
end;$$;

create function app_private.get_family_transport(p_role text, p_student_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare school uuid := app_private.school_operations_family(p_role, p_student_id);
begin
  return jsonb_build_object('user_id', auth.uid(), 'school_id', school, 'student_id', p_student_id,
    'assignments', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'route_id', a.route_id, 'route_name', a.route_name,
        'vehicle_number', a.vehicle_number, 'pickup_stop', a.pickup_stop, 'drop_stop', a.drop_stop,
        'start_date', a.start_date) order by a.start_date desc nulls last, a.id desc, a.source)
      from app_private.school_transport_rows(school, p_student_id) a where a.status = 'active'
    ), '[]'::jsonb));
end;
$$;

create function app_private.school_transport_manage(p_school_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$begin
  perform app_private.gate_office_actor(p_school_id);
  -- Assignment, route and vehicle changes share one capacity decision per school.
  perform pg_advisory_xact_lock(hashtextextended('school-transport:' || p_school_id::text, 0));
end;$$;

create function app_private.school_transport_occupied(p_school_id uuid, p_route_id uuid)
returns bigint language sql stable set search_path = ''
as $$
  select (select count(*) from public.transport_assignments a
    join public.students s on s.id = a.student_id and s.school_id = p_school_id
    where a.route_id = p_route_id and (a.end_date is null
      or (a.end_date > app_private.school_operations_today() and a.end_date is distinct from a.start_date)))
  + (select count(*) from public.transport_allocations a
    join public.students s on s.id = a.student_id and s.school_id = a.school_id
    where a.school_id = p_school_id and a.route_id = p_route_id and a.status = 'active');
$$;

create function app_private.save_school_transport_vehicle(p_school_id uuid, p_vehicle_id uuid, p_vehicle_number text,
  p_vehicle_type text, p_capacity integer, p_driver_name text, p_status text, p_expected_revision integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  number_value text := nullif(upper(btrim(p_vehicle_number)), '');
  type_value text := nullif(btrim(p_vehicle_type), '');
  driver_value text := nullif(btrim(p_driver_name), '');
  vehicle public.transport_vehicles;
  route_id uuid;
begin
  perform app_private.school_transport_manage(p_school_id);
  if p_vehicle_id is null or number_value is null or char_length(number_value) > 32
    or char_length(type_value) > 60 or char_length(driver_value) > 120
    or concat(number_value, type_value, driver_value) ~ '[[:cntrl:]]'
    or p_capacity not between 1 and 200 or p_status is null or p_status not in ('active', 'inactive', 'maintenance')
    or p_expected_revision < 1 then
    raise exception 'Enter a vehicle number, valid status and capacity from 1 to 200 when known.' using errcode = '22023';
  end if;
  if exists(select 1 from public.transport_vehicles where school_id = p_school_id and id <> p_vehicle_id
    and upper(vehicle_number) = number_value) then
    raise exception 'That vehicle number is already registered at this school.' using errcode = 'PT409';
  end if;
  select * into vehicle from public.transport_vehicles where id = p_vehicle_id and school_id = p_school_id;
  if found and (p_expected_revision is null or vehicle.revision::bigint - 1 = p_expected_revision)
    and (vehicle.vehicle_number, vehicle.vehicle_type, vehicle.capacity, vehicle.driver_name, vehicle.status) is not distinct from
      (number_value, type_value, p_capacity, driver_value, p_status) then
    return app_private.school_transport_vehicle(vehicle);
  end if;
  if p_expected_revision is null then
    insert into public.transport_vehicles(id, school_id, vehicle_number, vehicle_type, capacity, driver_name, status)
    values(p_vehicle_id, p_school_id, number_value, type_value, p_capacity, driver_value, p_status)
    on conflict (id) do nothing returning * into vehicle;
    if not found then raise exception 'This vehicle ID already records a different vehicle.' using errcode = 'PT409'; end if;
  else
    if vehicle.revision is distinct from p_expected_revision then
      raise exception 'The vehicle changed. Reload it.' using errcode = 'PT409';
    end if;
    select id into route_id from public.transport_routes where school_id = p_school_id and vehicle_id = vehicle.id;
    if found and coalesce(p_capacity, 0) < app_private.school_transport_occupied(p_school_id, route_id) then
      raise exception 'Capacity cannot be lower than the number of assigned students.' using errcode = 'PT409';
    end if;
    update public.transport_vehicles set vehicle_number = number_value, vehicle_type = type_value, capacity = p_capacity,
      driver_name = driver_value, status = p_status, revision = revision + 1 where id = p_vehicle_id returning * into vehicle;
    update public.transport_routes set vehicle_no = number_value where id = route_id and vehicle_no is distinct from number_value;
  end if;
  return app_private.school_transport_vehicle(vehicle);
end;
$$;

create function app_private.save_school_transport_route(p_school_id uuid, p_route_id uuid, p_name text,
  p_vehicle_id uuid, p_stops text[], p_expected_revision integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  name_value text := nullif(btrim(p_name), '');
  stop_values text[];
  vehicle public.transport_vehicles;
  route public.transport_routes;
begin
  perform app_private.school_transport_manage(p_school_id);
  if p_route_id is null or name_value is null or char_length(name_value) > 120 or name_value ~ '[[:cntrl:]]'
    or p_stops is null or cardinality(p_stops) > 50 or p_expected_revision < 1
    or exists(select 1 from unnest(p_stops) as stop(name) where name is null
      or char_length(btrim(name)) not between 1 and 120 or name ~ '[[:cntrl:]]') then
    raise exception 'Enter a route name and up to 50 valid stops.' using errcode = '22023';
  end if;
  select array(select btrim(name) from unnest(p_stops) with ordinality as stop(name, position) order by position) into stop_values;
  if cardinality(stop_values) <> (select count(distinct lower(name)) from unnest(stop_values) as stop(name)) then
    raise exception 'Choose distinct stop names.' using errcode = '22023';
  end if;
  select * into route from public.transport_routes where id = p_route_id and school_id = p_school_id;
  if found and (p_expected_revision is null or route.revision::bigint - 1 = p_expected_revision)
    and (route.name, route.vehicle_id, route.stops) is not distinct from (name_value, p_vehicle_id, stop_values) then
    return app_private.school_transport_route(route);
  end if;
  if p_expected_revision is not null and route.revision is distinct from p_expected_revision then
    raise exception 'The route changed. Reload it.' using errcode = 'PT409';
  end if;
  if p_vehicle_id is not null then
    select * into vehicle from public.transport_vehicles where id = p_vehicle_id and school_id = p_school_id;
    if not found or (vehicle.status <> 'active' and p_vehicle_id is distinct from route.vehicle_id) then
      raise exception 'Choose an active vehicle at this school.' using errcode = '22023';
    end if;
    if exists(select 1 from public.transport_routes where vehicle_id = p_vehicle_id and id <> p_route_id) then
      raise exception 'This vehicle already serves another route.' using errcode = 'PT409';
    end if;
  end if;
  if p_vehicle_id is distinct from route.vehicle_id
    and coalesce(vehicle.capacity, 0) < app_private.school_transport_occupied(p_school_id, p_route_id) then
    raise exception 'Choose a vehicle with capacity for the assigned students.' using errcode = 'PT409';
  end if;
  if p_expected_revision is null then
    insert into public.transport_routes(id, school_id, name, vehicle_id, vehicle_no, stops, route_details)
    values(p_route_id, p_school_id, name_value, p_vehicle_id, vehicle.vehicle_number, stop_values, to_jsonb(stop_values))
    on conflict (id) do nothing returning * into route;
    if not found then raise exception 'This route ID already records a different route.' using errcode = 'PT409'; end if;
  else
    update public.transport_routes set name = name_value, vehicle_id = p_vehicle_id, stops = stop_values,
      vehicle_no = case when route.vehicle_id is null and p_vehicle_id is null then route.vehicle_no else vehicle.vehicle_number end,
      route_details = case when route.route_details = to_jsonb(route.stops) then to_jsonb(stop_values) else route.route_details end,
      revision = revision + 1 where id = p_route_id returning * into route;
  end if;
  return app_private.school_transport_route(route);
end;
$$;

create function app_private.assign_school_transport(p_school_id uuid, p_assignment_id uuid, p_student_id uuid,
  p_route_id uuid, p_pickup_stop text, p_drop_stop text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  pickup text := nullif(btrim(p_pickup_stop), '');
  dropoff text := nullif(btrim(p_drop_stop), '');
  assignment public.transport_assignments;
  route public.transport_routes;
  vehicle public.transport_vehicles;
begin
  perform app_private.school_transport_manage(p_school_id);
  if p_assignment_id is null or p_student_id is null or p_route_id is null or pickup is null or dropoff is null
    or char_length(pickup) > 120 or char_length(dropoff) > 120 or concat(pickup, dropoff) ~ '[[:cntrl:]]' then
    raise exception 'Choose a student, route, pickup and drop-off stop.' using errcode = '22023';
  end if;
  select * into route from public.transport_routes where id = p_route_id and school_id = p_school_id;
  if not found then raise exception 'The route is unavailable.' using errcode = 'PT409'; end if;
  perform 1 from public.students where id = p_student_id and school_id = p_school_id for share;
  if not found then raise exception 'Choose a student at this school.' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('school-transport-assignment:' || p_assignment_id::text, 0));
  select * into assignment from public.transport_assignments where id = p_assignment_id;
  if found then
    if (assignment.route_id, assignment.student_id, assignment.pickup_stop, assignment.drop_stop)
      is distinct from (p_route_id, p_student_id, pickup, dropoff) then
      raise exception 'This assignment ID already records a different assignment.' using errcode = 'PT409';
    end if;
  else
    if not exists(select 1 from public.students where id = p_student_id and school_id = p_school_id and status = 'active') then
      raise exception 'Choose an active student at this school.' using errcode = '22023';
    end if;
    select * into vehicle from public.transport_vehicles where id = route.vehicle_id and school_id = p_school_id;
    if not found or vehicle.status <> 'active' or vehicle.capacity is null
      or vehicle.capacity <= app_private.school_transport_occupied(p_school_id, p_route_id) then
      raise exception 'The route needs an active vehicle with an available seat.' using errcode = 'PT409';
    end if;
    if cardinality(route.stops) > 0 and (not (pickup = any(route.stops)) or not (dropoff = any(route.stops))) then
      raise exception 'Choose pickup and drop-off stops on this route.' using errcode = '22023';
    end if;
    if exists(select 1 from app_private.school_transport_rows(p_school_id, p_student_id) where status in ('active', 'upcoming')) then
      raise exception 'End the student''s current or upcoming assignment first.' using errcode = 'PT409';
    end if;
    insert into public.transport_assignments(id, route_id, student_id, pickup_stop, drop_stop, start_date)
    values(p_assignment_id, p_route_id, p_student_id, pickup, dropoff, app_private.school_operations_today());
  end if;
  return (select to_jsonb(a) from app_private.school_transport_rows(p_school_id, p_student_id) a
    where a.id = p_assignment_id and a.source = 'assignment');
end;
$$;

create function app_private.end_school_transport_assignment(p_school_id uuid, p_assignment_id uuid, p_source text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare pupil uuid; today date := app_private.school_operations_today();
begin
  perform app_private.school_transport_manage(p_school_id);
  if p_assignment_id is null or p_source is null or p_source not in ('assignment', 'allocation') then
    raise exception 'Choose a saved assignment.' using errcode = '22023';
  end if;
  select student_id into pupil from app_private.school_transport_rows(p_school_id, null)
    where id = p_assignment_id and source = p_source;
  if not found then raise exception 'The assignment is unavailable.' using errcode = 'PT409'; end if;
  if p_source = 'assignment' then
    update public.transport_assignments set end_date = greatest(today, start_date) where id = p_assignment_id
      and (end_date is null or end_date > today) and end_date is distinct from greatest(today, start_date);
  else
    update public.transport_allocations set status = 'inactive', end_date = today
      where id = p_assignment_id and school_id = p_school_id and status = 'active';
  end if;
  return (select to_jsonb(a) from app_private.school_transport_rows(p_school_id, pupil) a
    where a.id = p_assignment_id and a.source = p_source);
end;
$$;

create function public.get_school_library(p_school_id uuid, p_offset integer default 0, p_limit integer default 25)
returns jsonb language sql security invoker set search_path = ''
as $$select app_private.get_school_library(p_school_id, p_offset, p_limit);$$;

create function public.get_family_library(p_role text, p_student_id uuid, p_limit integer default 25, p_offset integer default 0)
returns jsonb language sql security invoker set search_path = ''
as $$select app_private.get_family_library(p_role, p_student_id, p_limit, p_offset);$$;

create function public.save_school_library_book(p_school_id uuid, p_book_id uuid, p_title text, p_author text, p_isbn text,
  p_category text, p_total_copies integer, p_expected_revision integer default null)
returns jsonb language sql security invoker set search_path = ''
as $$select app_private.save_school_library_book(p_school_id, p_book_id, p_title, p_author, p_isbn, p_category, p_total_copies, p_expected_revision);$$;

create function public.issue_school_library_book(p_school_id uuid, p_issue_id uuid, p_book_id uuid, p_student_id uuid, p_due_date date)
returns jsonb language sql security invoker set search_path = ''
as $$select app_private.issue_school_library_book(p_school_id, p_issue_id, p_book_id, p_student_id, p_due_date);$$;

create function public.return_school_library_book(p_school_id uuid, p_issue_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$select app_private.return_school_library_book(p_school_id, p_issue_id);$$;

create function public.get_school_transport(p_school_id uuid, p_offset integer default 0, p_limit integer default 25)
returns jsonb language sql security invoker set search_path = ''
as $$select app_private.get_school_transport(p_school_id, p_offset, p_limit);$$;

create function public.get_family_transport(p_role text, p_student_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$select app_private.get_family_transport(p_role, p_student_id);$$;

create function public.save_school_transport_vehicle(p_school_id uuid, p_vehicle_id uuid, p_vehicle_number text, p_vehicle_type text, p_capacity integer,
  p_driver_name text, p_status text, p_expected_revision integer default null)
returns jsonb language sql security invoker set search_path = ''
as $$select app_private.save_school_transport_vehicle(p_school_id, p_vehicle_id, p_vehicle_number, p_vehicle_type, p_capacity, p_driver_name, p_status, p_expected_revision);$$;

create function public.save_school_transport_route(p_school_id uuid, p_route_id uuid, p_name text, p_vehicle_id uuid, p_stops text[],
  p_expected_revision integer default null)
returns jsonb language sql security invoker set search_path = ''
as $$select app_private.save_school_transport_route(p_school_id, p_route_id, p_name, p_vehicle_id, p_stops, p_expected_revision);$$;

create function public.assign_school_transport(p_school_id uuid, p_assignment_id uuid, p_student_id uuid, p_route_id uuid, p_pickup_stop text,
  p_drop_stop text)
returns jsonb language sql security invoker set search_path = ''
as $$select app_private.assign_school_transport(p_school_id, p_assignment_id, p_student_id, p_route_id, p_pickup_stop, p_drop_stop);$$;

create function public.end_school_transport_assignment(p_school_id uuid, p_assignment_id uuid, p_source text default 'assignment')
returns jsonb language sql security invoker set search_path = ''
as $$select app_private.end_school_transport_assignment(p_school_id, p_assignment_id, p_source);$$;

revoke all on function
  app_private.school_operations_today(),
  app_private.school_operations_page(integer,integer),
  app_private.school_operations_rows(text,jsonb[],integer),
  app_private.school_operations_family(text,uuid),
  app_private.school_library_book(public.library_books),
  app_private.school_library_issue(public.library_issues,text,text),
  app_private.school_library_office_issue(public.library_issues),
  app_private.school_transport_vehicle(public.transport_vehicles),
  app_private.school_transport_route(public.transport_routes),
  app_private.school_transport_rows(uuid,uuid),
  app_private.school_transport_manage(uuid),
  app_private.school_transport_occupied(uuid,uuid)
from public, anon, authenticated, service_role;

do $permissions$
declare signature text;
begin
  foreach signature in array array[
  'get_school_library(uuid,integer,integer)',
  'get_family_library(text,uuid,integer,integer)',
  'save_school_library_book(uuid,uuid,text,text,text,text,integer,integer)',
  'issue_school_library_book(uuid,uuid,uuid,uuid,date)',
  'return_school_library_book(uuid,uuid)',
  'get_school_transport(uuid,integer,integer)',
  'get_family_transport(text,uuid)',
  'save_school_transport_vehicle(uuid,uuid,text,text,integer,text,text,integer)',
  'save_school_transport_route(uuid,uuid,text,uuid,text[],integer)',
  'assign_school_transport(uuid,uuid,uuid,uuid,text,text)',
  'end_school_transport_assignment(uuid,uuid,text)'
  ] loop
    execute 'revoke all on function public.' || signature || ', app_private.' || signature || ' from public, anon, authenticated, service_role';
    execute 'grant execute on function public.' || signature || ', app_private.' || signature || ' to authenticated';
  end loop;
end;
$permissions$;

notify pgrst, 'reload schema';
commit;
