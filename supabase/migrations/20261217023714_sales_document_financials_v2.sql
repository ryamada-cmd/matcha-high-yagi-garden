-- Additive document v2 migration. Apply only after DB/PDF backup and release checks.
BEGIN;
ALTER TABLE public.sales_documents
 ADD COLUMN calculation_version smallint NOT NULL DEFAULT 1 CHECK (calculation_version IN (1,2)),
 ADD COLUMN record_revision integer NOT NULL DEFAULT 1 CHECK (record_revision > 0),
 ADD COLUMN source_document_id uuid REFERENCES public.sales_documents(id),
 ADD COLUMN issued_paid_yen bigint CHECK (issued_paid_yen >= 0);
ALTER TABLE public.sales_document_items
 ADD COLUMN item_kind text NOT NULL DEFAULT 'PRODUCT' CHECK (item_kind IN ('PRODUCT','DISCOUNT','RETURN_CREDIT','ADJUSTMENT')),
 ADD COLUMN tax_code text CHECK (tax_code IN ('REDUCED_8','STANDARD_10','EXPORT_EXEMPT','NON_TAXABLE','OUT_OF_SCOPE')),
 ADD CONSTRAINT sales_document_item_v2_sign CHECK (tax_code IS NULL OR (
   quantity > 0 AND quantity <= 1000000 AND abs(unit_price_yen) <= 999999999999
   AND amount_yen = round(unit_price_yen*quantity,0)
   AND abs(amount_yen) <= 999999999999
   AND (item_kind <> 'PRODUCT' OR unit_price_yen >= 0)
   AND (item_kind NOT IN ('DISCOUNT','RETURN_CREDIT') OR unit_price_yen < 0)
   AND (item_kind = 'PRODUCT' OR (product_id IS NULL AND amount_yen <> 0))
   AND tax_rate = CASE tax_code WHEN 'REDUCED_8' THEN 0.08 WHEN 'STANDARD_10' THEN 0.10 ELSE 0 END
 ));
INSERT INTO public.app_permission_definitions(permission_key,feature_key,feature_label,item_label,description,sort_order,locked,worker_default)
 VALUES ('documents.payments.manage','documents','帳票管理','入金管理','入金登録・充当・取消・既存入金確認',990,false,false);
INSERT INTO public.role_permissions(app_role,permission_key,allowed) VALUES
 ('admin','documents.payments.manage',true),('worker','documents.payments.manage',false);

CREATE TABLE public.sales_receipts (
 id uuid PRIMARY KEY, customer_id uuid REFERENCES public.document_customers(id), restricted_invoice_id uuid REFERENCES public.sales_documents(id),
 received_on date NOT NULL, amount_yen bigint NOT NULL CHECK (amount_yen BETWEEN 1 AND 999999999999),
 method text NOT NULL CHECK (length(btrim(method)) BETWEEN 1 AND 100),
 kind text NOT NULL CHECK (kind IN ('NORMAL','PARTIAL','ADVANCE','DEPOSIT','OTHER')),
 reference text NOT NULL DEFAULT '', note text NOT NULL DEFAULT '',
 created_by uuid NOT NULL REFERENCES auth.users(id), created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(), voided_at timestamptz, voided_by uuid REFERENCES auth.users(id), void_reason text,
 CHECK (customer_id IS NOT NULL OR restricted_invoice_id IS NOT NULL),
 CHECK ((voided_at IS NULL AND voided_by IS NULL AND void_reason IS NULL) OR (voided_at IS NOT NULL AND voided_by IS NOT NULL AND length(btrim(void_reason)) > 0))
);
CREATE TABLE public.sales_receipt_allocations (
 id uuid PRIMARY KEY, receipt_id uuid NOT NULL REFERENCES public.sales_receipts(id),
 invoice_id uuid NOT NULL REFERENCES public.sales_documents(id),
 amount_yen bigint NOT NULL CHECK (amount_yen BETWEEN 1 AND 999999999999),
 created_by uuid NOT NULL REFERENCES auth.users(id), created_at timestamptz NOT NULL DEFAULT now(),
 voided_at timestamptz, voided_by uuid REFERENCES auth.users(id), void_reason text,
 CHECK ((voided_at IS NULL AND voided_by IS NULL AND void_reason IS NULL) OR (voided_at IS NOT NULL AND voided_by IS NOT NULL AND length(btrim(void_reason)) > 0))
);
CREATE UNIQUE INDEX sales_receipts_unique_reference_idx ON public.sales_receipts((coalesce(customer_id,restricted_invoice_id)),lower(btrim(reference))) WHERE voided_at IS NULL AND btrim(reference)<>'';
CREATE INDEX sales_receipts_customer_idx ON public.sales_receipts(customer_id);
CREATE INDEX sales_alloc_receipt_idx ON public.sales_receipt_allocations(receipt_id) WHERE voided_at IS NULL;
CREATE INDEX sales_alloc_invoice_idx ON public.sales_receipt_allocations(invoice_id) WHERE voided_at IS NULL;
CREATE TABLE public.sales_invoice_payment_confirmations (
 invoice_id uuid PRIMARY KEY REFERENCES public.sales_documents(id),
 confirmed_by uuid NOT NULL REFERENCES auth.users(id), confirmed_at timestamptz NOT NULL DEFAULT now(),
 reason text NOT NULL CHECK (length(btrim(reason)) > 0)
);
CREATE TABLE public.sales_document_versions (
 document_id uuid NOT NULL REFERENCES public.sales_documents(id), revision integer NOT NULL,
 snapshot jsonb NOT NULL, archive_file_id uuid REFERENCES public.external_files(id), archived_at timestamptz, archived_by uuid REFERENCES auth.users(id), issued_by uuid NOT NULL REFERENCES auth.users(id), issued_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(document_id, revision)
);
ALTER TABLE public.sales_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_receipt_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_invoice_payment_confirmations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_document_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sales_receipts,public.sales_receipt_allocations,public.sales_invoice_payment_confirmations,public.sales_document_versions FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.sales_receipts,public.sales_receipt_allocations,public.sales_invoice_payment_confirmations,public.sales_document_versions TO authenticated;
CREATE POLICY receipts_view ON public.sales_receipts FOR SELECT TO authenticated USING ((SELECT public.has_app_permission('documents.view')));
CREATE POLICY allocations_view ON public.sales_receipt_allocations FOR SELECT TO authenticated USING ((SELECT public.has_app_permission('documents.view')));
CREATE POLICY payment_confirmations_view ON public.sales_invoice_payment_confirmations FOR SELECT TO authenticated USING ((SELECT public.has_app_permission('documents.view')));
CREATE POLICY document_versions_view ON public.sales_document_versions FOR SELECT TO authenticated USING ((SELECT public.has_app_permission('documents.view')));

