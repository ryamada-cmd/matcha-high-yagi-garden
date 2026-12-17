import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateDocumentFinancials as calc, calculateInvoiceBalance as balance} from '../src/lib/documentFinancials.ts';

const line = (unitPrice, quantity = '1', kind = 'PRODUCT', taxCode = 'REDUCED_8') =>
  ({unitPrice, quantity, kind, taxCode});
const discount = (price, code = 'REDUCED_8') => line(price, '1', 'DISCOUNT', code);
const adjustment = (price, code = 'REDUCED_8') => line(price, '1', 'ADJUSTMENT', code);
const caseA = [line('25000', '3'), discount('10000')];

test('A: discount normalized, 65000 + 5200 = 70200', () => {
  const t = calc(caseA);
  assert.deepEqual(t.lineAmounts, [75000, -10000]);
  assert.deepEqual([t.net,t.tax,t.gross], [65000,5200,70200]);
});
test('B: paid after tax, 47200 due', () => {
  const t = calc(caseA);
  assert.deepEqual(balance(t.gross, ['23000']), {
    gross:70200,paid:23000,outstanding:47200,overpaid:0,amountDue:47200,status:'PARTIAL'
  });
  assert.equal(t.tax,5200);
});
test('C: mixed rates and discount allocation', () => {
  const t = calc([line('100000'),line('10000','1','PRODUCT','STANDARD_10'),discount('-5000')]);
  assert.deepEqual([t.net,t.tax,t.gross],[105000,8600,113600]);
  assert.deepEqual(t.taxGroups.map(g=>[g.taxRate,g.net,g.tax]),[[8,95000,7600],[10,10000,1000]]);
  assert.equal(balance(t.gross,['30000']).amountDue,83600);
});
test('ordinary product and several discounts', () => {
  const t=calc([line('1000'),discount('100'),discount('-200')]);
  assert.deepEqual([t.net,t.tax,t.gross],[700,56,756]);
});
test('zero total and empty calculation', () => {
  assert.equal(calc([line('1000'),discount('1000')]).gross,0);
  assert.equal(calc([]).gross,0);
  assert.equal(balance(0,[]).status,'NO_CHARGE');
});
test('per-group negative balances prohibited, even when total remains positive', () => {
  assert.throws(()=>calc([line('50'),discount('100')]),/negative tax group/);
  assert.throws(()=>calc([line('1000'),discount('100','STANDARD_10')]),/negative tax group/);
});
test('positive/negative signed adjustments and return', () => {
  const t=calc([line('1000'),adjustment('100'),adjustment('-30'),line('20','1','RETURN_CREDIT')]);
  assert.deepEqual(t.lineAmounts,[1000,100,-30,-20]);
  assert.equal(t.net,1050);
});
test('group rounding once and 8 / 10 groups separately', () => {
  const t=calc([line('7'),line('7'),line('5','1','PRODUCT','STANDARD_10'),line('5','1','PRODUCT','STANDARD_10')]);
  assert.deepEqual(t.taxGroups.map(g=>g.tax),[1,1]);
});
test('separate zero tax categories', () => {
  const t=calc(['EXPORT_EXEMPT','NON_TAXABLE','OUT_OF_SCOPE'].map(c=>line('1000','1','PRODUCT',c)));
  assert.equal(t.taxGroups.length,3);
  assert.equal(t.tax,0);
  assert.equal(t.gross,3000);
});
test('decimal quantities and symmetric half-yen rounding', () => {
  const t=calc([line('25.00','0.5'),line('25.00','0.1'),line('-25.00','0.5','ADJUSTMENT')]);
  assert.deepEqual(t.lineAmounts,[13,3,-13]);
  assert.equal(t.net,3);
  assert.equal(calc([line('0.29','100')]).net,29);
});
test('reject zero and negative quantities and double negative', () => {
  for (const q of ['0','-1','-0.001']) assert.throws(()=>calc([line('-100',q,'DISCOUNT')]),/quantity/);
});
test('reject negative product price',()=>assert.throws(()=>calc([line('-1')]),/product price/));
test('invalid decimals, excessive precision or bounds', () => {
  for (const v of ['',' ','NaN','Infinity','1e4','1,000','1.001','1000000000000', '1\n']) assert.throws(()=>calc([line(v)]),RangeError);
  for (const v of ['0.0001','1000001','invalid']) assert.throws(()=>calc([line('1',v)]),RangeError);
  assert.throws(()=>calc([line('999999999999','2')]),/out of range/);
  assert.throws(()=>calc([line('999999999999')]),/out of range/);
});
test('reject unknown classifications', () => {
  assert.throws(()=>calc([line('1','1','PAID')]),/line kind/);
  assert.throws(()=>calc([line('1','1','PRODUCT','UNKNOWN')]),/tax code/);
});
test('unpaid, full, multi-payment, overpaid, zero invoice with receipt', () => {
  assert.equal(balance(1000,[]).status,'UNPAID');
  assert.equal(balance(1000,['100','900']).status,'PAID');
  assert.deepEqual(balance(1000,['100','1200']),{
    gross:1000,paid:1300,outstanding:0,overpaid:300,amountDue:0,status:'OVERPAID'
  });
  assert.equal(balance(0,['1']).overpaid,1);
});
test('invalid amounts and receipt sum overflow', () => {
  for(const p of ['-1','0','1.5','','Infinity']) assert.throws(()=>balance(1000,[p]),RangeError);
  for(const g of [-1,0.5,NaN,Infinity,1e12]) assert.throws(()=>balance(g,[]),RangeError);
  assert.throws(()=>balance(1,['999999999999','1']),/out of range/);
});
