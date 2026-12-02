import { supabase } from './supabase'
import type { CatalogData, CatalogDraft, CatalogSettings, CatalogVariant } from './wholesaleCatalogModel'

const bucket = 'wholesale-catalog'

export async function loadCatalog(): Promise<CatalogData> {
  const { data, error } = await supabase.rpc('get_wholesale_catalog')
  if (error) throw error
  return data as CatalogData
}

export async function loadCatalogSkuChoices(): Promise<CatalogVariant[]> {
  const { data, error } = await supabase.rpc('get_wholesale_catalog_sku_choices')
  if (error) throw error
  return data as CatalogVariant[]
}

export async function saveCatalogProduct(draft: CatalogDraft) {
  const { error } = await supabase.rpc('save_wholesale_catalog_product', { p_payload: draft })
  if (error) throw error
}

export async function saveCatalogSettings(settings: CatalogSettings) {
  const { error } = await supabase.rpc('save_wholesale_catalog_settings', { p_payload: settings })
  if (error) throw error
}

export async function readCatalogPhoto(path: string) {
  const { data, error } = await supabase.storage.from(bucket).download(path)
  if (error) throw error
  return data
}

export async function uploadCatalogPhoto(file: File) {
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) throw new Error('ログインし直してから写真を登録してください。')
  if (file.size > 30_000_000) throw new Error('30 MB以下の写真を選択してください。')
  if (file.type === 'image/svg+xml' || (file.type && !file.type.startsWith('image/'))) {
    throw new Error('JPEG、PNGなどの商品写真を選択してください。')
  }
  const source = URL.createObjectURL(file)
  let jpeg: Blob
  try {
    const image = new Image()
    image.src = source
    try { await image.decode() } catch { throw new Error('写真を読み込めません。JPEGまたはPNGに変換して再試行してください。') }
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(image.naturalWidth * scale)
    canvas.height = Math.round(image.naturalHeight * scale)
    const context = canvas.getContext('2d')
    if (!context) throw new Error('写真を処理できませんでした。')
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    jpeg = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
      blob => blob ? resolve(blob) : reject(new Error('写真を保存できませんでした。')), 'image/jpeg', 0.9))
  } finally {
    URL.revokeObjectURL(source)
  }
  const path = `${user.id}/${crypto.randomUUID()}.jpg`
  const { error } = await supabase.storage.from(bucket).upload(path, jpeg, { contentType: 'image/jpeg', upsert: false })
  if (error) throw error
  return path
}