-- All writes go through the checked public RPCs. Private arithmetic helpers
-- have no grants for API users. No privileged helper accepts a caller identity.
CREATE SCHEMA IF NOT EXISTS yagi_document_private;
REVOKE ALL ON SCHEMA yagi_document_private FROM PUBLIC,anon,authenticated;
CREATE FUNCTION yagi_document_private.decimal_input(p text, p_scale integer, p_max numeric)
 RETURNS numeric LANGUAGE plpgsql IMMUTABLE SET search_path TO '' AS $$
DECLARE v numeric;
BEGIN
 IF p IS NULL OR length(p)>32 OR p !~ '^-?[0-9]+(\.[0-9]+)?$' OR p ~ '[[:space:]]' THEN RAISE EXCEPTION '金額または数量の形式が不正です'; END IF;
 v:=p::numeric;
 IF scale(v)>p_scale OR abs(v)>p_max THEN RAISE EXCEPTION '金額または数量の桁数が上限を超えています'; END IF;
 RETURN v;
END $$;
CREATE FUNCTION yagi_document_private.calculated_lines(p_items jsonb)
 RETURNS TABLE(line_no int, item jsonb, item_kind text, tax_code text, unit_price numeric, quantity numeric, tax_rate numeric, amount numeric)
 LANGUAGE plpgsql IMMUTABLE SET search_path TO '' AS $$
DECLARE r record;
BEGIN
 IF p_items IS NULL OR jsonb_typeof(p_items)<>'array' THEN RAISE EXCEPTION '明細が不正です'; END IF;
 IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION '明細は1〜500件で入力してください'; END IF;
 FOR r IN SELECT value, ordinality FROM jsonb_array_elements(p_items) WITH ORDINALITY LOOP
  item:=r.value; line_no:=r.ordinality;
  item_kind:=item->>'item_kind'; tax_code:=item->>'tax_code';
  IF item_kind IS NULL OR item_kind NOT IN ('PRODUCT','DISCOUNT','RETURN_CREDIT','ADJUSTMENT') THEN RAISE EXCEPTION '明細区分が不正です'; END IF;
  IF tax_code IS NULL OR tax_code NOT IN ('REDUCED_8','STANDARD_10','EXPORT_EXEMPT','NON_TAXABLE','OUT_OF_SCOPE') THEN RAISE EXCEPTION '税区分を選択してください'; END IF;
  IF length(btrim(coalesce(item->>'item_name',''))) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION '品目名が不正です'; END IF;
  unit_price:=yagi_document_private.decimal_input(item->>'unit_price_yen',2,999999999999);
  quantity:=yagi_document_private.decimal_input(item->>'quantity',3,1000000);
  IF quantity<=0 OR (item_kind='PRODUCT' AND unit_price<0) THEN RAISE EXCEPTION '数量・単価の符号が不正です'; END IF;
  IF item_kind IN ('DISCOUNT','RETURN_CREDIT') THEN unit_price:=-abs(unit_price); END IF;
  tax_rate:=CASE tax_code WHEN 'REDUCED_8' THEN 0.08 WHEN 'STANDARD_10' THEN 0.10 ELSE 0 END;
  amount:=round(unit_price*quantity,0);
  IF abs(amount)>999999999999 OR (item_kind<>'PRODUCT' AND amount=0) THEN RAISE EXCEPTION '明細金額が不正です'; END IF;
  IF item_kind<>'PRODUCT' AND nullif(item->>'product_id','') IS NOT NULL THEN RAISE EXCEPTION '商品以外の明細に商品IDを指定できません'; END IF;
  RETURN NEXT;
 END LOOP;
