import { supabase } from './supabase'
import type { LineKind, TaxCode } from './documentFinancials'

export type DocumentType = 'ESTIMATE' | 'INVOICE' | 'DELIVERY_NOTE'
export type DocumentStatus = 'DRAFT' | 'ISSUED' | 'CANCELLED'
export type DocumentLanguage = 'JA' | 'EN'

export type DocumentCustomer = {
  id:string; customerCode:string; name:string; postalCode:string; address1:string; address2:string;
  department:string; contactName:string; honorific:string; email:string; phone:string; note:string;
}

export type CompanyDocumentSettings = {
  companyName:string; companyNameEn:string; registrationNo:string; postalCode:string; address1:string; address2:string; address1En:string; address2En:string; phone:string;
  bankName:string; bankBranch:string; bankAccountType:string; bankAccountNo:string; bankAccountName:string;
  bankNameEn:string; bankBranchEn:string; bankAccountTypeEn:string; bankAccountNameEn:string; note:string; noteEn:string;
}

export type SalesDocumentItem = {
  id?:string; itemKind?:LineKind; taxCode?:TaxCode; amountYen?:number; productId:string; itemName:string; unitPriceYen:number; quantity:number; unit:string; taxRate:number; deliveryDate:string;
}

export type SalesDocument = {
  id:string; calculationVersion?:number; recordRevision?:number; sourceDocumentId?:string; issuedPaidYen?:number; documentType:DocumentType; documentLanguage:DocumentLanguage; documentNo:string; status:DocumentStatus; issueDate:string; dueDate:string; deliveryDate:string;
  customerId:string; customerName:string; customerPostalCode:string; customerAddress1:string; customerAddress2:string; customerDepartment:string;
  customerContactName:string; customerHonorific:string; sellerCompanyName:string; sellerRegistrationNo:string; sellerPostalCode:string;
  sellerAddress1:string; sellerAddress2:string; sellerPhone:string; bankName:string; bankBranch:string; bankAccountType:string; bankAccountNo:string;
  bankAccountName:string; note:string; subtotalYen:number; taxYen:number; totalYen:number; createdAt:string; updatedAt:string; items:SalesDocumentItem[];
}

const s=(v:unknown)=>v==null?'':String(v)
const n=(v:unknown)=>Number.isFinite(Number(v))?Number(v):0

export async function loadDocumentCustomers():Promise<DocumentCustomer[]> {
  const {data,error}=await supabase.from('document_customers').select('*').is('deleted_at',null).order('name')
  if(error) throw error
  return (data||[]).map((r:any)=>({id:r.id,customerCode:s(r.customer_code),name:s(r.name),postalCode:s(r.postal_code),address1:s(r.address1),address2:s(r.address2),department:s(r.department),contactName:s(r.contact_name),honorific:s(r.honorific)||'御中',email:s(r.email),phone:s(r.phone),note:s(r.note)}))
}

export async function saveDocumentCustomer(customer:Partial<DocumentCustomer>&{name:string}) {
  const {data,error}=await supabase.rpc('save_document_customer',{p_customer_id:customer.id||null,p_payload:{customer_code:customer.customerCode||'',name:customer.name,postal_code:customer.postalCode||'',address1:customer.address1||'',address2:customer.address2||'',department:customer.department||'',contact_name:customer.contactName||'',honorific:customer.honorific||'御中',email:customer.email||'',phone:customer.phone||'',note:customer.note||''}})
  if(error) throw error
  return String(data)
}

export async function deleteDocumentCustomer(id:string){const {error}=await supabase.rpc('delete_document_customer',{p_customer_id:id});if(error)throw error}

export async function loadCompanyDocumentSettings():Promise<CompanyDocumentSettings>{
  const {data,error}=await supabase.from('document_company_settings').select('*').eq('id',1).single(); if(error)throw error
  const r:any=data||{}; return {companyName:s(r.company_name),companyNameEn:s(r.company_name_en),registrationNo:s(r.registration_no),postalCode:s(r.postal_code),address1:s(r.address1),address2:s(r.address2),address1En:s(r.address1_en),address2En:s(r.address2_en),phone:s(r.phone),bankName:s(r.bank_name),bankBranch:s(r.bank_branch),bankAccountType:s(r.bank_account_type),bankAccountNo:s(r.bank_account_no),bankAccountName:s(r.bank_account_name),bankNameEn:s(r.bank_name_en),bankBranchEn:s(r.bank_branch_en),bankAccountTypeEn:s(r.bank_account_type_en),bankAccountNameEn:s(r.bank_account_name_en),note:s(r.note),noteEn:s(r.note_en)}
}

