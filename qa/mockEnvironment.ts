// Deliberately synthetic and in-memory only. No production URL or data.
import type {EnvironmentData} from '../src/lib/environment/api'
import type {Bucket,ImportRecord,Rule} from '../src/lib/environment/types'
const today=new Date().toISOString()
const sites=Array.from({length:5},(_,i)=>({id:'qa-'+i,code:i?'FL-0'+i:'ST-01',name:i?'架空茶園'+i:'架空茶庫',kind:i?'field' as const:'storage' as const,note:'架空のテスト地点',active:true,recovery_days:7}))
const devices=[{id:'qa-device',code:'QA-01',name:'架空SwitchBot',model:'QA',serial:'',interval_seconds:60,retention_days:36,note:''}]
const assignments=[{id:'qa-assignment',device_id:'qa-device',site_id:'qa-0',valid_from:'2025-01-01T00:00:00Z',valid_to:null,interval_seconds:60,reason:'QA専用'}]
const data:EnvironmentData={sites,devices,assignments,links:[],latest:[{site_id:'qa-0',observed_at:today,temperature_c:11.2,relative_humidity_pct:72,absolute_humidity_g_m3:7,dew_point_c:5,vpd_kpa:.4,imported_at:today,expected_interval:60}]}
const history:ImportRecord[]=[],ruleList:Rule[]=[]
export async function loadEnvironment(){return structuredClone(data)}
export async function series(ids:string[],from:string,to:string){const rows:Bucket[]=[];for(let t=+new Date(from);t<+new Date(to);t+=86400000)for(const id of ids){const n=new Date(t).getUTCDate()%5;rows.push({site_id:id,bucket:new Date(t).toISOString(),count:1440,slots:1440,min:6+n,max:13+n,avg:10+n,expected:1440,common_slots:null})}return rows}
export async function hashMatches(hash:string){return history.filter(i=>i.sha256===hash&&i.status!=='canceled')}
export async function imports(){return structuredClone(history)}
export async function rules(){return structuredClone(ruleList)}
export async function fieldOptions(){return [{id:'qa-field',name:'架空茶園',legacy_id:'QA-A'}]}
export async function rpc(name:string,a:any={}){if(name==='events')return []
 if(name==='commit_file'){const count=atob(a.p_base64).trim().split('\n').length-1
 if(history.some(i=>i.sha256===a.p_sha&&i.status==='committed'))return {status:'already_imported',new_count:0,duplicate_count:count}
 history.push({id:'qa-import',assignment_id:a.p_assignment,file_name:a.p_filename,sha256:a.p_sha,file_size:atob(a.p_base64).length,status:'committed',row_count:count,new_count:count,duplicate_count:0,conflict_count:0,min_at:today,max_at:today,imported_by:'qa-user',imported_at:today,collected_at:null,cancel_reason:null});return {status:'committed',new_count:count,duplicate_count:0}}
 if(name==='cancel_file'){const i=history.find(i=>i.id===a.p_id);if(i){i.status='canceled';i.cancel_reason=a.p_reason}return null}
 throw new Error('Unsupported Synthetic QA operation: '+name)}
export async function saveMaster(){throw new Error('QA master write disabled')}
export async function downloadOriginal(){throw new Error('QA download disabled')}
export async function exportReadings(){throw new Error('QA export disabled')}
