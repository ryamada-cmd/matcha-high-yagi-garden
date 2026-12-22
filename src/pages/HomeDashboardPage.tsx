import { EnvironmentPanel } from '../components/EnvironmentPanel'
import { Button } from '@astryxdesign/core/Button'
import { Badge } from '@astryxdesign/core/Badge'
import { Card } from '@astryxdesign/core/Card'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, ArrowRight, CalendarClock, CalendarDays, Check, CheckCircle2, CircleAlert, Factory, Leaf, PackageCheck, RefreshCw, Scissors, ShieldAlert, ShoppingCart, SprayCan, Tractor, Users } from 'lucide-react'
import WeatherPanel from '../components/WeatherPanel'
import { loadDashboard, type DashboardAlert, type DashboardData } from '../lib/dashboard'
import { loadFertilizerDashboard, type FertilizerDashboardData } from '../lib/fertilizerDashboard'
import { loadHarvestRecords, loadProcessingBatches, type HarvestRecord, type ProcessingBatch } from '../lib/harvestProcessing'
import { loadManufacturingBatches, loadProductionLots, type ManufacturingBatch, type ProductionLot } from '../lib/production'
import { loadSalesDashboard, type SalesDashboardData } from '../lib/salesDashboard'
import { loadEquipmentDashboard, type EquipmentDashboardData } from '../lib/equipmentDashboard'
import { loadCalendarData, setCalendarTaskStatus, type CalendarData, type CalendarTask } from '../lib/calendar'
import { useAppPermissions } from '../lib/permissions'

const yen = new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY', maximumFractionDigits: 0 })
const num = new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 2 })
const currentYear = () => Number(new Intl.DateTimeFormat('en', { year: 'numeric' }).format(new Date()))
const pad=(n:number)=>String(n).padStart(2,'0')
const today=()=>{const d=new Date();return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`}
const addDays=(s:string,n:number)=>{const d=new Date(`${s}T00:00:00`);d.setDate(d.getDate()+n);return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`}
const taskCategoryLabel:Record<string,string>={GENERAL:'一般',SPRAY:'防除',FERTILIZER:'施肥',HARVEST:'収穫',PROCESSING:'製造',MAINTENANCE:'設備',SALES:'販売',OTHER:'その他'}

function AlertIcon({ severity }: { severity: DashboardAlert['severity'] }) {
  if (severity === 'critical') return <ShieldAlert size={20}/>
  if (severity === 'warning') return <AlertTriangle size={20}/>
  return <CircleAlert size={20}/>
}

type HomeData = {
  defense: DashboardData | null
  fertilizer: FertilizerDashboardData | null
  harvests: HarvestRecord[]
  processing: ProcessingBatch[]
  lots: ProductionLot[]
  manufacturing: ManufacturingBatch[]
  sales: SalesDashboardData | null
  equipment: EquipmentDashboardData | null
  calendar: CalendarData | null
}

type OverviewCard = { label:string; value:string; note:string; tone?:string }

