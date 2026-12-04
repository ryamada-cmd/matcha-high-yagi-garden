import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { TextInput } from '@astryxdesign/core/TextInput'
import { Edit3, Eye, LayoutGrid, List, Plus, RefreshCw, Settings, SlidersHorizontal } from 'lucide-react'
import { useAppPermissions } from '../lib/permissions'
import { loadCatalog } from '../lib/wholesaleCatalog'
import {
  buyerProduct, capacities, capacityKey, capacityLabel, catalogFilters, catalogTaste, filterProducts, formatPrice, formatYen,
  isListed, kiloPrice, matchingVariants, type CatalogData, type CatalogProduct, type Filters,
} from '../lib/wholesaleCatalogModel'
import { CatalogPhoto, TasteRadar } from '../components/wholesaleCatalog/CatalogVisuals'
import { CatalogEditor, CatalogSettingsEditor } from '../components/wholesaleCatalog/CatalogEditors'
import { CatalogBuyerPreview } from '../components/wholesaleCatalog/CatalogBuyerPreview'
import '../wholesale-catalog.css'

function PriceAtCapacity({ product, capacity, onCapacity }: {
  product: CatalogProduct
  capacity: string
  onCapacity: (capacity: string) => void
}) {
  const available = capacities(product.variants)
  const selected = matchingVariants(product.variants, capacity)
  const hasCapacity = available.some(([key]) => key === capacity)
  return <div className="catalog-variant">
    {!!available.length && <label className="catalog-tier-label">容量
      <select aria-label={`${product.product_name}の容量`} value={!capacity || hasCapacity ? capacity : '__missing'}
        onChange={event => onCapacity(event.target.value)}>
        <option value="">すべての登録容量</option>
        {available.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        {capacity && !hasCapacity && <option value="__missing" disabled>選択した容量の登録なし</option>}
      </select>
    </label>}
    {selected.length ? <ul className="catalog-prices">{selected.map(variant => {
      const equivalent = kiloPrice(variant)
      const sameSize = product.variants.filter(item => capacityKey(item) === capacityKey(variant)).length > 1
      return <li key={variant.id}>
        <span>{capacityLabel(variant)}{sameSize && <small>{variant.package ? `${variant.package} · ` : ''}{variant.sku}</small>}</span>
        <span><b>{formatPrice(variant.price, 'ja')}</b>
          {equivalent !== null && <small>{formatYen(equivalent)} / kg</small>}
        </span>
      </li>
    })}</ul> : <p className="catalog-muted">{capacity ? '選択した容量のSKUは未登録' : '対応するSKUが販売停止中'}</p>}
  </div>
}

export default function WholesaleCatalogPage() {
  const { allowed } = useAppPermissions()
  const canManage = allowed('products.manage')
  const [data, setData] = useState<CatalogData | null>(null)
  const [filters, setFilters] = useState<Filters>({ query: '', status: 'all' })
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [view, setView] = useState<'cards' | 'table'>('cards')
  const [capacity, setCapacity] = useState('')
  const [overrides, setOverrides] = useState<Record<string, string>>({})
  const [editing, setEditing] = useState<CatalogProduct | null | undefined>()
  const [dialog, setDialog] = useState<'preview' | 'settings' | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [saved, setSaved] = useState('')
  const request = useRef(0)

  const refresh = useCallback(async () => {
    const id = ++request.current
    setLoading(true)
    setError('')
    try {
      const result = await loadCatalog()
      if (request.current === id) setData(result)
      return result
    } catch (error) {
      if (request.current === id) setError(error && typeof error === 'object' && 'message' in error ? String(error.message) : '商品を読み込めませんでした。')
      return null
    } finally {
      if (request.current === id) setLoading(false)
    }
  }, [])
  useEffect(() => {
    void refresh()
    return () => { request.current++ }
  }, [refresh, canManage])
  const products = (data?.products ?? []).filter(product => canManage || isListed(product))
  const filtered = filterProducts(products, canManage ? filters : { ...filters, status: 'all' })
  const sizes = capacities(products.flatMap(product => product.variants))
  const visible = products.filter(isListed).length
  const activeFilters = catalogFilters.filter(([key]) => filters[key]).length + Number(Boolean(capacity)) + Number(canManage && filters.status !== 'all') + Number(Boolean(filters.originType))

  function afterSave(message: string) {
    setEditing(undefined)
    setDialog(null)
    setSaved(message)
    void refresh()
  }

  function variant(product: CatalogProduct) {
    return <PriceAtCapacity product={product} capacity={overrides[product.id] ?? capacity}
      onCapacity={value => setOverrides(current => ({ ...current, [product.id]: value }))} />
  }
  function edit(product: CatalogProduct) {
    return canManage && <Button className="ui-astryx-action" variant="secondary" label="編集"
      icon={<Edit3 size={16} strokeWidth={1.5}/>} onClick={() => setEditing(product)}
      aria-label={`${product.product_name}を編集`}/>
  }
  function details(product: CatalogProduct) {
    return <dl className="catalog-details">{buyerProduct(product, 'ja', false).details.map(([key, value]) =>
      <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
  }
  function name(product: CatalogProduct) {
    return <><h2>{product.product_name}</h2>{canManage && <span className={isListed(product) ? 'catalog-listed' : 'catalog-muted'}>
      {isListed(product) ? '掲載中' : product.listed ? '非掲載（代表SKUの販売停止）' : '非掲載'}
    </span>}</>
  }

  return <div className="page astryx-page wholesale-catalog">
    <div className="page-head">
      <div><h1>業務用商品リスト</h1><p className="sub">掲載商品と容量別の卸価格を確認し、商談用のカタログを作成します。</p></div>
      <div className="catalog-actions">
        <Button className="ui-astryx-action" variant={canManage ? 'secondary' : 'primary'} label="バイヤー向けプレビュー"
          icon={<Eye size={16} strokeWidth={1.5}/>} isDisabled={loading || !visible}
          onClick={async () => { if (await refresh()) setDialog('preview') }}/>
        {canManage && <Button className="ui-astryx-action" variant="primary" label="商品を追加"
          icon={<Plus size={16} strokeWidth={1.5}/>} isDisabled={!data || loading} onClick={() => setEditing(null)}/>}
      </div>
    </div>
    {error && <div className="notice error" role="alert">{error}</div>}
    {saved && <div className="notice success" role="status">{saved}</div>}
    <section className="panel catalog-controls" aria-label="商品検索と表示設定">
      <div className="catalog-search-row">
        <TextInput containerClassName="astryx-search-field" label="商品を検索" isLabelHidden type="search"
          value={filters.query} onChange={query => setFilters(current => ({ ...current, query }))}
          placeholder="商品名・SKU・産地を検索" hasClear width="100%"/>
        <div className="catalog-actions catalog-tools">
          <Button className="ui-astryx-action ui-astryx-refresh" variant="secondary" label="商品リストを更新"
            icon={<RefreshCw size={16} strokeWidth={1.5}/>} isIconOnly isDisabled={loading} onClick={() => void refresh()}/>
          <span className="catalog-filter-toggle"><Button className="ui-astryx-action" variant="secondary"
            label={activeFilters ? `絞り込み (${activeFilters})` : '絞り込み'} aria-expanded={filtersOpen} aria-controls="catalog-filters"
            icon={<SlidersHorizontal size={16} strokeWidth={1.5}/>} onClick={() => setFiltersOpen(open => !open)}/></span>
          {canManage && <Button className="ui-astryx-action" variant="secondary" label="基本情報"
            icon={<Settings size={16} strokeWidth={1.5}/>} isDisabled={!data || loading} onClick={() => setDialog('settings')}/>}
        </div>
      </div>
      <div id="catalog-filters" className={`catalog-filters${filtersOpen ? ' catalog-filters-open' : ''}`}>
        {catalogFilters.map(([key, label]) => {
          const options = [...new Set(products.map(product => product[key]).filter(Boolean))].sort((a,b) => a.localeCompare(b, 'ja'))
          return <label key={key}>{label}<select aria-label={label} value={filters[key] || ''} onChange={event => setFilters({ ...filters, [key]: event.target.value })}>
            <option value="">すべて</option>{options.map(value => <option key={value}>{value}</option>)}
          </select></label>
        })}
        <label>原料区分<select aria-label="原料区分" value={filters.originType ?? ''} onChange={event =>
          setFilters({ ...filters, originType: event.target.value as Filters['originType'] })}>
          <option value="">すべて</option><option value="single">シングルオリジン</option><option value="blend">合組</option>
        </select></label>
        {canManage && <label>掲載状態<select aria-label="掲載状態" value={filters.status} onChange={event => setFilters({ ...filters, status: event.target.value as Filters['status'] })}>
          <option value="all">すべて</option><option value="listed">掲載中</option><option value="hidden">非掲載</option>
        </select></label>}
        <label>比較する容量<select aria-label="比較する容量" value={capacity} onChange={event => { setCapacity(event.target.value); setOverrides({}) }}>
          <option value="">すべて</option>{sizes.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
      </div>
    </section>
    <div className="catalog-results">
      <span className="catalog-muted" role="status">{loading ? '読み込み中…' : data ? `表示 ${filtered.length}件 ／ 掲載 ${visible}件` : '商品を取得できませんでした'}</span>
      <div className="catalog-actions" role="group" aria-label="表示形式">
        <Button className="ui-astryx-action" variant={view === 'cards' ? 'primary' : 'secondary'} label="カード"
          icon={<LayoutGrid size={16} strokeWidth={1.5}/>} aria-pressed={view === 'cards'} onClick={() => setView('cards')}/>
        <Button className="ui-astryx-action" variant={view === 'table' ? 'primary' : 'secondary'} label="テーブル"
          icon={<List size={16} strokeWidth={1.5}/>} aria-pressed={view === 'table'} onClick={() => setView('table')}/>
      </div>
    </div>
    {!loading && data && !filtered.length && <p className="panel catalog-empty">{products.length ? '検索条件に合う商品がありません。' : '掲載商品がありません。'}</p>}
    {view === 'cards' ? <div className="catalog-grid">
      {filtered.map(product => <article className="panel catalog-card" key={product.id}>
        <header>{name(product)}</header>
        {product.photo_path && <CatalogPhoto key={product.photo_path} path={product.photo_path} name={product.product_name}/>}
        {details(product)}
        {variant(product)}
        <TasteRadar scores={catalogTaste(product)}/>
        {product.public_note && <p className="catalog-note">{product.public_note}</p>}
        {canManage && <footer>{edit(product)}</footer>}
      </article>)}
    </div> : !!filtered.length && <div className="panel catalog-table-wrap">
      <table className="catalog-table" aria-label="業務用商品一覧">
        <thead><tr><th scope="col">商品</th><th scope="col">商品情報・味覚</th><th scope="col">容量別卸価格</th>{canManage && <th scope="col" className="catalog-wide-edit">操作</th>}</tr></thead>
        <tbody>{filtered.map(product => <tr key={product.id}>
          <th scope="row">{name(product)}{product.photo_path && <CatalogPhoto key={product.photo_path} path={product.photo_path} name={product.product_name}/>}
            {canManage && <div className="catalog-narrow-edit">{edit(product)}</div>}</th>
          <td>{details(product)}<TasteRadar scores={catalogTaste(product)}/>{product.public_note && <p className="catalog-note">{product.public_note}</p>}</td>
          <td>{variant(product)}</td>{canManage && <td className="catalog-wide-edit">{edit(product)}</td>}
        </tr>)}</tbody>
      </table>
    </div>}
    {canManage && editing !== undefined && <CatalogEditor product={editing} onClose={() => setEditing(undefined)}
      onSaved={() => afterSave('商品を保存しました')}/>}
    {canManage && dialog === 'settings' && data && <CatalogSettingsEditor settings={data.settings}
      onClose={() => setDialog(null)} onSaved={() => afterSave('基本情報を保存しました')}/>}
    {dialog === 'preview' && data && <CatalogBuyerPreview products={products} filtered={filtered} settings={data.settings} onClose={() => setDialog(null)}/>}
  </div>
}
