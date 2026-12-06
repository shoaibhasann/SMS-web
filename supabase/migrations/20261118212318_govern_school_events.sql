begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Keep the legacy calendar records. Office RPCs own access and status changes.
drop policy if exists admin_school_events_all on public.school_events;
drop policy if exists events_school_admin_all on public.school_events;
revoke all on table public.school_events from public, anon, authenticated, service_role;
alter table public.school_events
  add column revision integer not null default 1,
  add column create_payload jsonb;

drop index public.school_events_school_date_idx;
create index school_events_school_date_idx on public.school_events(school_id, start_at, id);

create function app_private.school_event_snapshot(p_event public.school_events)
returns jsonb language sql stable set search_path = '' set timezone = 'UTC'
as $$
  select jsonb_build_object(
    'id', p_event.id, 'school_id', p_event.school_id, 'title', p_event.title,
    'description', p_event.description, 'event_type', p_event.event_type,
    'start_at', p_event.start_at, 'end_at', p_event.end_at, 'all_day', p_event.all_day,
    'audience', p_event.audience, 'location', p_event.location, 'status', p_event.status,
    'created_at', p_event.created_at, 'updated_at', p_event.updated_at, 'revision', p_event.revision
  );
$$;

create function app_private.list_school_events(
  p_school_id uuid, p_limit integer, p_after_start_at timestamptz, p_after_id uuid
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  perform app_private.gate_office_actor(p_school_id);
  if p_limit is null or p_limit not between 1 and 50 or (p_after_start_at is null) <> (p_after_id is null) then
    raise exception 'Choose a valid school events page.' using errcode = '22023';
  end if;

  return (
    select jsonb_build_object(
      'events', coalesce(jsonb_agg(app_private.school_event_snapshot(page.event_row) order by page.start_at desc, page.id desc)
        filter (where page.position <= p_limit), '[]'::jsonb),
      'has_more', count(*) > p_limit
    )
    from (
      select event as event_row, event.start_at, event.id,
        row_number() over (order by event.start_at desc, event.id desc) as position
      from public.school_events event
      where event.school_id = p_school_id
        and (p_after_id is null or (event.start_at, event.id) < (p_after_start_at, p_after_id))
      order by event.start_at desc, event.id desc
      limit p_limit + 1
    ) page
  );
end;
$$;

create function app_private.save_school_event(
  p_school_id uuid, p_event_id uuid, p_title text, p_description text, p_event_type text,
  p_start_at timestamptz, p_end_at timestamptz, p_all_day boolean, p_location text, p_expected_revision integer
)
returns jsonb language plpgsql security definer set search_path = '' set timezone = 'UTC'
as $$
declare
  actor uuid := app_private.gate_office_actor(p_school_id);
  event_title text := nullif(btrim(p_title), '');
  event_description text := nullif(btrim(p_description), '');
  event_location text := nullif(btrim(p_location), '');
  payload jsonb;
  event public.school_events;
begin
  if p_event_id is null or event_title is null or char_length(event_title) > 120 or event_title ~ '[[:cntrl:]]'
    or char_length(event_description) > 2000 or translate(event_description, E'\r\n\t', '') ~ '[[:cntrl:]]'
    or char_length(event_location) > 160 or event_location ~ '[[:cntrl:]]'
    or p_event_type is null or p_event_type not in ('holiday', 'ptm', 'exam', 'annual_function', 'sports_day', 'school_event', 'other')
    or p_expected_revision < 1 then
    raise exception 'Enter a title up to 120 characters, an event type and valid event details.' using errcode = '22023';
  end if;
  if p_expected_revision is not null then
    select * into event from public.school_events
    where school_id = p_school_id and id = p_event_id and revision = p_expected_revision
      and status in ('draft', 'scheduled') for update;
    if not found then
      raise exception 'The event changed or is unavailable. Reload school events.' using errcode = 'PT409';
    end if;
  end if;

  -- A title or venue edit can retain an unmodified legacy schedule.
  if p_expected_revision is null or (event.start_at, event.end_at, event.all_day) is distinct from (p_start_at, p_end_at, p_all_day) then
    if p_all_day is null or p_start_at is null or not isfinite(p_start_at)
      or p_start_at < timestamptz '0001-01-01 00:00:00+00' or p_start_at >= timestamptz '10000-01-01 00:00:00+00'
      or (p_end_at is not null and (not isfinite(p_end_at) or p_end_at <= p_start_at
        or p_end_at >= timestamptz '10000-01-01 00:00:00+00')) then
      raise exception 'Choose a valid start and an end after the start.' using errcode = '22023';
    end if;
    if p_all_day and ((p_start_at at time zone 'Asia/Kolkata')::time <> time '00:00'
      or (p_end_at at time zone 'Asia/Kolkata')::time <> time '00:00') then
      raise exception 'All-day events must use midnight in school time.' using errcode = '22023';
    end if;
  end if;

  if p_expected_revision is null then
    -- The original values still identify an exact retry after edits or cancellation.
    payload := jsonb_build_array(event_title, event_description, p_event_type, p_start_at, p_end_at, p_all_day, event_location);
    insert into public.school_events(id, school_id, title, description, event_type, start_at, end_at,
      all_day, location, audience, created_by, create_payload)
    values(p_event_id, p_school_id, event_title, event_description, p_event_type, p_start_at, p_end_at,
      p_all_day, event_location, 'staff', actor, payload)
    on conflict (id) do nothing returning * into event;
    if not found then
      select * into event from public.school_events
      where id = p_event_id and school_id = p_school_id and created_by = actor and create_payload = payload;
      if not found then
        raise exception 'This event ID cannot be reused for a different event.' using errcode = 'PT409';
      end if;
    end if;
  else
    update public.school_events as saved set
      title = event_title, description = event_description, event_type = p_event_type,
      start_at = p_start_at, end_at = p_end_at, all_day = p_all_day, location = event_location,
      revision = saved.revision + 1
    where saved.school_id = p_school_id and saved.id = p_event_id
    returning saved.* into event;
  end if;
  return app_private.school_event_snapshot(event);
end;
$$;

create function app_private.cancel_school_event(p_school_id uuid, p_event_id uuid, p_expected_revision integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  event public.school_events;
begin
  perform app_private.gate_office_actor(p_school_id);
  if p_event_id is null or p_expected_revision is null or p_expected_revision < 1 then
    raise exception 'Choose an event and its saved revision.' using errcode = '22023';
  end if;
  update public.school_events as saved set status = 'cancelled', revision = saved.revision + 1
  where saved.school_id = p_school_id and saved.id = p_event_id and saved.revision = p_expected_revision
    and saved.status in ('draft', 'scheduled')
  returning saved.* into event;
  if not found then
    raise exception 'The event changed or is unavailable. Reload school events.' using errcode = 'PT409';
  end if;
  return app_private.school_event_snapshot(event);
end;
$$;

create function public.list_school_events(
  p_school_id uuid, p_limit integer default 25, p_after_start_at timestamptz default null, p_after_id uuid default null
)
returns jsonb language sql security invoker set search_path = ''
as $$select app_private.list_school_events(p_school_id, p_limit, p_after_start_at, p_after_id);$$;

create function public.create_school_event(
  p_school_id uuid, p_event_id uuid, p_title text, p_description text, p_event_type text,
  p_start_at timestamptz, p_end_at timestamptz, p_all_day boolean, p_location text
)
returns jsonb language sql security invoker set search_path = ''
as $$select app_private.save_school_event(p_school_id, p_event_id, p_title, p_description, p_event_type,
 p_start_at, p_end_at, p_all_day, p_location, null);$$;

create function public.update_school_event(
  p_school_id uuid, p_event_id uuid, p_title text, p_description text, p_event_type text,
  p_start_at timestamptz, p_end_at timestamptz, p_all_day boolean, p_location text, p_expected_revision integer
)
returns jsonb language sql security invoker set search_path = ''
as $$select app_private.save_school_event(p_school_id, p_event_id, p_title, p_description, p_event_type,
 p_start_at, p_end_at, p_all_day, p_location, coalesce(p_expected_revision, 0));$$;

create function public.cancel_school_event(p_school_id uuid, p_event_id uuid, p_expected_revision integer)
returns jsonb language sql security invoker set search_path = ''
as $$select app_private.cancel_school_event(p_school_id, p_event_id, p_expected_revision);$$;

revoke all on function app_private.school_event_snapshot(public.school_events) from public, anon, authenticated, service_role;
revoke all on function app_private.list_school_events(uuid, integer, timestamptz, uuid),
  app_private.save_school_event(uuid, uuid, text, text, text, timestamptz, timestamptz, boolean, text, integer),
  app_private.cancel_school_event(uuid, uuid, integer),
  public.list_school_events(uuid, integer, timestamptz, uuid),
  public.create_school_event(uuid, uuid, text, text, text, timestamptz, timestamptz, boolean, text),
  public.update_school_event(uuid, uuid, text, text, text, timestamptz, timestamptz, boolean, text, integer),
  public.cancel_school_event(uuid, uuid, integer) from public, anon, authenticated, service_role;
grant execute on function app_private.list_school_events(uuid, integer, timestamptz, uuid),
  app_private.save_school_event(uuid, uuid, text, text, text, timestamptz, timestamptz, boolean, text, integer),
  app_private.cancel_school_event(uuid, uuid, integer),
  public.list_school_events(uuid, integer, timestamptz, uuid),
  public.create_school_event(uuid, uuid, text, text, text, timestamptz, timestamptz, boolean, text),
  public.update_school_event(uuid, uuid, text, text, text, timestamptz, timestamptz, boolean, text, integer),
  public.cancel_school_event(uuid, uuid, integer) to authenticated;

notify pgrst, 'reload schema';
commit;