export async function saveCompanyDocumentSettings(input:CompanyDocumentSettings){
  const {error}=await supabase.rpc('update_document_company_settings',{p_payload:{company_name:input.companyName,company_name_en:input.companyNameEn,registration_no:input.registrationNo,postal_code:input.postalCode,address1:input.address1,address2:input.address2,address1_en:input.address1En,address2_en:input.address2En,phone:input.phone,bank_name:input.bankName,bank_branch:input.bankBranch,bank_account_type:input.bankAccountType,bank_account_no:input.bankAccountNo,bank_account_name:input.bankAccountName,bank_name_en:input.bankNameEn,bank_branch_en:input.bankBranchEn,bank_account_type_en:input.bankAccountTypeEn,bank_account_name_en:input.bankAccountNameEn,note:input.note,note_en:input.noteEn}});if(error)throw error
}

export async function loadSalesDocuments():Promise<SalesDocument[]> {
  const {data,error}=await supabase.from('sales_documents').select('*,sales_document_items(*)').is('deleted_at',null).order('issue_date',{ascending:false}).order('created_at',{ascending:false});if(error)throw error
  return (data||[]).map((r:any)=>({id:r.id,calculationVersion:n(r.calculation_version)||1,recordRevision:n(r.record_revision)||1,sourceDocumentId:s(r.source_document_id),issuedPaidYen:n(r.issued_paid_yen),documentType:r.document_type,documentLanguage:(r.document_language==='EN'?'EN':'JA') as DocumentLanguage,documentNo:s(r.document_no),status:r.status,issueDate:s(r.issue_date),dueDate:s(r.due_date),deliveryDate:s(r.delivery_date),customerId:s(r.customer_id),customerName:s(r.customer_name),customerPostalCode:s(r.customer_postal_code),customerAddress1:s(r.customer_address1),customerAddress2:s(r.customer_address2),customerDepartment:s(r.customer_department),customerContactName:s(r.customer_contact_name),customerHonorific:s(r.customer_honorific)||'御中',sellerCompanyName:s(r.seller_company_name),sellerRegistrationNo:s(r.seller_registration_no),sellerPostalCode:s(r.seller_postal_code),sellerAddress1:s(r.seller_address1),sellerAddress2:s(r.seller_address2),sellerPhone:s(r.seller_phone),bankName:s(r.bank_name),bankBranch:s(r.bank_branch),bankAccountType:s(r.bank_account_type),bankAccountNo:s(r.bank_account_no),bankAccountName:s(r.bank_account_name),note:s(r.note),subtotalYen:n(r.subtotal_yen),taxYen:n(r.tax_yen),totalYen:n(r.total_yen),createdAt:s(r.created_at),updatedAt:s(r.updated_at),items:(r.sales_document_items||[]).sort((a:any,b:any)=>a.line_no-b.line_no).map((i:any)=>({id:i.id,itemKind:i.item_kind||'PRODUCT',taxCode:i.tax_code||undefined,amountYen:n(i.amount_yen),productId:s(i.product_id),itemName:s(i.item_name),unitPriceYen:n(i.unit_price_yen),quantity:n(i.quantity),unit:s(i.unit)||'個',taxRate:n(i.tax_rate),deliveryDate:s(i.delivery_date)}))}))
}

export async function saveSalesDocument(input:Omit<SalesDocument,'id'|'subtotalYen'|'taxYen'|'totalYen'|'createdAt'|'updatedAt'> & {id?:string}){
  const payload={record_revision:input.recordRevision||1,source_document_id:input.sourceDocumentId||'',document_type:input.documentType,document_language:input.documentLanguage,document_no:input.documentNo,status:input.status,issue_date:input.issueDate,due_date:input.dueDate,delivery_date:input.deliveryDate,customer_id:input.customerId,customer_name:input.customerName,customer_postal_code:input.customerPostalCode,customer_address1:input.customerAddress1,customer_address2:input.customerAddress2,customer_department:input.customerDepartment,customer_contact_name:input.customerContactName,customer_honorific:input.customerHonorific,seller_company_name:input.sellerCompanyName,seller_registration_no:input.sellerRegistrationNo,seller_postal_code:input.sellerPostalCode,seller_address1:input.sellerAddress1,seller_address2:input.sellerAddress2,seller_phone:input.sellerPhone,bank_name:input.bankName,bank_branch:input.bankBranch,bank_account_type:input.bankAccountType,bank_account_no:input.bankAccountNo,bank_account_name:input.bankAccountName,note:input.note,items:input.items.map(i=>({item_kind:i.itemKind||'PRODUCT',tax_code:i.taxCode,product_id:i.productId,item_name:i.itemName,unit_price_yen:i.unitPriceYen,quantity:i.quantity,unit:i.unit,tax_rate:i.taxRate,delivery_date:i.deliveryDate}))}
  const {data,error}=await supabase.rpc('save_sales_document_v2',{p_document_id:input.id||null,p_payload:payload})
  if(error) throw error
  return String(data)
}

