import {useEffect,useMemo,useRef,useState,type FormEvent,type ReactNode} from 'react'
import {NavLink,useLocation,useParams} from 'react-router-dom'
import {Button} from '@astryxdesign/core/Button'
import {EnvironmentOverview} from '../components/EnvironmentPanel'
import {Download,FileUp,RefreshCw,Thermometer,Settings2,ChartNoAxesCombined,History,MapPin} from 'lucide-react'
import {useAppPermissions} from '../lib/permissions'
import {downloadOriginal,exportReadings,fieldOptions,hashMatches,imports,loadEnvironment,rpc,rules,saveMaster,series,type EnvironmentData} from '../lib/environment/api'
import {jst,jstDay,METRICS,readCsv,type Metric} from '../lib/environment/parser'
import {aggregateBuckets} from '../lib/environment/analysis'
import type {Assignment,Bucket,ImportRecord,Rule,Site} from '../lib/environment/types'
import '../environment.css'

const date=(s:string)=>s?jst(s):'—'
const nowDay=()=>jstDay(new Date().toISOString())
const shiftDay=(s:string,n:number)=>jstDay(new Date(+new Date(s+'T00:00:00+09:00')+n*86400000).toISOString())
const startDate=(s:string)=>new Date(s+'T00:00:00+09:00').toISOString()
const localTime=(s:string)=>new Date(s+'+09:00').toISOString()
const fmt=(n:number|null|undefined,d=1)=>n==null?'—':Number(n).toFixed(d)
const msg=(e:unknown)=>e instanceof Error?e.message:String(e)
const kind=(s:Site)=>s.kind==='field'?'茶園':'茶庫'
const labels=['ダッシュボード','地点比較','CSV取込','取込履歴','設定']
function Act({label,onClick,disabled=false,primary=false,icon}:{label:string;onClick:()=>void;disabled?:boolean;primary?:boolean;icon?:ReactNode}){return <Button className="ui-astryx-action" variant={primary?'primary':'secondary'} label={label} onClick={onClick} isDisabled={disabled} icon={icon}/>}
function useAction(refresh?:()=>Promise<void>){const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);const lock=useRef(false)
 async function run(fn:()=>Promise<unknown>,success='保存しました'){if(lock.current)return;lock.current=true;setBusy(true);setError('');setNotice('');try{await fn();setNotice(success);await refresh?.()}catch(e){setError(msg(e))}finally{lock.current=false;setBusy(false)}}
 return {busy,error,notice,run}}