END $$;
CREATE FUNCTION yagi_document_private.paid(p_invoice uuid) RETURNS bigint LANGUAGE sql STABLE SET search_path TO '' AS $$
 SELECT coalesce(sum(a.amount_yen),0)::bigint FROM public.sales_receipt_allocations a JOIN public.sales_receipts r ON r.id=a.receipt_id
 WHERE a.invoice_id=p_invoice AND a.voided_at IS NULL AND r.voided_at IS NULL
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA yagi_document_private FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.save_sales_document_v2(p_document_id uuid, p_payload jsonb)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
 v_id uuid; v_type text:=p_payload->>'document_type'; v_no text:=btrim(coalesce(p_payload->>'document_no',''));
 v_customer_name text:=btrim(coalesce(p_payload->>'customer_name','')); v_before jsonb; v_subtotal numeric; v_tax numeric;
 v_status text:=p_payload->>'status'; v_language text:=p_payload->>'document_language'; v_old public.sales_documents;
 v_actor uuid; v_line record; v_groups jsonb;
BEGIN
 v_actor:=public.require_app_permission_('documents.manage');
 IF v_type IS NULL OR v_type NOT IN ('ESTIMATE','INVOICE','DELIVERY_NOTE') OR v_status IS NULL OR v_status NOT IN ('DRAFT','ISSUED') OR v_language IS NULL OR v_language NOT IN ('JA','EN') THEN RAISE EXCEPTION '帳票種別・状態・言語が不正です'; END IF;
 IF length(v_no) NOT BETWEEN 1 AND 100 OR length(v_customer_name) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION '帳票番号・取引先名を入力してください'; END IF;
 SELECT coalesce(sum(base),0),coalesce(sum(floor(base*rate)),0),
 jsonb_agg(jsonb_build_object('tax_code',code,'tax_rate',rate,'net',base,'tax',floor(base*rate)) ORDER BY code)
 INTO v_subtotal,v_tax,v_groups FROM (
 SELECT tax_code code,tax_rate rate,sum(amount) base FROM yagi_document_private.calculated_lines(p_payload->'items') GROUP BY tax_code,tax_rate
 ) g;
 IF EXISTS (SELECT 1 FROM yagi_document_private.calculated_lines(p_payload->'items') GROUP BY tax_code HAVING sum(amount)<0) THEN RAISE EXCEPTION '税区分別の金額が負になります。返還帳票で処理してください'; END IF;
 IF v_subtotal+v_tax>999999999999 THEN RAISE EXCEPTION '帳票金額が上限を超えています'; END IF;
 IF p_document_id IS NULL THEN
  IF nullif(p_payload->>'source_document_id','') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.sales_documents WHERE id=(p_payload->>'source_document_id')::uuid AND deleted_at IS NULL AND status='ISSUED') THEN RAISE EXCEPTION '変換元帳票が不正です'; END IF;
  insert into public.sales_documents(document_type,document_language,document_no,status,issue_date,due_date,delivery_date,customer_id,customer_name,customer_postal_code,customer_address1,customer_address2,customer_department,customer_contact_name,customer_honorific,seller_company_name,seller_registration_no,seller_postal_code,seller_address1,seller_address2,seller_phone,bank_name,bank_branch,bank_account_type,bank_account_no,bank_account_name,note,subtotal_yen,tax_yen,total_yen,created_by,updated_by,calculation_version,record_revision,source_document_id,issued_paid_yen)
  values(v_type,v_language,v_no,v_status,coalesce(nullif(p_payload->>'issue_date','')::date,current_date),nullif(p_payload->>'due_date','')::date,nullif(p_payload->>'delivery_date','')::date,nullif(p_payload->>'customer_id','')::uuid,v_customer_name,nullif(btrim(p_payload->>'customer_postal_code'),''),nullif(btrim(p_payload->>'customer_address1'),''),nullif(btrim(p_payload->>'customer_address2'),''),nullif(btrim(p_payload->>'customer_department'),''),nullif(btrim(p_payload->>'customer_contact_name'),''),coalesce(nullif(btrim(p_payload->>'customer_honorific'),''),'御中'),coalesce(nullif(btrim(p_payload->>'seller_company_name'),''),'合同会社リバーサイド'),nullif(btrim(p_payload->>'seller_registration_no'),''),nullif(btrim(p_payload->>'seller_postal_code'),''),nullif(btrim(p_payload->>'seller_address1'),''),nullif(btrim(p_payload->>'seller_address2'),''),nullif(btrim(p_payload->>'seller_phone'),''),nullif(btrim(p_payload->>'bank_name'),''),nullif(btrim(p_payload->>'bank_branch'),''),nullif(btrim(p_payload->>'bank_account_type'),''),nullif(btrim(p_payload->>'bank_account_no'),''),nullif(btrim(p_payload->>'bank_account_name'),''),nullif(p_payload->>'note',''),v_subtotal,v_tax,v_subtotal+v_tax,auth.uid(),auth.uid(),2,1,nullif(p_payload->>'source_document_id','')::uuid,case when v_status='ISSUED' then 0 end) returning id into v_id;

 ELSE
  SELECT * INTO v_old FROM public.sales_documents WHERE id=p_document_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '帳票が見つかりません'; END IF;
  IF v_old.status<>'DRAFT' THEN RAISE EXCEPTION '発行済み・取消済み帳票は変更できません'; END IF;
  IF (p_payload->>'record_revision')::integer IS DISTINCT FROM v_old.record_revision THEN RAISE EXCEPTION '別の操作で更新されました。再読込してください'; END IF;
  IF v_old.document_type IS DISTINCT FROM v_type THEN RAISE EXCEPTION '保存済み帳票の種別は変更できません'; END IF;
  IF (EXISTS(SELECT 1 FROM public.sales_receipt_allocations WHERE invoice_id=p_document_id AND voided_at IS NULL) OR EXISTS(SELECT 1 FROM public.sales_receipts WHERE restricted_invoice_id=p_document_id AND voided_at IS NULL)) AND (v_old.customer_id IS DISTINCT FROM nullif(p_payload->>'customer_id','')::uuid OR (v_old.customer_id IS NULL AND v_old.customer_name IS DISTINCT FROM v_customer_name)) THEN RAISE EXCEPTION '入金充当済みの取引先は変更できません'; END IF;
  v_before:=jsonb_build_object('document',to_jsonb(v_old),'items',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.line_no) FROM public.sales_document_items i WHERE i.document_id=p_document_id));
  update public.sales_documents set document_type=v_type,document_language=v_language,document_no=v_no,status=v_status,issue_date=coalesce(nullif(p_payload->>'issue_date','')::date,current_date),due_date=nullif(p_payload->>'due_date','')::date,delivery_date=nullif(p_payload->>'delivery_date','')::date,customer_id=nullif(p_payload->>'customer_id','')::uuid,customer_name=v_customer_name,customer_postal_code=nullif(btrim(p_payload->>'customer_postal_code'),''),customer_address1=nullif(btrim(p_payload->>'customer_address1'),''),customer_address2=nullif(btrim(p_payload->>'customer_address2'),''),customer_department=nullif(btrim(p_payload->>'customer_department'),''),customer_contact_name=nullif(btrim(p_payload->>'customer_contact_name'),''),customer_honorific=coalesce(nullif(btrim(p_payload->>'customer_honorific'),''),'御中'),seller_company_name=coalesce(nullif(btrim(p_payload->>'seller_company_name'),''),'合同会社リバーサイド'),seller_registration_no=nullif(btrim(p_payload->>'seller_registration_no'),''),seller_postal_code=nullif(btrim(p_payload->>'seller_postal_code'),''),seller_address1=nullif(btrim(p_payload->>'seller_address1'),''),seller_address2=nullif(btrim(p_payload->>'seller_address2'),''),seller_phone=nullif(btrim(p_payload->>'seller_phone'),''),bank_name=nullif(btrim(p_payload->>'bank_name'),''),bank_branch=nullif(btrim(p_payload->>'bank_branch'),''),bank_account_type=nullif(btrim(p_payload->>'bank_account_type'),''),bank_account_no=nullif(btrim(p_payload->>'bank_account_no'),''),bank_account_name=nullif(btrim(p_payload->>'bank_account_name'),''),note=nullif(p_payload->>'note',''),subtotal_yen=v_subtotal,tax_yen=v_tax,total_yen=v_subtotal+v_tax,updated_by=auth.uid(),updated_at=now(),calculation_version=2,record_revision=record_revision+1,issued_paid_yen=case when v_status='ISSUED' then yagi_document_private.paid(p_document_id) end where id=p_document_id; delete from public.sales_document_items where document_id=p_document_id; v_id:=p_document_id;

 END IF;
 FOR v_line IN SELECT * FROM yagi_document_private.calculated_lines(p_payload->'items') LOOP
 INSERT INTO public.sales_document_items(document_id,line_no,product_id,item_name,unit_price_yen,quantity,unit,tax_rate,amount_yen,delivery_date,item_kind,tax_code)
 VALUES(v_id,v_line.line_no,nullif(v_line.item->>'product_id','')::uuid,btrim(v_line.item->>'item_name'),v_line.unit_price,v_line.quantity,coalesce(nullif(btrim(v_line.item->>'unit'),''),'個'),v_line.tax_rate,v_line.amount,nullif(v_line.item->>'delivery_date','')::date,v_line.item_kind,v_line.tax_code);
 END LOOP;
 IF v_status='ISSUED' THEN
 INSERT INTO public.sales_document_versions(document_id,revision,snapshot,issued_by)
 SELECT d.id,d.record_revision,jsonb_build_object('document',to_jsonb(d),'items',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.line_no) FROM public.sales_document_items i WHERE i.document_id=d.id),'tax_groups',v_groups),v_actor FROM public.sales_documents d WHERE id=v_id;
 END IF;
 INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,before_data,after_data)
 SELECT v_actor,CASE WHEN p_document_id IS NULL THEN 'CREATE' ELSE 'UPDATE' END,'sales_document',v_id::text,v_before,jsonb_build_object('document',to_jsonb(d),'items',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.line_no) FROM public.sales_document_items i WHERE i.document_id=v_id),'reason',CASE WHEN v_status='ISSUED' THEN '発行' ELSE '下書き保存' END) FROM public.sales_documents d WHERE id=v_id;
 RETURN v_id;