export async function deleteSalesDocument(id:string){const {error}=await supabase.rpc('delete_sales_document',{p_document_id:id});if(error)throw error}


export type InvoicePaymentSummary = {invoice_id:string;gross:number;paid:number;outstanding:number|null;overpaid:number|null;payment_status:string}
export type SalesReceipt = {id:string;customer_id:string|null;restricted_invoice_id:string|null;received_on:string;amount_yen:number;method:string;kind:string;reference:string;note:string;created_at:string;created_by:string;updated_at:string;voided_at:string|null}
export type SalesAllocation = {id:string;receipt_id:string;invoice_id:string;amount_yen:number;voided_at:string|null;created_at:string}
export async function loadInvoicePayments(invoiceId:string,customerId:string){
 const {data:summary,error:e1}=await supabase.from('sales_invoice_payment_summary').select('*').eq('invoice_id',invoiceId).maybeSingle();if(e1)throw e1
 const {data:invoiceAllocations,error:e2}=await supabase.from('sales_receipt_allocations').select('*').eq('invoice_id',invoiceId);if(e2)throw e2
 const receiptsQuery=supabase.from('sales_receipts').select('*').order('received_on',{ascending:false})
 const ids=(invoiceAllocations||[]).map(a=>a.receipt_id)
 const filters=[`restricted_invoice_id.eq.${invoiceId}`]
 if(customerId)filters.push(`customer_id.eq.${customerId}`)
 if(ids.length)filters.push(`id.in.(${ids.join(',')})`)
 const {data:receipts,error:e3}=await receiptsQuery.or(filters.join(','));if(e3)throw e3
 const {data:allocations,error:e4}=receipts?.length?await supabase.from('sales_receipt_allocations').select('*').in('receipt_id',receipts.map(r=>r.id)):{data:[],error:null};if(e4)throw e4
 return {summary:summary as InvoicePaymentSummary|null,receipts:(receipts||[]) as SalesReceipt[],allocations:(allocations||[]) as SalesAllocation[]}
}
export async function recordSalesReceipt(p:{id:string;invoiceId:string;customerId:string;date:string;amount:string;method:string;kind:string;reference:string;note:string}){
 const {error}=await supabase.rpc('record_sales_receipt_v2',{p_id:p.id,p_invoice_id:p.invoiceId||null,p_customer_id:p.customerId||null,p_received_on:p.date,p_amount:p.amount,p_method:p.method,p_kind:p.kind,p_reference:p.reference,p_note:p.note});if(error)throw error
}
export async function allocateSalesReceipt(id:string,receiptId:string,invoiceId:string,amount:string){
 const {error}=await supabase.rpc('allocate_sales_receipt_v2',{p_id:id,p_receipt_id:receiptId,p_invoice_id:invoiceId,p_amount:amount});if(error)throw error
}
export async function voidSalesAllocation(id:string,reason:string){const {error}=await supabase.rpc('void_sales_receipt_allocation_v2',{p_id:id,p_reason:reason});if(error)throw error}
export async function voidSalesReceipt(id:string,reason:string){const {error}=await supabase.rpc('void_sales_receipt_v2',{p_id:id,p_reason:reason});if(error)throw error}
export async function confirmInvoicePayments(id:string,reason:string){const {error}=await supabase.rpc('confirm_sales_invoice_payments_v2',{p_invoice_id:id,p_reason:reason});if(error)throw error}
export async function cancelSalesDocument(id:string,reason:string){const {error}=await supabase.rpc('cancel_sales_document_v2',{p_id:id,p_reason:reason});if(error)throw error}

export async function loadInvoiceSummaries():Promise<InvoicePaymentSummary[]>{const {data,error}=await supabase.from('sales_invoice_payment_summary').select('*');if(error)throw error;return (data||[]) as InvoicePaymentSummary[]}

export async function bindSalesDocumentPdf(id:string,revision:number,fileId:string){const {error}=await supabase.rpc('bind_sales_document_pdf_v2',{p_document_id:id,p_revision:revision,p_file_id:fileId});if(error)throw error}
