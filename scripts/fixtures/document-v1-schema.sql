-- Synthetic QA schema reconstructed from the observed column/constraint definitions; no production records.
CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY); CREATE TABLE public.profiles(id uuid PRIMARY KEY REFERENCES auth.users(id), role text NOT NULL); CREATE TABLE public.product_master(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$; GRANT USAGE ON SCHEMA auth TO authenticated; GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;
CREATE TABLE public.app_permission_definitions (
 permission_key text NOT NULL,
 feature_key text NOT NULL,
 feature_label text NOT NULL,
 item_label text NOT NULL,
 description text,
 sort_order integer DEFAULT 0 NOT NULL,
 locked boolean DEFAULT false NOT NULL,
 worker_default boolean DEFAULT false NOT NULL,
 created_at timestamp with time zone DEFAULT now() NOT NULL,
 CONSTRAINT app_permission_definitions_pkey PRIMARY KEY (permission_key)
);
CREATE TABLE public.role_permissions (
 app_role text NOT NULL,
 permission_key text NOT NULL,
 allowed boolean DEFAULT false NOT NULL,
 updated_by uuid,
 updated_at timestamp with time zone DEFAULT now() NOT NULL,
 CONSTRAINT role_permissions_app_role_check CHECK ((app_role = ANY (ARRAY['admin'::text, 'worker'::text]))),
 CONSTRAINT role_permissions_permission_key_fkey FOREIGN KEY (permission_key) REFERENCES app_permission_definitions(permission_key) ON DELETE CASCADE,
 CONSTRAINT role_permissions_pkey PRIMARY KEY (app_role, permission_key),
 CONSTRAINT role_permissions_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(id)
);
CREATE TABLE public.document_customers (
 id uuid DEFAULT gen_random_uuid() NOT NULL,
 customer_code text,
 name text NOT NULL,
 postal_code text,
 address1 text,
 address2 text,
 department text,
 contact_name text,
 honorific text DEFAULT '御中'::text NOT NULL,
 email text,
 phone text,
 note text,
 created_by uuid,
 updated_by uuid,
 created_at timestamp with time zone DEFAULT now() NOT NULL,
 updated_at timestamp with time zone DEFAULT now() NOT NULL,
 deleted_at timestamp with time zone,
 CONSTRAINT document_customers_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id),
 CONSTRAINT document_customers_pkey PRIMARY KEY (id),
 CONSTRAINT document_customers_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(id)
);
CREATE TABLE public.sales_documents (
 id uuid DEFAULT gen_random_uuid() NOT NULL,
 document_type text NOT NULL,
 document_no text NOT NULL,
 status text DEFAULT 'DRAFT'::text NOT NULL,
 issue_date date DEFAULT CURRENT_DATE NOT NULL,
 due_date date,
 delivery_date date,
 customer_id uuid,
 customer_name text NOT NULL,
 customer_postal_code text,
 customer_address1 text,
 customer_address2 text,
 customer_department text,
 customer_contact_name text,
 customer_honorific text DEFAULT '御中'::text NOT NULL,
 seller_company_name text NOT NULL,
 seller_registration_no text,
 seller_postal_code text,
 seller_address1 text,
 seller_address2 text,
 seller_phone text,
 bank_name text,
 bank_branch text,
 bank_account_type text,
 bank_account_no text,
 bank_account_name text,
 note text,
 subtotal_yen numeric(16,2) DEFAULT 0 NOT NULL,
 tax_yen numeric(16,2) DEFAULT 0 NOT NULL,
 total_yen numeric(16,2) DEFAULT 0 NOT NULL,
 created_by uuid,
 updated_by uuid,
 created_at timestamp with time zone DEFAULT now() NOT NULL,
 updated_at timestamp with time zone DEFAULT now() NOT NULL,
 deleted_at timestamp with time zone,
 document_language text DEFAULT 'JA'::text NOT NULL,
 CONSTRAINT sales_documents_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id),
 CONSTRAINT sales_documents_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES document_customers(id),
 CONSTRAINT sales_documents_document_language_check CHECK ((document_language = ANY (ARRAY['JA'::text, 'EN'::text]))),
 CONSTRAINT sales_documents_document_type_check CHECK ((document_type = ANY (ARRAY['ESTIMATE'::text, 'INVOICE'::text, 'DELIVERY_NOTE'::text]))),
 CONSTRAINT sales_documents_document_type_document_no_key UNIQUE (document_type, document_no),
 CONSTRAINT sales_documents_pkey PRIMARY KEY (id),
 CONSTRAINT sales_documents_status_check CHECK ((status = ANY (ARRAY['DRAFT'::text, 'ISSUED'::text, 'CANCELLED'::text]))),
 CONSTRAINT sales_documents_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(id)
);
CREATE TABLE public.sales_document_items (
 id uuid DEFAULT gen_random_uuid() NOT NULL,
 document_id uuid NOT NULL,
 line_no integer NOT NULL,
 product_id uuid,
 item_name text NOT NULL,
 unit_price_yen numeric(14,2) DEFAULT 0 NOT NULL,
 quantity numeric(14,3) DEFAULT 1 NOT NULL,
 unit text DEFAULT '個'::text NOT NULL,
 tax_rate numeric(5,4) DEFAULT 0.08 NOT NULL,
 amount_yen numeric(16,2) DEFAULT 0 NOT NULL,
 delivery_date date,
 CONSTRAINT sales_document_items_document_id_fkey FOREIGN KEY (document_id) REFERENCES sales_documents(id) ON DELETE CASCADE,
 CONSTRAINT sales_document_items_document_id_line_no_key UNIQUE (document_id, line_no),
 CONSTRAINT sales_document_items_pkey PRIMARY KEY (id),
 CONSTRAINT sales_document_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES product_master(id)
);
CREATE TABLE public.audit_logs (
 id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
 user_id uuid,
 action text NOT NULL,
 entity_type text NOT NULL,
 entity_id text,
 before_data jsonb,
 after_data jsonb,
 created_at timestamp with time zone DEFAULT now() NOT NULL,
 CONSTRAINT audit_logs_pkey PRIMARY KEY (id),
 CONSTRAINT audit_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id)
);
CREATE OR REPLACE FUNCTION public.delete_sales_document(p_document_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_before jsonb; begin perform public.require_app_permission_('documents.manage'); select jsonb_build_object('document',to_jsonb(d),'items',(select jsonb_agg(to_jsonb(i) order by i.line_no) from public.sales_document_items i where i.document_id=d.id)) into v_before from public.sales_documents d where d.id=p_document_id and d.deleted_at is null for update; if v_before is null then raise exception '帳票が見つかりません'; end if; update public.sales_documents set deleted_at=now(),updated_at=now(),updated_by=auth.uid() where id=p_document_id; insert into public.audit_logs(user_id,action,entity_type,entity_id,before_data) values(auth.uid(),'DELETE','sales_document',p_document_id::text,v_before); end $function$
;
CREATE OR REPLACE FUNCTION public.has_app_permission(p_permission_key text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(
    select 1 from public.profiles p
    join public.role_permissions rp on rp.app_role=p.role
    where p.id=(select auth.uid()) and rp.permission_key=p_permission_key and rp.allowed
  )
$function$
;
CREATE OR REPLACE FUNCTION public.require_app_permission_(p_permission_key text)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'ログインが必要です'; end if;
  if not public.has_app_permission(p_permission_key) then
    raise exception 'この操作は権限設定で許可されていません（%）',p_permission_key;
  end if;
  return v_user;
end $function$
;
CREATE OR REPLACE FUNCTION public.save_sales_document(p_document_id uuid, p_payload jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_id uuid; v_type text:=upper(coalesce(p_payload->>'document_type','INVOICE')); v_no text:=btrim(coalesce(p_payload->>'document_no','')); v_customer_name text:=btrim(coalesce(p_payload->>'customer_name','')); v_before jsonb; v_item jsonb; v_line integer:=0; v_subtotal numeric(16,2):=0; v_tax numeric(16,2):=0; v_amount numeric(16,2); v_rate numeric(5,4); v_status text:=upper(coalesce(p_payload->>'status','DRAFT')); v_language text:=upper(coalesce(nullif(p_payload->>'document_language',''),'JA'));
begin
 perform public.require_app_permission_('documents.manage'); if v_type not in('ESTIMATE','INVOICE','DELIVERY_NOTE') then raise exception '帳票種別が不正です'; end if; if v_status not in('DRAFT','ISSUED') then v_status:='DRAFT'; end if; if v_language not in('JA','EN') then raise exception '帳票言語が不正です'; end if; if v_no='' then raise exception '帳票番号を入力してください'; end if; if v_customer_name='' then raise exception '取引先名を入力してください'; end if; if jsonb_typeof(coalesce(p_payload->'items','[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_payload->'items','[]'::jsonb))=0 then raise exception '明細を1件以上入力してください'; end if;
 for v_item in select * from jsonb_array_elements(coalesce(p_payload->'items','[]'::jsonb)) loop if btrim(coalesce(v_item->>'item_name',''))='' then raise exception '明細の商品名を入力してください'; end if; v_amount:=round(greatest(coalesce(nullif(v_item->>'unit_price_yen','')::numeric,0),0)*greatest(coalesce(nullif(v_item->>'quantity','')::numeric,0),0),2); v_rate:=greatest(coalesce(nullif(v_item->>'tax_rate','')::numeric,0.08),0); v_subtotal:=v_subtotal+v_amount; v_tax:=v_tax+floor(v_amount*v_rate); end loop;
 if p_document_id is null then
  insert into public.sales_documents(document_type,document_language,document_no,status,issue_date,due_date,delivery_date,customer_id,customer_name,customer_postal_code,customer_address1,customer_address2,customer_department,customer_contact_name,customer_honorific,seller_company_name,seller_registration_no,seller_postal_code,seller_address1,seller_address2,seller_phone,bank_name,bank_branch,bank_account_type,bank_account_no,bank_account_name,note,subtotal_yen,tax_yen,total_yen,created_by,updated_by)
  values(v_type,v_language,v_no,v_status,coalesce(nullif(p_payload->>'issue_date','')::date,current_date),nullif(p_payload->>'due_date','')::date,nullif(p_payload->>'delivery_date','')::date,nullif(p_payload->>'customer_id','')::uuid,v_customer_name,nullif(btrim(p_payload->>'customer_postal_code'),''),nullif(btrim(p_payload->>'customer_address1'),''),nullif(btrim(p_payload->>'customer_address2'),''),nullif(btrim(p_payload->>'customer_department'),''),nullif(btrim(p_payload->>'customer_contact_name'),''),coalesce(nullif(btrim(p_payload->>'customer_honorific'),''),'御中'),coalesce(nullif(btrim(p_payload->>'seller_company_name'),''),'合同会社リバーサイド'),nullif(btrim(p_payload->>'seller_registration_no'),''),nullif(btrim(p_payload->>'seller_postal_code'),''),nullif(btrim(p_payload->>'seller_address1'),''),nullif(btrim(p_payload->>'seller_address2'),''),nullif(btrim(p_payload->>'seller_phone'),''),nullif(btrim(p_payload->>'bank_name'),''),nullif(btrim(p_payload->>'bank_branch'),''),nullif(btrim(p_payload->>'bank_account_type'),''),nullif(btrim(p_payload->>'bank_account_no'),''),nullif(btrim(p_payload->>'bank_account_name'),''),nullif(p_payload->>'note',''),v_subtotal,v_tax,v_subtotal+v_tax,auth.uid(),auth.uid()) returning id into v_id;
 else
  select to_jsonb(x) into v_before from public.sales_documents x where x.id=p_document_id and x.deleted_at is null for update; if v_before is null then raise exception '帳票が見つかりません'; end if;
  update public.sales_documents set document_type=v_type,document_language=v_language,document_no=v_no,status=v_status,issue_date=coalesce(nullif(p_payload->>'issue_date','')::date,current_date),due_date=nullif(p_payload->>'due_date','')::date,delivery_date=nullif(p_payload->>'delivery_date','')::date,customer_id=nullif(p_payload->>'customer_id','')::uuid,customer_name=v_customer_name,customer_postal_code=nullif(btrim(p_payload->>'customer_postal_code'),''),customer_address1=nullif(btrim(p_payload->>'customer_address1'),''),customer_address2=nullif(btrim(p_payload->>'customer_address2'),''),customer_department=nullif(btrim(p_payload->>'customer_department'),''),customer_contact_name=nullif(btrim(p_payload->>'customer_contact_name'),''),customer_honorific=coalesce(nullif(btrim(p_payload->>'customer_honorific'),''),'御中'),seller_company_name=coalesce(nullif(btrim(p_payload->>'seller_company_name'),''),'合同会社リバーサイド'),seller_registration_no=nullif(btrim(p_payload->>'seller_registration_no'),''),seller_postal_code=nullif(btrim(p_payload->>'seller_postal_code'),''),seller_address1=nullif(btrim(p_payload->>'seller_address1'),''),seller_address2=nullif(btrim(p_payload->>'seller_address2'),''),seller_phone=nullif(btrim(p_payload->>'seller_phone'),''),bank_name=nullif(btrim(p_payload->>'bank_name'),''),bank_branch=nullif(btrim(p_payload->>'bank_branch'),''),bank_account_type=nullif(btrim(p_payload->>'bank_account_type'),''),bank_account_no=nullif(btrim(p_payload->>'bank_account_no'),''),bank_account_name=nullif(btrim(p_payload->>'bank_account_name'),''),note=nullif(p_payload->>'note',''),subtotal_yen=v_subtotal,tax_yen=v_tax,total_yen=v_subtotal+v_tax,updated_by=auth.uid(),updated_at=now() where id=p_document_id; delete from public.sales_document_items where document_id=p_document_id; v_id:=p_document_id;
 end if;
 for v_item in select * from jsonb_array_elements(coalesce(p_payload->'items','[]'::jsonb)) loop v_line:=v_line+1; v_amount:=round(greatest(coalesce(nullif(v_item->>'unit_price_yen','')::numeric,0),0)*greatest(coalesce(nullif(v_item->>'quantity','')::numeric,0),0),2); insert into public.sales_document_items(document_id,line_no,product_id,item_name,unit_price_yen,quantity,unit,tax_rate,amount_yen,delivery_date) values(v_id,v_line,nullif(v_item->>'product_id','')::uuid,btrim(v_item->>'item_name'),greatest(coalesce(nullif(v_item->>'unit_price_yen','')::numeric,0),0),greatest(coalesce(nullif(v_item->>'quantity','')::numeric,0),0),coalesce(nullif(btrim(v_item->>'unit'),''),'個'),greatest(coalesce(nullif(v_item->>'tax_rate','')::numeric,0.08),0),v_amount,nullif(v_item->>'delivery_date','')::date); end loop;
 insert into public.audit_logs(user_id,action,entity_type,entity_id,before_data,after_data) values(auth.uid(),case when p_document_id is null then 'CREATE' else 'UPDATE' end,'sales_document',v_id::text,v_before,(select jsonb_build_object('document',to_jsonb(d),'items',(select jsonb_agg(to_jsonb(i) order by i.line_no) from public.sales_document_items i where i.document_id=v_id)) from public.sales_documents d where d.id=v_id)); return v_id;
exception when unique_violation then raise exception '同じ帳票種別・番号がすでに存在します'; end $function$
;
INSERT INTO public.app_permission_definitions(permission_key,feature_key,feature_label,item_label) VALUES('documents.view','documents','帳票管理','閲覧'),('documents.manage','documents','帳票管理','管理');
INSERT INTO public.role_permissions(app_role,permission_key,allowed) VALUES('admin','documents.view',true),('admin','documents.manage',true),('worker','documents.view',true),('worker','documents.manage',true);
ALTER TABLE public.sales_documents ENABLE ROW LEVEL SECURITY; ALTER TABLE public.sales_document_items ENABLE ROW LEVEL SECURITY; GRANT SELECT ON public.sales_documents,public.sales_document_items TO authenticated; CREATE POLICY read_doc ON public.sales_documents FOR SELECT TO authenticated USING(public.has_app_permission('documents.view')); CREATE POLICY read_item ON public.sales_document_items FOR SELECT TO authenticated USING(public.has_app_permission('documents.view'));
CREATE TABLE public.external_files(id uuid PRIMARY KEY,archived_at timestamptz,mime_type text); CREATE TABLE public.external_file_links(file_id uuid REFERENCES public.external_files(id),entity_type text,entity_id text);
INSERT INTO public.app_permission_definitions(permission_key,feature_key,feature_label,item_label) VALUES('storage.upload','storage','Storage','Upload'); INSERT INTO public.role_permissions(app_role,permission_key,allowed) VALUES('admin','storage.upload',true);