END $$;
-- Prevent old browser bundles from creating or editing documents with v1 math.
CREATE OR REPLACE FUNCTION public.save_sales_document(p_document_id uuid,p_payload jsonb)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN PERFORM public.require_app_permission_('documents.manage'); RAISE EXCEPTION '帳票機能が更新されました。ページを再読み込みしてください'; END $$;
CREATE OR REPLACE FUNCTION public.delete_sales_document(p_document_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE d public.sales_documents; v_actor uuid;
BEGIN
 v_actor:=public.require_app_permission_('documents.manage');
 SELECT * INTO d FROM public.sales_documents WHERE id=p_document_id AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND OR d.status<>'DRAFT' THEN RAISE EXCEPTION '下書き以外は削除できません'; END IF;
 IF EXISTS(SELECT 1 FROM public.sales_receipt_allocations WHERE invoice_id=d.id AND voided_at IS NULL) THEN RAISE EXCEPTION '入金充当を解除してください'; END IF;
 UPDATE public.sales_documents SET deleted_at=now(),updated_by=v_actor,updated_at=now() WHERE id=d.id;
 INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,before_data,after_data) VALUES(v_actor,'DELETE','sales_document',d.id::text,jsonb_build_object('document',to_jsonb(d),'items',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.line_no) FROM public.sales_document_items i WHERE i.document_id=d.id)),jsonb_build_object('reason','下書き削除'));
