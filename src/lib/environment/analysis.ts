import type { Bucket } from './types'
export function aggregateBuckets(buckets:Bucket[]){
  const valid=buckets.filter(b=>b.count>0&&b.avg!==null)
  const count=valid.reduce((a,b)=>a+b.count,0)
  return {count,min:valid.length?Math.min(...valid.map(b=>b.min!)):null,max:valid.length?Math.max(...valid.map(b=>b.max!)):null,avg:count?valid.reduce((a,b)=>a+b.avg!*b.count,0)/count:null,slots:buckets.reduce((a,b)=>a+b.slots,0),expected:buckets.reduce((a,b)=>a+b.expected,0)}
}
