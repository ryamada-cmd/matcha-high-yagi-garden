-- Additive migration; production application requires acceptance and backup.
create schema if not exists environment_internal;
revoke all on schema environment_internal from public, anon, authenticated;
grant usage on schema environment_internal to authenticated;
insert into public.app_permission_definitions(permission_key,feature_key,feature_label,item_label,description,sort_order,locked,worker_default) values
('environment.view','environment','環境管理','閲覧','観測地点・温湿度・集計を閲覧',1000,false,true),
('environment.import','environment','環境管理','CSV取り込み','元ファイルと観測値を登録',1001,false,true),
('environment.export','environment','環境管理','原本・データ出力','元のCSVをダウンロード',1002,false,false),
('environment.manage','environment','環境管理','観測地点・機器設定','地点・機器・設置履歴を管理',1003,true,false),
('environment.correct','environment','環境管理','取消','取込を監査付きで取り消す',1004,true,false)
on conflict(permission_key) do nothing;
insert into public.role_permissions(app_role,permission_key,allowed)
select r.role,d.permission_key,case when r.role='admin' then true else d.worker_default end
from public.app_permission_definitions d cross join (values ('admin'),('worker')) r(role)
where d.feature_key='environment' on conflict(app_role,permission_key) do nothing;

create table public.environment_sites (
 id uuid primary key default gen_random_uuid(), code text unique not null check(length(code) between 1 and 40),
 name text not null check(length(name) between 1 and 120), kind text not null check(kind in ('storage','field')),
 note text not null default '', active boolean not null default true,
 recovery_days integer not null default 7 check(recovery_days between 1 and 90)
);
insert into public.environment_sites(code,name,kind) values
('ST-01','茶庫','storage'),('FL-01','茶園観測地点1（仮）','field'),('FL-02','茶園観測地点2（仮）','field'),
('FL-03','茶園観測地点3（仮）','field'),('FL-04','茶園観測地点4（仮）','field');
create table public.environment_devices (
 id uuid primary key default gen_random_uuid(), code text unique not null check(length(code) between 1 and 40),
 name text not null check(length(name) between 1 and 120), model text not null default '', serial text not null default '',
 interval_seconds integer not null default 60 check(interval_seconds=60),
 retention_days integer check(retention_days between 1 and 730), note text not null default ''
);
create table public.environment_device_assignments (
 id uuid primary key default gen_random_uuid(), device_id uuid not null references public.environment_devices,
 site_id uuid not null references public.environment_sites, valid_from timestamptz not null, valid_to timestamptz,
 interval_seconds integer not null check(interval_seconds=60), reason text not null check(length(trim(reason))>0),
 check(valid_to is null or valid_to>valid_from)
);
create index environment_assignment_device on public.environment_device_assignments(device_id,valid_from,valid_to);
create index environment_assignment_site on public.environment_device_assignments(site_id,valid_from,valid_to);
create table public.environment_site_fields (
 id uuid primary key default gen_random_uuid(),site_id uuid not null references public.environment_sites,
 field_id uuid not null references public.fields,valid_from timestamptz not null,valid_to timestamptz,
 check(valid_to is null or valid_to>valid_from)
);
create index environment_site_fields_field on public.environment_site_fields(field_id,valid_from);
create table public.environment_imports (
 id uuid primary key default gen_random_uuid(), assignment_id uuid not null references public.environment_device_assignments,
 file_name text not null check(length(file_name) between 1 and 255),sha256 text not null check(sha256 ~ '^[0-9a-f]{64}$'),
 file_size integer not null check(file_size between 1 and 4194304),status text not null check(status in ('processing','committed','conflict','canceled')),
 row_count integer not null default 0,new_count integer not null default 0,duplicate_count integer not null default 0,conflict_count integer not null default 0,
 min_at timestamptz,max_at timestamptz,imported_at timestamptz not null default now(),imported_by uuid not null,
 collected_at timestamptz,canceled_at timestamptz,canceled_by uuid,cancel_reason text
);
create index environment_import_hash on public.environment_imports(sha256);
create index environment_import_assignment on public.environment_imports(assignment_id,imported_at desc);
create unique index environment_import_once on public.environment_imports(assignment_id,sha256) where status='committed';
-- Original bytes are private, immutable, and committed atomically with normalized observations.
-- Intentionally no client-facing Storage upload: avoids orphan objects and hash/data divergence.
create table environment_internal.original_files(import_id uuid primary key references public.environment_imports,body bytea not null);
alter table environment_internal.original_files enable row level security;
revoke all on environment_internal.original_files from public,anon,authenticated;
create table public.environment_readings (
 id uuid primary key default gen_random_uuid(),device_id uuid not null references public.environment_devices,
 assignment_id uuid not null references public.environment_device_assignments,
 observed_at timestamptz not null,raw_ts text not null,
 temperature_c numeric not null check(temperature_c between -100 and 100),
 relative_humidity_pct numeric not null check(relative_humidity_pct between 0 and 100),
 absolute_humidity_g_m3 numeric check(absolute_humidity_g_m3>=0),dew_point_c numeric check(dew_point_c between -150 and 100),
 vpd_kpa numeric check(vpd_kpa>=0),active boolean not null default true,
 unique(device_id,observed_at)
);
create index environment_readings_assignment_time on public.environment_readings(assignment_id,observed_at) where active;
create table public.environment_import_rows (
 import_id uuid not null references public.environment_imports, row_no integer not null, observed_at timestamptz not null,
 raw_ts text not null, temperature_c numeric not null,relative_humidity_pct numeric not null,
 absolute_humidity_g_m3 numeric,dew_point_c numeric,vpd_kpa numeric,
 reading_id uuid references public.environment_readings,status text not null default 'pending' check(status in ('pending','new','duplicate','conflict')),
 primary key(import_id,row_no),unique(import_id,observed_at)
);
create index environment_import_rows_reading on public.environment_import_rows(reading_id) where reading_id is not null;
create table public.environment_hourly_stats (
 assignment_id uuid not null references public.environment_device_assignments, bucket timestamptz not null,metric text not null,
 count integer not null,slots integer not null,min numeric,max numeric,total numeric,
 primary key(assignment_id,bucket,metric)
);
create table public.environment_rules(
 id uuid primary key default gen_random_uuid(),site_id uuid not null references public.environment_sites,
 metric text not null check(metric in ('temperature_c','relative_humidity_pct','absolute_humidity_g_m3','dew_point_c','vpd_kpa','dew_gap')),
 operator text not null check(operator in ('gte','lte')),threshold numeric not null check(threshold not in ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric)),
 minutes integer not null check(minutes between 1 and 1440), enabled boolean not null default false
);

