import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '@astryxdesign/core/Button'
import { Save } from 'lucide-react'
import { Dialog, DialogHeader } from '../AppDialog'
import { CatalogPhoto } from './CatalogVisuals'
import { loadCatalogSkuChoices, saveCatalogProduct, saveCatalogSettings, uploadCatalogPhoto } from '../../lib/wholesaleCatalog'
import {
  capacityLabel, emptyDraft, formatPrice, productLabels, settingsLabels, sweetnessAxis, tasteAxes,
  type CatalogDraft, type CatalogProduct, type CatalogSettings, type CatalogVariant, type ProductCopyKey, type ProductMetadata,
} from '../../lib/wholesaleCatalogModel'

function errorMessage(error: unknown, fallback: string) {
  return error && typeof error === 'object' && 'message' in error ? String(error.message) : fallback
}
const metadata = (Object.keys(productLabels) as ProductCopyKey[]).filter(
  (key): key is ProductMetadata => key !== 'name' && key !== 'category')

export function CatalogEditor({ product, onClose, onSaved }: {
  product: CatalogProduct | null
  onClose: () => void
  onSaved: () => void
}) {
  const [draft, setDraft] = useState<CatalogDraft>(() => product ? { ...product, sku_ids: product.sku_ids ?? [] } : emptyDraft)
  const [choices, setChoices] = useState<CatalogVariant[] | null>(null)
  const [skuQuery, setSkuQuery] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [localPhoto, setLocalPhoto] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [choiceError, setChoiceError] = useState('')
  function refreshChoices() {
    setChoiceError('')
    void loadCatalogSkuChoices().then(setChoices).catch(error => setChoiceError(errorMessage(error, 'SKUを読み込めませんでした。')))
  }
  useEffect(refreshChoices, [])
  useEffect(() => {
    if (!file) return
    const url = URL.createObjectURL(file)
    setLocalPhoto(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const { sku_ids: selected, primary_product_id: primary } = draft
  const activePrimary = choices?.some(choice => choice.id === primary)
  const selectedNotAvailable = selected.filter(id => choices && !choices.some(choice => choice.id === id))
  const query = skuQuery.trim().normalize('NFKC').toLocaleLowerCase('ja')
  const visibleChoices = choices?.filter(choice => selected.includes(choice.id) ||
    `${choice.name} ${choice.sku}`.normalize('NFKC').toLocaleLowerCase('ja').includes(query))
  const close = (open: boolean) => { if (!open && !busy) onClose() }

  function toggleSku(id: string) {
    setDraft(current => {
      const next = current.sku_ids.includes(id) ? current.sku_ids.filter(item => item !== id) : [...current.sku_ids, id]
      return { ...current, sku_ids: next, primary_product_id: next.includes(current.primary_product_id) ? current.primary_product_id : next[0] || '' }
    })
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!selected.length || !primary) return setError('容量別SKUと商品名の参照元を選んでください。')
    if (draft.listed && !activePrimary) return setError('掲載するには販売中のSKUを商品名の参照元に選んでください。')
    setBusy(true)
    setError('')
    try {
      let payload = draft
      if (file) {
        payload = { ...draft, photo_path: await uploadCatalogPhoto(file) }
        setDraft(payload)
        setFile(null)
      }
      await saveCatalogProduct(payload)
      onSaved()
    } catch (error) {
      setError(errorMessage(error, '商品を保存できませんでした。'))
    } finally {
      setBusy(false)
    }
  }

  return <Dialog isOpen onOpenChange={close} purpose="form" width="min(760px, 96vw)" maxHeight="90dvh"
    className="catalog-dialog" error={error}>
    <DialogHeader title={product ? '掲載商品を編集' : '掲載商品を追加'} onOpenChange={close} />
    <form className="catalog-dialog-body" onSubmit={save}>
      <fieldset disabled={busy}>
        <legend>商品マスタとの連携</legend>
        <p className="catalog-muted">商品名・茶種は代表SKUから参照します。卸価格の変更は<Link to="/price-list">商品価格表</Link>で行います。</p>
        <label>SKUを検索<input type="search" value={skuQuery} onChange={event => setSkuQuery(event.target.value)} /></label>
        {choiceError && <div role="alert">{choiceError} <Button label="再読み込み" variant="secondary" onClick={refreshChoices} /></div>}
        {!choiceError && choices === null && <p role="status">SKUを読み込み中…</p>}
        {choices && !choices.length && !selectedNotAvailable.length && <p>先に<Link to="/products">商品マスタ</Link>へ販売中のSKUを登録してください。</p>}
        {!!visibleChoices?.length && <div className="catalog-checklist">
          {visibleChoices.map(choice => <label className="catalog-checkbox" key={choice.id}>
            <input type="checkbox" checked={selected.includes(choice.id)} onChange={() => toggleSku(choice.id)}/>
            <span>{choice.name}<small>{choice.sku} · {capacityLabel(choice)} · {formatPrice(choice.price, 'ja')}</small></span>
          </label>)}
        </div>}
        {selectedNotAvailable.map(id => <label className="catalog-checkbox" key={id}>
          <input type="checkbox" checked onChange={() => toggleSku(id)} />
          <span>{id === product?.primary_product_id ? product.product_name : id}（販売終了・削除済み）</span>
        </label>)}
        <label>商品名・茶種の参照元（代表SKU）
          <select required value={primary} onChange={event => setDraft({ ...draft, primary_product_id: event.target.value })}>
            <option value="">代表SKUを選択</option>
            {selectedNotAvailable.map(id => <option key={id} value={id}>{id === product?.primary_product_id ? product.product_name : id}（使用停止）</option>)}
            {choices?.filter(choice => selected.includes(choice.id)).map(choice => <option key={choice.id} value={choice.id}>{choice.name} · {choice.sku}</option>)}
          </select>
        </label>
      </fieldset>
      <fieldset disabled={busy}>
        <legend>掲載情報</legend>
        <div className="catalog-form-grid">
          {metadata.filter(key => key !== 'public_note').map(key => <label key={key}>{productLabels[key][0]}
            <input maxLength={120} value={draft[key]} onChange={event => setDraft({ ...draft, [key]: event.target.value })} />
          </label>)}
          <label>原料区分<select value={draft.origin_type} onChange={event => setDraft({ ...draft, origin_type: event.target.value as CatalogDraft['origin_type'] })}>
            <option value="">未設定</option><option value="single">シングルオリジン</option><option value="blend">合組</option>
          </select></label>
          <label>表示順<input type="number" min={0} step={1} max={2147483647} required value={Number.isNaN(draft.display_order) ? '' : draft.display_order}
            onChange={event => setDraft({ ...draft, display_order: event.target.valueAsNumber })} /></label>
        </div>
        <label>バイヤー向け備考<textarea rows={3} maxLength={600} value={draft.public_note} onChange={event => setDraft({ ...draft, public_note: event.target.value })} /></label>
        <label className="catalog-checkbox"><input type="checkbox" checked={draft.listed} onChange={event => setDraft({ ...draft, listed: event.target.checked })} />カタログに掲載する</label>
      </fieldset>
      <fieldset disabled={busy}>
        <legend>商品写真</legend>
        {file && localPhoto ? <img className="catalog-photo" src={localPhoto} alt="選択した商品写真" />
          : draft.photo_path && <CatalogPhoto path={draft.photo_path} name={product?.product_name || '商品写真'} />}
        <label>写真を選択<input type="file" accept="image/*" onChange={event => {
          const selectedFile = event.target.files?.[0]
          if (selectedFile) { setLocalPhoto(''); setFile(selectedFile) }
          event.target.value = ''
        }} /></label>
        {(draft.photo_path || file) && <Button variant="secondary" label="写真を掲載から外す" onClick={() => {
          setDraft({ ...draft, photo_path: null }); setFile(null); setLocalPhoto('')
        }} />}
      </fieldset>
      <fieldset disabled={busy}>
        <legend>味覚評価</legend>
        <div className="catalog-form-grid">
          {tasteAxes.map(([label], index) => <label key={label}>{label}<select aria-label={label} value={(index === sweetnessAxis ? draft.sweetness : draft.taste[index]) ?? ''}
            onChange={event => {
              const score = event.target.value ? Number(event.target.value) : null
              setDraft(current => index === sweetnessAxis
                ? { ...current, sweetness: score }
                : { ...current, taste: current.taste.map((value, i) => i === index ? score : value) })
            }}>
            <option value="">未評価</option>{[1,2,3,4,5].map(score => <option key={score}>{score}</option>)}
          </select></label>)}
        </div>
      </fieldset>
      <fieldset disabled={busy}>
        <legend>英語表記</legend>
        <div className="catalog-form-grid">
          {(Object.keys(productLabels) as ProductCopyKey[]).map(key => <label key={key}>{productLabels[key][0]}（英語）
            <textarea rows={key === 'public_note' ? 3 : 1} maxLength={key === 'public_note' ? 600 : 120}
              value={draft.copy_en[key] ?? ''} onChange={event => setDraft({ ...draft, copy_en: { ...draft.copy_en, [key]: event.target.value } })} />
          </label>)}
        </div>
      </fieldset>
      <Button className="ui-astryx-action" type="submit" variant="primary" icon={<Save size={16}/>} label="商品を保存" isLoading={busy} isDisabled={!choices || busy} />
    </form>
  </Dialog>
}

export function CatalogSettingsEditor({ settings, onClose, onSaved }: {
  settings: CatalogSettings
  onClose: () => void
  onSaved: () => void
}) {
  const [draft, setDraft] = useState(settings)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const close = (open: boolean) => { if (!open && !busy) onClose() }
  async function save(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await saveCatalogSettings(draft)
      onSaved()
    } catch (error) {
      setError(errorMessage(error, '基本情報を保存できませんでした。'))
    } finally {
      setBusy(false)
    }
  }
  return <Dialog isOpen onOpenChange={close} purpose="form" width="min(720px, 96vw)" maxHeight="90dvh"
    className="catalog-dialog" error={error}>
    <DialogHeader title="カタログの基本情報" onOpenChange={close}/>
    <form className="catalog-dialog-body" onSubmit={save}>
      <label>価格有効期限<input type="date" disabled={busy} value={draft.valid_until ?? ''}
        onChange={event => setDraft({ ...draft, valid_until: event.target.value || null })}/></label>
      {(['ja','en'] as const).map((lang, index) => <fieldset key={lang} disabled={busy}>
        <legend>{lang === 'ja' ? '日本語' : 'English'}</legend>
        <div className="catalog-form-grid">
          {(Object.keys(settingsLabels) as (keyof typeof settingsLabels)[]).map(key => <label key={key}>{settingsLabels[key][index]}
            <textarea rows={key === 'sample' || key === 'footnote' ? 3 : 1} maxLength={240}
              value={draft[lang][key] ?? ''} onChange={event => setDraft({
                ...draft, [lang]: { ...draft[lang], [key]: event.target.value },
              })} />
          </label>)}
        </div>
      </fieldset>)}
      <Button className="ui-astryx-action" type="submit" variant="primary" icon={<Save size={16}/>} label="基本情報を保存" isLoading={busy} isDisabled={busy}/>
    </form>
  </Dialog>
}
