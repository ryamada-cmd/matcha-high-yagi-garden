import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const db=new PGlite()
const admin='10000000-0000-4000-8000-000000000001', worker='10000000-0000-4000-8000-000000000002', viewer='10000000-0000-4000-8000-000000000003'
await db.exec(`
create role anon;create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
grant usage on schema auth to authenticated,anon;
create table public.fields(id uuid primary key default gen_random_uuid());
create table public.app_permission_definitions(permission_key text primary key,feature_key text,feature_label text,item_label text,description text,sort_order integer,locked boolean,worker_default boolean);
create table public.role_permissions(app_role text,permission_key text,allowed boolean,primary key(app_role,permission_key));
create table public.audit_logs(id bigint generated always as identity primary key,user_id uuid,action text,entity_type text,entity_id text,before_data jsonb,after_data jsonb);
create table public.profiles(id uuid primary key,role text);
insert into public.profiles values('${admin}','admin'),('${worker}','worker'),('${viewer}','viewer');
create function public.has_app_permission(p text) returns boolean language sql stable security definer as $$ select exists(select 1 from public.profiles u join public.role_permissions r on r.app_role=u.role where u.id=auth.uid() and r.permission_key=p and allowed) $$;
`)
await db.exec(readFileSync(new URL('../supabase/migrations/20261222111649_environment_management.sql',import.meta.url),'utf8'))
await db.exec(readFileSync(new URL('../supabase/migrations/20261224114253_environment_import_timeout.sql',import.meta.url),'utf8'))
const exec=async(sql,params=[]) => (await db.query(sql,params)).rows
const login=async(uid)=>{await db.exec('reset role');await exec("select set_config('request.jwt.claim.sub',$1,false)",[uid]);await db.exec('set role authenticated')}
await login(admin)
const site=(await exec("select id from environment_sites where code='ST-01'"))[0].id
const device=(await exec("insert into environment_devices(code,name) values('TEST','Test') returning id"))[0].id
const aid=(await exec("select environment_assign($1,$2,'2026-01-01T00:00:00+09:00','test') as id",[device,site]))[0].id

// Isolated load test. No external services; all observation values synthetic.
const header='"Timestamp","Temperature_Celsius(°C)","Relative_Humidity(%)","Absolute_Humidity(g/m³)","DPT_Celsius(°C)","VPD(kPa)"\n'
function csv(count,day){
 const base=+new Date(day+'T00:00:54Z')
 return Buffer.from(header+Array.from({length:count},(_,i)=>'"'+new Date(base+i*60000).toISOString().slice(0,19).replace('T',' ')+'","12","69","7.3","6.5","0.43"').join('\n')+'\n')
}
const commit=async(b)=> (await exec("select environment_commit_file($1,'synthetic.csv',$2,$3,null) as result",[aid,b.toString('base64'),createHash('sha256').update(b).digest('hex')]))[0].result
await login(worker)
const results=[]
for(const [count,day] of [[10000,'2026-01-01'],[30000,'2026-02-01'],[60000,'2026-03-01']]){
 const data=csv(count,day)
 assert.ok(data.length<=4194304)
 const t=performance.now(), r=await commit(data)
 const elapsed=(performance.now()-t)/1000
 assert.equal(r.status,'committed'); assert.equal(r.new_count,count); assert.equal(r.duplicate_count,0)
 assert.equal((await exec('select count(*)::int as n from environment_readings where active'))[0].n,results.reduce((n,x)=>n+x.rows,0)+count)
 const t2=performance.now(),again=await commit(data);assert.equal(again.status,'already_imported');assert.equal(again.new_count,0)
 results.push({rows:count,bytes:data.length,seconds:+elapsed.toFixed(3),retry_seconds:+((performance.now()-t2)/1000).toFixed(3)})
 console.log('LOAD '+JSON.stringify(results.at(-1)))
}
const before=(await exec('select count(*)::int n from environment_imports'))[0].n
// Reject malformed lines atomically (including physical row number), duplicate timestamps and 60,001 rows.
await assert.rejects(()=>commit(Buffer.from(header+'"2026-06-01 00:00:54","bad","69","7.3","6.5","0.43"\n')),/CSV 行 2/)
await assert.rejects(()=>commit(Buffer.from(header+csv(1,'2026-06-01').toString().split('\n')[1]+'\n'+csv(1,'2026-06-01').toString().split('\n')[1]+'\n')),/重複/)
await assert.rejects(()=>commit(csv(60001,'2026-07-01')),/60,000行まで/)
assert.equal((await exec('select count(*)::int n from environment_imports'))[0].n,before)
await login(admin)
assert.equal((await exec("select count(*)::int n from environment_import_rows where reading_id is null"))[0].n,0)
assert.equal((await exec("select count(*)::int n from environment_imports where status='processing'"))[0].n,0)
await db.close()
console.log('PASS all synthetic load and integrity checks')
