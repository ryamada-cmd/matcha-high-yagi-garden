import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { emptyDraft } from '../src/lib/wholesaleCatalogModel.ts'

const statusFile = process.env.CATALOG_TEST_STATUS
assert.ok(statusFile, 'CATALOG_TEST_STATUS must point to the disposable stack status JSON')
const status = JSON.parse(await readFile(statusFile, 'utf8'))
const baseUrl = status.API_URL ?? status.api_url
const publicKey = status.ANON_KEY ?? status.anon_key ?? status.PUBLISHABLE_KEY
const adminKey = status.SERVICE_ROLE_KEY ?? status.service_role_key ?? status.SECRET_KEY
assert.match(baseUrl || '', /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/, 'Only a loopback Supabase stack is supported')
assert.ok(publicKey && adminKey, 'Local anon and service-role keys are required')

const connect = key => createClient(baseUrl, key, {
  auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
})
const service = connect(adminKey)
const guest = connect(publicKey)
const bucket = 'wholesale-catalog'

async function unwrap(pending, context) {
  const { data, error } = await pending
  if (error) throw new Error(`${context}: ${error.message}`)
  return data
}
async function blocked(pending, context) {
  const { error } = await pending
  assert.ok(error, context)
}
async function login(prefix) {
  const email = `${prefix}-${randomUUID()}@example.com`
  const password = randomUUID()
  const { user } = await unwrap(service.auth.admin.createUser({ email, password, email_confirm: true }), 'Create test user')
  const client = connect(publicKey)
  const { session } = await unwrap(client.auth.signInWithPassword({ email, password }), 'Sign in test user')
  assert.ok(session.access_token)
  return { client, id: user.id }
}

test('Supabase Auth sessions enforce catalog permissions and private photo lifecycle', async () => {
  const admin = await login('catalog-admin')
  const reader = await login('catalog-reader')
  const pending = await login('catalog-pending')
  const rpc = (user, name, args) => user.client.rpc(name, args)
  await unwrap(rpc(admin, 'update_profile_role', { p_user_id: reader.id, p_role: 'worker' }), 'Approve catalog reader')
  assert.equal(await unwrap(rpc(admin, 'has_app_permission', { p_permission_key: 'products.manage' }), 'Admin role'), true)
  assert.equal(await unwrap(rpc(reader, 'has_app_permission', { p_permission_key: 'products.view' }), 'Reader role'), true)
  assert.equal(await unwrap(rpc(reader, 'has_app_permission', { p_permission_key: 'products.manage' }), 'Reader write role'), false)

  const read = user => rpc(user, 'get_wholesale_catalog')
  const save = (user, p_payload) => rpc(user, 'save_wholesale_catalog_product', { p_payload })
  const sku = (user, id, payload) => rpc(user, 'admin_upsert_product', { p_product_id: id, p_payload: payload })
  const photo = (user, path) => user.client.storage.from(bucket).download(path)
  const upload = (user, path, bytes, contentType = 'image/jpeg') =>
    user.client.storage.from(bucket).upload(path, bytes, { contentType, upsert: false })

  await blocked(guest.rpc('get_wholesale_catalog'), 'Catalog must reject anonymous calls')
  await blocked(read(pending), 'Catalog must reject pending users')
  await blocked(rpc(reader, 'get_wholesale_catalog_sku_choices'), 'Readers must not get edit SKU choices')
  await blocked(reader.client.from('wholesale_catalog_products').select(), 'Catalog tables must reject direct reads')

  const smallSku = { sku: 'QA-100', product_name: '検証用抹茶', category: '抹茶', net_content: 100, content_unit: 'g',
    wholesale_price_yen: 2500, packaging_cost_yen: 99, note: 'PRIVATE-SUPPLIER' }
  const small = await unwrap(sku(admin, null, smallSku), 'Create 100 g SKU')
  const large = await unwrap(sku(admin, null, { ...smallSku, sku: 'QA-1K', net_content: 1, content_unit: 'kg', wholesale_price_yen: 0 }), 'Create 1 kg SKU')
  assert.equal((await unwrap(rpc(admin, 'get_wholesale_catalog_sku_choices'), 'Get edit SKU choices')).length, 2)

  const adminPhoto = `${admin.id}/${randomUUID()}.jpg`
  const readerPhoto = `${reader.id}/${randomUUID()}.jpg`
  const bytes = new Uint8Array([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
    0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
  ])
  await blocked(upload(reader, readerPhoto, bytes), 'Readers must not upload')
  await blocked(upload(admin, readerPhoto, bytes), 'Administrators upload only under their own ID')
  await blocked(upload(admin, adminPhoto, bytes, 'text/plain'), 'Bucket MIME allowlist must be enforced')
  await unwrap(upload(admin, adminPhoto, bytes), 'Upload private photo')

  const draft = { ...emptyDraft, primary_product_id: small, sku_ids: [small, large], photo_path: adminPhoto,
    taste: [5,null,2,4,null,3], public_note: '公開用備考', copy_en: { name: 'Sample Matcha', packaging_cost_yen: 'PRIVATE-PRICE' } }
  await blocked(save(reader, draft), 'Readers must not save the catalog')
  const id = await unwrap(save(admin, draft), 'Save unpublished catalog product with both SKUs')
  assert.equal((await unwrap(read(reader), 'Read before publication')).products.length, 0)
  await blocked(photo(reader, adminPhoto), 'Readers must not download unpublished photos')
  const initial = (await unwrap(read(admin), 'Read unpublished admin record')).products.find(product => product.id === id)
  await unwrap(save(admin, { ...initial, listed: true, sweetness: 4 }), 'Publish catalog record in test stack')
  await blocked(save(admin, { ...initial, listed: false }), 'A stale edit must be rejected')

  const published = (await unwrap(read(reader), 'Read published catalog')).products[0]
  assert.equal(published.id, id)
  assert.deepEqual(published.taste, draft.taste)
  assert.equal(published.sweetness, 4)
  assert.deepEqual(published.copy_en, { name: 'Sample Matcha' })
  assert.doesNotMatch(JSON.stringify(published), /PRIVATE-|packaging_cost_yen/)
  assert.equal(published.variants.find(variant => variant.id === large).price, null)
  assert.equal(published.variants.find(variant => variant.id === small).price, 2500)
  const downloaded = await unwrap(photo(reader, adminPhoto), 'Download published photo')
  assert.deepEqual(new Uint8Array(await downloaded.arrayBuffer()), bytes)
  await blocked(photo(pending, adminPhoto), 'Pending users must not download published photos')
  await blocked(guest.storage.from(bucket).download(adminPhoto), 'Guests must not download published photos')

  await unwrap(sku(admin, small, { ...smallSku, wholesale_price_yen: 3600 }), 'Change wholesale price through existing SKU RPC')
  const current = (await unwrap(read(reader), 'Read repriced catalog')).products[0]
  assert.equal(current.variants.find(variant => variant.id === small).price, 3600)
  await unwrap(sku(admin, small, { ...smallSku, status: 'INACTIVE' }), 'Deactivate the primary SKU')
  assert.equal((await unwrap(read(reader), 'Read after SKU deactivation')).products.length, 0)
  await blocked(photo(reader, adminPhoto), 'Inactive primary SKU must also hide the attached photo')
  assert.equal((await unwrap(photo(admin, adminPhoto), 'Original remains downloadable by admin')).size, bytes.length)
})
