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
const data=process.env.ENVIRONMENT_TEST_CSV ? readFileSync(process.env.ENVIRONMENT_TEST_CSV): Buffer.from('"Timestamp","Temperature_Celsius(°C)","Relative_Humidity(%)","Absolute_Humidity(g/m³)","DPT_Celsius(°C)","VPD(kPa)"\n"2026-01-01 00:00:54","12","69","7.3","6.5","0.43"\n"2026-01-01 00:01:54","12","69","7.3","6.5","0.43"\n')
const count= data.toString().trim().split(/\r?\n/).length-1
const commit=async(a,b)=> (await exec("select environment_commit_file($1,'source.csv',$2,$3,null) as result",[a,b.toString('base64'),createHash('sha256').update(b).digest('hex')]))[0].result
await login(worker)
let first=await commit(aid,data);assert.equal(first.new_count,count);assert.equal(first.status,'committed')
let second=await commit(aid,data);assert.equal(second.new_count,0);assert.equal(second.status,'already_imported')
const actual=await exec('select count(*)::int as n from environment_readings where active');assert.equal(actual[0].n,count)
const summary=await exec('select * from environment_latest()');assert.equal(summary.length,1)
const firstRow=data.toString().split(/\r?\n/)[1], date=firstRow.match(/\d{4}-\d{2}-\d{2}/)[0]
const from=date+'T00:00:00+09:00',to=new Date(+new Date(from)+10*86400000).toISOString()
const agg=await exec("select * from environment_series(array[$1]::uuid[],$2,$3,'temperature_c','day',false)",[site,from,to])
assert.equal(agg.reduce((s,r)=>s+Number(r.count),0),count)
if(process.env.ENVIRONMENT_TEST_CSV){
 assert.equal(Math.min(...agg.filter(r=>r.count>0).map(r=>Number(r.min))),6)
 assert.equal(Math.max(...agg.filter(r=>r.count>0).map(r=>Number(r.max))),13.1)
 assert.ok(Math.abs(agg.reduce((n,r)=>n+Number(r.count)*Number(r.avg??0),0)/count-10.495148514851588)<1e-8)
 assert.equal(Number(agg.filter(r=>Number(r.count)>0).at(-1).count),600)
}
const common=await exec("select * from environment_series(array[$1]::uuid[],$2,$3,'temperature_c','day',true)",[site,from,to]);assert.equal(common.reduce((s,r)=>s+Number(r.count),0),Number((await exec("select count(distinct date_trunc('minute',observed_at)) as n from environment_readings where active"))[0].n))

await assert.rejects(()=>exec('select environment_original($1)',[first.id]),/権限/)
await assert.rejects(()=>exec('update environment_readings set active=false'),/permission denied/)
const partial=Buffer.from('\uFEFF'+data.toString().replace(/^\uFEFF/,'').split(/\r?\n/).slice(0,3).join('\n')+'\n')
let rep=await commit(aid,partial);assert.equal(rep.duplicate_count,2)
const modified=Buffer.from(partial.toString().replace(/"12(?:\.0)?"/,'"99"'))
if(!modified.equals(partial)){const conflict=await commit(aid,modified);assert.equal(conflict.status,'conflict')}
await login(admin)
await exec("insert into environment_rules(site_id,metric,operator,threshold,minutes,enabled) values($1,'temperature_c','gte',0,1,true)",[site])
const events=await exec('select * from environment_events($1,$2,$3)',[site,from,to])
assert.ok(events.length>0)
const otherSite=(await exec("select id from environment_sites where code='FL-01'"))[0].id
const otherDevice=(await exec("insert into environment_devices(code,name) values('TEST2','Test2') returning id"))[0].id
const other=(await exec("select environment_assign($1,$2,'2026-01-01T00:00:00+09:00','test') as id",[otherDevice,otherSite]))[0].id
await assert.rejects(()=>commit(other,data),/別の機器/)
const original=(await exec('select environment_original($1) as b',[first.id]))[0].b
assert.deepEqual(Buffer.from(original,'base64'),data)
await exec('select environment_cancel_file($1,$2)',[first.id,'test cancel'])
assert.equal((await exec('select count(*)::int as n from environment_readings where active'))[0].n,2)
await exec('select environment_cancel_file($1,$2)',[rep.id,'test cancel'])
assert.equal((await exec('select count(*)::int as n from environment_readings where active'))[0].n,0)
await login(viewer)
assert.equal((await exec('select * from environment_readings')).length,0)
await assert.rejects(()=>commit(aid,data),/権限/)
await db.close()
console.log('Isolated database test passed: '+count+' imported rows; retry, partial overlap, conflict, original hash, cancellation and permissions.')
