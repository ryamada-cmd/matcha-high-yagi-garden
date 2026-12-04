import { emptyDraft, isListed, type CatalogDraft, type CatalogProduct, type CatalogSettings, type CatalogVariant } from '../src/lib/wholesaleCatalogModel'

const viewOnly = new URLSearchParams(location.search).get('viewOnly') === '1'
const testingMany = new URLSearchParams(location.search).get('many') === '1'
const choices: CatalogVariant[] = [
  { id: 'a-100', amount: 100, unit: 'g', name: '宇治抹茶 おくみどり', sku: 'QA-MATCHA-100', package: 'アルミ袋', price: 3500 },
  { id: 'a-kg', amount: 1, unit: 'kg', name: '宇治抹茶 おくみどり', sku: 'QA-MATCHA-1K', package: 'アルミ袋', price: 30000 },
  { id: 'b-100', amount: 100, unit: 'g', name: '京都 ほうじ茶', sku: 'QA-HOJI-100', package: 'アルミ袋', price: null },
  { id: 'c-kg', amount: 1, unit: 'kg', name: '京都 煎茶', sku: 'QA-SENCHA-1K', package: 'アルミ袋', price: 9800 },
]
const settings: CatalogSettings = {
  ja: { title: '商品カタログ', company: '五代目 八木一兵衛', address: '京都府綴喜郡井手町（検証用表記）',
    contact: 'catalog@example.invalid', sample: 'サンプルの容量と送料はお問い合わせください。', footnote: '検証用の架空データです。商談には使用できません。' },
  en: { title: 'Wholesale Tea Catalogue', company: 'Yagi Ichibei, Fifth Generation', address: 'Ide, Kyoto, Japan (sample address)',
    contact: 'catalog@example.invalid', sample: 'Please enquire about sample sizes and shipping.', footnote: 'Sample data for testing. Not for commercial use.' },
  valid_until: '2027-03-31', updated_at: 'fixture',
}
let products: CatalogProduct[] = [
  { ...emptyDraft, id: 'catalog-matcha', updated_at: 'fixture', master_active: true, product_name: choices[0].name, category: '抹茶',
    primary_product_id: choices[0].id, sku_ids: ['a-100','a-kg'], variants: choices.slice(0,2), listed: true,
    cultivar: 'おくみどり', origin: '京都府井手町', harvest: '一番茶', brand_group: '自園', origin_type: 'single',
    taste: [5,2,2,4,4,5], sweetness: 4, photo_path: 'fixture/matcha.jpg', moq: '100 g', lead_time: '5営業日',
    copy_en: { name: 'Uji Okumidori Matcha', category: 'Matcha', cultivar: 'Okumidori', origin: 'Ide, Kyoto',
      harvest: 'First harvest', brand_group: 'Estate grown', moq: '100 g', lead_time: 'Usually ships within five business days after confirmation. Allow additional time for overseas orders.' } },
  { ...emptyDraft, id: 'catalog-hoji', updated_at: 'fixture', master_active: true, product_name: choices[2].name, category: 'ほうじ茶',
    primary_product_id: choices[2].id, sku_ids: ['b-100'], variants: [choices[2]], listed: true,
    origin: '京都府', harvest: '秋番茶', brand_group: '業務用', origin_type: 'blend', taste: [null,1,null,5,null,3],
    copy_en: { name: 'Kyoto Roasted Tea', category: 'Hojicha', origin: 'Kyoto', harvest: 'Autumn harvest', brand_group: 'Wholesale' } },
  { ...emptyDraft, id: 'catalog-sencha', updated_at: 'fixture', master_active: true, product_name: choices[3].name, category: '煎茶',
    primary_product_id: choices[3].id, sku_ids: ['c-kg'], variants: [choices[3]], cultivar: 'やぶきた', origin: '滋賀県',
    public_note: 'HIDDEN-PRODUCT', copy_en: { name: 'House Sencha' } },
]
if (testingMany) products.push(...Array.from({ length: 15 }, (_, index): CatalogProduct => ({
  ...products[0], id: `catalog-${index+4}`, product_name: `検証用 抹茶 ${index+4}`, display_order: index+1,
  taste: emptyDraft.taste, sweetness: null, photo_path: null, copy_en: { name: `Sample Matcha ${index+4}`, category: 'Matcha' },
})))

export async function loadCatalog() {
  return structuredClone({ products: viewOnly ? products.filter(isListed) : products, settings })
}
export async function loadCatalogSkuChoices() { return structuredClone(choices) }
export async function saveCatalogSettings(data: CatalogSettings) { Object.assign(settings, data) }
export async function saveCatalogProduct(draft: CatalogDraft) {
  const { id = `fixture-${products.length}`, ...fields } = draft
  const primary = choices.find(choice => choice.id === draft.primary_product_id)
  if (!primary) throw new Error('代表SKUを選択してください。')
  const old = products.find(product => product.id === id)
  const data = { ...fields, id, master_active: true, product_name: primary.name,
    category: ['抹茶','抹茶','ほうじ茶','煎茶'][choices.indexOf(primary)],
    variants: choices.filter(choice => draft.sku_ids.includes(choice.id)), updated_at: 'updated' }
  if (old) products = products.map(product => product.id === id ? data : product)
  else products.push(data)
}

const uploads = new Map<string, File>()
export async function uploadCatalogPhoto(file: File) {
  const path = `fixture/${file.name}`
  uploads.set(path, file)
  return path
}
export async function readCatalogPhoto(path: string) {
  const uploaded = uploads.get(path)
  if (uploaded) return uploaded
  const canvas = document.createElement('canvas')
  canvas.width = 480
  canvas.height = 360
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#e5e0d5'
  ctx.fillRect(0,0,480,360)
  ctx.fillStyle = '#a89780'
  ctx.beginPath()
  ctx.ellipse(244,194,145,119,0,0,7)
  ctx.fill()
  ctx.fillStyle = '#f8f2e4'
  ctx.beginPath()
  ctx.ellipse(236,177,142,116,0,0,7)
  ctx.fill()
  const powder = ctx.createRadialGradient(202,151,20,236,177,97)
  powder.addColorStop(0,'#9ca649'); powder.addColorStop(1,'#62762a')
  ctx.fillStyle = powder
  ctx.beginPath()
  ctx.ellipse(236,177,105,79,0,0,7)
  ctx.fill()
  for (let i=0;i<900;i++) {
    const a = i * 2.399963
    const r = Math.sqrt(i / 900)
    ctx.fillStyle = i % 2 ? '#d0d69745' : '#31401e38'
    ctx.fillRect(236 + Math.cos(a)*101*r,177 + Math.sin(a)*76*r,2,2)
  }
  return new Promise<Blob>((resolve,reject) => canvas.toBlob(
    blob => blob ? resolve(blob) : reject(new Error('Fixture image failed')), 'image/jpeg', .9))
}