function Messages({error,notice}:{error?:string;notice?:string}){return <>{error&&<div className="notice error" role="alert">{error}</div>}{notice&&<div className="notice" role="status">{notice}</div>}</>}
const nameOf=(data:EnvironmentData,id:string)=>data.sites.find(s=>s.id===id)?.name||'不明な地点'
function assignmentLabel(data:EnvironmentData,a:Assignment){const d=data.devices.find(d=>d.id===a.device_id);return `${nameOf(data,a.site_id)} / ${d?.code||''} ${d?.name||''}（${date(a.valid_from)} ～ ${a.valid_to?date(a.valid_to):'継続中'}）`}
const colors=['#387244','#286c91','#a46a1f','#8a549c','#b64b4b']
function Chart({rows,data,metric,grain}:{rows:Bucket[];data:EnvironmentData;metric:Metric;grain:string}){
 const ref=useRef<HTMLCanvasElement>(null),wrap=useRef<HTMLDivElement>(null)
 const dates=useMemo(()=>[...new Set(rows.map(r=>r.bucket))], [rows]),sites=useMemo(()=>[...new Set(rows.map(r=>r.site_id))],[rows])
 useEffect(()=>{const canvas=ref.current,box=wrap.current;if(!canvas||!box)return
  const draw=()=>{const w=Math.max(270,box.clientWidth),h=250,dpr=window.devicePixelRatio||1;canvas.width=w*dpr;canvas.height=h*dpr;canvas.style.width=w+'px';canvas.style.height=h+'px';const c=canvas.getContext('2d');if(!c)return;c.scale(dpr,dpr)
   const good=rows.filter(r=>r.min!=null&&r.max!=null),lo=good.length?Math.min(...good.map(r=>Number(r.min))):0,hi=good.length?Math.max(...good.map(r=>Number(r.max))):1,margin=Math.max((hi-lo)*.12,.2),min=lo-margin,max=hi+margin
   const x=(i:number)=>44+(w-58)*(dates.length===1?.5:i/Math.max(1,dates.length-1)),y=(v:number)=>12+(h-50)*(max-v)/(max-min)
   c.font='11px sans-serif';c.fillStyle='#647067';c.strokeStyle='#e2e8e1';c.lineWidth=1
   for(let i=0;i<=4;i++){const v=min+(max-min)*i/4,py=y(v);c.beginPath();c.moveTo(44,py);c.lineTo(w-14,py);c.stroke();c.fillText(fmt(v,metric==='vpd_kpa'?2:1),2,py+4)}
   const ticks=dates.length<=4?dates.map((_,i)=>i):[0,Math.floor(dates.length/3),Math.floor(dates.length*2/3),dates.length-1]
   ticks.forEach((i,k)=>{if(!dates[i])return;const s=grain==='day'?jstDay(dates[i]).slice(5):date(dates[i]).replace(/^\d+\//,'').slice(0,11);c.textAlign=k===0?'left':k===ticks.length-1?'right':'center';c.fillText(s,x(i),h-12)});c.textAlign='left'
   sites.forEach((id,k)=>{const map=new Map(rows.filter(r=>r.site_id===id).map(r=>[r.bucket,r]));let previous=false;c.strokeStyle=colors[k];c.fillStyle=colors[k];c.lineWidth=1.4
    dates.forEach((t,i)=>{const v=map.get(t);if(v?.min==null||v.max==null)return;c.globalAlpha=.3;c.beginPath();c.moveTo(x(i),y(Number(v.min)));c.lineTo(x(i),y(Number(v.max)));c.stroke();c.globalAlpha=1})
    c.lineWidth=2;c.beginPath();dates.forEach((t,i)=>{const v=map.get(t);if(v?.avg==null){previous=false;return}if(previous)c.lineTo(x(i),y(Number(v.avg)));else c.moveTo(x(i),y(Number(v.avg)));previous=true});c.stroke()
    dates.forEach((t,i)=>{const v=map.get(t);if(v?.avg!=null&&dates.length<180){c.beginPath();c.arc(x(i),y(Number(v.avg)),2,0,Math.PI*2);c.fill()}})
   })
  };draw();const ro=new ResizeObserver(draw);ro.observe(box);return()=>ro.disconnect()
 },[rows,sites,dates,metric,grain])
 return <><div className="env-chart" ref={wrap}><canvas ref={ref} role="img" aria-label="観測値平均と最低・最高の推移。数値は下表にあります。"/></div><div className="env-legend">{sites.map((s,i)=><span key={s}><i style={{backgroundColor:colors[i]}}/>{nameOf(data,s)}</span>)}</div></>
}
function Analysis({data,initialSite,compare=false}:{data:EnvironmentData;initialSite?:string;compare?:boolean}){
 const {allowed}=useAppPermissions()
 const [selected,setSelected]=useState<string[]>(initialSite?[initialSite]:data.sites.filter(s=>s.active&&(!compare||s.kind==='field')).slice(0,compare?2:1).map(s=>s.id))
 const [from,setFrom]=useState(shiftDay(nowDay(),-7)),[to,setTo]=useState(nowDay()),[metric,setMetric]=useState<Metric>('temperature_c'),[grain,setGrain]=useState('day'),[rows,setRows]=useState<Bucket[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false),[events,setEvents]=useState<any[]>([]),[base,setBase]=useState(''),[limit,setLimit]=useState(20)
 const [applied,setApplied]=useState<{from:string;to:string;grain:string;metric:Metric;selected:string[]}|null>(null)
 const req=useRef(0),active=useRef(true)
 const days=(+new Date(to)-+new Date(from))/86400000+1
 async function refresh(){const token=++req.current;setError('');setBusy(true);setRows([]);setApplied(null);setEvents([]);setLimit(20)
 try{
  if(!selected.length||!from||!to||days<1||days>366||((compare||grain==='hour')&&days>31)||(grain==='minute'&&days>2))throw new Error('期間・地点を確認してください（比較・時間別31日、1分表示2日、日別366日以内）')
  const a=startDate(from),b=startDate(shiftDay(to,1)),snapshot={from,to,grain,metric,selected:[...selected]}
  const result=await series(selected,a,b,metric,grain,compare&&selected.length>1)
  if(!active.current||token!==req.current)return;setRows(result);setApplied(snapshot)
  if(!compare&&selected.length===1&&days<=31){try{const e=await rpc<any[]>('events',{p_site:selected[0],p_from:a,p_to:b});if(active.current&&token===req.current)setEvents(e)}catch(e){if(active.current&&token===req.current)setError('閾値分析：'+msg(e))}}
 }catch(e){if(active.current&&token===req.current)setError(msg(e))}finally{if(active.current&&token===req.current)setBusy(false)}}
 useEffect(()=>{active.current=true;void refresh();return()=>{active.current=false;req.current++}},[])
 const action=useAction()
 const m=METRICS.find(m=>m.key===(applied?.metric||metric))!
 const dailyComplete=applied?.grain==='day'&&applied.metric==='temperature_c'&&!compare
 const newestBySite=new Map(data.latest.map(v=>[v.site_id,+new Date(v.observed_at)]))
 const fullDays=rows.filter(r=>r.count>0&&Number(r.slots)>=1440&&Number(r.expected)===1440&&r.avg!=null)
 return <section className="panel env-analysis"><h2>{compare?'地点比較':'温湿度推移'}</h2>
 <div className="env-form-grid">
 {compare?<fieldset className="env-site-picker"><legend>比較地点（最大5）</legend>{data.sites.map(s=><label key={s.id}><input type="checkbox" checked={selected.includes(s.id)} onChange={e=>setSelected(v=>e.target.checked?[...v,s.id]:v.filter(x=>x!==s.id))}/>{s.name}</label>)}</fieldset>:!initialSite&&<label>地点<select value={selected[0]||''} onChange={e=>setSelected([e.target.value])}><option value="">選択してください</option>{data.sites.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
 <label>開始日<input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label><label>終了日<input type="date" value={to} onChange={e=>setTo(e.target.value)}/></label>
 <label>指標<select value={metric} onChange={e=>setMetric(e.target.value as Metric)}>{METRICS.map(m=><option key={m.key} value={m.key}>{m.label}（{m.unit}）</option>)}</select></label>
 <label>集計粒度<select value={grain} onChange={e=>setGrain(e.target.value)}><option value="day">日別</option><option value="hour">時間別</option><option value="minute">1分（2日以内）</option></select></label>
 </div><div className="env-actions"><Act label={busy?'集計中…':'表示'} primary disabled={busy} onClick={()=>void refresh()}/>{allowed('environment.export')&&!compare&&applied&&<Act label="観測値CSV出力（最大31日推奨）" icon={<Download size={16}/>} disabled={action.busy} onClick={()=>void action.run(()=>exportReadings(data.assignments.filter(a=>a.site_id===applied.selected[0]).map(a=>a.id),startDate(applied.from),startDate(shiftDay(applied.to,1)),data.sites.find(s=>s.id===applied.selected[0])?.code||'site'),'CSVを生成しました')}/>}</div>
 <Messages error={error||action.error} notice={action.notice}/>{applied&&<>
 <p className="env-muted">{applied.from} ～ {applied.to}（JST） · {m.label}（{m.unit}） · {compare&&applied.selected.length>1?'共通1分枠の平均（各枠を同じ重みで比較、秒は保持）':'全有効観測のサンプル平均'}</p>
 <div className="env-summary-grid">{applied.selected.map(id=>{const a=aggregateBuckets(rows.filter(r=>r.site_id===id));return <div className="env-summary" key={id}><strong>{nameOf(data,id)}</strong><div>平均 <b>{fmt(a.avg,2)}</b> {m.unit}</div><span>最低 {fmt(a.min)} ／ 最高 {fmt(a.max)}</span><span>{a.count.toLocaleString()}件・{a.slots.toLocaleString()}観測枠 / {a.expected.toLocaleString()}予定枠</span><span>{a.expected?Math.min(100,a.slots/a.expected*100).toFixed(1)+'%':'—'} 観測率</span></div>})}</div>
 {rows.some(r=>r.count>0)?<Chart rows={rows} data={data} metric={applied.metric} grain={applied.grain}/>:<p className="empty">選択期間に表示可能な観測値がありません。未回収または未設置を確認してください。</p>}
 {dailyComplete&&<div className="env-detail"><h3>積算温度（完全観測日だけ）</h3><p>対象 {fullDays.length}日 ／ {rows.length-fullDays.length}日を除外。日平均の積算：{fmt(fullDays.reduce((n,b)=>n+Number(b.avg),0))} ℃・日</p><label>有効積算温度の基準温度（任意）<input type="number" step="0.1" value={base} onChange={e=>setBase(e.target.value)} placeholder="未設定"/></label>{base!==''&&fullDays.length>0&&<p>有効積算：{fmt(fullDays.reduce((n,b)=>n+Math.max(Number(b.avg)-Number(base),0),0))} ℃・日（指定範囲のみ）</p>}</div>}
 <h3>集計明細</h3><div className="env-table-wrap"><table><thead><tr><th>地点</th><th>時刻（JST）</th><th>平均</th><th>最低</th><th>最高</th><th>観測枠 / 予定枠</th><th>状態</th></tr></thead><tbody>{[...rows].reverse().slice(0,limit).map(r=><tr key={r.site_id+r.bucket}><td>{nameOf(data,r.site_id)}</td><td>{applied.grain==='day'?jstDay(r.bucket):date(r.bucket)}</td><td>{fmt(r.avg,2)}</td><td>{fmt(r.min,2)}</td><td>{fmt(r.max,2)}</td><td>{r.slots} / {r.expected}</td><td>{!r.expected?'対象外':!r.count?(newestBySite.get(r.site_id)!=null&&+new Date(r.bucket)<newestBySite.get(r.site_id)!?'欠測候補・要確認':'未回収・未観測'):Number(r.slots)<Number(r.expected)?'部分観測':'観測あり'}</td></tr>)}</tbody></table></div>{rows.length>limit&&<Act label="明細をさらに表示" onClick={()=>setLimit(v=>v+100)}/>}
 {!compare&&applied&&((+new Date(applied.to)-+new Date(applied.from))/86400000+1)<=31&&<div className="env-detail"><h3>設定閾値の超過傾向（現在の設定で事後分析）</h3>{events.length?events.slice(0,100).map((e,i)=><p key={i}>{METRICS.find(m=>m.key===e.metric)?.label} {e.operator==='gte'?'以上':'以下'} {e.threshold} : {date(e.start_at)} ～ {date(e.end_at)}（{fmt(Number(e.minutes))}分）</p>):<p>該当イベントなし、または有効な閾値ルール未設定。</p>}<p className="env-muted">実測間隔を超える欠測は持続時間に含めません。霜・結露・品質低下を確定するものではありません。</p></div>}
 </>}
 </section>
}
type FileItem={id:string;file:File;assignment:string;collected:string;confirmed:boolean;result?:string;parsed?:Awaited<ReturnType<typeof readCsv>>;matches?:ImportRecord[];matchError?:string;error?:string}
function ImportPage({data,refresh}:{data:EnvironmentData;refresh:()=>Promise<void>}){
 const [files,setFiles]=useState<FileItem[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[progress,setProgress]=useState(''),lock=useRef(false)
 const patch=(id:string,v:Partial<FileItem>)=>setFiles(prev=>prev.map(f=>f.id===id?{...f,...v}:f))
 async function choose(list:FileList|null){if(!list?.length)return;setError('');const entries=Array.from(list).slice(0,10).map(file=>({id:crypto.randomUUID(),file,assignment:'',collected:'',confirmed:false}));setFiles(prev=>[...prev,...entries]);for(const f of entries){try{const parsed=await readCsv(f.file);patch(f.id,{parsed});try{patch(f.id,{matches:await hashMatches(parsed.hash)})}catch(e){patch(f.id,{matchError:msg(e)})}}catch(e){patch(f.id,{error:msg(e)})}}}
 async function commit(){if(lock.current)return;lock.current=true;setBusy(true);setError('');try{
   const targets=files.filter(f=>!f.result&&f.confirmed&&f.assignment&&f.parsed&&!f.parsed.preview.invalid&&!f.error)
   if(!targets.length)throw new Error('確認済みの有効なファイルがありません')
   for(let i=0;i<targets.length;i++){const f=targets[i];setProgress(`${i+1}/${targets.length}：${f.file.name}`);try{
    const r=await rpc<any>('commit_file',{p_assignment:f.assignment,p_filename:f.file.name,p_sha:f.parsed!.hash,p_base64:f.parsed!.base64,p_collected:f.collected?localTime(f.collected):null})
    patch(f.id,{result:r.status==='conflict'?`競合保留 ${r.conflict_count}件（全件未登録）`:r.status==='already_imported'?'登録済み（新規0件）':`取込完了：新規 ${r.new_count.toLocaleString()}件／一致重複 ${r.duplicate_count.toLocaleString()}件`})
   }catch(e){const detail=msg(e);patch(f.id,{error:/statement timeout|canceling statement due to statement timeout|57014/i.test(detail)?'データベースの処理時間上限に達しました。既に登録されていないか取込履歴を確認し、同じCSVを1ファイルずつ再試行してください。繰り返す場合は管理者へ連絡してください。':detail,confirmed:false})}}
   await refresh()
 }catch(e){setError(msg(e))}finally{setBusy(false);setProgress('');lock.current=false}}
 return <section className="panel env-import"><h2>SwitchBot CSV取込</h2><p>現場でBluetooth同期し、1分間隔の摂氏CSVを保存してください。日時は日本時間（JST）として取り込みます。各ファイルの設置機器と期間を必ず確認してください。</p>
 {!data.assignments.length&&<div className="notice">登録済みの設置履歴がありません。管理者が設定で機器と設置期間を登録してください。</div>}
 <label className="env-drop"><FileUp size={26}/><b>CSVファイルを選択（複数可）</b><small>1ファイル4 MiB / 60,000行まで、1回10ファイルまで</small><input type="file" accept=".csv,text/csv" multiple disabled={busy} onChange={e=>{void choose(e.target.files);e.target.value=''}}/></label>
 <Messages error={error}/>{files.map(f=>{const p=f.parsed?.preview,a=data.assignments.find(a=>a.id===f.assignment),badRange=a&&p?.start&&p.end&&(+new Date(p.start)<+new Date(a.valid_from)||(a.valid_to&&+new Date(p.end)>=+new Date(a.valid_to)))
 return <article className="env-file" key={f.id}><div className="env-file-head"><h3>{f.file.name}</h3><Act label="除外" disabled={busy} onClick={()=>setFiles(v=>v.filter(x=>x.id!==f.id))}/></div>
 <div className="env-form-grid"><label>設置履歴（必須）<select disabled={busy||!!f.result} value={f.assignment} onChange={e=>patch(f.id,{assignment:e.target.value,confirmed:false,error:undefined})}><option value="">地点・機器を選択</option>{data.assignments.map(a=><option key={a.id} value={a.id}>{assignmentLabel(data,a)}</option>)}</select></label><label>回収日時（任意・JST）<input type="datetime-local" disabled={busy||!!f.result} value={f.collected} onChange={e=>patch(f.id,{collected:e.target.value})}/></label></div>
 {p&&<><div className="env-preview"><b>{p.total.toLocaleString()}行 ／ {p.invalid}件エラー</b><span>{p.start?date(p.start):'—'} ～ {p.end?date(p.end):'—'}</span><span>気温 {fmt(p.temperature?.min)}～{fmt(p.temperature?.max)}℃（平均 {fmt(p.temperature?.avg,2)}）</span><span>湿度 {fmt(p.humidity?.min,0)}～{fmt(p.humidity?.max,0)}%（平均 {fmt(p.humidity?.avg,2)}）</span><span>欠測候補 {p.gaps} ／ 間隔変動 {p.irregular} ／ 同一分枠 {p.sameMinute}</span><span>露点警告 {p.dewWarnings} ／ 未来時刻警告 {p.futureWarnings}</span></div>{p.errors.length>0&&<div className="notice error">{p.errors.map(e=><p key={e}>{e}</p>)}</div>}</>}
 {f.matches?.length? <div className="notice">同一SHA-256の登録・保留履歴あり：{f.matches.map(m=>{const ma=data.assignments.find(a=>a.id===m.assignment_id);return ma?assignmentLabel(data,ma):m.assignment_id}).join(' / ')}。選択機器を確認してください。</div>:f.matchError?<p className="env-muted">同一ファイルの事前照会に失敗しました。確定時に再検査します。</p>:null}
 {badRange&&<div className="notice error">選択した設置期間外の観測が含まれます。</div>}
 <Messages error={f.error} notice={f.result}/>
 {f.error&&f.parsed&&!f.result&&<Act label="エラーを確認して再試行" disabled={busy} onClick={()=>patch(f.id,{error:undefined,confirmed:false})}/>}
 <label className="env-check"><input type="checkbox" checked={f.confirmed} disabled={busy||!!f.result||!a||!p||!!p.invalid||!!badRange||!!f.error} onChange={e=>patch(f.id,{confirmed:e.target.checked})}/>この機器・地点・JST・期間で正しいことを確認しました</label></article>})}
 <div className="env-actions"><Act label={busy?progress||'取込中…':'確認済みファイルを取り込む'} primary disabled={busy||!files.some(f=>f.confirmed&&!f.result&&!f.error)} onClick={()=>void commit()}/></div><p className="env-muted">登録件数・重複・競合はサーバー確定時に再検証します。通信断時は同じファイルを再選択して安全に再試行できます。</p>
 </section>
}
function HistoryPage({data,refresh}:{data:EnvironmentData;refresh:()=>Promise<void>}){
 const {allowed}=useAppPermissions(),[items,setItems]=useState<ImportRecord[]>([]),[reason,setReason]=useState(''),[cancel,setCancel]=useState<string|null>(null),[err,setErr]=useState(''),[detail,setDetail]=useState<any[]>([])
 const load=async()=>{try{setItems(await imports())}catch(e){setErr(msg(e))}}
 const a=useAction(async()=>{await load();await refresh()})
 useEffect(()=>{void load()},[])
 return <section className="panel"><div className="panel-title"><h2>取込履歴（最新200件）</h2><Act label="更新" onClick={()=>void load()}/></div><Messages error={err||a.error} notice={a.notice}/>
 {!items.length&&<p className="empty">取込履歴がありません。</p>}
 {items.map(i=>{const as=data.assignments.find(x=>x.id===i.assignment_id);return <article className="env-file" key={i.id}><div className="env-file-head"><h3>{i.file_name}</h3><span className={'env-state '+(i.status==='conflict'?'warning':'')}>{i.status==='committed'?'登録済':i.status==='conflict'?'競合保留':'取消済'}</span></div><p>{as?assignmentLabel(data,as):'設置履歴不明'}</p><p>{date(i.min_at)} ～ {date(i.max_at)}</p><p>総数 {i.row_count.toLocaleString()} ／ 新規 {i.new_count.toLocaleString()} ／ 一致 {i.duplicate_count.toLocaleString()} ／ 競合 {i.conflict_count.toLocaleString()}</p><p className="env-muted">取込 {date(i.imported_at)} ／ 回収 {date(i.collected_at||'')} ／ 操作者ID {i.imported_by}</p>{i.cancel_reason&&<p>取消理由：{i.cancel_reason}</p>}
 <div className="env-actions">{allowed('environment.export')&&<Act label="元CSV" disabled={a.busy} icon={<Download size={16}/>} onClick={()=>void a.run(()=>downloadOriginal(i),'元CSVを取得しました')}/>}
 {allowed('environment.correct')&&i.status==='conflict'&&<Act label="競合行を確認" disabled={a.busy} onClick={()=>void a.run(async()=>{const {supabase}=await import('../lib/supabase');const {data,error}=await supabase.from('environment_import_rows').select('row_no,raw_ts,temperature_c,relative_humidity_pct,absolute_humidity_g_m3,dew_point_c,vpd_kpa').eq('import_id',i.id).eq('status','conflict').limit(100);if(error)throw error;setDetail(data||[])},'競合行を表示しました')}/>}
 {allowed('environment.correct')&&i.status!=='canceled'&&<Act label="取込取消" disabled={a.busy} onClick={()=>{setCancel(i.id);setReason('')}}/>}</div>
 {cancel===i.id&&<div className="env-cancel"><p>取消後も原本と履歴は保持します。他の有効な取込に裏付けられた観測は残ります。</p><label>取消理由<textarea value={reason} onChange={e=>setReason(e.target.value)}/></label><div className="env-actions"><Act label="取消を確定" disabled={!reason.trim()||a.busy} onClick={()=>void a.run(async()=>{await rpc('cancel_file',{p_id:i.id,p_reason:reason});setCancel(null)},'取消しました')}/><Act label="閉じる" onClick={()=>setCancel(null)}/></div></div>}
 </article>})}
 {detail.length>0&&<div className="env-detail"><h3>競合明細（先頭100行）</h3>{detail.map((r,i)=><p key={i}>行 {r.row_no}：{r.raw_ts}　{r.temperature_c}℃　{r.relative_humidity_pct}%</p>)}</div>}
 </section>
}
function SettingsPage({data,refresh}:{data:EnvironmentData;refresh:()=>Promise<void>}){
 const [siteId,setSiteId]=useState(''),[siteName,setSiteName]=useState(''),[siteCode,setSiteCode]=useState(''),[siteKind,setSiteKind]=useState<'field'|'storage'>('field'),[siteNote,setSiteNote]=useState(''),[recovery,setRecovery]=useState('7')
 const [deviceId,setDeviceId]=useState(''),[deviceCode,setDeviceCode]=useState(''),[deviceName,setDeviceName]=useState(''),[model,setModel]=useState(''),[serial,setSerial]=useState(''),[retention,setRetention]=useState(''),[deviceNote,setDeviceNote]=useState('')
 const [asSite,setAsSite]=useState(''),[asDevice,setAsDevice]=useState(''),[asFrom,setAsFrom]=useState(''),[asReason,setAsReason]=useState('')
 const [ending,setEnding]=useState(''),[endDate,setEndDate]=useState(''),[endReason,setEndReason]=useState('')
 const [fields,setFields]=useState<Awaited<ReturnType<typeof fieldOptions>>>([]),[linkSite,setLinkSite]=useState(''),[linkField,setLinkField]=useState(''),[linkFrom,setLinkFrom]=useState(''),[endLink,setEndLink]=useState(''),[linkEnd,setLinkEnd]=useState('')
 const [ruleList,setRuleList]=useState<Rule[]>([]),[ruleSite,setRuleSite]=useState(''),[ruleMetric,setRuleMetric]=useState<Metric>('temperature_c'),[operator,setOperator]=useState<'gte'|'lte'>('lte'),[threshold,setThreshold]=useState(''),[minutes,setMinutes]=useState('15'),[enabled,setEnabled]=useState(false),[error,setError]=useState('')
 const loadRules=async()=>{setRuleList(await rules())}
 const a=useAction(async()=>{await refresh();await loadRules()})
 useEffect(()=>{fieldOptions().then(setFields).catch(e=>setError(msg(e)));loadRules().catch(e=>setError(msg(e)))},[])
 function selectSite(id:string){setSiteId(id);const s=data.sites.find(s=>s.id===id);setSiteName(s?.name||'');setSiteCode(s?.code||'');setSiteKind(s?.kind||'field');setSiteNote(s?.note||'');setRecovery(String(s?.recovery_days||7))}
 function selectDevice(id:string){setDeviceId(id);const d=data.devices.find(d=>d.id===id);setDeviceCode(d?.code||'');setDeviceName(d?.name||'');setModel(d?.model||'');setSerial(d?.serial||'');setRetention(d?.retention_days==null?'':String(d.retention_days));setDeviceNote(d?.note||'')}
 const form=(e:FormEvent,fn:()=>Promise<unknown>)=>{e.preventDefault();void a.run(fn)}
 return <div className="env-settings"><Messages error={error||a.error} notice={a.notice}/>
 <section className="panel"><h2>観測地点</h2><p className="env-muted">茶園4地点は仮名称です。実際の場所を確認して登録してください。</p>
 <form className="env-form" onSubmit={e=>form(e,()=>saveMaster('sites',{...(siteId?{}:{code:siteCode,kind:siteKind}),name:siteName,note:siteNote,recovery_days:Number(recovery)},siteId||undefined))}>
 <label>編集する地点<select value={siteId} onChange={e=>selectSite(e.target.value)}><option value="">新規作成</option>{data.sites.map(s=><option key={s.id} value={s.id}>{s.code} {s.name}</option>)}</select></label><div className="env-form-grid"><label>コード<input required value={siteCode} disabled={!!siteId} onChange={e=>setSiteCode(e.target.value)} maxLength={40}/></label><label>地点名<input required value={siteName} onChange={e=>setSiteName(e.target.value)} maxLength={120}/></label><label>区分<select disabled={!!siteId} value={siteKind} onChange={e=>setSiteKind(e.target.value as 'field'|'storage')}><option value="field">茶園</option><option value="storage">茶庫</option></select></label><label>回収目安（日）<input required type="number" min="1" max="90" value={recovery} onChange={e=>setRecovery(e.target.value)}/></label></div>
 <label>設置場所・高さ・防雨・遮光などのメモ<textarea value={siteNote} onChange={e=>setSiteNote(e.target.value)}/></label><button className="primary-button" disabled={a.busy}>地点を保存</button></form>
 <div className="env-list">{data.sites.map(s=><div key={s.id}><b>{s.code} {s.name}</b><span>{kind(s)} ／ {s.active?'稼働中':'休止'}</span><div className="env-actions"><Act label="編集" onClick={()=>selectSite(s.id)}/><Act label={s.active?'休止':'再開'} disabled={a.busy} onClick={()=>void a.run(()=>saveMaster('sites',{active:!s.active},s.id))}/></div></div>)}</div></section>
 <section className="panel"><h2>SwitchBot機器台帳</h2><form className="env-form" onSubmit={e=>form(e,()=>saveMaster('devices',{...(deviceId?{}:{code:deviceCode}),name:deviceName,model,serial,retention_days:retention?Number(retention):null,note:deviceNote},deviceId||undefined))}>
 <label>編集する機器<select value={deviceId} onChange={e=>selectDevice(e.target.value)}><option value="">新規登録</option>{data.devices.map(d=><option key={d.id} value={d.id}>{d.code} {d.name}</option>)}</select></label>
 <div className="env-form-grid"><label>機器管理番号<input required maxLength={40} disabled={!!deviceId} value={deviceCode} onChange={e=>setDeviceCode(e.target.value)}/></label><label>SwitchBotアプリ名<input required maxLength={120} value={deviceName} onChange={e=>setDeviceName(e.target.value)}/></label><label>機種<input value={model} onChange={e=>setModel(e.target.value)}/></label><label>シリアル（任意）<input value={serial} onChange={e=>setSerial(e.target.value)}/></label><label>記録保持日数（機種確認後）<input type="number" min="1" max="730" value={retention} onChange={e=>setRetention(e.target.value)}/></label></div><label>電池交換・校正メモ<textarea value={deviceNote} onChange={e=>setDeviceNote(e.target.value)}/></label><button className="primary-button" disabled={a.busy}>機器を保存</button></form>
 <p className="env-muted">データは1分エクスポート形式に統一しています。</p></section>
 <section className="panel"><h2>機器の設置履歴・移設</h2><p>同じ地点・同じ機器の設置期間は重複できません。移設する場合は旧設置を終了してから新しい設置を登録します。</p>
 <form className="env-form" onSubmit={e=>form(e,()=>rpc('assign',{p_device:asDevice,p_site:asSite,p_from:localTime(asFrom),p_reason:asReason}))}><div className="env-form-grid"><label>地点<select required value={asSite} onChange={e=>setAsSite(e.target.value)}><option value="">選択</option>{data.sites.filter(s=>s.active).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>機器<select required value={asDevice} onChange={e=>setAsDevice(e.target.value)}><option value="">選択</option>{data.devices.map(d=><option key={d.id} value={d.id}>{d.code} {d.name}</option>)}</select></label><label>設置開始日時（JST）<input required type="datetime-local" value={asFrom} onChange={e=>setAsFrom(e.target.value)}/></label><label>理由<input required value={asReason} onChange={e=>setAsReason(e.target.value)}/></label></div><button className="primary-button" disabled={a.busy}>設置を登録</button></form>
 <div className="env-list">{data.assignments.map(x=><div key={x.id}><b>{assignmentLabel(data,x)}</b><span>{x.reason}</span>{!x.valid_to&&<Act label="設置終了" disabled={a.busy} onClick={()=>{setEnding(x.id);setEndDate('');setEndReason('')}}/>}{ending===x.id&&<form className="env-form" onSubmit={e=>form(e,async()=>{await rpc('end_assignment',{p_id:x.id,p_to:localTime(endDate),p_reason:endReason});setEnding('')})}><label>終了日時（JST）<input required type="datetime-local" value={endDate} onChange={e=>setEndDate(e.target.value)}/></label><label>終了理由<input required value={endReason} onChange={e=>setEndReason(e.target.value)}/></label><button className="primary-button" disabled={a.busy}>終了確定</button></form>}</div>)}</div></section>
 <section className="panel"><h2>茶園地点と圃場の紐付け</h2><form className="env-form" onSubmit={e=>form(e,()=>rpc('link_field',{p_site:linkSite,p_field:linkField,p_from:localTime(linkFrom)}))}><div className="env-form-grid"><label>茶園観測地点<select required value={linkSite} onChange={e=>setLinkSite(e.target.value)}><option value="">選択</option>{data.sites.filter(s=>s.kind==='field'&&s.active).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>圃場<select required value={linkField} onChange={e=>setLinkField(e.target.value)}><option value="">選択</option>{fields.map(f=><option key={f.id} value={f.id}>{f.legacy_id} {f.name}</option>)}</select></label><label>適用開始（JST）<input required type="datetime-local" value={linkFrom} onChange={e=>setLinkFrom(e.target.value)}/></label></div><button className="primary-button" disabled={a.busy}>紐付けを登録</button></form>
 <div className="env-list">{data.links.map(l=><div key={l.id}><b>{nameOf(data,l.site_id)} — {fields.find(f=>f.id===l.field_id)?.name||l.field_id}</b><span>{date(l.valid_from)} ～ {l.valid_to?date(l.valid_to):'継続中'}</span>{!l.valid_to&&<Act label="連携終了" onClick={()=>{setEndLink(l.id);setLinkEnd('')}}/>}{endLink===l.id&&<form className="env-form" onSubmit={e=>form(e,async()=>{await rpc('unlink_field',{p_id:l.id,p_to:localTime(linkEnd)});setEndLink('')})}><label>終了日時<input required type="datetime-local" value={linkEnd} onChange={e=>setLinkEnd(e.target.value)}/></label><button className="primary-button" disabled={a.busy}>終了確定</button></form>}</div>)}</div></section>
 <section className="panel"><h2>閾値分析ルール</h2><p>社内保管・栽培の管理基準を決定後に有効化してください。初期状態で有効なルールはありません。実測データ取込後の事後分析であり、リアルタイム通知ではありません。</p>
 <form className="env-form" onSubmit={e=>form(e,()=>saveMaster('rules',{site_id:ruleSite,metric:ruleMetric,operator,threshold:Number(threshold),minutes:Number(minutes),enabled}))}><div className="env-form-grid"><label>地点<select required value={ruleSite} onChange={e=>setRuleSite(e.target.value)}><option value="">選択</option>{data.sites.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>指標<select value={ruleMetric} onChange={e=>setRuleMetric(e.target.value as Metric)}>{METRICS.map(m=><option key={m.key} value={m.key}>{m.label}（{m.unit}）</option>)}</select></label><label>比較<select value={operator} onChange={e=>setOperator(e.target.value as 'gte'|'lte')}><option value="lte">以下</option><option value="gte">以上</option></select></label><label>閾値<input required type="number" step="any" value={threshold} onChange={e=>setThreshold(e.target.value)}/></label><label>継続（分）<input required type="number" min="1" max="1440" value={minutes} onChange={e=>setMinutes(e.target.value)}/></label></div><label className="env-check"><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/>管理基準確認済み・有効化</label><button className="primary-button" disabled={a.busy}>ルールを登録</button></form>
 <div className="env-list">{ruleList.map(r=><div key={r.id}><b>{nameOf(data,r.site_id)}：{METRICS.find(m=>m.key===r.metric)?.label} {r.threshold} {r.operator==='lte'?'以下':'以上'} {r.minutes}分</b><span>{r.enabled?'有効':'無効'}</span><Act label={r.enabled?'無効化':'有効化'} disabled={a.busy} onClick={()=>void a.run(()=>saveMaster('rules',{enabled:!r.enabled},r.id))}/></div>)}</div></section>
 </div>
}
export default function EnvironmentPage(){
 const {allowed}=useAppPermissions(),{siteId}=useParams(),location=useLocation()
 const [data,setData]=useState<EnvironmentData|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true)
 const reload=async()=>{setError('');try{setData(await loadEnvironment())}catch(e){setError(msg(e))}finally{setLoading(false)}}
 useEffect(()=>{void reload()},[])
 const page=location.pathname.split('/')[2]||'',current=data?.sites.find(s=>s.id===siteId)
 const routes=[['/environment',labels[0],true,Thermometer],['/environment/compare',labels[1],true,ChartNoAxesCombined],['/environment/import',labels[2],allowed('environment.import'),FileUp],['/environment/imports',labels[3],true,History],['/environment/settings',labels[4],allowed('environment.manage'),Settings2]] as const
 return <div className="page astryx-page env-page"><header className="page-head"><div><h1>環境管理{current?' / '+current.name:''}</h1><p className="sub">茶庫・茶園の温湿度実測データを蓄積・分析</p></div><Act label="更新" icon={<RefreshCw size={16}/>} onClick={()=>void reload()}/></header>
 <nav className="env-nav" aria-label="環境管理メニュー">{routes.filter(r=>r[2]).map(([path,label,,Icon])=><NavLink key={path} to={path} end><Icon size={17}/>{label}</NavLink>)}</nav>
 <Messages error={error}/>{loading&&<p>読み込み中…</p>}{data&&<>
 {page===''&&<><EnvironmentOverview data={data}/><Analysis data={data}/></>}
 {page==='sites'&&(current?<><div className="panel env-detail"><span className="env-tag"><MapPin size={16}/>{kind(current)} / {current.code}</span><p>{current.note||'設置メモ未登録'}</p><p>{current.kind==='storage'?'温湿度・露点差は保管環境の参考値です。結露や品質劣化を断定しません。':'気温・VPD・積算温度は栽培判断の参考値です。霜・病害・生育を直接測定するものではありません。'}</p></div><Analysis data={data} initialSite={current.id}/></>:<p>観測地点が見つかりません。</p>)}
 {page==='compare'&&<Analysis data={data} compare/>}
 {page==='import'&&(allowed('environment.import')?<ImportPage data={data} refresh={reload}/>:<p>取込権限がありません。</p>)}
 {page==='imports'&&<HistoryPage data={data} refresh={reload}/>}
 {page==='settings'&&(allowed('environment.manage')?<SettingsPage data={data} refresh={reload}/>:<p>設定権限がありません。</p>)}
 </>}</div>
}
