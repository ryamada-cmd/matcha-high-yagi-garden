import {useEffect,useState} from 'react'
import {Link} from 'react-router-dom'
import {useAppPermissions} from '../lib/permissions'
import {loadEnvironment,type EnvironmentData} from '../lib/environment/api'
import {jst,jstDay} from '../lib/environment/parser'
import type {Site} from '../lib/environment/types'
import '../environment.css'
const date=(s:string)=>s?jst(s):'—'
const fmt=(n:number|null|undefined,d=1)=>n==null?'—':Number(n).toFixed(d)
const msg=(e:unknown)=>e instanceof Error?e.message:String(e)
const kind=(s:Site)=>s.kind==='field'?'茶園':'茶庫'
function Messages({error}:{error?:string}){return error?<div className="notice error" role="alert">{error}</div>:null}
export function EnvironmentOverview({data,compact=false,fieldId,year}:{data:EnvironmentData;compact?:boolean;fieldId?:string;year?:number}){
 const links=fieldId?data.links.filter(l=>l.field_id===fieldId&&(!year||new Date(l.valid_from)<new Date(`${year+1}-01-01T00:00:00+09:00`))&&(!l.valid_to||!year||new Date(l.valid_to)>new Date(`${year}-01-01T00:00:00+09:00`))):[]
 const sites=data.sites.filter(s=>fieldId?links.some(l=>l.site_id===s.id):s.active)
 return <div className={compact?'env-site-grid compact':'env-site-grid'}>{!sites.length&&<p className="empty">観測地点はまだ紐付けられていません。</p>}{sites.map(s=>{
  // Only display latest values during this field's link interval.
  const latest=data.latest.find(v=>v.site_id===s.id&&(!fieldId||links.some(l=>l.site_id===s.id&&+new Date(v.observed_at)>=+new Date(l.valid_from)&&(!l.valid_to||+new Date(v.observed_at)<+new Date(l.valid_to))&&(!year||jstDay(v.observed_at).startsWith(String(year))))))
  const assignment=data.assignments.find(a=>a.site_id===s.id&&!a.valid_to)
  const device=data.devices.find(d=>d.id===assignment?.device_id)
  const overdue=latest&&Date.now()-+new Date(latest.observed_at)>Math.min(s.recovery_days,device?.retention_days?Math.max(1,device.retention_days-3):s.recovery_days)*86400000
  return <article className="panel env-site" key={s.id}>
   <div className="env-site-title"><span className="env-tag">{kind(s)} · {s.code}</span><span className={'env-state '+(overdue?'warning':'')}>{latest?(overdue?'回収期限超過':'観測あり'):assignment?'未回収':'機器未設定'}</span></div>
   <h3><Link to={'/environment/sites/'+s.id}>{s.name}</Link></h3>
   <div className="env-readout"><div><small>気温</small><b>{fmt(latest?.temperature_c)} <small>℃</small></b></div><div><small>相対湿度</small><b>{fmt(latest?.relative_humidity_pct,0)} <small>%</small></b></div></div>
   <p className="env-muted">最新観測：{latest?date(latest.observed_at):'データなし'}</p>{!compact&&latest&&<p className="env-muted">期間内の最終取込：{date(latest.imported_at||'')}</p>}
   {device&&<p className="env-muted">{device.name} ／ 回収目安 {s.recovery_days}日</p>}
  </article>})}</div>
}
export function EnvironmentPanel({fieldId,year}:{fieldId?:string;year?:number}){
 const {allowed}=useAppPermissions(), enabled=allowed('environment.view')
 const [data,setData]=useState<EnvironmentData|null>(null),[error,setError]=useState('')
 useEffect(()=>{let alive=true;if(enabled)loadEnvironment().then(d=>{if(alive)setData(d)}).catch(e=>{if(alive)setError(msg(e))});return()=>{alive=false}},[enabled])
 if(!enabled)return null
 return <section className="panel env-embedded"><div className="panel-title"><div><h2>環境データ</h2><p>SwitchBotから回収した現地実測（リアルタイムではありません）</p></div><Link to="/environment" className="secondary-button">環境管理</Link></div>
 <Messages error={error}/>{data?<EnvironmentOverview data={data} compact fieldId={fieldId} year={year}/>:!error&&<p>読み込み中…</p>}</section>
}
