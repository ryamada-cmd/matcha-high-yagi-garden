import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import {
  buyerProduct, capacities, capacityKey, catalogTaste, emptyDraft, filterProducts, formatPrice, isListed, kiloPrice, matchingVariants,
} from '../src/lib/wholesaleCatalogModel.ts'

const first = '10000000-0000-4000-8000-000000000001'
const second = '10000000-0000-4000-8000-000000000002'
const retired = '10000000-0000-4000-8000-000000000003'
const admin = '00000000-0000-4000-8000-000000000001'
const viewer = '00000000-0000-4000-8000-000000000002'
const denied = '00000000-0000-4000-8000-000000000003'
const photo = `${admin}/00000000-0000-4000-8000-000000000010.jpg`
const variant = (id, amount, unit, price) => ({ id, name: '京都抹茶', sku: id, amount, unit, price, package: '' })

test('capacity comparison never falls back and normalized masses match', () => {
  const exact = variant(first, 1, 'ｋｇ', 24000)
  const alt = variant(second, 1000, 'g', null)
  const small = variant(retired, 100, 'g', 3200)
  assert.equal(capacityKey(exact), capacityKey(alt))
  assert.deepEqual(capacities([exact, alt, small]), [['g:100', '100 g'], ['g:1000', '1 kg']])
  assert.deepEqual(matchingVariants([small], 'g:1000'), [])
  assert.deepEqual(matchingVariants([exact, alt, small], 'g:1000'), [exact, alt])
  assert.equal(kiloPrice(small), 32000)
  assert.equal(kiloPrice(alt), null)
  assert.equal(kiloPrice(variant(first, 12, '個', 300)), null)
  assert.equal(formatPrice(0, 'ja'), '個別見積もり')
})

test('filtering and buyer projection exclude unpublished data and internal fields', () => {
  const p = { ...emptyDraft, id: first, updated_at: '', master_active: true, listed: true, product_name: '抹茶 A',
    category: '抹茶', brand_group: '自園', origin: '京都府', harvest: '一番茶', copy_en: { name: 'Uji matcha' },
    variants: [{ ...variant(first, 1, 'kg', 20000), packaging_cost_yen: 12345, note: 'internal' }],
    public_note: '公開用', internal_note: 'secret' }
  assert.equal(isListed({ ...p, master_active: false }), false)
  assert.deepEqual(filterProducts([p], { query: 'ｍａｔｃｈａ 京都府', status: 'listed', harvest: '一番茶' }), [p])
  assert.deepEqual(filterProducts([p], { query: '', status: 'hidden' }), [])
  const buyer = buyerProduct(p, 'en', false)
  assert.equal(buyer.name, 'Uji matcha')
  assert.equal(buyer.variants[0].price, null)
  assert.equal(buyer.taste.every(score => score === null), true)
  assert.deepEqual(catalogTaste({ taste: [4, 2, 1, 3, null, 5] }), [4, 2, 1, 3, null, null])
  assert.deepEqual(catalogTaste({ taste: [4, 2, 1, 3, null, 5], sweetness: 3 }), [4, 2, 1, 3, null, 3])
  for (const forbidden of ['secret','internal','packaging_cost_yen','20000']) assert.ok(!JSON.stringify(buyer).includes(forbidden))
})