END $$;
CREATE FUNCTION public.record_sales_receipt_v2(p_id uuid,p_invoice_id uuid,p_customer_id uuid,p_received_on date,p_amount text,p_method text,p_kind text,p_reference text,p_note text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_actor uuid; d public.sales_documents; r public.sales_receipts; v_amount bigint; v_customer uuid:=p_customer_id;
BEGIN
 v_actor:=public.require_app_permission_('documents.payments.manage');
 v_amount:=yagi_document_private.decimal_input(p_amount,0,999999999999);
 IF p_id IS NULL OR v_amount<=0 OR p_received_on IS NULL OR length(btrim(coalesce(p_method,''))) NOT BETWEEN 1 AND 100 OR p_kind IS NULL OR p_kind NOT IN ('NORMAL','PARTIAL','ADVANCE','DEPOSIT','OTHER') OR length(coalesce(p_reference,''))>200 OR length(coalesce(p_note,''))>2000 THEN RAISE EXCEPTION '入金情報が不正です'; END IF;
 -- Serialize identical request IDs, including concurrent retries.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text,0));
 IF p_invoice_id IS NOT NULL THEN
  SELECT * INTO d FROM public.sales_documents WHERE id=p_invoice_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR d.document_type<>'INVOICE' OR d.status NOT IN ('DRAFT','ISSUED') THEN RAISE EXCEPTION '入金対象の請求書ではありません'; END IF;
  IF p_customer_id IS NOT NULL AND p_customer_id IS DISTINCT FROM d.customer_id THEN RAISE EXCEPTION '入金先の取引先が一致しません'; END IF;
  v_customer:=d.customer_id;
 ELSE
  IF p_kind NOT IN ('ADVANCE','DEPOSIT') OR NOT EXISTS(SELECT 1 FROM public.document_customers WHERE id=p_customer_id AND deleted_at IS NULL) THEN RAISE EXCEPTION '未充当の前受金・内金には取引先マスタが必要です'; END IF;
 END IF;
 SELECT * INTO r FROM public.sales_receipts WHERE id=p_id;
 IF FOUND THEN
  IF r.customer_id IS DISTINCT FROM v_customer OR r.restricted_invoice_id IS DISTINCT FROM p_invoice_id OR r.received_on<>p_received_on OR r.amount_yen<>v_amount OR r.method<>btrim(p_method) OR r.kind<>p_kind OR r.reference<>coalesce(p_reference,'') OR r.note<>coalesce(p_note,'') OR r.created_by<>v_actor OR r.voided_at IS NOT NULL THEN RAISE EXCEPTION '同じ入金登録IDが別の内容で使用されています'; END IF;
  RETURN p_id;
 END IF;
 IF p_invoice_id IS NOT NULL AND yagi_document_private.paid(p_invoice_id)+v_amount>999999999999 THEN RAISE EXCEPTION '入金合計が上限を超えています'; END IF;
 INSERT INTO public.sales_receipts(id,customer_id,restricted_invoice_id,received_on,amount_yen,method,kind,reference,note,created_by)
 VALUES(p_id,v_customer,p_invoice_id,p_received_on,v_amount,btrim(p_method),p_kind,coalesce(p_reference,''),coalesce(p_note,''),v_actor) RETURNING * INTO r;
 IF p_invoice_id IS NOT NULL THEN
 INSERT INTO public.sales_receipt_allocations(id,receipt_id,invoice_id,amount_yen,created_by) VALUES(p_id,p_id,p_invoice_id,v_amount,v_actor);
 END IF;
 INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,after_data) VALUES(v_actor,'CREATE','sales_receipt',p_id::text,jsonb_build_object('receipt',to_jsonb(r),'allocation',(SELECT to_jsonb(a) FROM public.sales_receipt_allocations a WHERE a.id=p_id),'reason','入金登録'));
 RETURN p_id;
