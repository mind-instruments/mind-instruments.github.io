import {isAfmAttendance} from './attendance.js';
import {recordSamples} from './billing.js';
import {qualifiedOperator,enabled,certificationValid,validatePlanningSlot,reserveRequiredAccessories} from './planning-core.js';
import {validTimestamp} from './dates.js';
import {boxSlots,checkShape,reconcileBox} from './box-inventory.js';
import {setBoxAccess} from './box-access.js';
import {upgradeHandovers} from './handover.js';
import {applyProbeModel,bindProbeModel,probeFields,visibleProbeModels} from './probe-models.js';
// Shared workflow rules. Every mutation runs on a cloned, server-owned snapshot.
const need=(ok,code='invalid_input')=>{if(!ok)throw Error(code);};
const clean=(s,n=2000)=>String(s??'').trim().slice(0,n);
const manage=u=>['system_admin','lab_manager'].includes(u.role);
const owns=(u,lab)=>u.role==='system_admin'||u.role==='lab_manager'&&u.lab_id===lab;
const find=(xs,id)=>{const x=xs.find(x=>x.id===id);need(x,'not_found');return x;};
export const slotsFor=(rows,columns)=>Array.from({length:rows},(_,r)=>Array.from({length:columns},(_,c)=>String.fromCharCode(65+r)+(c+1))).flat();
export function layoutFor(quantity){const size=Math.max(1,Number(quantity)||1),columns=size<=10?size:size>260?20:size>=50?10:Array.from({length:11-Math.ceil(Math.sqrt(size))},(_,n)=>Math.ceil(Math.sqrt(size))+n).find(n=>size%n===0)||10;return {rows:Math.ceil(size/columns),columns};}
export function upgradeWorkflows(d){
 d.mail_jobs||=[];d.attendance_requests||=[];d.stock_movements||=[];d.assets||=[];d.rule_history||=[];d.probe_models||=[];
 d.notification_rules||={checkin_before:15,checkin_close:10,checkin_reminder:5,checkout_reminder:10,escalation:60};
 for(const t of d.probe_tables||[]){t.status||='published';t.revision||=1;t.ordered_quantity??=d.probes.filter(p=>p.table_id===t.id).length;t.received_quantity??=d.probes.filter(p=>p.table_id===t.id).length;t.default_grants||=[];}
 return upgradeHandovers(d);
}
const correctable=b=>['booked','checked_in','no_show','completed','released'].includes(b.status);
const both=x=>!x.kind||x.kind==='both';
const proposed=(x,side)=>both(x)||x.kind===side;
function validateAttendanceTimes(start,end,now){
 for(const value of [start,end])if(value!=null)need(validTimestamp(value)&&Date.parse(value)<=now,'invalid_time');
 if(start&&end){
  const duration=Date.parse(end)-Date.parse(start);
  need(duration>=0&&duration<=24*3600000,'invalid_time');
 }
}
// A released booking keeps its original scheduled end. Compare actual
// attendance only, never the old reservation or unapproved requests.
// A check-in with no departure yet may already start a live session.
// For historical one-sided repairs, check the point now and the whole
// interval when the missing side arrives. Adjacent intervals may touch.
function checkAttendanceOverlap(d,b,start,end,now){
 if(!isAfmAttendance(b)||!start)return;
 const from=Date.parse(start);
 const live=!end&&b.status==='booked'&&now<Date.parse(b.end);
 const until=end?Date.parse(end):live?now+1:from+1;
 if(until<=from)return;
 for(const other of d.bookings){
  if(other.id===b.id||!isAfmAttendance(other)||!other.checked_in_at)continue;
  const s=Date.parse(other.checked_in_at);
  const e=other.checked_out_at?Date.parse(other.checked_out_at):other.status==='checked_in'?Infinity:s+1;
  need(!(s<e&&from<e&&until>s),'attendance_overlap');
 }
}
function attendanceInput(d,b,a,now){
 // Legacy clients submit both timestamps. Never overwrite an existing opposite
 // timestamp on a one-sided repair, even if the other value came from a stale tab.
 let kind=a.kind??(a.start&&a.end?'both':a.start?'checkin':'checkout');
 need(['checkin','checkout','both'].includes(kind));
 if(kind==='both'&&!b.checked_in_at&&!b.checked_out_at)need(!a.kind&&b.checkin_minutes==null,'stale_request');
 if(kind==='both'&&!!b.checked_in_at!==!!b.checked_out_at){
  need(!a.kind,'stale_request');
  if(b.checked_in_at){need(Date.parse(a.start)===Date.parse(b.checked_in_at),'stale_request');kind='checkout';}
  else{need(Date.parse(a.end)===Date.parse(b.checked_out_at),'stale_request');kind='checkin';}
 }else if(kind==='checkin'){
  need(!b.checked_in_at,'stale_request');need(a.end==null&&a.instrument_status==null&&a.usage_mode==null);
 }else if(kind==='checkout'){
  need(!b.checked_out_at,'stale_request');need(a.start==null);
 }
 const pending=d.attendance_requests.filter(x=>x.booking_id===b.id&&x.status==='pending');
 need(!pending.some(x=>kind==='both'||proposed(x,kind)),'duplicate_request');
 const out={kind};
 if(kind!=='checkout'){
  need(validTimestamp(a.start),'invalid_time');out.start=new Date(a.start).toISOString();
 }
 if(kind!=='checkin'){
  need(validTimestamp(a.end),'invalid_time');out.end=new Date(a.end).toISOString();
  const i=find(d.instruments,b.instrument_id);
  need(i.checkout_statuses.some(x=>x.id===a.instrument_status)&&i.modes.some(x=>x.id===a.usage_mode),'checkout_required');
  out.instrument_status=a.instrument_status;out.usage_mode=a.usage_mode;
  if(b.billing?.method==='sample')recordSamples(out,a.sample_count);
 }
 if(kind==='both'){
  out.prior_start=b.checked_in_at||null;out.prior_end=b.checked_out_at||null;
 }
 const from=out.start||b.checked_in_at||pending[0]?.start,to=out.end||b.checked_out_at||pending[0]?.end;
 validateAttendanceTimes(from,to,now);
 checkAttendanceOverlap(d,b,from,to,now);
 return out;
}
function approveAttendance(d,b,x,now){
 need(correctable(b)&&b.user_id===x.user_id&&b.lab_id===x.lab_id&&b.instrument_id===x.instrument_id&&
     (b.operator_id||null)===(x.operator_id||null),'stale_request');
 need(!x.booking_start||x.booking_start===b.start,'stale_request');
 if(both(x)){
  if('prior_start'in x)need((b.checked_in_at||null)===x.prior_start&&(b.checked_out_at||null)===x.prior_end,'stale_request');
 }else need(x.kind==='checkin'?!b.checked_in_at:x.kind==='checkout'&&!b.checked_out_at,'stale_request');
 const start=proposed(x,'checkin')?x.start:b.checked_in_at,end=proposed(x,'checkout')?x.end:b.checked_out_at;
 if(proposed(x,'checkin'))need(start,'invalid_time');
 if(proposed(x,'checkout'))need(end,'invalid_time');
 validateAttendanceTimes(start,end,now);
 checkAttendanceOverlap(d,b,start,end,now);
 x.before=structuredClone(b);
 const i=find(d.instruments,b.instrument_id);
 if(proposed(x,'checkin'))b.checked_in_at=start;
 if(proposed(x,'checkout')){
  const condition=i.checkout_statuses.find(o=>o.id===x.instrument_status),mode=i.modes.find(o=>o.id===x.usage_mode);
  need(condition&&mode,'checkout_required');
  if(b.billing?.method==='sample')recordSamples(b,x.sample_count,true);
  if(b.billing)b.billing_verified_end=end;
  Object.assign(b,{checked_out_at:end,instrument_status:{...condition},usage_mode:{...mode},notes:x.reason});
  if(condition.blocks_booking)i.status='maintenance';
 }
 b.attendance_corrected=true;
 if(start&&end){
  if(b.status==='no_show'){
   const member=find(d.users,b.user_id);member.strikes=Math.max(0,member.strikes-1);
   if(member.strikes<=3&&member.suspension_reason==='no_show')member.suspended_until=null;
   b.penalty_amount=0;
  }
  b.status='completed';
 }else if(start&&b.status==='booked'&&now<Date.parse(b.end)){
  // Only a real, still-authorized live session can start occupying the instrument.
  // A historical correction must never block another booking.
  const member=find(d.users,b.user_id),operator=find(d.users,b.operator_id||b.user_id);
  need(i.status==='available','instrument_unavailable');
  need(enabled(member,now)&&!member.blacklisted_at&&enabled(operator,now)&&!operator.blacklisted_at,'inactive');
  need(!d.bookings.some(o=>o.id!==b.id&&o.instrument_id===b.instrument_id&&o.status==='checked_in'),'previous_session_running');
  const cert=d.certifications.find(c=>c.user_id===b.user_id&&c.instrument_id===i.id);
  need(certificationValid(cert,b.start,Date.parse(b.end)-1),'certification_expired');
  if(b.booking_method)need(b.booking_method===(cert.level==='assisted'?'assisted':'self'),'booking_qualification_changed');
  if(b.booking_method==='assisted')need(b.operator_id,'operator_required');
  if(b.operator_id)need(qualifiedOperator(d,operator,b.instrument_id,b.start,b.end,now),'operator_unqualified');
  validatePlanningSlot(d,member,b.start,b.end,now,b.id,b.instrument_id,{skipApproval:true});
  reserveRequiredAccessories(d,b);
  b.status='checked_in';
 }
}
export function closeAttendanceRequests(d,booking,kind,stamp){
 for(const x of d.attendance_requests||[]){
  if(x.booking_id===booking.id&&x.status==='pending'&&(!x.kind||x.kind===kind||x.kind==='both'))
   Object.assign(x,{status:'cancelled',closed_at:stamp,closure_reason:kind+'_recorded'});
 }
}
export function applyWorkflow(d,u,action,a,now,listedForBox){
 const stamp=new Date(now).toISOString(),id=()=>crypto.randomUUID();
 const catalog=applyProbeModel(d,u,action,a,stamp);if(catalog)return catalog;
 const movement=(p,type,reason,before)=>d.stock_movements.push({id:id(),probe_id:p.id,table_id:p.table_id,instrument_id:p.instrument_id,lab_id:p.lab_id,type,reason:clean(reason),before,after:structuredClone(p),actor_id:u.id,created_at:stamp});
 const metadata=a=>{const out={};for(const k of ['vendor','batch','location','purchase_date','arrival_date'])out[k]=clean(a[k],200);for(const k of ['purchase_date','arrival_date'])need(!out[k]||/^\d{4}-\d{2}-\d{2}$/.test(out[k])&&new Date(out[k]).toISOString().slice(0,10)===out[k]);need(!out.purchase_date||!out.arrival_date||out.arrival_date>=out.purchase_date);for(const k of ['lead_days','safety_stock']){out[k]=Number(a[k]||0);need(Number.isInteger(out[k])&&out[k]>=0&&out[k]<=3650);}return out;};
 // Leaving a unit suspends its position defaults. Do not pre-authorize
 // previous members on new arrivals or items transferred into a box.
 const currentGrants=table=>table.default_grants.filter(id=>table.lab_id&&d.users.some(v=>v.id===id&&v.lab_id===table.lab_id));
 const receive=(table,quantity,price,prefix,positions)=>{need(Number.isInteger(quantity)&&quantity>=0&&table.received_quantity+quantity<=table.ordered_quantity);need(Number.isFinite(price)&&price>=0,'invalid_price');let seq=1;for(let n=0;n<quantity;n++){const slot=positions?.[n]??boxSlots(table).find(s=>!d.probes.some(p=>p.table_id===table.id&&p.slot===s&&p.status!=='retired'));need(slot,'capacity_exceeded');let serial;do{serial=prefix+'-'+String(seq++).padStart(6,'0');}while(d.probes.some(p=>p.serial===serial));const p={id:id(),table_id:table.id,instrument_id:table.instrument_id,serial,slot,model:table.model,lab_id:table.lab_id,price,grants:currentGrants(table),status:'available',condition:'good',holder:null,...(table.price_pending&&{price_pending:true})};d.probes.push(p);movement(p,'receipt','',null);}table.received_quantity+=quantity;};
 function resolveModel(instrument,lab){
   if(a.new_model) {
     need(!a.model_id);
     return applyProbeModel(d,u,'add_probe_model',{...a.new_model,instrument_id:instrument,lab_id:lab},stamp);
   }
   if(!a.model_id)return null;
   const model=visibleProbeModels(d,u).find(m=>m.id===a.model_id);
   need(model,'forbidden');need(model.instrument_id===instrument);
   need(a.model_revision===model.revision,'stale_request');return model;
 }
 switch(action){
 case 'add_probe_table':{
  need(manage(u),'forbidden');
  const lab=u.role==='system_admin'?a.lab_id||null:u.lab_id;
  need(!lab||d.labs.some(l=>l.id===lab));
  const instrument=a.instrument_id||'vero-afm';
  need(d.instruments.some(i=>i.id===instrument),'instrument_not_found');
  const quantity=a.quantity, layout=layoutFor(a.capacity??a.ordered_quantity??quantity);
  const rows=a.rows??layout.rows, columns=a.columns??layout.columns, capacity=a.capacity??rows*columns;
  checkShape(rows,columns,capacity);
  const ordered=a.ordered_quantity??quantity;
  need(Number.isInteger(quantity)&&quantity>=0&&capacity>=quantity,'capacity_exceeded');
  need(Number.isInteger(ordered)&&ordered>=quantity&&ordered<=capacity);
  const prefix=a.prefix||'TIP', price=a.price??0;
  need(clean(a.name,100)&&/^[A-Za-z0-9_-]{1,30}$/.test(prefix));
  const model=resolveModel(instrument,lab);
  const draft=a.draft===true;
  const t={id:id(),name:clean(a.name,100),model:clean(a.model,100),prefix,instrument_id:instrument,lab_id:lab,
    rows,columns,capacity,unit_price:a.price??null,price_pending:a.price==null,status:draft?'draft':'published',...(!draft&&{published_at:stamp}),revision:1,
    ordered_quantity:ordered,received_quantity:0,default_grants:[],created_by:u.id,created_at:stamp,
    ...probeFields(a),...metadata({...model,...a}),...probeFields({...model,...a},['supplier_phone'])};
  setBoxAccess(d,u,t,a);
  if(model)bindProbeModel(d,t,model);
  const positions=a.occupied_slots;
  if(positions!==undefined)need(Array.isArray(positions)&&positions.length===quantity&&new Set(positions).size===quantity&&positions.every(s=>boxSlots(t).includes(s)));
  d.probe_tables.push(t);receive(t,quantity,price,prefix,positions);return t;
 }
 case 'edit_probe_table':case 'publish_probe_table':case 'receive_probe_table':case 'table_permissions':{
  const t=find(d.probe_tables,a.id);need(owns(u,t.lab_id),'forbidden');need(a.revision===t.revision,'stale_request');
  if(action==='edit_probe_table'){
    need(clean(a.name,100));
    setBoxAccess(d,u,t,a);
    if(a.price!==undefined){
      need(Number.isFinite(a.price)&&a.price>=0,'invalid_price');
      for(const p of d.probes.filter(p=>p.table_id===t.id&&p.price_pending)){p.price=a.price;delete p.price_pending;p.price_revision=(p.price_revision??0)+1;}
      t.price_pending=false;
    }
    if(a.capacity!==undefined)reconcileBox(d,t,a,receive,movement);
    const updated={...t,...a};
    Object.assign(t,{name:clean(a.name,100),...metadata(updated),...probeFields(updated,['supplier_phone'])});
    if(a.model_id||a.new_model)bindProbeModel(d,t,resolveModel(t.instrument_id,t.lab_id));
    else if(!t.model_id || a.model_id==='') {
      if(a.model_id===''){delete t.model_id;delete t.model_revision;}
      Object.assign(t,probeFields(updated));
    }
    if(a.price!==undefined){need(Number.isFinite(a.price)&&a.price>=0,'invalid_price');t.unit_price=a.price;}
  }
  if(action==='publish_probe_table'){t.status='published';t.published_at??=stamp;}
  if(action==='receive_probe_table')receive(t,a.quantity,a.price,t.prefix||'ITEM');
  if(action==='table_permissions'&&t.take_access)throw Error('box_restricted');
  if(action==='table_permissions'&&a.mode!==undefined){
   need(['original','restricted'].includes(a.mode));
   if(a.mode==='original')delete t.allowed_signers;
   else{
    need(Array.isArray(a.user_ids));
    const ids=[...new Set(a.user_ids)];
    for(const id of ids){
     const member=find(d.users,id);
     need(!t.lab_id||member.lab_id===t.lab_id,'wrong_lab');
     need(member.lab_id&&member.status==='approved'&&!member.blacklisted_at,'inactive');
    }
    t.allowed_signers=ids;
   }
  }else if(action==='table_permissions'){need(Array.isArray(a.user_ids));for(const member of a.user_ids)need(find(d.users,member).lab_id===t.lab_id,'wrong_lab');t.default_grants=[...new Set(a.user_ids)];for(const p of d.probes.filter(p=>p.table_id===t.id&&p.lab_id===t.lab_id&&(!a.probe_ids||a.probe_ids.includes(p.id))))p.grants=[...t.default_grants];}
  t.revision++;return t;
 }
 case 'stock_adjustment':{
  const p=find(d.probes,a.id);need(owns(u,p.lab_id),'forbidden');need(clean(a.reason),'reason_required');need(p.status!=='in_use','probe_unavailable');const before=structuredClone(p);
  if(a.kind==='lost'){need(p.status!=='retired');p.status='retired';p.condition='damaged';}
  else if(a.kind==='transfer'){for(const usage of d.usages.filter(x=>x.probe_id===p.id)){usage.lab_id??=p.lab_id;usage.instrument_id??=p.instrument_id;usage.model??=p.model;}const t=find(d.probe_tables,a.table_id);need(owns(u,t.lab_id),'forbidden');need(t.instrument_id===p.instrument_id&&t.model===p.model);need(boxSlots(t).includes(a.slot));need(!d.probes.some(x=>x.id!==p.id&&x.table_id===t.id&&x.slot===a.slot&&x.status!=='retired'),'duplicate_probe');if(p.lab_id!==t.lab_id){delete p.view_access;delete p.take_access;}
   Object.assign(p,{table_id:t.id,slot:a.slot,lab_id:t.lab_id,grants:currentGrants(t)});}
  else need(false);movement(p,a.kind,a.reason,before);return p;
 }
 case 'correct_probe':{
  const p=find(d.probes,a.id),target=find(d.probes,a.target_id);need(owns(u,p.lab_id)&&owns(u,target.lab_id),'forbidden');need(d.probe_tables.some(t=>t.id===target.table_id&&t.status==='published'),'table_required');need(listedForBox(d.probe_tables.find(t=>t.id===target.table_id),p.holder,target),'box_restricted');need(p.status==='in_use'&&target.status==='available'&&target.condition==='good'&&!target.holder&&p.lab_id===target.lab_id&&p.instrument_id===target.instrument_id,'probe_unavailable');need(clean(a.reason),'reason_required');const usage=d.usages.find(x=>x.probe_id===p.id&&!x.returned_at);need(usage);const before=structuredClone(p);usage.returned_at=stamp;usage.correction_reason=clean(a.reason);usage.corrected_by=u.id;d.usages.push({id:id(),probe_id:target.id,user_id:p.holder,actor_id:u.id,taken_at:usage.taken_at,recorded_at:stamp,corrects:usage.id,instrument_id:target.instrument_id,lab_id:target.lab_id,model:target.model,returned_at:null});target.holder=p.holder;target.status='in_use';p.holder=null;p.status='available';movement(p,'correction',a.reason,before);movement(target,'correction',a.reason,null);return p;
 }
 case 'assign_operator':{
  const b=find(d.bookings,a.id),operator=find(d.users,a.operator_id);need(owns(u,b.lab_id),'forbidden');need(b.booking_method==='assisted'&&['pending','booked'].includes(b.status));need(qualifiedOperator(d,operator,b.instrument_id,b.start,b.end,now),'operator_unqualified');b.operator_id=operator.id;return b;
 }
 case 'request_attendance':{
  const b=find(d.bookings,a.id);
  need(b.user_id===u.id||b.operator_id===u.id,'forbidden');
  need(Date.parse(b.start)<=now,'invalid_time');need(correctable(b),'stale_request');need(clean(a.reason),'reason_required');
  const fields=attendanceInput(d,b,a,now);
  const x={id:id(),booking_id:b.id,booking_start:b.start,instrument_id:b.instrument_id,user_id:b.user_id,operator_id:b.operator_id||null,
   requested_by:u.id,lab_id:b.lab_id,...fields,reason:clean(a.reason),status:'pending',created_at:stamp};
  d.attendance_requests.push(x);return x;
 }
 case 'approve_attendance':case 'reject_attendance':{
  const x=find(d.attendance_requests,a.id),b=find(d.bookings,x.booking_id);
  need(owns(u,x.lab_id)&&![x.user_id,x.requested_by,x.operator_id,b.operator_id].includes(u.id),'forbidden');
  need(x.status==='pending','stale_request');need(clean(a.reason),'reason_required');
  x.review_reason=clean(a.reason);x.reviewed_by=u.id;x.reviewed_at=stamp;x.status=action==='approve_attendance'?'approved':'rejected';
  if(x.status==='approved')approveAttendance(d,b,x,now);
  return x;
 }
 case 'notification_rules':{
  need(u.role==='system_admin','forbidden');const r={};for(const k of ['checkin_before','checkin_close','checkin_reminder','checkout_reminder','escalation']){need(Number.isInteger(a[k])&&a[k]>=0&&a[k]<=1440);r[k]=a[k];}need(r.checkin_reminder<r.checkin_close&&r.escalation>r.checkout_reminder);d.notification_rules=r;return {id:'notifications',...r};
 }
 default:return undefined;
 }
}
