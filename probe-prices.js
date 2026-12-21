import {priced} from './pricing.js';

const need=(ok,code='invalid_input')=>{if(!ok)throw Error(code);};
const owner=(actor,p)=>actor.role==='system_admin'||actor.role==='lab_manager'&&!!p.lab_id&&actor.lab_id===p.lab_id;
const priceOK=n=>Number.isFinite(n)&&n>=0;
const usedIds=d=>new Set(d.usages.filter(x=>!x.correction_reason).map(x=>x.probe_id));
const isOwnPurchase=(x,p)=>x.status==='approved'&&x.probe_id===p.id&&x.lab_id===p.lab_id;

// Keep a projection small and never disclose the purchasing person's identity.
export function projectProbeFees(d,inventory,u){
 const used=usedIds(d),paid=new Map(d.purchases.filter(x=>x.status==='approved').map(x=>[x.probe_id,x]));
 for(const p of inventory.probes){
  if(p.return_only||p.status==='retired')continue;
  const purchase=paid.get(p.id);
  if(used.has(p.id))p.already_issued=true;
  if(purchase&&isOwnPurchase(purchase,p)){
   if(u.lab_id===p.lab_id||owner(u,p))p.purchased_amount=purchase.price;
   else p.purchase_locked=true;
  }
 }
}
export function issuePreview(d,p,t){
 if(p.already_issued)return 0;
 if(p.purchase_locked)return undefined;
 if(p.purchased_amount!=null)return p.purchased_amount;
 return priced(d,t,p.price_pending?null:p.price,'probe').amount;
}
export function checkProbeQuote(a,p,amount){
 need((a.expected_price_revision??0)===(p.price_revision??0),'stale_request');
 if(a.expected_amount!==undefined)need(a.expected_amount===amount,'stale_request');
}

// New issue records are immutable. Older usages without a price must never be
// reconstructed from today's probe price or the member's current multiplier.
export function lockProbeCharge(d,p,t,x,a){
 const reuse=d.usages.some(i=>i.id!==x.id&&i.probe_id===p.id&&!i.correction_reason);
 const purchase=d.purchases.find(i=>isOwnPurchase(i,p));
 const quote=priced(d,t,p.price_pending?null:p.price,'probe');
 const amount=reuse?0:purchase?purchase.price:quote.amount;
 if(a)checkProbeQuote(a,p,amount);
 x.probe_charge={
  source:reuse?'reuse':purchase?'purchase':amount===null?'pending':'issue',
  amount,identity:reuse?'':purchase?purchase.pricing?.category_name||'已購買':quote.category_name,
  serial:p.serial,user_name:t.name,lab_name:d.labs.find(l=>l.id===p.lab_id)?.name||'',
  ...(reuse?{}:purchase?{purchase_id:purchase.id}:{base_rate:quote.base_rate,multiplier:quote.multiplier})
 };
}

export function refreshPendingProbeQuotes(d,items){
 const pending=d.purchases.filter(req=>req.status==='pending');
 if(!pending.length)return;
 const stock=items||new Map(d.probes.map(p=>[p.id,p]));
 const users=new Map(d.users.map(u=>[u.id,u]));
 for(const req of pending){
  const item=stock.get(req.probe_id),account=users.get(req.user_id);
  if(!item||!account)continue;
  req.pricing=priced(d,account,item.price,'probe');req.price=req.pricing.amount;req.price_revision=item.price_revision??0;
 }
}

export function updateProbePrice(d,u,a){
 const probe=d.probes.find(p=>p.id===a.id);
 need(probe&&owner(u,probe),'forbidden');
 const table=d.probe_tables.find(t=>t.id===probe.table_id);
 need(table&&table.id===a.table_id&&table.revision===a.revision,'stale_request');
 need(!table.stock_item_id&&!probe.stock_item_id,'stock_classification_locked');
 need(probe.status!=='retired','probe_unavailable');
 need(['single','box'].includes(a.scope));
 need(priceOK(a.price)&&a.price<=1e9&&Number(a.price.toFixed(2))===a.price,'invalid_price');
 const used=usedIds(d);
 const targets=a.scope==='single'?[probe]:d.probes.filter(p=>p.table_id===table.id&&owner(u,p)&&
  p.status==='available'&&!p.holder&&!p.stock_item_id&&!used.has(p.id));
 need(targets.length,'probe_unavailable');
 const changed=new Map();
 for(const p of targets){
  p.price=a.price;delete p.price_pending;p.price_revision=(p.price_revision??0)+1;changed.set(p.id,p);
 }
 refreshPendingProbeQuotes(d,changed);
 table.revision++;
 return {id:probe.id,lab_id:probe.lab_id,instrument_id:probe.instrument_id,table_id:table.id,revision:table.revision,
  scope:a.scope,price:a.price,count:changed.size};
}

