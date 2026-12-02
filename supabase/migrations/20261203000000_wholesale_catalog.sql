begin;

-- Copy is display-only. Product names (JA), categories, SKU specifications and
-- wholesale price always come from the relevant product_master rows.
create table public.wholesale_catalog_products (
  id uuid primary key default gen_random_uuid(),
  primary_product_id uuid not null references public.product_master(id),
  copy_en jsonb not null default '{}',
  cultivar text not null default '',
  origin text not null default '',
  harvest text not null default '',
  brand_group text not null default '',
  origin_type text not null default '' check (origin_type in ('','single','blend')),
  public_note text not null default '',
  moq text not null default '',
  lead_time text not null default '',
  taste smallint[] not null default '{NULL,NULL,NULL,NULL,NULL,NULL}'
    check (array_dims(taste) = '[1:6]' and
      (taste[1] is null or taste[1] between 1 and 5) and
      (taste[2] is null or taste[2] between 1 and 5) and
      (taste[3] is null or taste[3] between 1 and 5) and
      (taste[4] is null or taste[4] between 1 and 5) and
      (taste[5] is null or taste[5] between 1 and 5) and
      (taste[6] is null or taste[6] between 1 and 5)),
  photo_path text,
  listed boolean not null default false,
  display_order integer not null default 0 check (display_order >= 0),
  updated_at timestamptz not null default now()
);

create index wholesale_catalog_products_photo_idx on public.wholesale_catalog_products(photo_path) where photo_path is not null;

create table public.wholesale_catalog_skus (
  catalog_id uuid not null references public.wholesale_catalog_products(id),
  product_id uuid not null references public.product_master(id),
  primary key (catalog_id, product_id)
);
create index wholesale_catalog_skus_product_idx on public.wholesale_catalog_skus(product_id);

create table public.wholesale_catalog_settings (
  singleton boolean primary key default true check (singleton),
  ja jsonb not null default '{}',
  en jsonb not null default '{}',
  valid_until date,
  updated_at timestamptz not null default now()
);
insert into public.wholesale_catalog_settings default values;

alter table public.wholesale_catalog_products enable row level security;
alter table public.wholesale_catalog_skus enable row level security;
alter table public.wholesale_catalog_settings enable row level security;
-- Only the catalog RPCs access these tables. No direct API reads or writes.
revoke all on public.wholesale_catalog_products, public.wholesale_catalog_skus,
  public.wholesale_catalog_settings from public, anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('wholesale-catalog', 'wholesale-catalog', false, 5000000, array['image/jpeg']);