-- No writes through PostgREST tables, except low-risk master fields protected by RLS.
do $$ declare t text; begin
 foreach t in array array['environment_sites','environment_devices','environment_device_assignments','environment_site_fields','environment_imports','environment_readings','environment_import_rows','environment_hourly_stats','environment_rules'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 execute format('grant select on public.%I to authenticated',t);
 execute format('create policy environment_read on public.%I for select to authenticated using ((select public.has_app_permission(%L)))',t,case when t='environment_import_rows' then 'environment.correct' else 'environment.view' end);
 end loop;
 foreach t in array array['environment_sites','environment_devices','environment_rules'] loop
 execute format('grant insert,update on public.%I to authenticated',t);
 execute format('create policy environment_insert on public.%I for insert to authenticated with check ((select public.has_app_permission(%L)))',t,'environment.manage');
 execute format('create policy environment_update on public.%I for update to authenticated using ((select public.has_app_permission(%L))) with check ((select public.has_app_permission(%L)))',t,'environment.manage','environment.manage');
 end loop;
end $$;
drop policy environment_read on public.environment_readings;
create policy environment_read on public.environment_readings for select to authenticated
using ((select public.has_app_permission('environment.view')) and (active or (select public.has_app_permission('environment.correct'))));
-- Master codes and kinds are immutable after creation to preserve interpretation of observations.
revoke update on public.environment_sites from authenticated;
grant update(name,note,active,recovery_days) on public.environment_sites to authenticated;
revoke update on public.environment_rules from authenticated;
grant update(enabled) on public.environment_rules to authenticated;
revoke update on public.environment_devices from authenticated;
grant update(name,model,serial,retention_days,note) on public.environment_devices to authenticated;

create function environment_internal.require(p text) returns uuid language plpgsql stable set search_path='' as $$
begin
 if auth.uid() is null or not public.has_app_permission(p) then raise exception '環境管理の権限がありません' using errcode='42501'; end if;
 return auth.uid();
end $$;
create function environment_internal.audit(p_action text,p_id uuid,p_data jsonb) returns void language sql set search_path='' as $$
 insert into public.audit_logs(user_id,action,entity_type,entity_id,after_data) values(auth.uid(),p_action,'environment',p_id::text,p_data);
$$;
create function environment_internal.cells(p_line text) returns text[] language plpgsql immutable set search_path='' as $$
declare a text[]:='{}'; v text;
begin
 foreach v in array string_to_array(p_line,',') loop
  v:=btrim(v,E' \t\r');
  if left(v,1)='"' and right(v,1)='"' and length(v)>=2 then v:=btrim(substr(v,2,length(v)-2)); end if;
  if position('"' in v)>0 then raise exception 'CSVの引用符が不正です'; end if;
  a:=array_append(a,v);
 end loop;
 return a;
end $$;
create function environment_internal.num(p text,p_required boolean,p_min numeric,p_max numeric) returns numeric language plpgsql immutable set search_path='' as $$
declare n numeric;
begin
 if p is null or p='' then if p_required then raise exception '数値が空です';end if;return null;end if;
 if length(p)>32 or p !~ '^-?[0-9]+(\.[0-9]+)?$' then raise exception '数値形式が不正です';end if;
 n:=p::numeric;
 if (p_min is not null and n<p_min) or (p_max is not null and n>p_max) then raise exception '数値範囲が不正です';end if;
 return n;
end $$;
create function environment_internal.ts(p text) returns timestamptz language plpgsql immutable set search_path='' as $$
declare t timestamp;
begin
 if p is null or p !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}$' or left(p,4)::integer<1900 then raise exception '日時形式が不正です';end if;
 t:=p::timestamp;
 if to_char(t,'YYYY-MM-DD HH24:MI:SS')<>p then raise exception '日時が不正です';end if;
 return t at time zone 'Asia/Tokyo';
