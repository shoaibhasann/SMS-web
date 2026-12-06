begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table public.inventory_items add column if not exists updated_at timestamptz;
alter table public.inventory_items alter column updated_at set default now();

create index inventory_items_school_page_idx on public.inventory_items(school_id, created_at desc, id desc);
create index inventory_transactions_item_page_idx on public.inventory_transactions(item_id, created_at desc, id desc);

create function app_private.list_school_inventory(p_school_id uuid, p_item_id uuid, p_offset integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare stock public.inventory_items;
begin
  perform app_private.gate_office_actor(p_school_id);
  if p_offset is null or p_offset < 0 then raise exception 'Invalid page.' using errcode = '22023'; end if;
  if p_item_id is not null then
    select i.* into stock from public.inventory_items i where i.school_id = p_school_id and i.id = p_item_id;
    if not found then
      raise exception 'Stock item unavailable.' using errcode = '42501';
    end if;
    return (
      select jsonb_build_object('rows', coalesce(jsonb_agg(to_jsonb(m) - 'performed_by' order by m.created_at desc, m.id desc), '[]'),
        'has_more', count(*) = 25, 'stock', to_jsonb(stock))
      from (select * from public.inventory_transactions where item_id = p_item_id order by created_at desc, id desc limit 25 offset p_offset) m
    );
  end if;
  return (
    select jsonb_build_object('rows', coalesce(jsonb_agg(to_jsonb(i) order by i.created_at desc, i.id desc), '[]'),
      'has_more', count(*) = 25)
    from (select * from public.inventory_items where school_id = p_school_id order by created_at desc, id desc limit 25 offset p_offset) i
  );
end;
$$;

create function app_private.create_school_stock_item(p_school_id uuid, p_id uuid, p_name text, p_unit text, p_reorder_level numeric)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  saved public.inventory_items;
  clean_name text := nullif(btrim(p_name), '');
  clean_unit text := nullif(btrim(p_unit), '');
begin
  perform app_private.gate_office_actor(p_school_id);
  if p_id is null or clean_name is null or clean_unit is null or char_length(clean_name) > 120 or char_length(clean_unit) > 40
    or clean_name ~ '[[:cntrl:]]' or clean_unit ~ '[[:cntrl:]]' or p_reorder_level is null or p_reorder_level not between 0 and 1000000000
    or p_reorder_level <> round(p_reorder_level, 3) then
    raise exception 'Enter a valid item, unit and reorder level.' using errcode = '22023';
  end if;
  insert into public.inventory_items(id, school_id, name, unit, reorder_level)
    values (p_id, p_school_id, clean_name, clean_unit, p_reorder_level)
    on conflict (id) do nothing returning * into saved;
  if not found then
    select i.* into saved from public.inventory_items i where i.id = p_id and i.school_id = p_school_id
      and i.name = clean_name and i.unit = clean_unit and i.reorder_level = p_reorder_level;
    if not found then raise exception 'Stock item ID is already in use.' using errcode = 'PT409'; end if;
  end if;
  return to_jsonb(saved);
end;
$$;

create function app_private.record_school_stock_movement(p_school_id uuid, p_item_id uuid, p_id uuid,
  p_direction text, p_quantity numeric, p_reference text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := app_private.gate_office_actor(p_school_id);
  stock public.inventory_items;
  movement public.inventory_transactions;
  note text := nullif(btrim(p_reference), '');
  next_quantity numeric;
begin
  if p_id is null or p_direction is null or p_direction not in ('in', 'out') or p_quantity is null
    or p_quantity not between 0.001 and 1000000000 or p_quantity <> round(p_quantity, 3)
    or char_length(note) > 200 or note ~ '[[:cntrl:]]' then
    raise exception 'Enter a positive stock quantity with up to three decimal places.' using errcode = '22023';
  end if;
  select i.* into stock from public.inventory_items i where i.id = p_item_id and i.school_id = p_school_id for update;
  if not found then raise exception 'Stock item unavailable.' using errcode = '42501'; end if;
  select m.* into movement from public.inventory_transactions m where m.id = p_id;
  if found then
    if movement.item_id = p_item_id and movement.transaction_type = p_direction and movement.quantity = p_quantity
      and movement.reference is not distinct from note and movement.performed_by = actor then
      return to_jsonb(stock);
    end if;
    raise exception 'Stock movement ID is already in use.' using errcode = 'PT409';
  end if;
  next_quantity := stock.quantity + case when p_direction = 'in' then p_quantity else -p_quantity end;
  if next_quantity < 0 or next_quantity > 1000000000 then
    raise exception 'Movement would put stock outside the allowed balance.' using errcode = 'PT409';
  end if;
  insert into public.inventory_transactions(id, item_id, transaction_type, quantity, reference, performed_by)
    values (p_id, p_item_id, p_direction, p_quantity, note, actor);
  update public.inventory_items i set quantity = next_quantity where i.id = p_item_id returning * into stock;
  return to_jsonb(stock);
end;
$$;

create function public.list_school_inventory(p_school_id uuid, p_item_id uuid default null, p_offset integer default 0)
returns jsonb language sql security invoker set search_path = ''
as $$ select app_private.list_school_inventory(p_school_id, p_item_id, p_offset); $$;
create function public.create_school_stock_item(p_school_id uuid, p_id uuid, p_name text, p_unit text, p_reorder_level numeric)
returns jsonb language sql security invoker set search_path = ''
as $$ select app_private.create_school_stock_item(p_school_id, p_id, p_name, p_unit, p_reorder_level); $$;
create function public.record_school_stock_movement(p_school_id uuid, p_item_id uuid, p_id uuid, p_direction text, p_quantity numeric, p_reference text)
returns jsonb language sql security invoker set search_path = ''
as $$ select app_private.record_school_stock_movement(p_school_id, p_item_id, p_id, p_direction, p_quantity, p_reference); $$;

revoke all on function app_private.list_school_inventory(uuid,uuid,integer), app_private.create_school_stock_item(uuid,uuid,text,text,numeric),
  app_private.record_school_stock_movement(uuid,uuid,uuid,text,numeric,text), public.list_school_inventory(uuid,uuid,integer),
  public.create_school_stock_item(uuid,uuid,text,text,numeric), public.record_school_stock_movement(uuid,uuid,uuid,text,numeric,text)
  from public, anon, authenticated;
grant execute on function app_private.list_school_inventory(uuid,uuid,integer), app_private.create_school_stock_item(uuid,uuid,text,text,numeric),
  app_private.record_school_stock_movement(uuid,uuid,uuid,text,numeric,text), public.list_school_inventory(uuid,uuid,integer),
  public.create_school_stock_item(uuid,uuid,text,text,numeric), public.record_school_stock_movement(uuid,uuid,uuid,text,numeric,text)
  to authenticated;
commit;