create function public.wholesale_catalog_can_read_photo(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select (select public.has_app_permission('products.view')) and (
    ((select public.has_app_permission('products.manage')) and split_part(p_name,'/',1) = (select auth.uid())::text)
    or exists (
      select 1 from public.wholesale_catalog_products c
      join public.product_master p on p.id = c.primary_product_id
      where c.photo_path = p_name and (
        (select public.has_app_permission('products.manage'))
        or (c.listed and p.status = 'ACTIVE' and p.deleted_at is null)
      )
    )
  )
$$;

create policy wholesale_catalog_photo_read on storage.objects for select to authenticated
using (bucket_id = 'wholesale-catalog' and public.wholesale_catalog_can_read_photo(name));
create policy wholesale_catalog_photo_insert on storage.objects for insert to authenticated
with check (
  bucket_id = 'wholesale-catalog'
  and (select public.has_app_permission('products.view'))
  and (select public.has_app_permission('products.manage'))
  and split_part(name,'/',1) = (select auth.uid())::text
  and split_part(name,'/',2) ~ '^[0-9a-f-]{36}\.jpg$'
  and split_part(name,'/',3) = ''
);

create function public.get_wholesale_catalog()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  manager boolean;
begin
  perform public.require_app_permission_('products.view');
  manager := public.has_app_permission('products.manage');
  return jsonb_build_object(
    'products', coalesce((
      select jsonb_agg(
        to_jsonb(c) || jsonb_build_object(
          'product_name', p.product_name,
          'category', p.category,
          'master_active', p.status = 'ACTIVE' and p.deleted_at is null,
          'sku_ids', case when manager then (
            select jsonb_agg(s.product_id order by s.product_id)
            from public.wholesale_catalog_skus s where s.catalog_id = c.id
          ) else null end,
          'variants', coalesce((
            select jsonb_agg(jsonb_build_object(
              'id', v.id, 'sku', v.sku, 'name', v.product_name,
              'amount', v.net_content, 'unit', v.content_unit, 'package', coalesce(v.package_type,''),
              'price', nullif(v.wholesale_price_yen, 0)
            ) order by v.sku, v.id)
            from public.wholesale_catalog_skus s join public.product_master v on v.id = s.product_id
            where s.catalog_id = c.id and v.status = 'ACTIVE' and v.deleted_at is null
          ), '[]'::jsonb)
        ) order by c.display_order, p.product_name, c.id
      )
      from public.wholesale_catalog_products c join public.product_master p on p.id = c.primary_product_id
      where manager or (c.listed and p.status = 'ACTIVE' and p.deleted_at is null)
    ), '[]'::jsonb),
    'settings', (select to_jsonb(s) - 'singleton' from public.wholesale_catalog_settings s)
  );
end
$$;

create function public.get_wholesale_catalog_sku_choices()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_app_permission_('products.view');
  perform public.require_app_permission_('products.manage');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.id, 'sku', p.sku, 'name', p.product_name,
      'amount', p.net_content, 'unit', p.content_unit, 'package', coalesce(p.package_type,''),
      'price', nullif(p.wholesale_price_yen, 0)
    ) order by p.product_name, p.sku)
    from public.product_master p where p.status = 'ACTIVE' and p.deleted_at is null
  ), '[]'::jsonb);
end
$$;

-- Pick supported keys and coerce values to bounded strings. Raw objects from
-- clients are never stored or echoed back into the buyer-facing payload.
create function public.wholesale_catalog_copy(p_input jsonb, p_keys text[], p_limit integer)
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(k, left(trim(p_input->>k), p_limit))
    filter (where jsonb_typeof(p_input->k) = 'string'), '{}'::jsonb)
  from unnest(p_keys) as keys(k)
$$;

