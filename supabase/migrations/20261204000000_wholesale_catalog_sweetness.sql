begin;

-- The sixth historical taste score measured body. Preserve it and store
-- sweetness separately so existing products start with no sweetness score.
alter table public.wholesale_catalog_products
  add column sweetness smallint check (sweetness between 1 and 5);

create or replace function public.save_wholesale_catalog_product(p_payload jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  v_catalog_id uuid := (p_payload->>'id')::uuid;
  primary_id uuid := (p_payload->>'primary_product_id')::uuid;
  sku_ids uuid[];
  new_photo text := nullif(p_payload->>'photo_path','');
  previous public.wholesale_catalog_products%rowtype;
  scores smallint[];
  sweetness_score smallint;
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

  sweetness_score := case when p_payload ? 'sweetness'
    then (p_payload->>'sweetness')::smallint else previous.sweetness end;

  insert into public.wholesale_catalog_products (
    id, primary_product_id, copy_en, cultivar, origin, harvest, brand_group, origin_type,
    public_note, moq, lead_time, taste, sweetness, photo_path, listed, display_order, updated_at
  ) values (
    v_catalog_id, primary_id, public.wholesale_catalog_copy(p_payload->'copy_en',
      array['name','category','cultivar','origin','harvest','brand_group','moq','lead_time','public_note'], 600),
    left(trim(coalesce(p_payload->>'cultivar','')),120), left(trim(coalesce(p_payload->>'origin','')),120),
    left(trim(coalesce(p_payload->>'harvest','')),120), left(trim(coalesce(p_payload->>'brand_group','')),120),
    coalesce(p_payload->>'origin_type',''), left(trim(coalesce(p_payload->>'public_note','')),600),
    left(trim(coalesce(p_payload->>'moq','')),120), left(trim(coalesce(p_payload->>'lead_time','')),120),
    scores, sweetness_score, new_photo, is_listed, coalesce((p_payload->>'display_order')::integer,0), clock_timestamp()
  ) on conflict (id) do update set
    primary_product_id=excluded.primary_product_id, copy_en=excluded.copy_en, cultivar=excluded.cultivar,
    origin=excluded.origin, harvest=excluded.harvest, brand_group=excluded.brand_group, origin_type=excluded.origin_type,
    public_note=excluded.public_note, moq=excluded.moq, lead_time=excluded.lead_time, taste=excluded.taste, sweetness=excluded.sweetness,
    photo_path=excluded.photo_path, listed=excluded.listed, display_order=excluded.display_order, updated_at=excluded.updated_at;

  -- The transaction locks one catalog row. Delivery documents and SKU records
  -- are untouched. Replacing a photo only changes the reference.
  delete from public.wholesale_catalog_skus s where s.catalog_id = previous.id and not (s.product_id = any(sku_ids));
  insert into public.wholesale_catalog_skus (catalog_id, product_id)
    select v_catalog_id, id from unnest(sku_ids) as requested(id) on conflict do nothing;
  return v_catalog_id;
end
$$;

commit;
