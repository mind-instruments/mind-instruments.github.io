import {validDay,validTimestamp} from './dates.js';

// Fee rules are separate from the legacy estimated income and the discount on probes.
// Archive the terms that apply to a particular session, never the whole identity roster.
const AFM='vero-afm',HOUR=3600000;
const dateKey=v=>validDay(v)?v:new Date((typeof v==='number'?v:Date.parse(v))+8*HOUR).toISOString().slice(0,10);
const preset=()=>({effective:'2000-01-01',method:'hour',unit:'小時',minimum:1,step:1,self_only:true,discount:0,uniform:false,
 rates:[{name:'清大',price:500},{name:'其他學界',price:750},{name:'業界',price:1500},{name:'免費',price:0}],labs:{},users:{}});
const emptyRule=effective=>({effective,method:'none',unit:'小時',minimum:1,step:1,self_only:false,discount:0,uniform:true,rates:[{name:'統一',price:null}],labs:{},users:{}});
export function billingRule(i,onDate=Date.now()){
 const day=dateKey(onDate);
 const rule=i?.billing_versions?.findLast(r=>r.effective<=day);
 return rule??(i?.id===AFM?preset():null);
}
export function billingDraft(i,now=Date.now()){
 const day=dateKey(now),latest=i?.billing_versions?.at(-1);
 const draft=structuredClone(latest??billingRule(i,day)??emptyRule(day));
 if(i?.id===AFM&&!draft.uniform&&!draft.rates.some(x=>x.name==='免費')&&draft.rates.length<100)draft.rates.push({name:'免費',price:0});
 if(draft.effective<day)draft.effective=day;
 return draft;
}
const need=ok=>{if(!ok)throw Error('invalid_price');};
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const decimal=(n,max=1e9)=>Number.isFinite(n)&&n>=0&&n<=max&&Number(n.toFixed(2))===n;
const name=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&!/[\x00-\x1f]/.test(v);
function validateTerms(r,id){
 need(object(r)&&validDay(r.effective)&&['none','hour','use','sample'].includes(r.method));
 need(name(r.unit,24)&&decimal(r.minimum,1e6)&&decimal(r.step,1e6)&&r.step>0&&decimal(r.discount,100)&&typeof r.self_only==='boolean');
 if(['use','sample'].includes(r.method))need(Number.isInteger(r.minimum)&&Number.isInteger(r.step));
 if(id===AFM&&r.method!=='none')need(r.method==='hour'&&r.minimum===1&&r.step===1&&r.self_only&&r.discount===0);
}
function cleanRule(d,id,rule){
 need(object(rule)&&validDay(rule.effective));
 if(rule.method==='none')return emptyRule(rule.effective);
 validateTerms(rule,id);
 need(typeof rule.uniform==='boolean'&&Array.isArray(rule.rates)&&rule.rates.length>0&&rule.rates.length<=100);
 if(rule.uniform)need(rule.rates.length===1);
 const rates=rule.rates.map(r=>{
  need(object(r)&&name(r.name,80)&&(r.price===null||decimal(r.price)));
  return {name:r.name.trim(),price:r.price};
 });
 const unique=new Set(rates.map(r=>r.name.toLowerCase()));
 need(unique.size===rates.length);
 const subjects=kind=>{
  const list=rule[kind]===undefined?{}:rule[kind];
  need(object(list));
  const ids=new Set(d[kind].map(u=>u.id));
  for(const [key,value] of Object.entries(list)){
   need(!['__proto__','constructor','prototype'].includes(key)&&ids.has(key)&&rates.some(r=>r.name===value));
  }
  return rule.uniform?{}:{...list};
 };
 return {effective:rule.effective,method:rule.method,unit:rule.unit.trim(),step:rule.step,minimum:rule.minimum,discount:rule.discount,self_only:rule.self_only,
  uniform:rule.uniform,rates,users:subjects('users'),labs:subjects('labs')};
}
export function saveBilling(d,a,i){
 if(a.billing===undefined)return {};
 if(i&&a.mode_revision!==i.mode_revision)throw Error('stale_request');
 const rule=cleanRule(d,i?.id,a.billing);
 if(i?.id===AFM&&rule.method!=='none'){
  need(!rule.uniform);
  need(rule.rates.every(r=>r.name==='免費'?r.price===0:r.price!==0));
 }
 // Retired labs remain valid references in archived versions only.
 if(d.labs.some(l=>l.deleted_at&&Object.hasOwn(rule.labs,l.id)))throw Error('lab_unavailable');
 const versions=(i?.billing_versions||[]).filter(r=>r.effective!==rule.effective);
 need(versions.length<256);
 versions.push(rule);versions.sort((a,b)=>a.effective.localeCompare(b.effective));
 return {billing_versions:versions,billing_revision:(i?.billing_revision||0)+1};
}
// This command cannot alter booking rules, probe discounts, or any other instrument.
export function saveTariff(d,actor,args,stamp){
 if(actor.role!=='system_admin')throw Error('forbidden');
 const item=d.instruments.find(i=>i.id===args.instrument_id);
 if(!item)throw Error('instrument_not_found');
 if(!args.billing||args.billing_revision!==(item.billing_revision??0)||args.mode_revision!==item.mode_revision)throw Error('stale_request');
 const changes=saveBilling(d,args,item);
 Object.assign(item,changes);item.mode_revision++;
 const result={id:item.id,billing_revision:item.billing_revision,effective:args.billing.effective};
 d.audit.unshift({id:crypto.randomUUID(),action:'save_instrument_billing',entity_id:item.id,instrument_id:item.id,actor_id:actor.id,user_id:actor.id,lab_id:actor.lab_id,created_at:stamp,detail:{...result}});
 return {data:d,result};
}
export function scopeBilling(i,u,admin=false,retiredLabs){
 if(!i.billing_versions)return;
 const only=(map,key)=>key&&Object.hasOwn(map,key)?{[key]:map[key]}:{};
 if(admin){
  // Keep an old assignment out of a new editing form after lab retirement.
  if(retiredLabs?.size)i.billing_versions=i.billing_versions.map(r=>({...r,
   labs:Object.fromEntries(Object.entries(r.labs).filter(([id])=>!retiredLabs.has(id)))}));
 }else i.billing_versions=i.billing_versions.map(r=>({...r,users:only(r.users,u.id),labs:only(r.labs,u.lab_id)}));
}
export function recordSamples(target,n,actual=false){
 if(n==null||n==='')return;
 if(!Number.isSafeInteger(n)||n<1||n>1e6)throw Error('invalid_input');
 target[actual?'actual_sample_count':'sample_count']=n;
}
function snapshotTerms(d,u,i,b){
 const rule=billingRule(i,b.start);
 const labId=b.lab_id??u.lab_id;
 const lab=d.labs?.find(l=>l.id===labId);
 const method=b.booking_method??(d.certifications?.find(c=>c.user_id===u.id&&c.instrument_id===i?.id)?.level==='assisted'?'assisted':'self');
 const common={lab_name:lab?.name||'',user_name:u.name||'',source:'未指定'};
 if(!rule||rule.method==='none'||rule.self_only&&method!=='self'){
  return {...emptyTerms,...common,reason:rule?.self_only&&method!=='self'?'代工費率待確認':'缺計費規則'};
 }
 const source=rule.uniform?'統一單價':rule.users[u.id]?'個人例外':rule.labs[labId]?'實驗室預設':'未指定';
 const identity=rule.uniform?rule.rates[0].name:rule.users[u.id]||rule.labs[labId]||'';
 const rate=rule.rates.find(r=>r.name===identity)?.price??null;
 // Price net of the instrument discount, rounded once to cents per billing unit.
 const price=rate==null?null:Math.round(Math.round(rate*100)*(10000-Math.round(rule.discount*100))/10000)/100;
 const {method:kind,unit,minimum,step,discount,effective,self_only}=rule;
 return {...common,source,method:kind,unit,minimum,step,discount,effective,self_only,identity,base_price:rate,price,
  reason:!identity?'缺收費身分':rate===null?'缺費率':''};
}
const emptyTerms={method:'none',unit:'',identity:'',price:null,base_price:null,discount:0,minimum:1,step:1,self_only:false};
export function lockBilling(d,u,b,args={}){
 const i=d.instruments.find(i=>i.id===(b.instrument_id??AFM));
 b.billing=snapshotTerms(d,u,i,b);
 if(b.billing.method==='sample')recordSamples(b,args.sample_count);
}
function evaluate(terms,ms,samples,issue=''){
 const {method,minimum,step,price}=terms;
 const unresolved=[issue,terms.reason].filter(Boolean);
 let quantity=null,amount=null;
 if(!issue&&method!=='none'){
  if(method==='sample'&&!(Number.isSafeInteger(samples)&&samples>0))unresolved.push('缺樣品數');
  else{
   // Do not round displayed time first. A single millisecond over the interval counts.
   const count=method==='hour'?ms:method==='use'?1:samples;
   const scaledStep=Math.round(step*100);
   const blocks=Math.ceil(count*100/((method==='hour'?HOUR:1)*scaledStep));
   const scaled=Math.max(Math.round(minimum*100),blocks*scaledStep);
   quantity=scaled/100;
   if(price!=null&&!unresolved.length){
    const raw=Math.round(price*100)*scaled;
    if(!Number.isSafeInteger(raw))unresolved.push('金額超出範圍');
    else amount=Math.round(raw/100)/100;
   }
  }
 }
 return {...terms,quantity,amount,reason:unresolved.join('、')};
}
export function billingQuote(d,u,i,slot){
 const ms=Date.parse(slot?.end)-Date.parse(slot?.start);
 if(!(ms>0))return evaluate(emptyTerms,0,null,'時段待確認');
 return evaluate(snapshotTerms(d,u,i,slot),ms,slot.sample_count);
}
export function billingRow(b){
 const terms=b.billing??{...emptyTerms,reason:'缺歷史計費規則'};
 const from=Date.parse(b.checked_in_at),to=Date.parse(b.checked_out_at);
 const issues=[];
 if(['cancelled','no_show','released','rejected'].includes(b.status))issues.push('未使用');
 else{
  if(!validTimestamp(b.checked_in_at))issues.push('缺簽到');
  if(!validTimestamp(b.checked_out_at))issues.push('缺簽退');
  if(!issues.length){
   if(to<=from)issues.push('實際時數待核對');
   if(b.status!=='completed')issues.push('尚未完成');
   if(to>Date.parse(b.end)&&b.billing_verified_end!==b.checked_out_at)issues.push('超時待核實');
  }
  if(terms.self_only&&b.usage_mode?.id==='assisted')issues.push('代工費率待確認');
 }
 return evaluate(terms,to-from,b.actual_sample_count,issues.join('、'));
}
export function validateFees(d){
 for(const i of d.instruments||[]){
  if(i.billing_versions===undefined){need(i.billing_revision===undefined);continue;}
  need(Number.isSafeInteger(i.billing_revision)&&i.billing_revision>=1&&Array.isArray(i.billing_versions)&&i.billing_versions.length>0&&i.billing_versions.length<=256);
  let last='';
  for(const r of i.billing_versions){cleanRule(d,i.id,r);need(r.effective>last);last=r.effective;}
 }
 for(const b of d.bookings){
  for(const key of ['sample_count','actual_sample_count'])if(b[key]!==undefined)recordSamples({},b[key]);
  if(b.billing_verified_end!==undefined)need(b.billing_verified_end===b.checked_out_at&&validTimestamp(b.billing_verified_end)&&b.attendance_corrected);
  const r=b.billing;if(r===undefined)continue;
  need(object(r)&&typeof r.reason==='string'&&typeof r.identity==='string'&&typeof r.user_name==='string'&&typeof r.lab_name==='string');
  if(r.source!==undefined)need(['統一單價','個人例外','實驗室預設','未指定'].includes(r.source));
  if(r.method==='none'){need(r.price===null&&r.base_price===null&&r.reason);continue;}
  validateTerms(r,b.instrument_id);
  if(r.base_price===null)need(r.price===null&&r.reason);
  else need(decimal(r.base_price)&&decimal(r.price)&&r.price===Math.round(Math.round(r.base_price*100)*(10000-Math.round(r.discount*100))/10000)/100);
 }
}