export function validateProbeFees(d){
 for(const p of d.probes)if(p.price_revision!==undefined)need(Number.isSafeInteger(p.price_revision)&&p.price_revision>0&&priceOK(p.price));
 const purchases=new Map((d.purchases||[]).map(p=>[p.id,p]));
 for(const x of d.usages||[]){
  const f=x.probe_charge;if(f===undefined)continue;
  need(f&&['issue','reuse','purchase','pending'].includes(f.source)&&typeof f.identity==='string'&&
   typeof f.serial==='string'&&typeof f.user_name==='string'&&typeof f.lab_name==='string');
  need(f.source==='pending'?f.amount===null:priceOK(f.amount));
  if(f.source==='reuse')need(f.amount===0);
  if(f.source==='purchase'){
   const p=purchases.get(f.purchase_id);
   need(p&&p.status==='approved'&&p.probe_id===x.probe_id&&p.lab_id===x.lab_id&&p.price===f.amount);
  }
  if(f.source==='issue'||f.source==='pending'){
   need(priceOK(f.multiplier)&&f.multiplier<=100&&(f.base_rate===null||priceOK(f.base_rate)));
   need(f.amount===(f.base_rate==null?(f.multiplier===0?0:null):Math.round((f.base_rate*f.multiplier+Number.EPSILON)*100)/100));
  }
 }
}

// analyze() authorizes the actor and supplies the enforced scope. Find each
// first issue globally before filtering by lab, instrument, or Taipei date.
export function probeCharges(data,{lab,instrument,from,to,now=Date.now()}){
 const first=new Map(),approved=new Map(),rows=[];
 const probes=new Map(data.probes.map(p=>[p.id,p])),labs=new Map(data.labs.map(l=>[l.id,l.name]));
 const users=new Map(data.users.map(u=>[u.id,u.name])),machines=new Map(data.instruments.map(i=>[i.id,i.name]));
 for(const p of data.purchases||[])if(p.status==='approved')approved.set(p.probe_id,p);
 for(const x of data.usages||[]){
  if(!x.id||x.correction_reason||x.probe_charge?.source==='reuse')continue;
  const ms=Date.parse(x.taken_at);if(!Number.isFinite(ms)||ms>now)continue;
  const previous=first.get(x.probe_id);
  // A later historical import must not displace an already recorded charge.
  if(!previous||(!previous.probe_charge&&x.probe_charge)||
    (!!previous.probe_charge===!!x.probe_charge&&ms<Date.parse(previous.taken_at)))first.set(x.probe_id,x);
 }
 const seen=new Set();
 for(const x of first.values()){
  const p=probes.get(x.probe_id),lab_id=x.lab_id??p?.lab_id,instrument_id=x.instrument_id??p?.instrument_id;
  if(!p||seen.has(x.id)||(lab&&lab_id!==lab)||(instrument&&instrument_id!==instrument))continue;
  const day=new Date(Date.parse(x.taken_at)+28800000).toISOString().slice(0,10);
  if(day<from||day>to)continue;
  const f=x.probe_charge,paid=approved.get(p.id);
  const prior=paid&&paid.lab_id===lab_id&&Date.parse(paid.approved_at)<=Date.parse(x.taken_at)?paid:null;
  const amount=f?f.amount:prior?.price??null;
  rows.push({id:x.id,day,lab_id,lab:f?.lab_name||labs.get(lab_id)||'未指定',user_id:x.user_id,user:f?.user_name||users.get(x.user_id)||'—',
   instrument_id,instrument:machines.get(instrument_id)||'—',probe_id:p.id,serial:f?.serial||p.serial,model:x.model||p.model,
   source:f?.source||(prior?'purchase':'issue'),identity:f?.identity||prior?.pricing?.category_name||(prior?'已購買':'—'),quantity:1,unit:'支',price:amount,amount,
   reason:amount==null?(f?'缺探針單價':'缺歷史領用價格'):'',taken_at:x.taken_at});
  seen.add(x.id);
 }
 return rows.sort((a,b)=>Date.parse(a.taken_at)-Date.parse(b.taken_at)||a.id.localeCompare(b.id));
}
