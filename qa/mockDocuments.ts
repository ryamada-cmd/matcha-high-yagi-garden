import {calculateDocumentFinancials,calculateInvoiceBalance} from '../src/lib/documentFinancials'
// In-memory SALES DOCUMENTS data for isolated browser QA only.
// Never imported by the normal production Vite build.
type Customer={id:string;customerCode:string;name:string;postalCode:string;address1:string;address2:string;department:string;contactName:string;honorific:string;email:string;phone:string;note:string}
const customers:Customer[]=[{id:'qa-customer-initial',customerCode:'QA-000',name:'架空卸売店',postalCode:'000-0000',address1:'架空住所',address2:'',department:'',contactName:'',honorific:'御中',email:'',phone:'',note:''}]
const docs:any[]=[]
const company={
 companyName:'架空茶業株式会社',companyNameEn:'QA Matcha Co.',registrationNo:'',postalCode:'',
 address1:'架空住所',address2:'',address1En:'',address2En:'',phone:'',
 bankName:'',bankBranch:'',bankAccountType:'普通',bankAccountNo:'',bankAccountName:'',
 bankNameEn:'',bankBranchEn:'',bankAccountTypeEn:'',bankAccountNameEn:'',note:'',noteEn:''
}
export async function loadDocumentCustomers(){return customers.map(c=>({...c}))}
export async function loadSalesDocuments(){return docs.map(x=>({...x,items:x.items.map((v:any)=>({...v}))}))}
export async function loadCompanyDocumentSettings(){return {...company}}
export async function saveDocumentCustomer(value:any){
 const id=value.id||'qa-customer-'+(customers.length+1)
 const entry={...value,id}
 const i=customers.findIndex(x=>x.id===id)
 if(i<0)customers.push(entry);else customers[i]=entry
 ;(window as any).__qa_doc_customer={...entry}
 return id
}
export async function deleteDocumentCustomer(id:string){const i=customers.findIndex(x=>x.id===id);if(i>=0)customers.splice(i,1)}
export async function saveSalesDocument(value:any){
 const id=value.id||'qa-doc-'+(docs.length+1)
 const old=docs.find(x=>x.id===id)
 if(old&&old.status!=='DRAFT')throw Error('発行済み')
 const t=calculateDocumentFinancials(value.items.map((x:any)=>({kind:x.itemKind,taxCode:x.taxCode,unitPrice:String(x.unitPriceYen),quantity:String(x.quantity)})))
 const entry={...value,id,calculationVersion:2,recordRevision:(old?.recordRevision||0)+1,subtotalYen:t.net,taxYen:t.tax,totalYen:t.gross,issuedPaidYen:value.status==='ISSUED'?paid(id):0,
 items:value.items.map((x:any,j:number)=>({...x,amountYen:t.lineAmounts[j]})),createdAt:'2026-11-10',updatedAt:'2026-11-10'}
 const i=docs.findIndex(x=>x.id===id)
 if(i<0)docs.push(entry);else docs[i]=entry
 ;(window as any).__qa_document_saved={...entry}
 return id
}
export async function deleteSalesDocument(id:string){const i=docs.findIndex(x=>x.id===id);if(i>=0)docs.splice(i,1)}
export async function saveCompanyDocumentSettings(value:any){Object.assign(company,value);(window as any).__qa_document_company={...company}}

const receipts:any[]=[], allocations:any[]=[]
function paid(id:string){return allocations.filter(a=>a.invoice_id===id&&!a.voided_at).reduce((t,a)=>t+a.amount_yen,0)}
export async function loadInvoicePayments(id:string,customerId:string){const d=docs.find(x=>x.id===id);if(!d)throw Error('請求書なし');const b=calculateInvoiceBalance(d.totalYen,allocations.filter(a=>a.invoice_id===id&&!a.voided_at).map(a=>String(a.amount_yen)));return {summary:{invoice_id:id,gross:b.gross,paid:b.paid,outstanding:b.outstanding,overpaid:b.overpaid,payment_status:b.status},receipts:receipts.filter(r=>r.restricted_invoice_id===id||(customerId&&r.customer_id===customerId)),allocations:[...allocations]}}
export async function recordSalesReceipt(p:any){if(receipts.some(r=>r.id===p.id))return;const amount=Number(p.amount);receipts.push({id:p.id,customer_id:p.customerId,restricted_invoice_id:p.invoiceId,received_on:p.date,amount_yen:amount,kind:p.kind,method:p.method,note:p.note,reference:p.reference});if(p.invoiceId)allocations.push({id:p.id,receipt_id:p.id,invoice_id:p.invoiceId,amount_yen:amount})}
export async function allocateSalesReceipt(id:string,receiptId:string,invoiceId:string,amount:string){allocations.push({id,receipt_id:receiptId,invoice_id:invoiceId,amount_yen:Number(amount)})}
export async function voidSalesAllocation(id:string,_reason:string){const a=allocations.find(x=>x.id===id);if(a)a.voided_at='QA'}
export async function voidSalesReceipt(id:string,_reason:string){const r=receipts.find(x=>x.id===id);if(r)r.voided_at='QA'}
export async function confirmInvoicePayments(){}
export async function cancelSalesDocument(id:string){const d=docs.find(x=>x.id===id);if(d)d.status='CANCELLED'}

export async function loadInvoiceSummaries(){return Promise.all(docs.filter(d=>d.documentType==='INVOICE').map(async d=>(await loadInvoicePayments(d.id,d.customerId)).summary))}

export async function bindSalesDocumentPdf(_id:string,_revision:number,_fileId:string){}