END $$;

CREATE FUNCTION public.allocate_sales_receipt_v2(p_id uuid,p_receipt_id uuid,p_invoice_id uuid,p_amount text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE r public.sales_receipts; d public.sales_documents; a public.sales_receipt_allocations; v_actor uuid; v_amount bigint;
BEGIN
 v_actor:=public.require_app_permission_('documents.payments.manage');
 v_amount:=yagi_document_private.decimal_input(p_amount,0,999999999999);
 IF p_id IS NULL OR v_amount<=0 THEN RAISE EXCEPTION '充当金額が不正です'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text,1));
 SELECT * INTO r FROM public.sales_receipts WHERE id=p_receipt_id FOR UPDATE;
 IF NOT FOUND OR r.voided_at IS NOT NULL THEN RAISE EXCEPTION '有効な入金がありません'; END IF;
 SELECT * INTO d FROM public.sales_documents WHERE id=p_invoice_id AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND OR d.document_type<>'INVOICE' OR d.status NOT IN ('DRAFT','ISSUED') THEN RAISE EXCEPTION '充当対象の請求書ではありません'; END IF;
 IF r.restricted_invoice_id IS NOT NULL THEN
  IF r.restricted_invoice_id<>p_invoice_id THEN RAISE EXCEPTION '個別請求書の入金は他の請求書に充当できません'; END IF;
 ELSIF r.customer_id IS NULL OR d.customer_id IS DISTINCT FROM r.customer_id THEN RAISE EXCEPTION '充当先の取引先が一致しません'; END IF;
 SELECT * INTO a FROM public.sales_receipt_allocations WHERE id=p_id;
 IF FOUND THEN
  IF a.receipt_id<>r.id OR a.invoice_id<>d.id OR a.amount_yen<>v_amount OR a.created_by<>v_actor OR a.voided_at IS NOT NULL THEN RAISE EXCEPTION '同じ充当IDが別の内容で使用されています'; END IF;
  RETURN p_id;
 END IF;
 IF coalesce((SELECT sum(amount_yen) FROM public.sales_receipt_allocations WHERE receipt_id=r.id AND voided_at IS NULL),0)+v_amount>r.amount_yen THEN RAISE EXCEPTION '入金の未充当残高を超えています'; END IF;
 IF yagi_document_private.paid(d.id)+v_amount>999999999999 THEN RAISE EXCEPTION '入金合計が上限を超えています'; END IF;
 INSERT INTO public.sales_receipt_allocations(id,receipt_id,invoice_id,amount_yen,created_by) VALUES(p_id,r.id,d.id,v_amount,v_actor) RETURNING * INTO a;
 INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,after_data) VALUES(v_actor,'CREATE','sales_receipt_allocation',p_id::text,jsonb_build_object('allocation',to_jsonb(a),'reason','入金充当'));
 RETURN p_id;
END $$;

