import {billingRow} from './billing.js';
import {resourceId} from './resources.js';
const numeric=n=>typeof n==='number'&&Number.isFinite(n);
const sum=(rows,key)=>rows.some(r=>numeric(r[key]))?rows.reduce((a,r)=>a+(r[key]??0),0):null;
const money=rows=>rows.some(r=>numeric(r.amount))?rows.reduce((a,r)=>a+Math.round((r.amount??0)*100),0)/100:null;
function totals(rows){
 const pending=rows.filter(r=>!numeric(r.amount)).length,subtotal=money(rows);
 return {count:rows.filter(r=>r.actual>0).length,booked:sum(rows,'booked'),actual:sum(rows,'actual'),pending,subtotal,payable:pending?null:subtotal};
}
function group(rows,key){
 const groups=new Map();
 for(const item of rows){const id=key(item);if(!groups.has(id))groups.set(id,[]);groups.get(id).push(item);}
 return [...groups.values()];
}
// Called only on rows already scoped by analyze(). One session, one Taipei usage date.
export function labStatement(data,bookings,from,to,now,detail=false,charges=[]){
 const byId=new Map(),users=new Map(data.users.map(x=>[x.id,x.name])),labs=new Map(data.labs.map(x=>[x.id,x.name]));
 const machines=new Map(data.instruments.map(x=>[x.id,x.name]));
 for(const b of bookings){
  if(!b.id||byId.has(b.id)||!['completed','booked','checked_in','released'].includes(b.status))continue;
  if(b.status==='released'&&!b.checked_in_at&&!b.checked_out_at)continue;
  if(b.status!=='completed'&&!(Date.parse(b.end)<=now))continue;
  const entry=Date.parse(b.checked_in_at),exit=Date.parse(b.checked_out_at);
  const start=Number.isFinite(entry)?entry:Date.parse(b.start);
  if(!Number.isFinite(start)||start>now)continue;
  const day=new Date(start+28800000).toISOString().slice(0,10);
  if(day<from||day>to)continue;
  const bill=billingRow(b),instrument_id=resourceId(b);
  const actual=b.status==='completed'&&exit>entry?(exit-entry)/3600000:null;
  const reason=!Number.isFinite(entry)&&!Number.isFinite(exit)?'缺簽到與簽退':!Number.isFinite(entry)?'缺簽到':!Number.isFinite(exit)?'缺簽退':!actual?'出勤待核對':bill.reason||(!numeric(bill.amount)?'缺計費規則':'');
  const booked=(Date.parse(b.end)-Date.parse(b.start))/3600000;
  byId.set(b.id,{id:b.id,day,lab_id:b.lab_id,lab:bill.lab_name||labs.get(b.lab_id)||'未指定',user:b.billing?.user_name||users.get(b.user_id)||'—',
   instrument:b.instrument_name||machines.get(instrument_id)||'—',instrument_id,method:bill.method||'',identity:bill.identity||'—',source:bill.source||'歷史未記錄',kind:'instrument',
   booked:booked>0?booked:null,actual,quantity:actual?bill.quantity??null:null,unit:bill.unit||'—',price:bill.price??null,amount:reason?null:bill.amount,reason});
 }
 for(const x of charges){
  const id='probe:'+x.id;
  if(!byId.has(id))byId.set(id,{...x,id,kind:'probe',booked:null,actual:null,method:'probe',source:x.source==='purchase'?'購買鎖價':'首次領用',instrument:x.instrument+' · 探針'});
 }
 const rows=[...byId.values()].sort((a,b)=>a.day.localeCompare(b.day)||a.id.localeCompare(b.id));
 return {from,to,identities:[...new Set(rows.filter(x=>x.kind==='instrument').map(x=>x.identity==='—'?'未指定':x.identity))],...summarizeStatement(rows),...(detail?{rows}:{})};
}
export const statementKey=r=>JSON.stringify([r.lab_id,r.instrument_id,r.method,r.unit]);
export function summarizeStatement(rows){
 const byLab=group(rows,r=>r.lab_id).map(items=>({lab:items[0].lab,lab_id:items[0].lab_id,...totals(items)}));
 const breakdown=group(rows,statementKey).map(items=>{
  const {lab_id,lab,instrument_id,instrument,method,unit}=items[0];
  return {lab_id,lab,instrument_id,instrument,method,unit,quantity:items.every(x=>numeric(x.quantity))?sum(items,'quantity'):null,...totals(items)};
 });
 return {byLab,breakdown,totals:totals(rows)};
}