test('migration RPCs operate atomically, enforce roles, and read current wholesale prices', async () => {
  const db = await PGlite.create()
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth; create schema storage;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
      $$;
      grant usage on schema auth, storage to authenticated;
      create table public.profiles(id uuid primary key, role text);
      create table public.role_permissions(app_role text, permission_key text, allowed boolean);
      insert into public.profiles values ('${admin}','admin'),('${viewer}','viewer'),('${denied}','denied');
      insert into public.role_permissions values ('admin','products.view',true),('admin','products.manage',true),
        ('viewer','products.view',true),('denied','products.manage',true);
      create table public.product_master (id uuid primary key, sku text, product_name text, category text, net_content numeric,
        content_unit text, package_type text, wholesale_price_yen numeric, status text, deleted_at timestamptz, note text, packaging_cost_yen numeric);
      insert into public.product_master values
        ('${first}','T-100','京都抹茶','抹茶',100,'g','bag',2500,'ACTIVE',null,'SUPPLIER',99),
        ('${second}','T-1K','京都抹茶','抹茶',1,'kg','bag',0,'ACTIVE',null,'COST',199),
        ('${retired}','OLD','旧商品','抹茶',1,'kg',null,100,'INACTIVE',null,null,0);
      create table storage.buckets (id text primary key, name text, public boolean, file_size_limit int, allowed_mime_types text[]);
      create table storage.objects(bucket_id text, name text, primary key(bucket_id,name));
      alter table storage.objects enable row level security;
      grant select,insert,update,delete on storage.objects to authenticated;
    `)
    const permissions = await readFile(new URL('../supabase/migrations/0034_role_permission_matrix.sql', import.meta.url),'utf8')
    await db.exec(permissions.slice(permissions.indexOf('create or replace function public.has_app_permission'), permissions.indexOf('create or replace function public.get_my_app_permissions')))
    await db.exec(await readFile(new URL('../supabase/migrations/20261203000000_wholesale_catalog.sql', import.meta.url),'utf8'))

    await db.exec(await readFile(new URL('../supabase/migrations/20261204000000_wholesale_catalog_sweetness.sql', import.meta.url),'utf8'))

    const asUser = async id => {
      await db.exec('reset role')
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
      await db.exec('set role authenticated')
    }
    const load = async () => (await db.query('select public.get_wholesale_catalog() as payload')).rows[0].payload
    const save = async data => (await db.query('select public.save_wholesale_catalog_product($1) as id', [JSON.stringify(data)])).rows[0].id
    const settings = async data => db.query('select public.save_wholesale_catalog_settings($1)', [JSON.stringify(data)])
    const browserDraft = { ...emptyDraft, primary_product_id: first, sku_ids: [first, second, second], photo_path: photo,
      taste: [4,null,3,null,5,2], product_name: 'forged', wholesale_price_yen: 1,
      copy_en: { name: 'Uji Matcha', packaging_cost_yen: 'SECRET' } }

    await asUser(denied)
    await assert.rejects(load, /products.view/)
    await assert.rejects(() => save(browserDraft), /products.view/)
    await db.exec('reset role; set role anon')
    await assert.rejects(load, /permission denied/)

    await asUser(admin)
    await db.query("insert into storage.objects values ('wholesale-catalog',$1)", [photo])
    await assert.rejects(() => db.query("insert into storage.objects values ('wholesale-catalog',$1)", [photo.replace(admin,viewer)]), /row-level security/)
    await assert.rejects(() => save({ ...browserDraft, sku_ids: [first, retired] }), /利用できないSKU/)
    await assert.rejects(() => save({ ...browserDraft, sku_ids: [second] }), /参照元/)
    await assert.rejects(() => save({ ...browserDraft, taste: [null,2,3,4,5,0] }), /check constraint/)
    await assert.rejects(() => save({ ...browserDraft, taste: [null] }), /check constraint/)
    const id = await save(browserDraft)
    let data = await load()
    assert.equal(data.products.length,1)
    let p = data.products[0]
    assert.equal(p.product_name,'京都抹茶')
    assert.deepEqual(p.copy_en, { name: 'Uji Matcha' })
    assert.deepEqual(p.taste, [4,null,3,null,5,2])
    assert.equal(p.sku_ids.length,2)
    assert.equal(p.variants.find(v => v.id === first).price,2500)
    assert.equal(p.variants.find(v => v.id === second).price,null)
    assert.doesNotMatch(JSON.stringify(p), /SUPPLIER|COST|packaging_cost_yen|SECRET/)
    await assert.rejects(() => db.query('select * from public.wholesale_catalog_products'), /permission denied/)
    await settings({ ...data.settings, ja: { title: '業務用', bank: 'SECRET' }, en: { title: 'Wholesale' }, valid_until: '2027-02-01' })
    await assert.rejects(() => settings(data.settings), /更新されています/)
    assert.deepEqual((await load()).settings.ja, { title: '業務用' })

    await asUser(viewer)
    assert.equal((await load()).products.length,0)
    assert.equal((await db.query('select * from storage.objects')).rows.length,0)
    await assert.rejects(() => save(browserDraft), /products.manage/)
    await assert.rejects(() => db.query('select public.get_wholesale_catalog_sku_choices()'), /products.manage/)
    await assert.rejects(() => settings(data.settings), /products.manage/)

    await asUser(admin)
    await assert.rejects(() => save({ ...p, sweetness: 6 }), /check constraint/)
    await save({ ...p, listed: true, sweetness: 4 })
    const { sweetness, ...oldClientPayload } = (await load()).products[0]
    assert.equal(sweetness, 4)
    await save(oldClientPayload)
    await assert.rejects(() => save(p), /更新されています/)
    await db.exec('reset role; update public.product_master set wholesale_price_yen=3600 where sku=\'T-100\'')
    await asUser(viewer)
    p = (await load()).products[0]
    assert.equal(p.variants.find(v => v.id === first).price,3600)
    assert.equal(p.sku_ids,null)
    assert.equal(p.sweetness,4)
    assert.equal(p.taste[5],2)
    assert.equal((await db.query('select * from storage.objects')).rows[0].name,photo)

    await db.exec("reset role; update public.product_master set status='INACTIVE' where sku='T-1K'")
    await asUser(viewer)
    assert.equal((await load()).products[0].variants.length,1)
    await db.exec("reset role; update public.product_master set status='INACTIVE' where sku='T-100'")
    await asUser(viewer)
    assert.equal((await load()).products.length,0)
    assert.equal((await db.query('select * from storage.objects')).rows.length,0)
    await asUser(admin)
    p = (await load()).products[0]
    assert.equal(p.id,id)
    assert.equal(p.master_active,false)
    await save({ ...p, listed: false, photo_path: null })
    await db.exec('reset role')
    assert.equal((await db.query('select * from public.product_master')).rows.length,3)
    assert.equal((await db.query('select * from storage.objects')).rows.length,1)
  } finally { await db.close() }
})