CREATE FUNCTION public.void_sales_receipt_allocation_v2(p_id uuid,p_reason text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE a public.sales_receipt_allocations; v_before jsonb; v_actor uuid;
BEGIN
 v_actor:=public.require_app_permission_('documents.payments.manage');
 IF length(btrim(coalesce(p_reason,''))) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION '取消理由を入力してください'; END IF;
 SELECT * INTO a FROM public.sales_receipt_allocations WHERE id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION '充当が見つかりません'; END IF;
 PERFORM 1 FROM public.sales_receipts WHERE id=a.receipt_id FOR UPDATE;
 PERFORM 1 FROM public.sales_documents WHERE id=a.invoice_id FOR UPDATE;
 SELECT * INTO a FROM public.sales_receipt_allocations WHERE id=p_id FOR UPDATE;
 IF a.voided_at IS NOT NULL THEN RAISE EXCEPTION '既に取消済みです'; END IF;
 v_before:=to_jsonb(a);
 UPDATE public.sales_receipt_allocations SET voided_at=now(),voided_by=v_actor,void_reason=btrim(p_reason) WHERE id=p_id RETURNING * INTO a;
 INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,before_data,after_data) VALUES(v_actor,'UPDATE','sales_receipt_allocation',p_id::text,v_before,to_jsonb(a));
END $$;

CREATE FUNCTION public.void_sales_receipt_v2(p_id uuid,p_reason text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE r public.sales_receipts; v_actor uuid; v_before jsonb;
BEGIN
 v_actor:=public.require_app_permission_('documents.payments.manage');
 IF length(btrim(coalesce(p_reason,''))) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION '取消理由を入力してください'; END IF;
 SELECT * INTO r FROM public.sales_receipts WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR r.voided_at IS NOT NULL THEN RAISE EXCEPTION '有効な入金が見つかりません'; END IF;
 IF EXISTS(SELECT 1 FROM public.sales_receipt_allocations WHERE receipt_id=p_id AND voided_at IS NULL) THEN RAISE EXCEPTION '先に充当を解除してください'; END IF;
 v_before:=to_jsonb(r);
 UPDATE public.sales_receipts SET voided_at=now(),voided_by=v_actor,void_reason=btrim(p_reason),updated_at=now() WHERE id=p_id RETURNING * INTO r;
 INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,before_data,after_data) VALUES(v_actor,'UPDATE','sales_receipt',p_id::text,v_before,to_jsonb(r));
END $$;

CREATE FUNCTION public.confirm_sales_invoice_payments_v2(p_invoice_id uuid,p_reason text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE d public.sales_documents; v_actor uuid; v_after jsonb;
BEGIN
 v_actor:=public.require_app_permission_('documents.payments.manage');
 IF length(btrim(coalesce(p_reason,''))) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION '確認根拠を入力してください'; END IF;
 SELECT * INTO d FROM public.sales_documents WHERE id=p_invoice_id AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND OR d.document_type<>'INVOICE' OR d.status<>'ISSUED' OR d.calculation_version<>1 THEN RAISE EXCEPTION '確認対象の旧請求書ではありません'; END IF;
 INSERT INTO public.sales_invoice_payment_confirmations(invoice_id,confirmed_by,reason) VALUES(d.id,v_actor,btrim(p_reason))
 ON CONFLICT(invoice_id) DO NOTHING;
 IF NOT FOUND THEN RAISE EXCEPTION '既に確認済みです'; END IF;
 SELECT to_jsonb(c) INTO v_after FROM public.sales_invoice_payment_confirmations c WHERE c.invoice_id=d.id;
 INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,after_data) VALUES(v_actor,'CREATE','sales_invoice_payment_confirmation',d.id::text,v_after);
END $$;
CREATE FUNCTION public.cancel_sales_document_v2(p_id uuid,p_reason text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE d public.sales_documents; v_before jsonb; v_actor uuid;
BEGIN
 v_actor:=public.require_app_permission_('documents.manage');
 IF length(btrim(coalesce(p_reason,''))) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION '取消理由を入力してください'; END IF;
 SELECT * INTO d FROM public.sales_documents WHERE id=p_id AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND OR d.status<>'ISSUED' THEN RAISE EXCEPTION '発行済み帳票のみ取消できます'; END IF;
 IF d.document_type='INVOICE' AND d.calculation_version=1 AND NOT EXISTS(SELECT 1 FROM public.sales_invoice_payment_confirmations WHERE invoice_id=d.id) THEN RAISE EXCEPTION '先に旧請求書の入金確認が必要です'; END IF;
 IF EXISTS(SELECT 1 FROM public.sales_receipt_allocations WHERE invoice_id=p_id AND voided_at IS NULL) OR EXISTS(SELECT 1 FROM public.sales_receipts WHERE restricted_invoice_id=p_id AND voided_at IS NULL) THEN RAISE EXCEPTION '入金・充当の扱いを確認してから取消してください'; END IF;
 v_before:=to_jsonb(d);
 UPDATE public.sales_documents SET status='CANCELLED',record_revision=record_revision+1,updated_at=now(),updated_by=v_actor WHERE id=p_id RETURNING * INTO d;
 INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,before_data,after_data) VALUES(v_actor,'UPDATE','sales_document',p_id::text,v_before,jsonb_build_object('document',to_jsonb(d),'reason',btrim(p_reason)));
