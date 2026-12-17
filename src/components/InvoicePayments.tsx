import { useCallback, useEffect, useRef, useState } from 'react'
import { allocateSalesReceipt, confirmInvoicePayments, loadInvoicePayments, recordSalesReceipt, voidSalesAllocation, voidSalesReceipt, type InvoicePaymentSummary } from '../lib/documents'
const statuses:Record<string,string>={UNPAID:'未入金',PARTIAL:'一部入金',PAID:'入金済み',OVERPAID:'過入金',NO_CHARGE:'請求なし',LEGACY_UNVERIFIED:'入金未確認',NOT_APPLICABLE:'入金対象外'}
const kinds:Record<string,string>={NORMAL:'通常入金',PARTIAL:'一部入金',ADVANCE:'前受金',DEPOSIT:'内金',OTHER:'その他'}
const fmt=(n:number|null|undefined)=>n==null?'未確認':Number(n).toLocaleString('ja-JP')+'円'
const jst=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
type Data=Awaited<ReturnType<typeof loadInvoicePayments>>
export default function InvoicePayments({invoiceId,customerId,canManage,onSummary}:{invoiceId:string;customerId:string;canManage:boolean;onSummary:(s:InvoicePaymentSummary|null)=>void}){
 const [data,setData]=useState<Data|null>(null)
 const [error,setError]=useState('')
 const [busy,setBusy]=useState(false)
 const pending=useRef(false), request=useRef(crypto.randomUUID()), allocationRequest=useRef(crypto.randomUUID())
 const [date,setDate]=useState(jst),[amount,setAmount]=useState(''),[method,setMethod]=useState('銀行振込'),[kind,setKind]=useState('NORMAL'),[note,setNote]=useState(''),[reference,setReference]=useState('')
 const [unapplied,setUnapplied]=useState(false),[receiptId,setReceiptId]=useState(''),[applyAmount,setApplyAmount]=useState('')
 const refresh=useCallback(async()=>{try{const d=await loadInvoicePayments(invoiceId,customerId);setData(d);onSummary(d.summary);return true}catch(e:any){setError(e?.message||'入金の読み込みに失敗しました');setData(null);onSummary(null);return false}},[invoiceId,customerId,onSummary])
 useEffect(()=>{void refresh()},[refresh])
 async function action(f:()=>Promise<unknown>){if(pending.current)return;pending.current=true;setBusy(true);setError('');try{await f();await refresh()}catch(e:any){setError(e?.message||'入金処理に失敗しました')}finally{pending.current=false;setBusy(false)}}
 const available=(r:string)=>Math.max(0,Number(data?.receipts.find(x=>x.id===r)?.amount_yen||0)-(data?.allocations.filter(a=>a.receipt_id===r&&!a.voided_at).reduce((n,a)=>n+Number(a.amount_yen),0)||0))
 const candidates=data?.receipts.filter(r=>!r.voided_at&&available(r.id)>0&&(!r.restricted_invoice_id||r.restricted_invoice_id===invoiceId))||[]
 const reason=(label:string,fn:(s:string)=>Promise<unknown>)=>{const s=window.prompt(label+'：理由を入力してください');if(s?.trim())void action(()=>fn(s.trim()))}
 return <div className="document-payments no-print">
 <div className="editor-section-title"><b>入金管理</b></div>
 {error&&<p role="alert" className="notice error">{error}</p>}
 {data?.summary&&<div className="form-grid two"><p>入金状況：<b>{statuses[data.summary.payment_status]||data.summary.payment_status}</b></p><p>入金済み：<b>{fmt(data.summary.paid)}</b></p><p>未入金残高：<b>{fmt(data.summary.outstanding)}</b></p><p>過入金：<b>{fmt(data.summary.overpaid)}</b></p></div>}
 {data?.summary?.payment_status==='LEGACY_UNVERIFIED'&&<p>以前の請求書は銀行記録等と照合するまで残高未確認です。{canManage&&<button className="secondary-button" disabled={busy} onClick={()=>reason('入金確認',s=>confirmInvoicePayments(invoiceId,s))}>照合済みにする</button>}</p>}
 <div className="document-payment-history">{data?.allocations.filter(a=>a.invoice_id===invoiceId).map(a=>{const r=data.receipts.find(x=>x.id===a.receipt_id);return <div className="panel" key={a.id}><b>{r?.received_on}　{fmt(a.amount_yen)}　{a.voided_at?'取消済':kinds[r?.kind||'']}</b><p>{r?.method} {r?.reference} {r?.note}</p>{canManage&&!a.voided_at&&<button className="secondary-button" disabled={busy} onClick={()=>reason('充当取消',s=>voidSalesAllocation(a.id,s))}>充当を取消</button>}</div>})}</div>
 {canManage&&data&&<fieldset disabled={busy} style={{border:0,padding:0,margin:0}}>
 <div className="form-grid two"><label>入金日<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label><label>入金金額（円）<input inputMode="numeric" value={amount} onChange={e=>setAmount(e.target.value)} placeholder="23000"/></label><label>入金方法<input value={method} onChange={e=>setMethod(e.target.value)}/></label><label>入金区分<select value={kind} onChange={e=>{setKind(e.target.value);setUnapplied(false)}}>{Object.entries(kinds).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label></div>
 <label>振込照合番号<input value={reference} onChange={e=>setReference(e.target.value)}/></label><label>入金備考<input value={note} onChange={e=>setNote(e.target.value)}/></label>
 {customerId&&['ADVANCE','DEPOSIT'].includes(kind)&&<label><input type="checkbox" checked={unapplied} onChange={e=>setUnapplied(e.target.checked)}/>取引先への未充当前受金として登録する</label>}
 <button className="primary-button" disabled={!/^\d+$/.test(amount)||Number(amount)<=0||!date||!method.trim()} onClick={()=>{const possibleDuplicate=data.receipts.some(r=>!r.voided_at&&r.received_on===date&&Number(r.amount_yen)===Number(amount));if(!window.confirm((possibleDuplicate?'同日・同額の既存入金があります。二重登録でないことを確認してください。\n':'')+`${date} の入金 ${fmt(Number(amount))} を登録しますか？`))return;void action(async()=>{await recordSalesReceipt({id:request.current,invoiceId:unapplied?'':invoiceId,customerId,date,amount,method,kind,reference,note});request.current=crypto.randomUUID();setAmount('');setReference('');setNote('')})}}>入金情報を登録</button>
 <div className="editor-section-title"><b>未充当金額・前受金</b></div>
 <label>充当元<select value={receiptId} onChange={e=>setReceiptId(e.target.value)}><option value="">選択してください</option>{candidates.map(r=><option key={r.id} value={r.id}>{r.received_on} {kinds[r.kind]} 残り {fmt(available(r.id))}</option>)}</select></label><label>充当額<input inputMode="numeric" value={applyAmount} onChange={e=>setApplyAmount(e.target.value)}/></label><button className="secondary-button" disabled={!receiptId||!/^\d+$/.test(applyAmount)||Number(applyAmount)<=0||Number(applyAmount)>available(receiptId)} onClick={()=>void action(async()=>{await allocateSalesReceipt(allocationRequest.current,receiptId,invoiceId,applyAmount);allocationRequest.current=crypto.randomUUID();setApplyAmount('');setReceiptId('')})}>選択した入金を充当</button>
 {data.receipts.filter(r=>!r.voided_at&&available(r.id)===Number(r.amount_yen)&&(!r.restricted_invoice_id||r.restricted_invoice_id===invoiceId)).map(r=><p key={r.id}>{r.received_on} {fmt(r.amount_yen)}（未充当） <button className="secondary-button" onClick={()=>reason('入金取消',s=>voidSalesReceipt(r.id,s))}>入金を取消</button></p>)}
 </fieldset>}
 </div>
}
