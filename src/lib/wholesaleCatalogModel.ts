export const tasteAxes = [
  ['旨み', 'Umami'], ['渋み', 'Astringency'], ['苦味', 'Bitterness'],
  ['香り', 'Aroma'], ['爽やかさ', 'Freshness'], ['甘み', 'Sweetness'],
] as const
export const sweetnessAxis = tasteAxes.length - 1

export const productLabels = {
  name: ['商品名', 'Product name'],
  category: ['茶種', 'Tea type'],
  cultivar: ['品種', 'Cultivar'],
  origin: ['産地', 'Origin'],
  harvest: ['収穫時期', 'Harvest'],
  brand_group: ['ブランド区分', 'Brand'],
  moq: ['最小発注数量', 'Minimum order'],
  lead_time: ['納期', 'Lead time'],
  public_note: ['バイヤー向け備考', 'Notes'],
} as const

export const settingsLabels = {
  title: ['表題', 'Title'],
  company: ['会社名', 'Company'],
  address: ['住所', 'Address'],
  contact: ['連絡先', 'Contact'],
  sample: ['サンプル提供の注記', 'Samples'],
  footnote: ['その他の注記', 'Additional notes'],
} as const

export type Language = 'ja' | 'en'
export type ProductCopyKey = keyof typeof productLabels
export type ProductMetadata = Exclude<ProductCopyKey, 'name' | 'category'>
export type SettingsCopy = Partial<Record<keyof typeof settingsLabels, string>>
export type CatalogVariant = {
  id: string
  sku: string
  name: string
  amount: number
  unit: string
  package: string
  price: number | null
}
export type CatalogDraft = Record<ProductMetadata, string> & {
  id?: string
  primary_product_id: string
  copy_en: Partial<Record<ProductCopyKey, string>>
  origin_type: '' | 'single' | 'blend'
  taste: (number | null)[]
  sweetness?: number | null
  photo_path: string | null
  listed: boolean
  display_order: number
  sku_ids: string[]
  updated_at?: string
}
export type CatalogProduct = Omit<CatalogDraft, 'id' | 'sku_ids' | 'updated_at'> & {
  id: string
  updated_at: string
  sku_ids: string[] | null
  product_name: string
  category: string
  master_active: boolean
  variants: CatalogVariant[]
}
export type CatalogSettings = {
  ja: SettingsCopy
  en: SettingsCopy
  valid_until: string | null
  updated_at: string
}
export type CatalogData = { products: CatalogProduct[]; settings: CatalogSettings }

export const emptyDraft: CatalogDraft = {
  primary_product_id: '', cultivar: '', origin: '', harvest: '', brand_group: '', origin_type: '',
  moq: '', lead_time: '', public_note: '', copy_en: {}, taste: tasteAxes.map(() => null), sweetness: null,
  photo_path: null, listed: false, display_order: 0, sku_ids: [],
}

const gramsByUnit: Readonly<Record<string, number>> = { g: 1, kg: 1000, mg: 0.001, 'グラム': 1, 'キログラム': 1000 }
const unitText = (unit: string) => unit.normalize('NFKC').trim().toLowerCase()
export function weightGrams(variant: Pick<CatalogVariant, 'amount' | 'unit'>): number | null {
  const scale = gramsByUnit[unitText(variant.unit)]
  return Number.isFinite(scale) && variant.amount > 0 ? Number((variant.amount * scale).toFixed(6)) : null
}
export function capacityKey(variant: CatalogVariant) {
  const grams = weightGrams(variant)
  return grams === null ? `unit:${variant.amount}:${unitText(variant.unit)}` : `g:${grams}`
}
export function massLabel(grams: number) {
  return grams >= 1000 ? `${grams / 1000} kg` : `${grams} g`
}
export function capacityLabel(variant: Pick<CatalogVariant, 'amount' | 'unit'>) {
  const grams = weightGrams(variant)
  return grams === null ? `${variant.amount} ${variant.unit}`.trim() : massLabel(grams)
}
export function capacities(variants: CatalogVariant[]) {
  const sorted = [...variants].sort((a,b) =>
    (weightGrams(a) ?? Infinity) - (weightGrams(b) ?? Infinity) || capacityLabel(a).localeCompare(capacityLabel(b), 'ja'))
  return [...new Map(sorted.map(variant => [capacityKey(variant), capacityLabel(variant)]))]
}
export function matchingVariants(variants: CatalogVariant[], capacity: string) {
  return capacity ? variants.filter(variant => capacityKey(variant) === capacity) : variants
}
export function formatYen(price: number) {
  return new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY', maximumFractionDigits: 2 }).format(price)
}
export function formatPrice(price: number | null, lang: Language) {
  if (price === null || price <= 0) return lang === 'ja' ? '個別見積もり' : 'On request'
  return lang === 'ja' ? formatYen(price) : `JPY ${new Intl.NumberFormat('en', { maximumFractionDigits: 2 }).format(price)}`
}
export function kiloPrice(v: CatalogVariant) {
  const grams = weightGrams(v)
  return v.price !== null && v.price > 0 && grams ? v.price * 1000 / grams : null
}