end $$;
create function environment_internal.rebuild(p_assignment uuid,p_min timestamptz,p_max timestamptz) returns void language plpgsql set search_path='' as $$
begin
 delete from public.environment_hourly_stats where assignment_id=p_assignment and bucket between date_trunc('hour',p_min,'Asia/Tokyo') and date_trunc('hour',p_max,'Asia/Tokyo');
 insert into public.environment_hourly_stats(assignment_id,bucket,metric,count,slots,min,max,total)
 select r.assignment_id,date_trunc('hour',r.observed_at,'Asia/Tokyo'),m.metric,count(m.val)::int,
 count(distinct date_trunc('minute',r.observed_at)) filter(where m.val is not null)::int,min(m.val),max(m.val),sum(m.val)
 from public.environment_readings r
 cross join lateral (values ('temperature_c',r.temperature_c),('relative_humidity_pct',r.relative_humidity_pct),
 ('absolute_humidity_g_m3',r.absolute_humidity_g_m3),('dew_point_c',r.dew_point_c),('vpd_kpa',r.vpd_kpa),('dew_gap',r.temperature_c-r.dew_point_c)) m(metric,val)
 where r.assignment_id=p_assignment and r.active and r.observed_at>=date_trunc('hour',p_min,'Asia/Tokyo') and r.observed_at<date_trunc('hour',p_max,'Asia/Tokyo')+interval '1 hour'
 group by r.assignment_id,date_trunc('hour',r.observed_at,'Asia/Tokyo'),m.metric;
end $$;

