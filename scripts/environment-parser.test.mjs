import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parseCsv,parseJst,HEADERS} from '../src/lib/environment/parser.ts'
import {aggregateBuckets} from '../src/lib/environment/analysis.ts'
const header=HEADERS.map(x=>'"'+x+'"').join(',')
const row=(ts,t='12.0',rh='69')=>[ts,t,rh,'7.3','6.5','0.43'].map(x=>'"'+x+'"').join(',')
const text=header+'\r\n'+row('2026-12-14 00:00:54')+'\r\n'+row('2026-12-14 00:01:54')
let p=parseCsv('\uFEFF'+text);assert.equal(p.total,2);assert.equal(p.invalid,0);assert.equal(p.start,'2026-12-13T15:00:54.000Z');assert.equal(p.gaps,0)
assert.equal(parseCsv(header+'\n'+row('2026-02-30 00:00:00')).invalid,1)
assert.equal(parseCsv(header+'\n'+row('2026-12-14 00:00:54','Infinity')).invalid,1)
assert.equal(parseCsv(header+'\n'+row('2026-12-14 00:00:54','12','101')).invalid,1)
assert.equal(parseCsv(header+'\n'+row('2026-12-14 00:00:54')+'\n'+row('2026-12-14 00:00:54')).invalid,1)
assert.equal(parseCsv('Relative_Humidity(%),Timestamp,Temperature_Celsius(°C)\n69,2026-12-14 00:00:54,12').rows[0].vpd_kpa,null)
assert.throws(()=>parseCsv('Timestamp,Relative_Humidity(%)\n2026-12-14 00:00:54,69'))
assert.throws(()=>parseJst('2026-12-14 24:00:00'))
assert.equal(aggregateBuckets([{count:2,avg:10,min:9,max:11,slots:2,expected:3},{count:1,avg:20,min:20,max:20,slots:1,expected:2}]).avg,40/3)
if(process.env.ENVIRONMENT_TEST_CSV){p=parseCsv(readFileSync(process.env.ENVIRONMENT_TEST_CSV,'utf8'));assert.equal(p.total,12120);assert.equal(p.invalid,0);assert.equal(p.gaps,0);assert.equal(p.irregular,2);assert.equal(p.temperature.min,6);assert.equal(p.temperature.max,13.1);assert.equal(p.humidity.min,69);assert.equal(p.humidity.max,74);assert.equal(p.end,'2026-12-22T00:59:26.000Z');console.log('Actual CSV:',p.total,p.start,p.end,p.temperature,p.humidity)}
console.log('CSV and aggregation tests passed')
