import {supabase} from '../supabase'
import type {Assignment,Bucket,Device,ImportRecord,Rule,Site,SiteField,Summary} from './types'
import type {Metric} from './parser'
async function checked<T>(p:PromiseLike<{data:unknown;error:any}>):Promise<T>{const {data,error}=await p;if(error)throw new Error(error.message||'環境管理の通信に失敗しました');return data as T}
export function rpc<T=unknown>(name:string,args:Record<string,unknown>={}){return checked<T>(supabase.rpc('environment_'+name,args))}
export async function loadEnvironment(){const [sites,devices,assignments,links,latest]=await Promise.all([
 checked<Site[]>(supabase.from('environment_sites').select('*').order('code')),
 checked<Device[]>(supabase.from('environment_devices').select('*').order('code')),
 checked<Assignment[]>(supabase.from('environment_device_assignments').select('*').order('valid_from',{ascending:false})),
 checked<SiteField[]>(supabase.from('environment_site_fields').select('*').order('valid_from',{ascending:false})),
 rpc<Summary[]>('latest')
 ]);return {sites,devices,assignments,links,latest}}
export type EnvironmentData=Awaited<ReturnType<typeof loadEnvironment>>
export async function series(sites:string[],from:string,to:string,metric:Metric,grain:string,common:boolean){
 const args={p_sites:sites,p_from:from,p_to:to,p_metric:metric,p_grain:grain,p_common:common}
 const rows:Bucket[]=[]
 for(let offset=0;offset<20000;offset+=1000){
  const page=await checked<Bucket[]>(supabase.rpc('environment_series',args).order('bucket').order('site_id').range(offset,offset+999))
  rows.push(...page);if(page.length<1000)return rows
 }
 throw new Error('集計ページ数の上限です。期間を短くしてください。')
}
export function hashMatches(hash:string){return checked<ImportRecord[]>(supabase.from('environment_imports').select('*').eq('sha256',hash).in('status',['committed','conflict']).limit(20))}
export function imports(){return checked<ImportRecord[]>(supabase.from('environment_imports').select('*').order('imported_at',{ascending:false}).limit(200))}
export function rules(){return checked<Rule[]>(supabase.from('environment_rules').select('*').order('site_id'))}
export function fieldOptions(){return checked<{id:string;name:string;legacy_id:string|null}[]>(supabase.from('fields').select('id,name,legacy_id').is('deleted_at',null).order('name'))}
export function saveMaster(table:'sites'|'devices'|'rules',values:Record<string,unknown>,id?:string){return checked(id?supabase.from('environment_'+table).update(values).eq('id',id):supabase.from('environment_'+table).insert(values))}
export function downloadBytes(name:string,bytes:Uint8Array){const blob=new Blob([new Uint8Array(bytes)],{type:'text/csv;charset=utf-8'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name.replace(/[\\/]/g,'_');a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
export async function downloadOriginal(item:ImportRecord){const base64=await rpc<string>('original',{p_id:item.id});if(!base64)throw new Error('元CSVが見つかりません');downloadBytes(item.file_name,Uint8Array.from(atob(base64),c=>c.charCodeAt(0)))}
export async function exportReadings(assignmentIds:string[],from:string,to:string,siteCode:string){
 if(!assignmentIds.length)throw new Error('設置履歴がありません')
 const fields='observed_at,raw_ts,temperature_c,relative_humidity_pct,absolute_humidity_g_m3,dew_point_c,vpd_kpa,device_id'
 const rows:string[]=['Timestamp,Temperature_Celsius(°C),Relative_Humidity(%),Absolute_Humidity(g/m³),DPT_Celsius(°C),VPD(kPa),Device_ID']
 let cursor:string|null=null
 // Each site has non-overlapping primary assignments, so keyset on timestamp is stable.
 for(let page=0;page<200;page++){
  let q=supabase.from('environment_readings').select(fields).in('assignment_id',assignmentIds).eq('active',true).gte('observed_at',from).lt('observed_at',to).order('observed_at').limit(1000)
  if(cursor)q=q.gt('observed_at',cursor)
  const data=await checked<Record<string,string|number|null>[]>(q)
  for(const r of data)rows.push([r.raw_ts,r.temperature_c,r.relative_humidity_pct,r.absolute_humidity_g_m3,r.dew_point_c,r.vpd_kpa,r.device_id].map(x=>x??'').join(','))
  if(data.length<1000){downloadBytes('environment-'+siteCode+'-'+from.slice(0,10)+'.csv',new TextEncoder().encode('\uFEFF'+rows.join('\n')));return}
  cursor=String(data.at(-1)!.observed_at)
 }
 throw new Error('出力上限を超えました。期間を短くしてください。')
}
