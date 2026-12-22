export const HEADERS = ['Timestamp','Temperature_Celsius(°C)','Relative_Humidity(%)','Absolute_Humidity(g/m³)','DPT_Celsius(°C)','VPD(kPa)'] as const
export const METRICS = [
  {key:'temperature_c',label:'気温',unit:'℃'},
  {key:'relative_humidity_pct',label:'相対湿度',unit:'%RH'},
  {key:'absolute_humidity_g_m3',label:'絶対湿度',unit:'g/m³'},
  {key:'dew_point_c',label:'露点',unit:'℃'},
  {key:'vpd_kpa',label:'VPD',unit:'kPa'},
  {key:'dew_gap',label:'露点差',unit:'℃'},
] as const
export type Metric = typeof METRICS[number]['key']
export type Reading = {raw_ts:string; observed_at:string; temperature_c:number; relative_humidity_pct:number; absolute_humidity_g_m3:number|null; dew_point_c:number|null; vpd_kpa:number|null}
export const MAX_BYTES = 4*1024*1024
export const MAX_ROWS = 60000
export function parseJst(s:string):string {
  const m=/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(s)
  if(!m || Number(m[1])<1900) throw new Error('日時形式が不正です')
  const d=new Date(s.replace(' ','T')+'+09:00')
  if(!Number.isFinite(+d) || new Date(+d+9*3600000).toISOString().slice(0,19).replace('T',' ')!==s) throw new Error('存在しない日時です')
  return d.toISOString()
}
export function jst(iso:string){return new Date(iso).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo',hour12:false})}
export function jstDay(iso:string){return new Date(+new Date(iso)+9*3600000).toISOString().slice(0,10)}
function cells(line:string):string[]{
  return line.split(',').map(v=>{
    const t=v.trim()
    if(t.startsWith('"')&&t.endsWith('"')&&t.length>=2&&!t.slice(1,-1).includes('"')) return t.slice(1,-1).trim()
    if(t.includes('"')) throw new Error('引用符が不正です')
    return t
  })
}
function number(s:string|undefined,required:boolean,min=-Infinity,max=Infinity):number|null{
  if(s==null||s===''){if(required)throw new Error('必須の数値が空です');return null}
  if(!/^-?\d+(\.\d+)?$/.test(s)||s.length>32)throw new Error('数値形式が不正です')
  const n=Number(s);if(!Number.isFinite(n)||n<min||n>max)throw new Error('数値範囲が不正です')
  return n
}
export function parseCsv(text:string,expected=60){
  const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/),errors:string[]=[],rows:Reading[]=[]
  const header=cells(lines.shift()||'')
  if(header.length<3||header.length>6||new Set(header).size!==header.length||header.some(h=>!(HEADERS as readonly string[]).includes(h))||HEADERS.slice(0,3).some(h=>!header.includes(h)))throw new Error('SwitchBotの摂氏CSVヘッダーに対応していません')
  const indexes=HEADERS.map(h=>header.indexOf(h)), seen=new Set<string>()
  let total=0, dewWarnings=0, futureWarnings=0
  lines.forEach((line,i)=>{
    if(!line.trim())return
    total++; if(total>MAX_ROWS)throw new Error('1ファイルの上限は60,000行です')
    try{
      const c=cells(line);if(c.length!==header.length)throw new Error('列数が一致しません')
      const [ts,t,rh,ah,dew,vpd]=indexes.map(ix=>c[ix])
      const observed_at=parseJst(ts)
      if(seen.has(observed_at))throw new Error('ファイル内で同一日時が重複しています')
      const row={raw_ts:ts,observed_at,temperature_c:number(t,true,-100,100)!,relative_humidity_pct:number(rh,true,0,100)!,absolute_humidity_g_m3:number(ah,false,0),dew_point_c:number(dew,false,-150,100),vpd_kpa:number(vpd,false,0)}
      seen.add(observed_at);rows.push(row)
      if(row.dew_point_c!=null && row.dew_point_c>row.temperature_c+0.2)dewWarnings++
      if(+new Date(observed_at)>Date.now()+60000)futureWarnings++
    }catch(e){if(errors.length<30)errors.push(`行 ${i+2}: ${(e as Error).message}`)}
  })
  if(!total)throw new Error('計測データがありません')
  rows.sort((a,b)=>a.observed_at.localeCompare(b.observed_at))
  let gaps=0, irregular=0, sameMinute=0
  for(let i=1;i<rows.length;i++){const d=(+new Date(rows[i].observed_at)-+new Date(rows[i-1].observed_at))/1000;if(d>expected*1.5)gaps++;else if(d!==expected)irregular++;if(rows[i].observed_at.slice(0,16)===rows[i-1].observed_at.slice(0,16))sameMinute++}
  const stats=(k:'temperature_c'|'relative_humidity_pct')=>rows.length?{min:Math.min(...rows.map(r=>r[k])),max:Math.max(...rows.map(r=>r[k])),avg:rows.reduce((a,r)=>a+r[k],0)/rows.length}:null
  return {rows,total,errors,invalid:total-rows.length,gaps,irregular,sameMinute,dewWarnings,futureWarnings,temperature:stats('temperature_c'),humidity:stats('relative_humidity_pct'),start:rows[0]?.observed_at,end:rows.at(-1)?.observed_at}
}
export async function readCsv(file:File,expected=60){
  if(file.size>MAX_BYTES)throw new Error('1ファイルの上限は4 MiBです。期間を分けてください。')
  const bytes=new Uint8Array(await file.arrayBuffer())
  const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
  const preview=parseCsv(text,expected)
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('')
  let binary='';for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384))
  return {preview,hash,base64:btoa(binary)}
}
