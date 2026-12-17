import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { calculateDocumentFinancials } from '../src/lib/documentFinancials.ts'
const migration = new URL('../supabase/migrations/20261217023714_sales_document_financials_v2.sql', import.meta.url)
const fixture = new URL('./fixtures/document-v1-schema.sql', import.meta.url)
const admin='10000000-0000-4000-8000-000000000001', worker='10000000-0000-4000-8000-000000000002', customer='20000000-0000-4000-8000-000000000001', legacy='30000000-0000-4000-8000-000000000001'
const mk=(kind,price,qty='1',code='REDUCED_8')=>({item_kind:kind,item_name:kind,unit_price_yen:price,quantity:qty,tax_code:code})
test('isolated PostgreSQL v1 -> v2 migration, exact totals, payment lifecycle and RLS',async()=>{
 const db=new PGlite()
 const q=(sql,args=[])=>db.query(sql,args)
 const scalar=async(sql,args=[])=>Object.values((await q(sql,args)).rows[0])[0]
 const user=async(id)=>{await db.exec('RESET ROLE');await q("SELECT set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec('SET ROLE authenticated')}
 try {
 await db.exec(readFileSync(fixture,'utf8'))
 await q('INSERT INTO auth.users VALUES ($1),($2)',[admin,worker])
 await q("INSERT INTO public.profiles VALUES ($1,'admin'),($2,'worker')",[admin,worker])
 await q("INSERT INTO public.document_customers(id,name) VALUES($1,'QA customer')",[customer])
 await q("INSERT INTO public.sales_documents(id,document_type,document_no,status,customer_name,seller_company_name,subtotal_yen,tax_yen,total_yen) VALUES($1,'INVOICE','OLD','ISSUED','QA','QA',14,0,14)",[legacy])
 await q("INSERT INTO public.sales_document_items(document_id,line_no,item_name,unit_price_yen,quantity,tax_rate,amount_yen) VALUES($1,1,'A',7,1,.08,7),($1,2,'B',7,1,.08,7)",[legacy])
 const before=(await q('SELECT to_jsonb(d) AS document FROM public.sales_documents d WHERE id=$1',[legacy])).rows[0].document
 await db.exec(readFileSync(migration,'utf8'))
 const after=(await q('SELECT to_jsonb(d) AS document FROM public.sales_documents d WHERE id=$1',[legacy])).rows[0].document
 for(const k of Object.keys(before))assert.deepEqual(after[k],before[k],k)
 await user(admin)
 const base={document_type:'INVOICE',document_language:'JA',document_no:'QA-1',status:'DRAFT',customer_name:'QA',customer_id:customer,issue_date:'2026-12-17',items:[mk('PRODUCT','100000'),mk('PRODUCT','10000','1','STANDARD_10'),mk('DISCOUNT','5000')]}
 const save=(id,p)=>scalar('SELECT public.save_sales_document_v2($1,$2::jsonb)',[id,JSON.stringify(p)])
 const doc=await save(null,base)
 const oracle=calculateDocumentFinancials(base.items.map(i=>({kind:i.item_kind,unitPrice:i.unit_price_yen,quantity:i.quantity,taxCode:i.tax_code})))
 assert.deepEqual((await q('SELECT subtotal_yen::int net,tax_yen::int tax,total_yen::int gross FROM sales_documents WHERE id=$1',[doc])).rows[0],{net:oracle.net,tax:oracle.tax,gross:oracle.gross})
 assert.equal(await scalar('SELECT payment_status FROM sales_invoice_payment_summary WHERE invoice_id=$1',[legacy]),'LEGACY_UNVERIFIED')
 assert.equal(await scalar('SELECT outstanding FROM sales_invoice_payment_summary WHERE invoice_id=$1',[legacy]),null)
 await assert.rejects(save(null,{...base,document_no:'bad',items:[mk('DISCOUNT','100','-1')]}))
 await assert.rejects(save(null,{...base,document_no:'bad',items:[mk('PRODUCT','10'),mk('DISCOUNT','20')]}))
 await assert.rejects(save(null,{...base,document_no:'bad',items:[mk('PRODUCT','10'),mk('DISCOUNT','0')]}))
 await assert.rejects(save(doc,{...base,record_revision:99}))
 const receipt='40000000-0000-4000-8000-000000000001'
 const record=(id,invoice,cust,amount,kind='NORMAL')=>scalar('SELECT public.record_sales_receipt_v2($1,$2,$3,$4,$5,$6,$7,$8,$9)',[id,invoice,cust,'2026-12-17',amount,'BANK',kind,'','QA'])
 assert.equal(await record(receipt,doc,customer,'30000'),receipt)
 assert.equal(await record(receipt,doc,customer,'30000'),receipt)
 await assert.rejects(record(receipt,doc,customer,'30001'))
 assert.equal(Number(await scalar('SELECT outstanding FROM sales_invoice_payment_summary WHERE invoice_id=$1',[doc])),83600)
 await save(doc,{...base,status:'ISSUED',record_revision:1})
 assert.equal(Number(await scalar('SELECT issued_paid_yen FROM sales_documents WHERE id=$1',[doc])),30000)
 assert.equal(await scalar('SELECT count(*)::int FROM sales_document_versions WHERE document_id=$1',[doc]),1)
 await assert.rejects(q('SELECT public.save_sales_document($1,$2::jsonb)',[doc,JSON.stringify(base)]))
 await db.exec('RESET ROLE')
 const file='60000000-0000-4000-8000-000000000001', otherFile='60000000-0000-4000-8000-000000000002'
 await q("INSERT INTO public.external_files(id,mime_type) VALUES($1,'application/pdf'),($2,'application/pdf')",[file,otherFile])
 await q("INSERT INTO public.external_file_links VALUES($1,'sales_document',$2),($3,'sales_document',$2)",[file,doc,otherFile])
 await user(admin)
 await q('SELECT public.bind_sales_document_pdf_v2($1,2,$2)',[doc,file])
 await q('SELECT public.bind_sales_document_pdf_v2($1,2,$2)',[doc,file])
 await assert.rejects(q('SELECT public.bind_sales_document_pdf_v2($1,2,$2)',[doc,otherFile]))
 assert.equal(await scalar('SELECT archive_file_id FROM sales_document_versions WHERE document_id=$1',[doc]),file)

 await assert.rejects(save(doc,{...base,record_revision:2}))
 await assert.rejects(q('SELECT public.delete_sales_document($1)',[doc]))
 await assert.rejects(q("SELECT public.cancel_sales_document_v2($1,'QA')",[doc]))
 const adv='40000000-0000-4000-8000-000000000002', a1='50000000-0000-4000-8000-000000000001', a2='50000000-0000-4000-8000-000000000002'
 await record(adv,null,customer,'90000','ADVANCE')
 const allocate=(id,rec,inv,amt)=>scalar('SELECT public.allocate_sales_receipt_v2($1,$2,$3,$4)',[id,rec,inv,amt])
 await allocate(a1,adv,doc,'88000')
 assert.equal(await scalar('SELECT payment_status FROM sales_invoice_payment_summary WHERE invoice_id=$1',[doc]),'OVERPAID')
 assert.equal(Number(await scalar('SELECT overpaid FROM sales_invoice_payment_summary WHERE invoice_id=$1',[doc])),4400)
 const doc2=await save(null,{...base,document_no:'QA-2'})
 await assert.rejects(allocate(a2,adv,doc2,'2001'))
 await allocate(a2,adv,doc2,'2000')
 await assert.rejects(q("SELECT public.void_sales_receipt_v2($1,'QA')",[adv]))
 await q("SELECT public.void_sales_receipt_allocation_v2($1,'QA correction')",[a1])
 assert.equal(Number(await scalar('SELECT outstanding FROM sales_invoice_payment_summary WHERE invoice_id=$1',[doc])),83600)
 assert.equal(Number(await scalar('SELECT issued_paid_yen FROM sales_documents WHERE id=$1',[doc])),30000)
 await q("SELECT public.confirm_sales_invoice_payments_v2($1,'QA bank check')",[legacy])
 assert.equal(await scalar('SELECT payment_status FROM sales_invoice_payment_summary WHERE invoice_id=$1',[legacy]),'UNPAID')
 await user(worker)
 await assert.rejects(record('40000000-0000-4000-8000-000000000003',doc,customer,'100'))
 await assert.rejects(q("INSERT INTO sales_receipts(id) VALUES(gen_random_uuid())"))
 await db.exec('RESET ROLE; SET ROLE anon')
 await assert.rejects(q('SELECT * FROM sales_receipts'))
 await assert.rejects(q('SELECT public.save_sales_document_v2(null,\'{}\'::jsonb)'))
 } finally {await db.close()}
})
