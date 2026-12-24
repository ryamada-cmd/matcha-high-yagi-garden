-- CSV import performance repair: bulk validation + bounded index probes.
-- No table, business row, permission or global/role timeout changes.
create function environment_internal.parse_import_row(p_raw text,p_line integer,p_header text[],
 p_it integer,p_temp integer,p_rh integer,p_ah integer,p_dew integer,p_vpd integer,
 p_from timestamptz,p_to timestamptz)
returns table(observed_at timestamptz,raw_ts text,temperature_c numeric,relative_humidity_pct numeric,absolute_humidity_g_m3 numeric,dew_point_c numeric,vpd_kpa numeric)
language plpgsql stable security invoker set search_path='' as $$
declare c text[];
begin
 c:=environment_internal.cells(p_raw);
 if cardinality(c)<>cardinality(p_header) then raise exception '列数が一致しません';end if;
 observed_at:=environment_internal.ts(c[p_it]);raw_ts:=c[p_it];
 if observed_at<p_from or (p_to is not null and observed_at>=p_to) then raise exception '設置期間外の計測です。ファイルを分けてください';end if;
 if observed_at>now()+interval '5 minutes' then raise exception '未来の計測時刻です。端末時刻を確認してください';end if;
 temperature_c:=environment_internal.num(c[p_temp],true,-100,100);
 relative_humidity_pct:=environment_internal.num(c[p_rh],true,0,100);
 absolute_humidity_g_m3:=environment_internal.num(c[p_ah],false,0,null);
 dew_point_c:=environment_internal.num(c[p_dew],false,-150,100);
 vpd_kpa:=environment_internal.num(c[p_vpd],false,0,null);
 return next;
exception when others then raise exception 'CSV 行 %: %',p_line,sqlerrm;
end $$;
revoke all on function environment_internal.parse_import_row(text,integer,text[],integer,integer,integer,integer,integer,integer,timestamptz,timestamptz) from public,anon,authenticated;
create or replace function environment_internal.commit_file(p_assignment uuid,p_filename text,p_base64 text,p_sha text,p_collected timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 uid uuid:=environment_internal.require('environment.import'); a public.environment_device_assignments%rowtype;
 iid uuid; body bytea; sha text; lines text[]; h text[]; n integer:=0;
 lo timestamptz; hi timestamptz; novel integer; dup integer; conflicts integer;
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
 -- Validate the complete file and insert its provenance rows in one statement,
 -- retaining the physical CSV line number for validation errors.
 select count(*) into n from unnest(lines) with ordinality as l(raw,line_no)
 where line_no>1 and btrim(raw,E' \t\r')<>'';
 if n=0 then raise exception '計測データがありません';end if;
 if n>60000 then raise exception '1ファイル60,000行まで';end if;
 begin
  with source_rows as materialized (
   select raw,line_no from unnest(lines) with ordinality as l(raw,line_no) where line_no>1 and btrim(raw,E' \t\r')<>''
  )
  insert into public.environment_import_rows(import_id,row_no,observed_at,raw_ts,temperature_c,relative_humidity_pct,absolute_humidity_g_m3,dew_point_c,vpd_kpa)
  select iid,l.line_no::integer,p.observed_at,p.raw_ts,p.temperature_c,p.relative_humidity_pct,p.absolute_humidity_g_m3,p.dew_point_c,p.vpd_kpa
  from source_rows l
  cross join lateral environment_internal.parse_import_row(l.raw,l.line_no::integer,h,it,temp,rh,ah,dew,vpd,a.valid_from,a.valid_to) p;
 exception when unique_violation then raise exception 'CSV内に同一観測時刻の重複があります'; end;
 select min(observed_at),max(observed_at) into lo,hi from public.environment_import_rows where import_id=iid;

 -- Resolve prior observations through the unique (device_id, observed_at) index.
 -- A scalar point lookup avoids an underestimated join over freshly inserted rows.
 update public.environment_import_rows ir
 set reading_id=(select r.id from public.environment_readings r where r.device_id=a.device_id and r.observed_at=ir.observed_at)
 where ir.import_id=iid;
 update public.environment_import_rows ir set status='conflict'
 where ir.import_id=iid and ir.reading_id is not null and
 (select r.assignment_id<>a.id or
 (r.temperature_c,r.relative_humidity_pct,r.absolute_humidity_g_m3,r.dew_point_c,r.vpd_kpa)
 is distinct from (ir.temperature_c,ir.relative_humidity_pct,ir.absolute_humidity_g_m3,ir.dew_point_c,ir.vpd_kpa)
 from public.environment_readings r where r.id=ir.reading_id);
 get diagnostics conflicts=row_count;
 if conflicts>0 then
  -- Preserve the existing conflict contract: only conflicting rows have a reading link.
  update public.environment_import_rows set reading_id=null where import_id=iid and status='pending' and reading_id is not null;
  update public.environment_imports set status='conflict',row_count=n,conflict_count=conflicts,min_at=lo,max_at=hi where id=iid;
  perform environment_internal.audit('CONFLICT',iid,jsonb_build_object('rows',n,'conflicts',conflicts));
  return jsonb_build_object('id',iid,'status','conflict','new_count',0,'conflict_count',conflicts);
 end if;
 update public.environment_import_rows ir
 set status=case when (select r.active from public.environment_readings r where r.id=ir.reading_id) then 'duplicate' else 'new' end
 where ir.import_id=iid and ir.reading_id is not null;
 select count(*) into dup from public.environment_import_rows where import_id=iid and status='duplicate';

 insert into public.environment_readings(device_id,assignment_id,observed_at,raw_ts,temperature_c,relative_humidity_pct,absolute_humidity_g_m3,dew_point_c,vpd_kpa)
 select a.device_id,a.id,observed_at,raw_ts,temperature_c,relative_humidity_pct,absolute_humidity_g_m3,dew_point_c,vpd_kpa
 from public.environment_import_rows where import_id=iid and status='pending';
 -- Avoid the exact timeout-producing UPDATE ... FROM timestamp join.
 update public.environment_import_rows ir
 set status='new',reading_id=(select r.id from public.environment_readings r where r.device_id=a.device_id and r.observed_at=ir.observed_at)
 where ir.import_id=iid and ir.status='pending';
 if exists(select 1 from public.environment_import_rows where import_id=iid and (reading_id is null or status not in ('new','duplicate'))) then
  raise exception '観測データの紐付けに失敗しました';
 end if;
 update public.environment_readings r set active=true where not active and exists(select 1 from public.environment_import_rows ir where ir.import_id=iid and ir.reading_id=r.id);
 novel:=n-dup;
 update public.environment_imports set status='committed',row_count=n,new_count=novel,duplicate_count=dup,min_at=lo,max_at=hi where id=iid;
 perform environment_internal.rebuild(a.id,lo,hi);
 perform environment_internal.audit('IMPORT',iid,jsonb_build_object('rows',n,'new',novel,'duplicate',dup,'assignment',a.id));
 return jsonb_build_object('id',iid,'status','committed','new_count',novel,'duplicate_count',dup);
end $$;

-- PostgREST uses the outer RPC's function-level config before executing the SQL statement.
-- Default authenticated/anon/other RPC timeouts stay unchanged.
alter function public.environment_commit_file(uuid,text,text,text,timestamptz) set statement_timeout='45s';
notify pgrst, 'reload schema';