create function environment_internal.commit_file(p_assignment uuid,p_filename text,p_base64 text,p_sha text,p_collected timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 uid uuid:=environment_internal.require('environment.import'); a public.environment_device_assignments%rowtype;
 iid uuid; body bytea; sha text; lines text[]; h text[]; c text[]; n integer:=0; idx integer; raw text;
 t timestamptz; lo timestamptz; hi timestamptz; novel integer; dup integer; conflicts integer;
 it int; temp int; rh int; ah int; dew int; vpd int;
begin
 perform environment_internal.require('environment.view');
 if length(p_base64)>5592410 then raise exception 'ファイル容量は4 MiBまでです';end if;
 body:=decode(p_base64,'base64');
 if octet_length(body) not between 1 and 4194304 then raise exception 'ファイル容量が不正です';end if;
 sha:=encode(sha256(body),'hex');if sha is distinct from p_sha then raise exception 'ファイル照合に失敗しました';end if;
 -- serialize import, cancel, assignment operations: no race for duplicate/cross-device bytes.
 perform pg_advisory_xact_lock(918220001);
 select * into a from public.environment_device_assignments where id=p_assignment;
 if not found then raise exception '設置履歴を選択してください';end if;
 select id into iid from public.environment_imports where assignment_id=p_assignment and sha256=sha and status='committed';
 if found then return jsonb_build_object('id',iid,'status','already_imported','new_count',0,'duplicate_count',(select row_count from public.environment_imports where id=iid));end if;
 select id into iid from public.environment_imports where assignment_id=p_assignment and sha256=sha and status='conflict' order by imported_at desc limit 1;
 if found then return jsonb_build_object('id',iid,'status','conflict','new_count',0,'conflict_count',(select conflict_count from public.environment_imports where id=iid));end if;
 if exists(select 1 from public.environment_imports i join public.environment_device_assignments a2 on a2.id=i.assignment_id
 where i.sha256=sha and i.status in ('committed','conflict') and a2.device_id<>a.device_id) then raise exception '同一ファイルが別の機器に登録されています。誤割当は管理者による取消が必要です';end if;
 lines:=string_to_array(ltrim(convert_from(body,'UTF8'),chr(65279)),E'\n');
 h:=environment_internal.cells(lines[1]);
 if cardinality(h) not between 3 and 6 or (select count(distinct z) from unnest(h) z)<>cardinality(h)
 or exists(select 1 from unnest(h) z where z not in ('Timestamp','Temperature_Celsius(°C)','Relative_Humidity(%)','Absolute_Humidity(g/m³)','DPT_Celsius(°C)','VPD(kPa)'))
 then raise exception 'CSVヘッダーが不正です';end if;
 it:=array_position(h,'Timestamp');temp:=array_position(h,'Temperature_Celsius(°C)');rh:=array_position(h,'Relative_Humidity(%)');
 ah:=array_position(h,'Absolute_Humidity(g/m³)');dew:=array_position(h,'DPT_Celsius(°C)');vpd:=array_position(h,'VPD(kPa)');
 if it is null or temp is null or rh is null then raise exception '必須CSV列がありません';end if;
 insert into public.environment_imports(assignment_id,file_name,sha256,file_size,status,imported_by,collected_at)
 values(p_assignment,p_filename,sha,octet_length(body),'processing',uid,p_collected) returning id into iid;
 insert into environment_internal.original_files values(iid,body);
 for idx in 2..cardinality(lines) loop
  raw:=lines[idx]; if btrim(raw,E' \t\r')='' then continue;end if;
  n:=n+1;if n>60000 then raise exception '1ファイル60,000行まで';end if;
  begin
   c:=environment_internal.cells(raw);if cardinality(c)<>cardinality(h) then raise exception '列数が一致しません';end if;
   t:=environment_internal.ts(c[it]);
   if t<a.valid_from or (a.valid_to is not null and t>=a.valid_to) then raise exception '設置期間外の計測です。ファイルを分けてください';end if;
   if t>now()+interval '5 minutes' then raise exception '未来の計測時刻です。端末時刻を確認してください';end if;
   insert into public.environment_import_rows(import_id,row_no,observed_at,raw_ts,temperature_c,relative_humidity_pct,absolute_humidity_g_m3,dew_point_c,vpd_kpa)
   values(iid,idx,t,c[it],environment_internal.num(c[temp],true,-100,100),environment_internal.num(c[rh],true,0,100),
   environment_internal.num(c[ah],false,0,null),environment_internal.num(c[dew],false,-150,100),environment_internal.num(c[vpd],false,0,null));
   lo:=least(lo,t);hi:=greatest(hi,t);
  exception when others then raise exception 'CSV 行 %: %',idx,sqlerrm; end;
 end loop;
 if n=0 then raise exception '計測データがありません';end if;
 update public.environment_import_rows ir set status='conflict',reading_id=r.id from public.environment_readings r
 where ir.import_id=iid and r.device_id=a.device_id and r.observed_at=ir.observed_at and
 (r.assignment_id<>a.id or (r.temperature_c,r.relative_humidity_pct,r.absolute_humidity_g_m3,r.dew_point_c,r.vpd_kpa)
 is distinct from (ir.temperature_c,ir.relative_humidity_pct,ir.absolute_humidity_g_m3,ir.dew_point_c,ir.vpd_kpa));
 get diagnostics conflicts=row_count;
 if conflicts>0 then
  update public.environment_imports set status='conflict',row_count=n,conflict_count=conflicts,min_at=lo,max_at=hi where id=iid;
  perform environment_internal.audit('CONFLICT',iid,jsonb_build_object('rows',n,'conflicts',conflicts));
  return jsonb_build_object('id',iid,'status','conflict','new_count',0,'conflict_count',conflicts);
 end if;
 update public.environment_import_rows ir set status=case when r.active then 'duplicate' else 'new' end,reading_id=r.id
 from public.environment_readings r where ir.import_id=iid and r.device_id=a.device_id and r.observed_at=ir.observed_at;
 select count(*) into dup from public.environment_import_rows where import_id=iid and status='duplicate';
 insert into public.environment_readings(device_id,assignment_id,observed_at,raw_ts,temperature_c,relative_humidity_pct,absolute_humidity_g_m3,dew_point_c,vpd_kpa)
 select a.device_id,a.id,observed_at,raw_ts,temperature_c,relative_humidity_pct,absolute_humidity_g_m3,dew_point_c,vpd_kpa
 from public.environment_import_rows where import_id=iid and status='pending';
 update public.environment_import_rows ir set status='new',reading_id=r.id from public.environment_readings r
 where ir.import_id=iid and ir.status='pending' and r.device_id=a.device_id and r.observed_at=ir.observed_at;
 update public.environment_readings r set active=true where not active and exists(select 1 from public.environment_import_rows ir where ir.import_id=iid and ir.reading_id=r.id);
 novel:=n-dup;
 update public.environment_imports set status='committed',row_count=n,new_count=novel,duplicate_count=dup,min_at=lo,max_at=hi where id=iid;
 perform environment_internal.rebuild(a.id,lo,hi);
 perform environment_internal.audit('IMPORT',iid,jsonb_build_object('rows',n,'new',novel,'duplicate',dup,'assignment',a.id));
 return jsonb_build_object('id',iid,'status','committed','new_count',novel,'duplicate_count',dup);
end $$;
create function environment_internal.cancel_file(p_id uuid,p_reason text) returns void language plpgsql security definer set search_path='' as $$
declare uid uuid:=environment_internal.require('environment.correct'); i public.environment_imports%rowtype;
begin
 if nullif(trim(p_reason),'') is null then raise exception '取消理由が必要です';end if;
 perform pg_advisory_xact_lock(918220001);
 select * into i from public.environment_imports where id=p_id;
 if not found or i.status not in ('committed','conflict') then raise exception '取消できない取込です';end if;
 update public.environment_imports set status='canceled',canceled_by=uid,canceled_at=now(),cancel_reason=p_reason where id=p_id;
 if i.status='committed' then
 update public.environment_readings r set active=false where r.active
 and exists(select 1 from public.environment_import_rows ir where ir.import_id=p_id and ir.reading_id=r.id)
 and not exists(select 1 from public.environment_import_rows ir join public.environment_imports im on im.id=ir.import_id where ir.reading_id=r.id and im.status='committed');
 perform environment_internal.rebuild(i.assignment_id,i.min_at,i.max_at);
 end if;
 perform environment_internal.audit('CANCEL',p_id,jsonb_build_object('reason',p_reason,'previous_status',i.status));
end $$;
create function environment_internal.original(p_id uuid) returns text language plpgsql security definer set search_path='' as $$
begin
 perform environment_internal.require('environment.export');perform environment_internal.require('environment.view');
 return (select encode(body,'base64') from environment_internal.original_files where import_id=p_id);
end $$;
create function environment_internal.assign(p_device uuid,p_site uuid,p_from timestamptz,p_reason text) returns uuid language plpgsql security definer set search_path='' as $$
declare aid uuid;
begin
 perform environment_internal.require('environment.manage');perform pg_advisory_xact_lock(918220001);
 if not exists(select 1 from public.environment_sites where id=p_site and active) or not exists(select 1 from public.environment_devices where id=p_device) then raise exception '地点または機器が無効です';end if;
 if p_from is null or nullif(trim(p_reason),'') is null then raise exception '設置日時と理由が必要です';end if;
 if exists(select 1 from public.environment_device_assignments where (site_id=p_site or device_id=p_device) and (valid_to is null or valid_to>p_from)) then raise exception '地点・機器の設置履歴が重複します。旧設置を終了してください';end if;
 insert into public.environment_device_assignments(device_id,site_id,valid_from,interval_seconds,reason) values(p_device,p_site,p_from,60,p_reason) returning id into aid;
 perform environment_internal.audit('ASSIGN',aid,jsonb_build_object('site',p_site,'device',p_device,'from',p_from,'reason',p_reason));return aid;
end $$;
create function environment_internal.end_assignment(p_id uuid,p_to timestamptz,p_reason text) returns void language plpgsql security definer set search_path='' as $$
begin
 perform environment_internal.require('environment.manage');perform pg_advisory_xact_lock(918220001);
 if p_to is null or nullif(trim(p_reason),'') is null then raise exception '終了日時・理由が必要です';end if;
 if exists(select 1 from public.environment_readings where assignment_id=p_id and observed_at>=p_to) then raise exception '登録済の観測を含む設置期間は終了できません';end if;
 update public.environment_device_assignments set valid_to=p_to where id=p_id and valid_to is null and valid_from<p_to;
 if not found then raise exception '終了日時が不正です';end if;
 perform environment_internal.audit('END_ASSIGNMENT',p_id,jsonb_build_object('to',p_to,'reason',p_reason));
end $$;
create function environment_internal.link_field(p_site uuid,p_field uuid,p_from timestamptz) returns uuid language plpgsql security definer set search_path='' as $$
declare lid uuid;
begin
 perform environment_internal.require('environment.manage');perform pg_advisory_xact_lock(918220001);
 if not exists(select 1 from public.environment_sites where id=p_site and active and kind='field') then raise exception '茶園地点を選択してください';end if;
 if exists(select 1 from public.environment_site_fields where site_id=p_site and field_id=p_field and (valid_to is null or valid_to>p_from)) then raise exception '連携期間が重複しています';end if;
 insert into public.environment_site_fields(site_id,field_id,valid_from) values(p_site,p_field,p_from) returning id into lid;
 perform environment_internal.audit('LINK_FIELD',lid,jsonb_build_object('site',p_site,'field',p_field,'from',p_from));return lid;
end $$;
create function environment_internal.unlink_field(p_id uuid,p_to timestamptz) returns void language plpgsql security definer set search_path='' as $$
begin
 perform environment_internal.require('environment.manage');perform pg_advisory_xact_lock(918220001);
 update public.environment_site_fields set valid_to=p_to where id=p_id and valid_to is null and p_to>valid_from;
 if not found then raise exception '終了日時が不正です';end if;
 perform environment_internal.audit('UNLINK_FIELD',p_id,jsonb_build_object('to',p_to));
end $$;
-- Settings mutations are audited by a trigger (including direct authenticated API writes).
create function environment_internal.master_audit() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is not null then
  perform environment_internal.require('environment.manage');
  if tg_op='INSERT' then
   insert into public.audit_logs(user_id,action,entity_type,entity_id,after_data) values(auth.uid(),'INSERT',tg_table_name,new.id::text,to_jsonb(new));
  else
   insert into public.audit_logs(user_id,action,entity_type,entity_id,before_data,after_data) values(auth.uid(),'UPDATE',tg_table_name,new.id::text,to_jsonb(old),to_jsonb(new));
  end if;
 end if;
 return new;
end $$;
create trigger environment_sites_audit after insert or update on public.environment_sites for each row execute function environment_internal.master_audit();
create trigger environment_devices_audit after insert or update on public.environment_devices for each row execute function environment_internal.master_audit();
create trigger environment_rules_audit after insert or update on public.environment_rules for each row execute function environment_internal.master_audit();
-- Access through invoker wrappers only. Internal helpers cannot be called directly by API roles.
revoke execute on all functions in schema environment_internal from public,anon,authenticated;

grant execute on function environment_internal.commit_file(uuid,text,text,text,timestamptz) to authenticated;
create function public.environment_commit_file(p_assignment uuid,p_filename text,p_base64 text,p_sha text,p_collected timestamptz) returns jsonb language sql security invoker set search_path='' as $$ select environment_internal.commit_file(p_assignment,p_filename,p_base64,p_sha,p_collected) $$;
revoke execute on function public.environment_commit_file(uuid,text,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.environment_commit_file(uuid,text,text,text,timestamptz) to authenticated;

grant execute on function environment_internal.cancel_file(uuid,text) to authenticated;
create function public.environment_cancel_file(p_id uuid,p_reason text) returns void language sql security invoker set search_path='' as $$ select environment_internal.cancel_file(p_id,p_reason) $$;
revoke execute on function public.environment_cancel_file(uuid,text) from public,anon,authenticated;
grant execute on function public.environment_cancel_file(uuid,text) to authenticated;

grant execute on function environment_internal.original(uuid) to authenticated;
create function public.environment_original(p_id uuid) returns text language sql security invoker set search_path='' as $$ select environment_internal.original(p_id) $$;
revoke execute on function public.environment_original(uuid) from public,anon,authenticated;
grant execute on function public.environment_original(uuid) to authenticated;

grant execute on function environment_internal.assign(uuid,uuid,timestamptz,text) to authenticated;
create function public.environment_assign(p_device uuid,p_site uuid,p_from timestamptz,p_reason text) returns uuid language sql security invoker set search_path='' as $$ select environment_internal.assign(p_device,p_site,p_from,p_reason) $$;
revoke execute on function public.environment_assign(uuid,uuid,timestamptz,text) from public,anon,authenticated;
grant execute on function public.environment_assign(uuid,uuid,timestamptz,text) to authenticated;

grant execute on function environment_internal.end_assignment(uuid,timestamptz,text) to authenticated;
create function public.environment_end_assignment(p_id uuid,p_to timestamptz,p_reason text) returns void language sql security invoker set search_path='' as $$ select environment_internal.end_assignment(p_id,p_to,p_reason) $$;
revoke execute on function public.environment_end_assignment(uuid,timestamptz,text) from public,anon,authenticated;
grant execute on function public.environment_end_assignment(uuid,timestamptz,text) to authenticated;

grant execute on function environment_internal.link_field(uuid,uuid,timestamptz) to authenticated;
create function public.environment_link_field(p_site uuid,p_field uuid,p_from timestamptz) returns uuid language sql security invoker set search_path='' as $$ select environment_internal.link_field(p_site,p_field,p_from) $$;
revoke execute on function public.environment_link_field(uuid,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.environment_link_field(uuid,uuid,timestamptz) to authenticated;

grant execute on function environment_internal.unlink_field(uuid,timestamptz) to authenticated;
create function public.environment_unlink_field(p_id uuid,p_to timestamptz) returns void language sql security invoker set search_path='' as $$ select environment_internal.unlink_field(p_id,p_to) $$;
revoke execute on function public.environment_unlink_field(uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.environment_unlink_field(uuid,timestamptz) to authenticated;
-- Latest reading per site; never labelled a real-time sensor reading.
create function public.environment_latest() returns table(site_id uuid,observed_at timestamptz,temperature_c numeric,relative_humidity_pct numeric,absolute_humidity_g_m3 numeric,dew_point_c numeric,vpd_kpa numeric,imported_at timestamptz,expected_interval integer)
language sql stable security invoker set search_path='' as $$
 select s.id,r.observed_at,r.temperature_c,r.relative_humidity_pct,r.absolute_humidity_g_m3,r.dew_point_c,r.vpd_kpa,
 (select max(i.imported_at) from public.environment_imports i where i.assignment_id=r.assignment_id and i.status='committed' and r.observed_at between i.min_at and i.max_at),60
 from public.environment_sites s cross join lateral (
  select re.* from public.environment_device_assignments a join public.environment_readings re on re.assignment_id=a.id
  where a.site_id=s.id and re.active order by re.observed_at desc limit 1
 ) r;
$$;
create function public.environment_series(p_sites uuid[],p_from timestamptz,p_to timestamptz,p_metric text,p_grain text,p_common boolean default false)
returns table(site_id uuid,bucket timestamptz,count bigint,slots bigint,min numeric,max numeric,avg numeric,expected bigint,common_slots bigint)
language plpgsql stable security invoker set search_path='' as $$
declare step interval; span interval:=p_to-p_from;
begin
 if not public.has_app_permission('environment.view') then raise exception '閲覧権限がありません' using errcode='42501';end if;
 if p_sites is null or cardinality(p_sites) not between 1 and 5 or (select count(distinct x) from unnest(p_sites)x)<>cardinality(p_sites) then raise exception '1〜5地点を選択してください';end if;
 if p_metric not in ('temperature_c','relative_humidity_pct','absolute_humidity_g_m3','dew_point_c','vpd_kpa','dew_gap') then raise exception '指標が不正です';end if;
 if p_from is null or p_to is null or span<=interval '0' or span>interval '366 days' then raise exception '期間は366日以内です';end if;
 if p_grain not in ('minute','hour','day') or (p_grain='minute' and span>interval '2 days') or ((p_common or p_grain='hour') and span>interval '31 days') then raise exception '集計期間が上限を超えています';end if;
 if p_from<>date_trunc(p_grain,p_from,'Asia/Tokyo') or p_to<>date_trunc(p_grain,p_to,'Asia/Tokyo') then raise exception '集計境界が不正です';end if;
 step:=case p_grain when 'minute' then interval '1 minute' when 'hour' then interval '1 hour' else interval '1 day' end;
 return query
 with bins as (
  select s.id sid,b.b from public.environment_sites s cross join generate_series(p_from,p_to-step,step) b(b) where s.id=any(p_sites)
 ), coverage as (
  select b.sid,b.b,coalesce(sum(greatest(0,floor(extract(epoch from (least(b.b+step,coalesce(a.valid_to,b.b+step),date_trunc('minute',now()))-greatest(b.b,a.valid_from)))/60))),0)::bigint as exp
  from bins b left join public.environment_device_assignments a on a.site_id=b.sid and a.valid_from<b.b+step and (a.valid_to is null or a.valid_to>b.b)
  group by b.sid,b.b
 ), raw_minutes as (
  select a.site_id sid,date_trunc('minute',r.observed_at) as minute_slot,
  count(v.val) n,min(v.val) low,max(v.val) high,sum(v.val) total
  from public.environment_device_assignments a join public.environment_readings r on r.assignment_id=a.id
  cross join lateral (select case p_metric when 'temperature_c' then r.temperature_c when 'relative_humidity_pct' then r.relative_humidity_pct when 'absolute_humidity_g_m3' then r.absolute_humidity_g_m3 when 'dew_point_c' then r.dew_point_c when 'vpd_kpa' then r.vpd_kpa else r.temperature_c-r.dew_point_c end val) v
  where (p_common or p_grain='minute') and a.site_id=any(p_sites) and r.active and r.observed_at>=p_from and r.observed_at<p_to and v.val is not null
  group by a.site_id,date_trunc('minute',r.observed_at)
 ), shared as (
  select minute_slot from raw_minutes group by minute_slot having count(*)=cardinality(p_sites)
 ), stats as (
  select rm.sid,date_trunc(p_grain,rm.minute_slot,'Asia/Tokyo') b,case when p_common then count(*) else sum(rm.n)::bigint end n,count(*)::bigint sl,min(rm.low) low,max(rm.high) high,case when p_common then sum(rm.total/rm.n) else sum(rm.total) end total
  from raw_minutes rm where not p_common or rm.minute_slot in (select minute_slot from shared)
  group by rm.sid,date_trunc(p_grain,rm.minute_slot,'Asia/Tokyo')
  union all
  select a.site_id,date_trunc(p_grain,h.bucket,'Asia/Tokyo'),sum(h.count)::bigint,sum(h.slots)::bigint,min(h.min),max(h.max),sum(h.total)
  from public.environment_hourly_stats h join public.environment_device_assignments a on a.id=h.assignment_id
  where not p_common and p_grain<>'minute' and a.site_id=any(p_sites) and h.metric=p_metric and h.bucket>=p_from and h.bucket<p_to
  group by a.site_id,date_trunc(p_grain,h.bucket,'Asia/Tokyo')
 ), common_counts as (
  select date_trunc(p_grain,minute_slot,'Asia/Tokyo') b,count(*) n from shared group by 1
 )
 select c.sid,c.b,coalesce(st.n,0),coalesce(st.sl,0),st.low,st.high,case when st.n>0 then st.total/st.n end,c.exp,
 case when p_common then coalesce(cc.n,0) else null end
 from coverage c left join stats st on st.sid=c.sid and st.b=c.b left join common_counts cc on cc.b=c.b order by c.b,c.sid;
end $$;
-- Continuous threshold detection, computed for a bounded range from actual observations only.
create function public.environment_events(p_site uuid,p_from timestamptz,p_to timestamptz)
returns table(rule_id uuid,metric text,operator text,threshold numeric,start_at timestamptz,end_at timestamptz,minutes numeric,min numeric,max numeric)
language plpgsql stable security invoker set search_path='' as $$
begin
 if not public.has_app_permission('environment.view') then raise exception '閲覧権限がありません' using errcode='42501';end if;
 if p_to<=p_from or p_to-p_from>interval '31 days' then raise exception '閾値分析は31日以内です';end if;
 return query with samples as (
 select q.id,q.metric,q.operator,q.threshold,q.minutes as required,a.id assignment,r.observed_at,
 case q.metric when 'temperature_c' then r.temperature_c when 'relative_humidity_pct' then r.relative_humidity_pct
 when 'absolute_humidity_g_m3' then r.absolute_humidity_g_m3 when 'dew_point_c' then r.dew_point_c when 'vpd_kpa' then r.vpd_kpa else r.temperature_c-r.dew_point_c end val,
 lead(r.observed_at) over(partition by q.id,a.id order by r.observed_at) next_at
 from public.environment_rules q join public.environment_device_assignments a on a.site_id=q.site_id
 join public.environment_readings r on r.assignment_id=a.id where q.site_id=p_site and q.enabled and r.active and r.observed_at>=p_from and r.observed_at<p_to
 ), flagged as (
 select s.*,coalesce(case when s.operator='gte' then val>=s.threshold else val<=s.threshold end,false) yes,
 case when next_at-observed_at<=interval '90 seconds' then least(next_at-observed_at,interval '60 seconds') else interval '0' end dur
 from samples s
 ), groups as (
 select f.*,sum(case when not yes or dur=interval '0' then 1 else 0 end) over(partition by id,assignment order by observed_at rows between unbounded preceding and current row) grp
 from flagged f
 ) select g.id,g.metric,g.operator,g.threshold,min(g.observed_at),max(g.observed_at+g.dur),
 extract(epoch from sum(g.dur))/60,min(g.val),max(g.val)
 from groups g where g.yes and g.dur>interval '0' group by g.id,g.metric,g.operator,g.threshold,g.required,g.assignment,g.grp
 having sum(g.dur)>=g.required*interval '1 minute' order by min(g.observed_at);
end $$;
revoke execute on function public.environment_latest(),public.environment_series(uuid[],timestamptz,timestamptz,text,text,boolean),public.environment_events(uuid,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.environment_latest(),public.environment_series(uuid[],timestamptz,timestamptz,text,text,boolean),public.environment_events(uuid,timestamptz,timestamptz) to authenticated;