export const catalogFilters = [
  ['category', '茶種'], ['harvest', '収穫時期'], ['brand_group', 'ブランド区分'], ['origin', '産地'],
] as const
export type Filters = Partial<Record<(typeof catalogFilters)[number][0], string>> & {
  query: string
  status: 'all' | 'listed' | 'hidden'
  originType?: CatalogDraft['origin_type']
}
export function isListed(product: CatalogProduct) {
  return product.listed && product.master_active
}
const normalized = (text: string) => text.normalize('NFKC').toLocaleLowerCase('ja')
export function filterProducts(products: CatalogProduct[], filters: Filters) {
  const query = normalized(filters.query).trim().split(/\s+/).filter(Boolean)
  return products.filter(product => {
    if (filters.status !== 'all' && isListed(product) !== (filters.status === 'listed')) return false
    if (filters.originType && product.origin_type !== filters.originType) return false
    if (catalogFilters.some(([key]) => filters[key] && product[key] !== filters[key])) return false
    const source = normalized([
      product.product_name, product.category, product.cultivar, product.origin, product.harvest, product.brand_group,
      ...Object.values(product.copy_en), ...product.variants.flatMap(variant => [variant.sku, variant.name]),
    ].join(' '))
    return query.every(word => source.includes(word))
  })
}

export function catalogTaste(product: Pick<CatalogDraft, 'taste' | 'sweetness'>) {
  return tasteAxes.map((_, index) => index === sweetnessAxis ? product.sweetness ?? null : product.taste[index] ?? null)
}

export function tastePoint(index: number, score: number, radius: number) {
  const angle = Math.PI * (index / 3 - 0.5)
  return [Math.cos(angle) * radius * score / 5, Math.sin(angle) * radius * score / 5] as const
}

export type BuyerProduct = {
  id: string
  name: string
  photoPath: string | null
  details: [string, string][]
  note: string
  taste: (number | null)[]
  variants: Pick<CatalogVariant, 'id' | 'amount' | 'unit' | 'price'>[]
}

export function buyerProduct(product: CatalogProduct, lang: Language, showPrices: boolean): BuyerProduct {
  const copy = (key: ProductCopyKey, ja: string) => lang === 'en' ? product.copy_en[key] || ja : ja
  const langIndex = lang === 'ja' ? 0 : 1
  const detail = (key: ProductCopyKey, value: string): [string, string] => [productLabels[key][langIndex], copy(key, value)]
  const typeLabel = product.origin_type === 'single' ? ['シングルオリジン', 'Single origin']
    : product.origin_type === 'blend' ? ['合組', 'Blend'] : ['', '']
  const details: [string, string][] = [
    detail('category', product.category), detail('cultivar', product.cultivar), detail('origin', product.origin),
    detail('harvest', product.harvest), detail('brand_group', product.brand_group),
    [lang === 'ja' ? '原料区分' : 'Origin type', typeLabel[langIndex]],
    detail('moq', product.moq), detail('lead_time', product.lead_time),
  ]
  return {
    id: product.id,
    name: copy('name', product.product_name),
    photoPath: product.photo_path,
    details: details.filter(([, value]) => Boolean(value)),
    note: copy('public_note', product.public_note),
    taste: catalogTaste(product),
    variants: [...product.variants].sort((a,b) => (weightGrams(a) ?? Infinity) - (weightGrams(b) ?? Infinity))
      .map(({ id, amount, unit, price }) => ({ id, amount, unit, price: showPrices ? price : null })),
  }
}