export default function HomeDashboardPage() {
  const { allowed } = useAppPermissions()
  const [data, setData] = useState<HomeData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [taskBusy, setTaskBusy] = useState('')
  const [taskFeedback, setTaskFeedback] = useState<{ message: string; error?: boolean } | null>(null)

  const canSprays = allowed('sprays.view')
  const canCreateSprays = allowed('sprays.create')
  const canPesticideInventory = allowed('pesticide_inventory.view')
  const canSprayPlans = allowed('spray_plans.view')
  const canDefense = canSprays || canPesticideInventory || canSprayPlans

  const canFertilizerApplications = allowed('fertilizer_applications.view')
  const canCreateFertilizerApplications = allowed('fertilizer_applications.create')
  const canFertilizerInventory = allowed('fertilizer_inventory.view')
  const canFertilizerPlans = allowed('fertilizer_plans.view')
  const canFertilizer = canFertilizerApplications || canFertilizerInventory || canFertilizerPlans

  const canHarvest = allowed('harvest_processing.view')
  const canManageHarvest = allowed('harvest_processing.manage')
  const canProduction = allowed('production.view')
  const canManageProduction = allowed('production.process_manage')
  const canPackaging = allowed('packaging.view')
  const canSales = allowed('sales.view')
  const canManageSales = allowed('sales.manage')
  const canEquipment = allowed('equipment.view')
  const canFields = allowed('fields.view')
  const canCalendar = allowed('calendar.view')
  const canManageCalendar = allowed('calendar.manage')

  async function refresh() {
    setLoading(true); setError(''); setData(null)
    try {
      const calToday=today(),calEnd=addDays(calToday,31)
      const [defense, fertilizer, harvests, processing, lots, manufacturing, sales, equipment, calendar] = await Promise.all([
        canDefense ? loadDashboard() : Promise.resolve(null),
        canFertilizer ? loadFertilizerDashboard() : Promise.resolve(null),
        canHarvest ? loadHarvestRecords(300) : Promise.resolve([] as HarvestRecord[]),
        canHarvest ? loadProcessingBatches(200) : Promise.resolve([] as ProcessingBatch[]),
        canProduction || canPackaging ? loadProductionLots() : Promise.resolve([] as ProductionLot[]),
        canProduction ? loadManufacturingBatches(100) : Promise.resolve([] as ManufacturingBatch[]),
        canSales ? loadSalesDashboard() : Promise.resolve(null),
        canEquipment ? loadEquipmentDashboard() : Promise.resolve(null),
        canCalendar ? loadCalendarData(calToday,calEnd) : Promise.resolve(null),
      ])
      setData({ defense, fertilizer, harvests, processing, lots, manufacturing, sales, equipment, calendar })
    } catch (e: any) {
      setError(e?.message || '茶園ダッシュボードを読み込めませんでした。')
    } finally { setLoading(false) }
  }

  useEffect(() => { void refresh() }, [canDefense, canFertilizer, canHarvest, canProduction, canPackaging, canSales, canEquipment, canCalendar])

  const year = currentYear()
  const summary = useMemo(() => {
    if (!data) return null
    const yearText = String(year)
    const harvests = data.harvests.filter(x => x.date.startsWith(yearText))
    const processing = data.processing.filter(x => x.date.startsWith(yearText))
    const manufacturing = data.manufacturing.filter(x => x.date.startsWith(yearText))
    const activeLots = data.lots.filter(x => x.balance > 0.0005)
    const productLots = activeLots.filter(x => x.category === '製品')
    return {
      freshLeafKg: harvests.reduce((s, x) => s + x.freshLeafKg, 0),
      harvestCount: harvests.length,
      primaryOutputKg: processing.reduce((s, x) => s + x.outputKg, 0),
      processingCount: processing.length,
      inventoryValue: activeLots.reduce((s, x) => s + x.inventoryValueYen, 0),
      productLots: productLots.length,
      productValue: productLots.reduce((s, x) => s + x.inventoryValueYen, 0),
      lastManufacturing: manufacturing[0] || null,
    }
  }, [data, year])

  function alertAllowed(alert:DashboardAlert) {
    if (alert.href.startsWith('/inventory')) return canPesticideInventory
    if (alert.href.startsWith('/plans')) return canSprayPlans
    if (alert.href.startsWith('/sprays') || alert.href.startsWith('/spray-history')) return canSprays
    if (alert.href.startsWith('/fields')) return canFields
    if (alert.href.startsWith('/equipment')) return canEquipment
    return false
  }

  const combinedAlerts = useMemo(() => {
    if (!data) return [] as DashboardAlert[]
    const alerts = [
      ...(data.defense?.alerts || []).filter(alertAllowed),
      ...(canEquipment ? data.equipment?.alerts || [] : []),
    ] as DashboardAlert[]
    const rank = (severity: DashboardAlert['severity']) => severity === 'critical' ? 0 : severity === 'warning' ? 1 : 2
    return alerts.sort((a, b) => rank(a.severity) - rank(b.severity) || a.title.localeCompare(b.title, 'ja'))
  }, [data, canSprays, canPesticideInventory, canSprayPlans, canFields, canEquipment])

  const criticalCount = combinedAlerts.filter(x => x.severity === 'critical').length
  const warningCount = combinedAlerts.filter(x => x.severity === 'warning').length
  const attentionCount = criticalCount + warningCount
  const hasAttentionSources = canDefense || canEquipment

  const workSummary=useMemo(()=>{
    const tasks=data?.calendar?.tasks||[]
    const open=tasks.filter(t=>t.status==='TODO'||t.status==='IN_PROGRESS')
    const now=today(),weekEnd=addDays(now,7)
    const sort=(xs:CalendarTask[])=>xs.slice().sort((a,b)=>a.dueDate.localeCompare(b.dueDate)||(a.dueTime||'99:99').localeCompare(b.dueTime||'99:99'))
    return{
      overdue:sort(open.filter(t=>t.dueDate<now)),
      today:sort(open.filter(t=>t.dueDate===now)),
      week:sort(open.filter(t=>t.dueDate>now&&t.dueDate<=weekEnd)),
      unassigned:open.filter(t=>!t.assignees.length).length,
    }
  },[data?.calendar])

  const weekPlans=useMemo(()=>{
    const cal=data?.calendar
    if(!cal)return[]
    const start=today(),end=addDays(start,7)
    const rows=[
      ...cal.sprayPlans.map(p=>({kind:'防除',date:p.date,title:p.title,field:p.fieldName,href:'/plans'})),
      ...cal.fertilizerPlans.map(p=>({kind:'施肥',date:p.date,title:p.title,field:p.fieldName,href:'/fertilizer-plans'})),
      ...cal.harvestPlans.map(p=>({kind:'収穫',date:p.date,title:p.title,field:p.fieldName,href:'/calendar'})),
    ]
    return rows.filter(x=>x.date>=start&&x.date<=end).sort((a,b)=>a.date.localeCompare(b.date)).slice(0,8)
  },[data?.calendar])

  async function completeTask(t: CalendarTask) {
    if (!canManageCalendar || taskBusy) return
    setTaskBusy(t.id)
    setTaskFeedback(null)
    try {
      await setCalendarTaskStatus(t.id, 'DONE')
      await refresh()
      setTaskFeedback({ message: `「${t.title}」を完了しました。` })
    } catch (e: any) {
      setTaskFeedback({ message: e?.message || 'タスクを完了できませんでした。', error: true })
    } finally {
      setTaskBusy('')
    }
  }

  const topCards:OverviewCard[] = []
  if (hasAttentionSources) topCards.push({ label: '今日の要確認', value: data ? `${attentionCount}件` : '—', note: data ? `重要 ${criticalCount} / 注意 ${warningCount}` : '', tone: criticalCount ? 'danger' : warningCount ? 'warning' : 'ok' })
  if (canFields && data?.defense) topCards.push({ label: '管理圃場', value: `${data.defense.readiness.harvestTotal}圃場`, note: '許可された作業情報と連動' })
  if (canPesticideInventory) topCards.push({ label: '農薬在庫', value: data?.defense ? `${data.defense.stockLots}ロット` : '—', note: data?.defense ? yen.format(data.defense.stockValue) : '' })
  if (canFertilizerInventory) topCards.push({ label: '肥料在庫', value: data?.fertilizer ? `${num.format(data.fertilizer.stockKg)}kg` : '—', note: data?.fertilizer ? `${data.fertilizer.stockLots}ロット` : '' })
  if (canHarvest) topCards.push({ label: `${year}年 生葉収量`, value: summary ? `${num.format(summary.freshLeafKg)}kg` : '—', note: summary ? `${summary.harvestCount}回摘採` : '' })
  if (canProduction || canPackaging) topCards.push({ label: '製品在庫額', value: summary ? yen.format(summary.productValue) : '—', note: summary ? `製品 ${summary.productLots}ロット / 全在庫 ${yen.format(summary.inventoryValue)}` : '' })
  if (canSales) {
    topCards.push({ label: '今月売上', value: data?.sales ? yen.format(data.sales.monthSalesYen) : '—', note: data?.sales ? `${data.sales.monthSaleCount}件 / ${data.sales.monthKey}` : '' })
    topCards.push({ label: '今月粗利', value: data?.sales ? yen.format(data.sales.monthGrossProfitYen) : '—', note: data?.sales ? `粗利率 ${data.sales.monthGrossMarginPct.toFixed(1)}%` : '' })
  }

  const hasQuickActions = canCalendar || canCreateSprays || canCreateFertilizerApplications || canManageHarvest || canManageProduction || canManageSales
  const hasModules = canDefense || canFertilizer || canHarvest || canProduction || canPackaging || canSales || canEquipment
  const hasNextWork = canCalendar || canSprayPlans || canFertilizerPlans || canFields || canEquipment

  return <div className="page home-dashboard astryx-page astryx-home">
    <div className="page-head home-dashboard-head">
      <div><p className="eyebrow">GODAI-ME YAGI ICHIBEI</p><h1>茶園管理ダッシュボード</h1><p className="sub">あなたに許可された防除・施肥・収穫・製造・在庫・販売・設備の状況をまとめて確認します。</p></div>
      <div className="head-actions"><Badge variant={loading || error ? 'neutral' : 'success'} label={loading ? '読み込み中' : error ? '読み込みエラー' : '接続済み'}/><Button className="ui-astryx-action ui-astryx-refresh" variant="secondary" label="画面を更新" aria-busy={loading} icon={<RefreshCw size={18} className={loading ? 'spin' : ''}/>} isIconOnly onClick={() => void refresh()} isDisabled={loading}/></div>
    </div>

    {error && <div className="notice error dashboard-notice" role="alert">{error}</div>}

    {topCards.length > 0 && <div className="home-overview-metrics">
      {topCards.map(card => <Card variant="transparent" className={`garden-kpi home-overview-card ${card.tone || ''}`} key={card.label}><span>{card.label}</span><strong>{loading && !data ? '…' : card.value}</strong>{card.note && <small>{card.note}</small>}</Card>)}
    </div>}

    {canCalendar&&<section className="panel home-workboard">
      <div className="panel-title home-workboard-title"><div><h2>今日・今週のやること</h2><p>担当・期限付きの作業を、期限の近い順に確認</p></div><Link to="/calendar">作業カレンダー<ArrowRight size={15}/></Link></div>
      {taskFeedback && <div className={`notice ${taskFeedback.error ? 'error' : 'success'}`} role={taskFeedback.error ? 'alert' : 'status'}>{taskFeedback.message}</div>}
      <div className="home-workboard-metrics">
        <Link to="/calendar" className={workSummary.overdue.length?'danger':''}><span>期限超過</span><strong>{workSummary.overdue.length}</strong><small>未完了</small></Link>
        <Link to="/calendar"><span>今日まで</span><strong>{workSummary.today.length}</strong><small>今日の作業</small></Link>
        <Link to="/calendar"><span>7日以内</span><strong>{workSummary.week.length}</strong><small>今週の作業</small></Link>
        <Link to="/calendar" className={workSummary.unassigned?'warning':''}><span>担当未設定</span><strong>{workSummary.unassigned}</strong><small>割当が必要</small></Link>
      </div>
      <div className="home-work-columns">
        <div className="home-work-column overdue"><div className="home-work-column-head"><b>期限超過</b><span>{workSummary.overdue.length}件</span></div>{workSummary.overdue.slice(0,5).map(t=><article key={t.id}><Link to="/calendar"><time>{t.dueDate+(t.dueTime?' '+t.dueTime.slice(0,5):'')}</time><b>{t.title}</b><span><Users size={12}/>{t.assignees.map(a=>a.name).join('・')||'担当未設定'} / {taskCategoryLabel[t.category]||t.category}</span></Link>{canManageCalendar&&<button disabled={Boolean(taskBusy) || loading} aria-busy={taskBusy === t.id} aria-label={taskBusy === t.id ? '更新中' : '完了'} title={t.title} onClick={()=>void completeTask(t)}><Check size={15}/>{taskBusy === t.id ? '更新中…' : '完了'}</button>}</article>)}{!workSummary.overdue.length&&<p className="empty">期限超過はありません。</p>}</div>
        <div className="home-work-column today"><div className="home-work-column-head"><b>今日やること</b><span>{workSummary.today.length}件</span></div>{workSummary.today.slice(0,6).map(t=><article key={t.id}><Link to="/calendar"><time>{t.dueTime?'今日 '+t.dueTime.slice(0,5):'今日'}</time><b>{t.title}</b><span><Users size={12}/>{t.assignees.map(a=>a.name).join('・')||'担当未設定'} / {taskCategoryLabel[t.category]||t.category}</span></Link>{canManageCalendar&&<button disabled={Boolean(taskBusy) || loading} aria-busy={taskBusy === t.id} aria-label={taskBusy === t.id ? '更新中' : '完了'} title={t.title} onClick={()=>void completeTask(t)}><Check size={15}/>{taskBusy === t.id ? '更新中…' : '完了'}</button>}</article>)}{!workSummary.today.length&&<p className="empty">今日が期限の作業はありません。</p>}</div>
        <div className="home-work-column week"><div className="home-work-column-head"><b>今週やること</b><span>{workSummary.week.length}件</span></div>{workSummary.week.slice(0,6).map(t=><article key={t.id}><Link to="/calendar"><time>{t.dueDate}</time><b>{t.title}</b><span><Users size={12}/>{t.assignees.map(a=>a.name).join('・')||'担当未設定'} / {taskCategoryLabel[t.category]||t.category}</span></Link>{canManageCalendar&&<button disabled={Boolean(taskBusy) || loading} aria-busy={taskBusy === t.id} aria-label={taskBusy === t.id ? '更新中' : '完了'} title={t.title} onClick={()=>void completeTask(t)}><Check size={15}/>{taskBusy === t.id ? '更新中…' : '完了'}</button>}</article>)}{!workSummary.week.length&&<p className="empty">7日以内の作業はありません。</p>}</div>
      </div>
      {weekPlans.length>0&&<div className="home-week-plans"><div className="home-work-column-head"><b>7日以内の年間計画</b><span>{weekPlans.length}件</span></div><div>{weekPlans.map((p,i)=><Link key={p.kind+'-'+p.date+'-'+i} to={p.href}><time>{p.date}</time><span>{p.kind}</span><b>{p.title}</b><small>{p.field}</small></Link>)}</div></div>}
    </section>}

    {hasQuickActions && <section className="home-quick-actions" aria-label="主要作業">
      {canCalendar && <Link to="/calendar"><span className="home-action-icon calendar"><CalendarClock size={20}/></span><div><b>やること・予定</b><small>担当・期限・年間計画</small></div><ArrowRight size={17}/></Link>}
      {canCreateSprays && <Link to="/sprays"><span className="home-action-icon spray"><SprayCan size={20}/></span><div><b>散布を記録</b><small>農薬・圃場・散布量</small></div><ArrowRight size={17}/></Link>}
      {canCreateFertilizerApplications && <Link to="/fertilizer-applications"><span className="home-action-icon fertilizer"><Leaf size={20}/></span><div><b>施肥を記録</b><small>肥料・施肥量・N/P/K</small></div><ArrowRight size={17}/></Link>}
      {canManageHarvest && <Link to="/harvests"><span className="home-action-icon harvest"><Scissors size={20}/></span><div><b>摘採・製茶</b><small>生葉収量・歩留</small></div><ArrowRight size={17}/></Link>}
      {canManageProduction && <Link to="/production"><span className="home-action-icon production"><Factory size={20}/></span><div><b>製造・製品在庫</b><small>二次加工・原価</small></div><ArrowRight size={17}/></Link>}
      {canManageSales && <Link to="/sales"><span className="home-action-icon sales"><ShoppingCart size={20}/></span><div><b>販売・出庫</b><small>売上・粗利・ロット追跡</small></div><ArrowRight size={17}/></Link>}
    </section>}

    <WeatherPanel/>
    <EnvironmentPanel/>

    {hasAttentionSources && <section className="panel attention-panel home-attention-panel">
      <div className="panel-title attention-title"><div><h2>今日の確認事項</h2><p>権限のある在庫・予定・機械設備に関する自動チェック</p></div>{data && <span className={criticalCount ? 'attention-badge critical' : warningCount ? 'attention-badge warning' : 'attention-badge ok'}>{criticalCount ? `重要 ${criticalCount}` : warningCount ? `注意 ${warningCount}` : '問題なし'}</span>}</div>
      {!loading && combinedAlerts.length === 0 && <div className="all-clear"><CheckCircle2 size={24}/><div><b>現在、表示対象の要確認事項はありません。</b><span>権限が付与されている機能の登録内容を引き続き確認してください。</span></div></div>}
      <div className="attention-list">{combinedAlerts.slice(0, 10).map(alert => <article className={`attention-item ${alert.severity}`} key={alert.id}><div className="attention-icon"><AlertIcon severity={alert.severity}/></div><div className="attention-copy"><b>{alert.title}</b><span>{alert.detail}</span></div><Link to={alert.href}>{alert.action}<ArrowRight size={15}/></Link></article>)}</div>
    </section>}

    {hasModules && <div className="home-module-grid">
      {canDefense && data?.defense && <section className="panel home-module-card defense">
        <div className="home-module-title"><span><SprayCan size={19}/></span><div><h2>防除</h2><p>許可された農薬在庫・年間計画・散布実績</p></div></div>
        <div className="home-module-stats">
          {canPesticideInventory && <div><span>農薬在庫評価</span><b>{yen.format(data.defense.stockValue)}</b></div>}
          {canSprayPlans && <div><span>次の防除</span><b>{data.defense.nextPlan?.label || '予定なし'}</b><small>{data.defense.nextPlan?.target || ''}</small></div>}
          {canSprays && <div><span>前回散布</span><b>{data.defense.lastSpray?.date || '記録なし'}</b><small>{data.defense.lastSpray?.target || ''}</small></div>}
        </div>
        <div className="home-module-links">{canSprays && <><Link to="/sprays">散布</Link><Link to="/spray-history">履歴</Link></>}{canPesticideInventory && <Link to="/inventory">農薬在庫</Link>}{canSprayPlans && <Link to="/plans">年間計画</Link>}</div>
      </section>}

      {canFertilizer && data?.fertilizer && <section className="panel home-module-card fertilizer">
        <div className="home-module-title"><span><Leaf size={19}/></span><div><h2>施肥</h2><p>許可された肥料在庫・施肥実績・年間計画</p></div></div>
        <div className="home-module-stats">
          {canFertilizerInventory && <div><span>肥料在庫</span><b>{num.format(data.fertilizer.stockKg)}kg</b><small>{data.fertilizer.stockLots}ロット</small></div>}
          {canFertilizerApplications && <div><span>今年のN / P / K</span><b>{num.format(data.fertilizer.nKg)} / {num.format(data.fertilizer.pKg)} / {num.format(data.fertilizer.kKg)}kg</b></div>}
          {canFertilizerPlans && <div><span>次回施肥</span><b>{data.fertilizer.nextPlan?.label || '予定なし'}</b><small>{data.fertilizer.nextPlan?.purpose || ''}</small></div>}
        </div>
        <div className="home-module-links">{canFertilizerApplications && <><Link to="/fertilizer-applications">施肥</Link><Link to="/fertilizer-history">履歴</Link></>}{canFertilizerInventory && <Link to="/fertilizer-inventory">肥料在庫</Link>}{canFertilizerPlans && <Link to="/fertilizer-plans">年間計画</Link>}</div>
      </section>}

      {(canHarvest || canProduction || canPackaging) && <section className="panel home-module-card production">
        <div className="home-module-title"><span><Factory size={19}/></span><div><h2>収穫・製造</h2><p>許可された摘採・製茶・二次加工・製品在庫</p></div></div>
        <div className="home-module-stats">
          {canHarvest && <div><span>今年の生葉 / 一次製茶</span><b>{summary ? `${num.format(summary.freshLeafKg)} / ${num.format(summary.primaryOutputKg)}kg` : '—'}</b><small>{summary ? `摘採 ${summary.harvestCount}回 / 製茶 ${summary.processingCount}回` : ''}</small></div>}
          {(canProduction || canPackaging) && <div><span>原料・製品在庫</span><b>{summary ? yen.format(summary.inventoryValue) : '—'}</b><small>{summary ? `製品評価 ${yen.format(summary.productValue)}` : ''}</small></div>}
          {canProduction && <div><span>直近の二次加工</span><b>{summary?.lastManufacturing ? `${summary.lastManufacturing.date}｜${summary.lastManufacturing.outputMaterial}` : '記録なし'}</b><small>{summary?.lastManufacturing ? `原価 ${yen.format(summary.lastManufacturing.totalCostYen)} / ${num.format(summary.lastManufacturing.outputQty)}${summary.lastManufacturing.outputUnit}` : ''}</small></div>}
        </div>
        <div className="home-module-links">{canHarvest && <Link to="/harvests"><Scissors size={13}/>摘採・製茶</Link>}{canProduction && <Link to="/production"><PackageCheck size={13}/>製造・製品在庫</Link>}{canPackaging && <Link to="/product-packaging"><PackageCheck size={13}/>商品化・SKU在庫</Link>}{canFields && <Link to="/fields">圃場カルテ</Link>}</div>
      </section>}

      {canSales && data?.sales && <section className="panel home-module-card sales">
        <div className="home-module-title"><span><ShoppingCart size={19}/></span><div><h2>販売・粗利</h2><p>販売実績・売上原価・製品ロット追跡</p></div></div>
        <div className="home-module-stats"><div><span>今月売上</span><b>{yen.format(data.sales.monthSalesYen)}</b><small>{data.sales.monthSaleCount}件 / {data.sales.monthKey}</small></div><div><span>今月粗利</span><b>{yen.format(data.sales.monthGrossProfitYen)}</b><small>売上原価 {yen.format(data.sales.monthCostYen)} / 粗利率 {data.sales.monthGrossMarginPct.toFixed(1)}%</small></div><div><span>直近販売</span><b>{data.sales.latest ? `${data.sales.latest.date}｜${data.sales.latest.customerName}` : '記録なし'}</b><small>{data.sales.latest ? `${data.sales.latest.channel || '—'} / 売上 ${yen.format(data.sales.latest.salesAmountYen)} / 粗利 ${yen.format(data.sales.latest.grossProfitYen)}` : ''}</small></div></div>
        <div className="home-module-links"><Link to="/sales"><ShoppingCart size={13}/>販売・出庫</Link>{canProduction && <Link to="/production"><PackageCheck size={13}/>製品在庫</Link>}{!canProduction && canPackaging && <Link to="/product-packaging"><PackageCheck size={13}/>SKU在庫</Link>}</div>
      </section>}

      {canEquipment && data?.equipment && <section className="panel home-module-card equipment">
        <div className="home-module-title"><span><Tractor size={19}/></span><div><h2>機械設備</h2><p>農機具・車両・修理状態・期限管理</p></div></div>
        <div className="home-module-stats"><div><span>稼働設備</span><b>{data.equipment.activeCount}件</b><small>取得金額 {yen.format(data.equipment.acquisitionValueYen)}</small></div><div><span>要確認</span><b>{data.equipment.attentionCount}件</b><small>重要 {data.equipment.criticalCount} / 注意 {data.equipment.warningCount}</small></div><div><span>次の期限</span><b>{data.equipment.nextDue ? `${data.equipment.nextDue.date}｜${data.equipment.nextDue.label}` : '予定なし'}</b><small>{data.equipment.nextDue ? `${data.equipment.nextDue.assetNo} ${data.equipment.nextDue.name}`.trim() : '車検・税金・保険・整備'}</small></div></div>
        <div className="home-module-links"><Link to="/equipment"><Tractor size={13}/>機械設備管理</Link></div>
      </section>}
    </div>}

    {hasNextWork && <section className="panel home-next-work">
      <div className="panel-title"><div><h2>次の作業</h2><p>権限のある予定・期限から直近の作業を確認</p></div><CalendarDays size={20}/></div>
      <div className="home-next-grid">
        {canCalendar && <Link to="/calendar"><span>作業カレンダー</span><b>{workSummary.overdue.length?'期限超過 '+workSummary.overdue.length+'件':workSummary.today.length?'今日 '+workSummary.today.length+'件':'予定を確認'}</b><small>{workSummary.unassigned?'担当未設定 '+workSummary.unassigned+'件':'担当・期限・年間計画を確認'}</small></Link>}
        {canSprayPlans && <Link to="/plans"><span>防除</span><b>{data?.defense?.nextPlan?.label || '予定なし'}</b><small>{data?.defense?.nextPlan?.target || '年間防除計画を確認'}</small></Link>}
        {canFertilizerPlans && <Link to="/fertilizer-plans"><span>施肥</span><b>{data?.fertilizer?.nextPlan?.label || '予定なし'}</b><small>{data?.fertilizer?.nextPlan?.purpose || '年間施肥計画を確認'}</small></Link>}
        {canFields && <Link to="/fields"><span>摘採</span><b>{data?.defense?.harvests[0]?.date || '圃場で確認'}</b><small>{data?.defense?.harvests[0] ? `${data.defense.harvests[0].legacyId} ${data.defense.harvests[0].name}` : '圃場カルテ・摘採予定を確認'}</small></Link>}
        {canEquipment && <Link to="/equipment"><span>設備</span><b>{data?.equipment?.nextDue ? `${data.equipment.nextDue.date}｜${data.equipment.nextDue.label}` : '予定なし'}</b><small>{data?.equipment?.nextDue ? data.equipment.nextDue.name : '車検・税金・保険・整備期限を確認'}</small></Link>}
      </div>
    </section>}
  </div>
}