create function public.save_wholesale_catalog_product(p_payload jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  v_catalog_id uuid := (p_payload->>'id')::uuid;
  primary_id uuid := (p_payload->>'primary_product_id')::uuid;
  sku_ids uuid[];
  new_photo text := nullif(p_payload->>'photo_path','');
  previous public.wholesale_catalog_products%rowtype;
  scores smallint[];
  is_listed boolean := coalesce((p_payload->>'listed')::boolean,false);
begin
  perform public.require_app_permission_('products.view');
  actor := public.require_app_permission_('products.manage');

  if v_catalog_id is not null then
    select * into previous from public.wholesale_catalog_products where id = v_catalog_id for update;
    if not found or previous.updated_at is distinct from (p_payload->>'updated_at')::timestamptz then
      raise exception '商品が更新されています。画面を更新してください。';
    end if;
  else
    v_catalog_id := gen_random_uuid();
  end if;

  select array_agg(distinct value::uuid) into sku_ids
  from jsonb_array_elements_text(p_payload->'sku_ids');
  if primary_id is null or not coalesce(primary_id = any(sku_ids),false) then
    raise exception '商品名の参照元となるSKUを選択してください。';
  end if;
  if exists (
    select 1 from unnest(sku_ids) as requested(id)
    where not exists (select 1 from public.product_master p where p.id=requested.id and p.status='ACTIVE' and p.deleted_at is null)
    and not exists (select 1 from public.wholesale_catalog_skus s where s.catalog_id=previous.id and s.product_id=requested.id)
  ) then raise exception '利用できないSKUが含まれています。'; end if;
  if is_listed and not exists (
    select 1 from public.product_master p where p.id=primary_id and p.status='ACTIVE' and p.deleted_at is null
  ) then raise exception '掲載するには販売中のSKUを商品名の参照元に設定してください。'; end if;

  if new_photo is not null and new_photo is distinct from previous.photo_path and (
    split_part(new_photo,'/',1) <> actor::text or not exists (
      select 1 from storage.objects where bucket_id = 'wholesale-catalog' and name = new_photo
    )
  ) then raise exception 'アップロード済みの商品写真を指定してください。'; end if;

  select array_agg(value::smallint order by idx) into scores
  from jsonb_array_elements_text(p_payload->'taste') with ordinality as t(value,idx);

  insert into public.wholesale_catalog_products (
    id, primary_product_id, copy_en, cultivar, origin, harvest, brand_group, origin_type,
    public_note, moq, lead_time, taste, photo_path, listed, display_order, updated_at
  ) values (
    v_catalog_id, primary_id, public.wholesale_catalog_copy(p_payload->'copy_en',
      array['name','category','cultivar','origin','harvest','brand_group','moq','lead_time','public_note'], 600),
    left(trim(coalesce(p_payload->>'cultivar','')),120), left(trim(coalesce(p_payload->>'origin','')),120),
    left(trim(coalesce(p_payload->>'harvest','')),120), left(trim(coalesce(p_payload->>'brand_group','')),120),
    coalesce(p_payload->>'origin_type',''), left(trim(coalesce(p_payload->>'public_note','')),600),
    left(trim(coalesce(p_payload->>'moq','')),120), left(trim(coalesce(p_payload->>'lead_time','')),120),
    scores, new_photo, is_listed, coalesce((p_payload->>'display_order')::integer,0), clock_timestamp()
  ) on conflict (id) do update set
    primary_product_id=excluded.primary_product_id, copy_en=excluded.copy_en, cultivar=excluded.cultivar,
    origin=excluded.origin, harvest=excluded.harvest, brand_group=excluded.brand_group, origin_type=excluded.origin_type,
    public_note=excluded.public_note, moq=excluded.moq, lead_time=excluded.lead_time, taste=excluded.taste,
    photo_path=excluded.photo_path, listed=excluded.listed, display_order=excluded.display_order, updated_at=excluded.updated_at;

  -- The transaction locks one catalog row. Delivery documents and SKU records
  -- are untouched. Replacing a photo only changes the reference.
  delete from public.wholesale_catalog_skus s where s.catalog_id = previous.id and not (s.product_id = any(sku_ids));
  insert into public.wholesale_catalog_skus (catalog_id, product_id)
    select v_catalog_id, id from unnest(sku_ids) as requested(id) on conflict do nothing;
  return v_catalog_id;
end
$$;

create function public.save_wholesale_catalog_settings(p_payload jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  keys text[] := array['title','company','address','contact','sample','footnote'];
begin
  perform public.require_app_permission_('products.view');
  perform public.require_app_permission_('products.manage');
  update public.wholesale_catalog_settings
  set ja = public.wholesale_catalog_copy(p_payload->'ja',keys,240),
      en = public.wholesale_catalog_copy(p_payload->'en',keys,240),
      valid_until = nullif(p_payload->>'valid_until','')::date, updated_at = clock_timestamp()
  where singleton and updated_at = (p_payload->>'updated_at')::timestamptz;
  if not found then raise exception '基本情報が更新されています。画面を更新してください。'; end if;
end
$$;

revoke execute on function public.wholesale_catalog_copy(jsonb,text[],integer),
  public.wholesale_catalog_can_read_photo(text), public.get_wholesale_catalog(),
  public.get_wholesale_catalog_sku_choices(), public.save_wholesale_catalog_product(jsonb),
  public.save_wholesale_catalog_settings(jsonb) from public, anon, authenticated;
grant execute on function public.wholesale_catalog_can_read_photo(text), public.get_wholesale_catalog(),
  public.get_wholesale_catalog_sku_choices(), public.save_wholesale_catalog_product(jsonb),
  public.save_wholesale_catalog_settings(jsonb) to authenticated;
commit;
