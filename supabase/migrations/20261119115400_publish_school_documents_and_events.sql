begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table public.school_documents
  add column revision integer not null default 1,
  add column published_to_families boolean not null default false;
alter table public.school_events add column published_to_families boolean not null default false;

drop policy if exists admin_school_documents_all on public.school_documents;
drop policy if exists documents_school_admin_all on public.school_documents;
revoke all on public.school_documents from public, anon, authenticated;
create index school_documents_school_date_idx on public.school_documents(school_id, created_at desc, id desc);
create index school_documents_shared_path_idx on public.school_documents(file_path)
  where status = 'active' and published_to_families;

create function app_private.school_document_office_path(p_path text)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if p_path is null or p_path !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/documents/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.pdf$' then
    return false;
  end if;
  perform app_private.gate_office_actor(split_part(p_path, '/', 1)::uuid);
  return true;
exception when insufficient_privilege then return false;
end;
$$;

create function app_private.school_document_family_path(p_path text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  doc_school uuid;
  actor uuid;
begin
  if p_path is null or p_path !~ '^[0-9a-f-]{36}/documents/[0-9a-f-]{36}\.pdf$' then return false; end if;
  select doc.school_id into doc_school from public.school_documents doc
    join public.schools school on school.id = doc.school_id and school.is_active
    where doc.file_path = p_path and doc.status = 'active' and doc.published_to_families
      and doc.file_path = doc.school_id::text || '/documents/' || doc.id::text || '.pdf';
  if not found then return false; end if;
  actor := app_private.guardian_hybrid_actor();
  if not app_private.staff_mfa_allowed() then return false; end if;
  return exists (
    select 1 from public.profiles p join public.user_roles r on r.user_id = p.id and r.school_id = p.school_id
    where p.id = actor and p.is_active and p.school_id = doc_school and (
      (r.role = 'student' and exists (
        select 1 from public.students s where s.profile_id = actor and s.school_id = doc_school and s.status = 'active'
      )) or (r.role = 'parent' and exists (
        select 1 from public.parents g join public.student_parents l on l.parent_id = g.id
        join public.students s on s.id = l.student_id and s.school_id = g.school_id and s.status = 'active'
        where g.profile_id = actor and g.school_id = doc_school
      ))
    )
  );
exception when insufficient_privilege then return false;
end;
$$;

create function app_private.authorize_private_school_document(p_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  doc public.school_documents;
  obj storage.objects;
begin
  select d.* into doc from public.school_documents d where d.id = p_id and d.status = 'active'
    and d.mime_type = 'application/pdf' and d.file_size between 1 and 5242880
    and d.file_path = d.school_id::text || '/documents/' || d.id::text || '.pdf';
  if not found or not (app_private.school_document_office_path(doc.file_path)
    or app_private.school_document_family_path(doc.file_path)) then
    raise exception 'This school PDF is unavailable.' using errcode = '42501';
  end if;
  select o.* into obj from storage.objects o where o.bucket_id = 'school-assets' and o.name = doc.file_path
    and o.metadata->>'mimetype' = 'application/pdf' and o.metadata->>'size' = doc.file_size::text;
  if not found then raise exception 'This school PDF is unavailable.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'user_id', auth.uid(), 'school_id', doc.school_id, 'kind', 'school-document', 'id', doc.id,
    'bucket', 'school-assets', 'path', doc.file_path, 'file_name', doc.file_name,
    'content_type', 'application/pdf', 'byte_size', doc.file_size, 'version',
    encode(sha256(convert_to(jsonb_build_array(doc.revision, obj.id, obj.updated_at, obj.metadata)::text, 'UTF8')), 'hex')
  );
end;
$$;

-- The private byte proxy rechecks the grant around the fetch. Keep direct downloads out of the managed namespace.
create policy managed_school_documents_access on storage.objects as restrictive for select to authenticated
using (bucket_id <> 'school-assets' or name !~ '^[^/]+/documents/' or (
  storage.allow_only_operation('object.upload') and app_private.school_document_office_path(name)
));
create policy managed_school_document_upload on storage.objects for insert to authenticated
with check (bucket_id = 'school-assets' and owner_id = (select auth.uid())::text
  and storage.allow_only_operation('object.upload') and app_private.school_document_office_path(name));

create function app_private.list_school_documents(p_school_id uuid, p_offset integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  perform app_private.gate_office_actor(p_school_id);
  if p_offset is null or p_offset < 0 then raise exception 'Invalid page.' using errcode = '22023'; end if;
  return (
    select jsonb_build_object('documents', coalesce(jsonb_agg(to_jsonb(d) order by d.created_at desc, d.id desc), '[]'),
      'has_more', count(*) = 25)
    from (select * from public.school_documents where school_id = p_school_id
      order by created_at desc, id desc limit 25 offset p_offset) d
  );
end;
$$;

create function app_private.create_school_document(p_school_id uuid, p_document_id uuid, p_title text,
  p_description text, p_file_name text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := app_private.gate_office_actor(p_school_id);
  path text := p_school_id::text || '/documents/' || p_document_id::text || '.pdf';
  stored_size bigint;
  saved public.school_documents;
begin
  if p_document_id is null or nullif(pg_catalog.btrim(p_title), '') is null or char_length(p_title) > 160
    or char_length(p_description) > 2000 or p_title ~ '[[:cntrl:]]'
    or p_file_name is null or p_file_name !~* '\.pdf$' or char_length(p_file_name) > 180
    or p_file_name ~ '[[:cntrl:]/\\]' then
    raise exception 'Choose a PDF and enter a document title.' using errcode = '22023';
  end if;
  select case when (o.metadata->>'size') ~ '^[0-9]{1,8}$' then (o.metadata->>'size')::bigint end
    into stored_size from storage.objects o where o.bucket_id = 'school-assets' and o.name = path
      and o.owner_id = actor::text and o.metadata->>'mimetype' = 'application/pdf';
  if stored_size is null or stored_size not between 1 and 5242880 then
    raise exception 'Upload a PDF up to 5 MB before saving.' using errcode = '22023';
  end if;
  insert into public.school_documents(id, school_id, title, description, file_path, file_name, mime_type, file_size, uploaded_by)
    values(p_document_id, p_school_id, pg_catalog.btrim(p_title), nullif(pg_catalog.btrim(p_description), ''),
      path, p_file_name, 'application/pdf', stored_size, actor)
    on conflict (id) do nothing returning * into saved;
  if not found then
    select * into saved from public.school_documents where id = p_document_id and school_id = p_school_id
      and uploaded_by = actor and title = pg_catalog.btrim(p_title) and file_name = p_file_name and file_path = path
      and description is not distinct from nullif(pg_catalog.btrim(p_description), '');
    if not found then raise exception 'This document ID is already in use.' using errcode = 'PT409'; end if;
  end if;
  return to_jsonb(saved);
end;
$$;

create function app_private.set_school_document_status(p_school_id uuid, p_document_id uuid, p_revision integer, p_action text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare saved public.school_documents;
begin
  perform app_private.gate_office_actor(p_school_id);
  if p_action is null or p_action not in ('share', 'unshare', 'archive') then
    raise exception 'Choose a document action.' using errcode = '22023';
  end if;
  update public.school_documents d set status = case when p_action = 'archive' then 'archived' else d.status end,
    published_to_families = (p_action = 'share'), revision = d.revision + 1
    where d.id = p_document_id and d.school_id = p_school_id and d.revision = p_revision and d.status = 'active'
      and (p_action <> 'share' or (d.mime_type = 'application/pdf'
        and d.file_path = d.school_id::text || '/documents/' || d.id::text || '.pdf'
        and exists (select 1 from storage.objects o where o.bucket_id = 'school-assets' and o.name = d.file_path)))
    returning d.* into saved;
  if not found then raise exception 'The document changed or its PDF is unavailable.' using errcode = 'PT409'; end if;
  return to_jsonb(saved);
end;
$$;

create function app_private.list_family_school_documents(p_role text, p_student_id uuid, p_offset integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare doc_school uuid := app_private.school_operations_family(p_role, p_student_id);
begin
  if not exists (select 1 from public.students where id = p_student_id and school_id = doc_school and status = 'active') then
    raise exception 'You cannot view this student.' using errcode = '42501';
  end if;
  if p_offset is null or p_offset < 0 then raise exception 'Invalid page.' using errcode = '22023'; end if;
  return (
    select jsonb_build_object('documents', coalesce(jsonb_agg(to_jsonb(d) order by d.created_at desc, d.id desc), '[]'),
      'has_more', count(*) = 25)
    from (select id, school_id, title, description, category, file_name, file_path, mime_type, created_at
      from public.school_documents where school_id = doc_school and status = 'active' and published_to_families
      and file_path = school_id::text || '/documents/' || id::text || '.pdf'
      order by created_at desc, id desc limit 25 offset p_offset) d
  );
end;
$$;

create or replace function app_private.school_event_snapshot(p_event public.school_events)
returns jsonb language sql stable set search_path = '' set timezone = 'UTC'
as $$
  select to_jsonb(p_event) - 'create_payload' - 'created_by';
$$;

create function app_private.set_school_event_family_visibility(p_school_id uuid, p_event_id uuid, p_revision integer, p_shared boolean)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare event public.school_events;
begin
  perform app_private.gate_office_actor(p_school_id);
  if p_shared is null then raise exception 'Choose whether the event is visible.' using errcode = '22023'; end if;
  update public.school_events e set published_to_families = p_shared, revision = e.revision + 1
    where e.school_id = p_school_id and e.id = p_event_id and e.revision = p_revision and e.status = 'scheduled'
      and e.class_id is null and e.section_id is null and e.audience in ('staff', 'everyone')
    returning e.* into event;
  if not found then raise exception 'The event changed or is not school-wide.' using errcode = 'PT409'; end if;
  return app_private.school_event_snapshot(event);
end;
$$;

create function app_private.list_family_school_events(p_role text, p_student_id uuid, p_offset integer)
returns jsonb language plpgsql security definer set search_path = '' set timezone = 'UTC'
as $$
declare event_school uuid := app_private.school_operations_family(p_role, p_student_id);
begin
  if not exists (select 1 from public.students where id = p_student_id and school_id = event_school and status = 'active') then
    raise exception 'You cannot view this student.' using errcode = '42501';
  end if;
  if p_offset is null or p_offset < 0 then raise exception 'Invalid page.' using errcode = '22023'; end if;
  return (
    select jsonb_build_object('events', coalesce(jsonb_agg(to_jsonb(e) order by e.start_at, e.id), '[]'),
      'has_more', count(*) = 25)
    from (select id, school_id, title, description, event_type, start_at, end_at, all_day, location, status
      from public.school_events where school_id = event_school and status = 'scheduled' and published_to_families
      and class_id is null and section_id is null and audience in ('staff', 'everyone')
      and isfinite(start_at) and (end_at is null or isfinite(end_at))
      and (case when all_day and end_at is not null then end_at - interval '1 microsecond'
        else coalesce(end_at, start_at) end) >= date_trunc('day', statement_timestamp() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'
      order by start_at, id limit 25 offset p_offset) e
  );
end;
$$;

create function public.list_school_documents(p_school_id uuid, p_offset integer default 0)
returns jsonb language sql security invoker set search_path = ''
as $$ select app_private.list_school_documents(p_school_id, p_offset); $$;
create function public.create_school_document(p_school_id uuid, p_document_id uuid, p_title text, p_description text, p_file_name text)
returns jsonb language sql security invoker set search_path = ''
as $$ select app_private.create_school_document(p_school_id, p_document_id, p_title, p_description, p_file_name); $$;
create function public.set_school_document_status(p_school_id uuid, p_document_id uuid, p_revision integer, p_action text)
returns jsonb language sql security invoker set search_path = ''
as $$ select app_private.set_school_document_status(p_school_id, p_document_id, p_revision, p_action); $$;
create function public.list_family_school_documents(p_role text, p_student_id uuid, p_offset integer default 0)
returns jsonb language sql security invoker set search_path = ''
as $$ select app_private.list_family_school_documents(p_role, p_student_id, p_offset); $$;
create function public.set_school_event_family_visibility(p_school_id uuid, p_event_id uuid, p_revision integer, p_shared boolean)
returns jsonb language sql security invoker set search_path = ''
as $$ select app_private.set_school_event_family_visibility(p_school_id, p_event_id, p_revision, p_shared); $$;
create function public.list_family_school_events(p_role text, p_student_id uuid, p_offset integer default 0)
returns jsonb language sql security invoker set search_path = ''
as $$ select app_private.list_family_school_events(p_role, p_student_id, p_offset); $$;
create function public.authorize_private_school_document(p_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select app_private.authorize_private_school_document(p_id); $$;

do $$
declare signature text;
begin
  foreach signature in array array[
    'school_document_office_path(text)', 'school_document_family_path(text)',
    'list_school_documents(uuid,integer)', 'create_school_document(uuid,uuid,text,text,text)',
    'set_school_document_status(uuid,uuid,integer,text)', 'list_family_school_documents(text,uuid,integer)',
    'set_school_event_family_visibility(uuid,uuid,integer,boolean)', 'list_family_school_events(text,uuid,integer)',
    'authorize_private_school_document(uuid)'
  ] loop
    execute 'revoke all on function app_private.' || signature || ' from public, anon, authenticated';
    execute 'grant execute on function app_private.' || signature || ' to authenticated';
    if signature not like 'school_document_%_path(text)' then
      execute 'revoke all on function public.' || signature || ' from public, anon, authenticated';
      execute 'grant execute on function public.' || signature || ' to authenticated';
    end if;
  end loop;
end; $$;
commit;
