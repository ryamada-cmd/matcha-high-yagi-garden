import { useEffect, useState } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { FileDown } from 'lucide-react'
import { Dialog, DialogHeader } from '../AppDialog'
import { readCatalogPhoto } from '../../lib/wholesaleCatalog'
import {
  buyerProduct, capacityLabel, formatPrice, isListed, type CatalogProduct, type CatalogSettings, type Language,
} from '../../lib/wholesaleCatalogModel'
import { CatalogPhoto, TasteRadar } from './CatalogVisuals'

export function CatalogBuyerPreview({ products, filtered, settings, onClose }: {
  products: CatalogProduct[]
  filtered: CatalogProduct[]
  settings: CatalogSettings
  onClose: () => void
}) {
  const listed = products.filter(isListed)
  const filteredIds = new Set(filtered.filter(isListed).map(product => product.id))
  const [scope, setScope] = useState<'all' | 'filtered' | 'selected'>('filtered')
  const [selected, setSelected] = useState<string[]>([...filteredIds])
  const [language, setLanguage] = useState<Language>('ja')
  const [showPrices, setShowPrices] = useState(true)
  const [validUntil, setValidUntil] = useState(settings.valid_until || '')
  const [busy, setBusy] = useState(false)
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')
  const ja = language === 'ja'
  const info = settings[language]
  const documents = listed.filter(product => scope === 'all' ||
    (scope === 'filtered' ? filteredIds.has(product.id) : selected.includes(product.id)))
    .map(product => buyerProduct(product, language, showPrices))
  const title = info.title || (ja ? '業務用商品カタログ' : 'Wholesale Tea Catalogue')
  const company = info.company || (ja ? '五代目 八木一兵衛' : 'Yagi Ichibei, Fifth Generation')
  const close = (open: boolean) => { if (!open && !busy) onClose() }
  const fileName = `yagi-wholesale-catalog-${language}.pdf`
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])

  async function prepare() {
    setBusy(true)
    setError('')
    setUrl('')
    try {
      const { createCatalogPdf } = await import('../../lib/wholesaleCatalogPdf')
      setUrl(URL.createObjectURL(await createCatalogPdf({ products: documents, info, language, showPrices, validUntil, readPhoto: readCatalogPhoto })))
    } catch (error) {
      setError(error && typeof error === 'object' && 'message' in error ? String(error.message) : 'PDFを作成できませんでした。')
    } finally {
      setBusy(false)
    }
  }

  return <Dialog isOpen onOpenChange={close} width="min(920px, 96vw)" maxHeight="90dvh" purpose="form"
    className="catalog-dialog" error={error}>
    <DialogHeader title="バイヤー向けプレビュー" onOpenChange={close} />
    <div className="catalog-dialog-body">
      <fieldset disabled={busy}>
        <legend>出力設定</legend>
        <div className="catalog-form-grid">
          <label>出力する商品<select aria-label="出力する商品" value={scope} onChange={event => {
            setScope(event.target.value as typeof scope); setUrl('')
          }}>
            <option value="filtered">絞り込み対象の掲載商品（{filteredIds.size}件）</option>
            <option value="all">全掲載商品（{listed.length}件）</option>
            <option value="selected">商品を選択</option>
          </select></label>
          <label>出力言語<select aria-label="出力言語" value={language} onChange={event => { setLanguage(event.target.value as Language); setUrl('') }}>
            <option value="ja">日本語</option><option value="en">English</option>
          </select></label>
          <label className="catalog-checkbox"><input type="checkbox" checked={showPrices} onChange={event => {
            setShowPrices(event.target.checked); setUrl('')
          }} />卸価格を表示する</label>
          {showPrices && <label>価格有効期限<input type="date" value={validUntil} onChange={event => {
            setValidUntil(event.target.value); setUrl('')
          }} /></label>}
        </div>
        {scope === 'selected' && <div className="catalog-checklist" role="group" aria-label="出力する商品を選択">
          {listed.map(product => <label className="catalog-checkbox" key={product.id}>
            <input type="checkbox" checked={selected.includes(product.id)} onChange={() => {
              setSelected(current => current.includes(product.id) ? current.filter(id => id !== product.id) : [...current, product.id])
              setUrl('')
            }} />{product.product_name}
          </label>)}
        </div>}
      </fieldset>
      <div className="catalog-actions">
        <Button className="ui-astryx-action" variant="primary" icon={<FileDown size={16}/>} label="PDFを作成"
          isDisabled={busy || !documents.length} isLoading={busy} onClick={() => void prepare()}/>
        {url && <><a href={url} target="_blank" rel="noopener">PDFを開く</a><a href={url} download={fileName}>PDFを保存</a></>}
        <span role="status">{busy ? 'PDFを作成中…' : url ? 'PDFを作成しました' : `${documents.length}件を出力`}</span>
      </div>
      {!!documents.length && <section className="catalog-buyer-sheet" lang={language} aria-label={title}>
        <header>
          <p>{company}</p><h2>{title}</h2>
          {info.address && <p>{info.address}</p>}{info.contact && <p>{info.contact}</p>}
          {showPrices && validUntil && <p>{ja ? '価格有効期限' : 'Prices valid until'} {validUntil}</p>}
        </header>
        {documents.map(product => <article key={product.id} className="catalog-buyer-product">
          {(product.photoPath || product.taste.some(score => score !== null)) && <div className="catalog-buyer-visual">
            {product.photoPath && <CatalogPhoto key={product.photoPath} path={product.photoPath} name={product.name}/>}
            <TasteRadar scores={product.taste} language={language}/>
          </div>}
          <div>
            <h3>{product.name}</h3>
            <dl className="catalog-details catalog-buyer-details">
              {product.details.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}
              {!showPrices && !!product.variants.length && <div>
                <dt>{ja ? '容量' : 'Sizes'}</dt><dd>{[...new Set(product.variants.map(capacityLabel))].join(' / ')}</dd>
              </div>}
            </dl>
            {showPrices && <div className="catalog-buyer-price">
              <h4>{ja ? '容量別卸価格' : 'Wholesale prices by size'}</h4>
              <ul className="catalog-prices">
                {product.variants.map(variant => <li key={variant.id}>
                  <span>{capacityLabel(variant)}</span><b>{formatPrice(variant.price, language)}</b>
                </li>)}
                {!product.variants.length && <li className="catalog-buyer-inquiry"><b>{formatPrice(null, language)}</b></li>}
              </ul>
            </div>}
            {product.note && <p>{product.note}</p>}
          </div>
        </article>)}
        {info.sample && <p>{info.sample}</p>}{info.footnote && <p>{info.footnote}</p>}
      </section>}
    </div>
  </Dialog>
}