END $$;

-- Bind the first successfully archived PDF to the immutable issuance snapshot.
CREATE FUNCTION public.bind_sales_document_pdf_v2(p_document_id uuid,p_revision integer,p_file_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v public.sales_document_versions; v_actor uuid;
BEGIN
 v_actor:=public.require_app_permission_('documents.manage');
 PERFORM public.require_app_permission_('storage.upload');
 SELECT * INTO v FROM public.sales_document_versions WHERE document_id=p_document_id AND revision=p_revision FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION '発行時スナップショットが見つかりません'; END IF;
 IF v.archive_file_id IS NOT NULL THEN
  IF v.archive_file_id=p_file_id THEN RETURN; END IF;
  RAISE EXCEPTION '原本PDFは既に保存されています';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM public.external_files f JOIN public.external_file_links l ON l.file_id=f.id
  WHERE f.id=p_file_id AND f.archived_at IS NULL AND f.mime_type='application/pdf' AND l.entity_type='sales_document'
  AND l.entity_id=p_document_id::text) THEN RAISE EXCEPTION '帳票に対応するPDFファイルではありません'; END IF;
 UPDATE public.sales_document_versions SET archive_file_id=p_file_id,archived_at=now(),archived_by=v_actor WHERE document_id=p_document_id AND revision=p_revision;
 INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,after_data) VALUES(v_actor,'UPDATE','sales_document_pdf',p_document_id::text,jsonb_build_object('revision',p_revision,'file_id',p_file_id,'reason','原本PDF紐付け'));
END $$;
REVOKE ALL ON FUNCTION public.bind_sales_document_pdf_v2(uuid,integer,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.bind_sales_document_pdf_v2(uuid,integer,uuid) TO authenticated;

-- API reads respect the base tables' RLS.
CREATE VIEW public.sales_invoice_payment_summary WITH (security_invoker=true) AS
 SELECT d.id invoice_id, d.total_yen gross, coalesce(a.paid,0) paid,
 CASE WHEN d.status='CANCELLED' OR (d.calculation_version=1 AND c.invoice_id IS NULL) THEN NULL ELSE greatest(d.total_yen-coalesce(a.paid,0),0) END outstanding,
 CASE WHEN d.status='CANCELLED' OR (d.calculation_version=1 AND c.invoice_id IS NULL) THEN NULL ELSE greatest(coalesce(a.paid,0)-d.total_yen,0) END overpaid,
 CASE WHEN d.status='CANCELLED' THEN 'NOT_APPLICABLE'
 WHEN d.calculation_version=1 AND c.invoice_id IS NULL THEN 'LEGACY_UNVERIFIED'
 WHEN coalesce(a.paid,0)>d.total_yen THEN 'OVERPAID'
 WHEN d.total_yen=0 THEN 'NO_CHARGE'
 WHEN coalesce(a.paid,0)=0 THEN 'UNPAID'
 WHEN a.paid=d.total_yen THEN 'PAID' ELSE 'PARTIAL' END payment_status
 FROM public.sales_documents d LEFT JOIN (SELECT a.invoice_id,sum(a.amount_yen) paid FROM public.sales_receipt_allocations a JOIN public.sales_receipts r ON r.id=a.receipt_id WHERE a.voided_at IS NULL AND r.voided_at IS NULL GROUP BY a.invoice_id) a ON a.invoice_id=d.id
 LEFT JOIN public.sales_invoice_payment_confirmations c ON c.invoice_id=d.id WHERE d.document_type='INVOICE' AND d.deleted_at IS NULL;
REVOKE ALL ON public.sales_invoice_payment_summary FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.sales_invoice_payment_summary TO authenticated;
REVOKE ALL ON FUNCTION public.save_sales_document_v2(uuid,jsonb),public.record_sales_receipt_v2(uuid,uuid,uuid,date,text,text,text,text,text),
 public.allocate_sales_receipt_v2(uuid,uuid,uuid,text),public.void_sales_receipt_allocation_v2(uuid,text),public.void_sales_receipt_v2(uuid,text),
 public.confirm_sales_invoice_payments_v2(uuid,text),public.cancel_sales_document_v2(uuid,text),public.save_sales_document(uuid,jsonb),public.delete_sales_document(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.save_sales_document_v2(uuid,jsonb),public.record_sales_receipt_v2(uuid,uuid,uuid,date,text,text,text,text,text),
 public.allocate_sales_receipt_v2(uuid,uuid,uuid,text),public.void_sales_receipt_allocation_v2(uuid,text),public.void_sales_receipt_v2(uuid,text),
 public.confirm_sales_invoice_payments_v2(uuid,text),public.cancel_sales_document_v2(uuid,text),public.save_sales_document(uuid,jsonb),public.delete_sales_document(uuid) TO authenticated;
COMMIT;
