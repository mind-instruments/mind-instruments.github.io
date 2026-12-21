import {lockBilling} from './billing.js';
import {certificationValid,notice,validatePlanningSlot,bookingExtras,requireBookingReviewers} from './planning-core.js';
import {priced} from './pricing.js';
import {currentBookingCertification,LEGACY_WEEKLY,instrumentAdmin,usesPreferences,instrumentFor} from './resources.js';

export const PLD=LEGACY_WEEKLY; // Compatibility for old requests missing an instrument.
const DAY=86400000,HOUR=3600000,groups=['博士生','碩士生','專題生'];
const need=(ok,code='invalid_input')=>{if(!ok)throw Error(code);};
const stamp=n=>new Date(n).toISOString();
const midnight=id=>Date.parse(id+'T00:00:00+08:00');
export const localDay=n=>stamp(n+8*HOUR).slice(0,10);
export function weekMonday(now=Date.now()){
 const n=midnight(localDay(now)),offset=(new Date(n+8*HOUR).getUTCDay()+6)%7;
 return localDay(n-offset*DAY);
}
export function weekSlots(id){
 const first=midnight(id)+DAY;
 return Array.from({length:21},(_,k)=>{
  const day=first+Math.floor(k/3)*DAY,part=k%3;
  return {key:String(k),day:localDay(day),part,start:stamp(day+[9,16,24][part]*HOUR),end:stamp(day+[16,24,33][part]*HOUR)};
 });
}
const manager=(d,u,instrumentId)=>instrumentAdmin(u,instrumentFor(d,instrumentId));
const scope=w=>w.instrument_id??LEGACY_WEEKLY;
const belongs=(w,instrumentId)=>scope(w)===instrumentId;
const activeWeek=(d,w)=>usesPreferences(instrumentFor(d,scope(w)));
const open=(w,s)=>s.part!==2||w.nights.includes(s.day);
const count=(w,id)=>Object.values(w.assignments).filter(x=>x===id).length;
const limit=(w,id)=>w.roster.find(r=>r.user_id===id)?.limit??0;
const availableUser=(d,u,now)=>u?.status==='approved'&&!u.blacklisted_at&&(!u.suspended_until||Date.parse(u.suspended_until)<=now)&&(['system_admin','lab_manager'].includes(u.role)||u.can_book);
function eligible(d,id,s,now,instrumentId){
 const u=d.users.find(u=>u.id===id),cert=currentBookingCertification(d,id,instrumentId,now);
 return availableUser(d,u,now)&&certificationValid(cert,s.start,stamp(Date.parse(s.end)-1))&&instrumentFor(d,instrumentId)?.status==='available';
}
function rotatedRoster(d,id,instrumentId=LEGACY_WEEKLY){
 const last=(d.pld_weeks||[]).filter(w=>belongs(w,instrumentId)&&w.id<id).sort((a,b)=>b.id.localeCompare(a.id))[0];
 if(!last)return [];
 const weeks=Math.round((midnight(id)-midnight(last.id))/(7*DAY));
 return groups.flatMap(group=>{const all=last.roster.filter(r=>r.group===group),n=weeks%(all.length||1);return structuredClone([...all.slice(n),...all.slice(0,n)]);});
}
function newWeek(d,id,instrumentId){
 const instrument=instrumentFor(d,instrumentId);
 const [h,m]=(instrument.preference_deadline||'18:00').split(':').map(Number);
 return {id,instrument_id:instrumentId,revision:0,roster:rotatedRoster(d,id,instrumentId),phase:'open',nights:[],preferences:{},assignments:{},locked:[],wait:[],deadline:stamp(midnight(id)+h*HOUR+m*60000),offer_minutes:instrument.offer_minutes??60};
}
export function pldSnapshot(d,u,now=Date.now()){
 if(!availableUser(d,u,now))return {weeks:[],people:[]};
 const views=d.instruments.filter(usesPreferences).map(i=>[i.id,weekView(d,u,i.id,now)]);
 // Keep the original snapshot shape for already-open clients without duplicating weeks.
 const by_instrument=Object.fromEntries(views);
 const primary=by_instrument[LEGACY_WEEKLY]||{manager:false,weeks:[],people:[]};
 delete by_instrument[LEGACY_WEEKLY];
 return {...primary,by_instrument};
}
function weekView(d,u,instrumentId,now){
 const admin=manager(d,u,instrumentId);
 return {instrument_id:instrumentId,manager:admin,personalEligible:!!currentBookingCertification(d,u.id,instrumentId,now),people:admin?d.users.filter(v=>availableUser(d,v,now)&&currentBookingCertification(d,v.id,instrumentId,now)).map(({id,name})=>({id,name})):[],
  weeks:(d.pld_weeks||[]).filter(w=>belongs(w,instrumentId)).map(w=>admin?structuredClone(w):{
   id:w.id,instrument_id:instrumentId,revision:w.revision,phase:w.phase,deadline:w.deadline,nights:w.nights,roster:w.roster.filter(r=>r.user_id===u.id),preferences:{[u.id]:w.preferences[u.id]},
   assignments:Object.fromEntries(Object.entries(w.assignments).filter(([k,v])=>w.phase==='published'||v===u.id&&w.locked.includes(k)).map(([k,v])=>[k,v===u.id?v:'occupied'])),
   held:w.wait.filter(x=>x.status==='offered').map(x=>x.slot),wait:w.wait.filter(x=>x.user_id===u.id)
  })};
}
function canSchedule(d,w,id,s,now,exclude){
 if(!eligible(d,id,s,now,scope(w))||Date.parse(s.start)<=now)return false;
 try{validatePlanningSlot(d,d.users.find(u=>u.id===id),s.start,s.end,now,exclude,scope(w),{skipApproval:true});return !d.bookings.some(b=>b.id!==exclude&&b.instrument_id===scope(w)&&['pending','booked','checked_in'].includes(b.status)&&Date.parse(b.start)<Date.parse(s.end)&&Date.parse(b.end)>Date.parse(s.start));}catch{return false;}
}
// An allocated weekly slot keeps the weekly certification and quota checks.
// It is not a direct hourly booking, even when the instrument mode changes.
export function validateWeeklyApproval(d,b,now){
 const w=d.pld_weeks?.find(w=>belongs(w,b.instrument_id)&&w.id===b.pld_week);
 const s=w&&weekSlots(w.id).find(x=>x.key===b.pld_slot);
 need(w?.phase==='published'&&s&&open(w,s)&&w.assignments[s.key]===b.user_id&&s.start===b.start&&s.end===b.end,'stale_request');
 need(canSchedule(d,w,b.user_id,s,now,b.id),'pld_conflict');
}
// A renewal must not revive an invitation that lapsed before the next scheduler run.
export function updateCertifiedOffers(previous,d,users,now,instrumentId){
 if(!users.size)return;
 let expired=false;
 for(const w of d.pld_weeks||[]){
  if(scope(w)!==instrumentId||w.phase!=='published')continue;
  const offers=w.wait.filter(x=>x.status==='offered'&&users.has(x.user_id));
  if(!offers.length)continue;
  const slots=weekSlots(w.id);
  let changed=false;
  for(const offer of offers){
   const s=slots.find(s=>s.key===offer.slot);
   if(s&&Date.parse(offer.expires_at)>now&&eligible(previous,offer.user_id,s,now,scope(w))&&eligible(d,offer.user_id,s,now,scope(w)))continue;
   offer.status='expired';changed=true;
  }
  if(changed){w.revision++;expired=true;}
 }
 if(expired)reconcilePld(d,now,instrumentId);
}
// Keep a live invitation reserved during a temporary switch to direct booking.
// Expose only the interval and expiry to the calendar, never the invitee.
export function pausedHolds(d,id){
 const holds=[];
 for(const w of d.pld_weeks||[]){
  if((id&&scope(w)!==id)||activeWeek(d,w)||w.phase!=='published')continue;
  const offered=w.wait.filter(x=>x.status==='offered');
  if(!offered.length)continue;
  const slots=weekSlots(w.id);
  for(const x of offered){
   const s=slots.find(s=>s.key===x.slot);
   if(s)holds.push({instrument_id:scope(w),start:s.start,end:s.end,status:'offered',expires_at:x.expires_at});
  }
 }
 return holds;
}
export function reconcilePld(d,now,onlyInstrument){
 const monday=weekMonday(now);
 for(const i of d.instruments.filter(usesPreferences)){
  if(onlyInstrument&&i.id!==onlyInstrument)continue;
  const weeks=(d.pld_weeks||[]).filter(w=>belongs(w,i.id));
  if(!weeks.length||weeks.some(w=>w.id===monday))continue;
  const previous=weeks.filter(w=>w.id<monday).sort((a,b)=>b.id.localeCompare(a.id))[0];
  if(!previous)continue;
  const week=newWeek(d,monday,i.id);
  if(!i.preference_deadline)week.deadline=stamp(midnight(monday)+Date.parse(previous.deadline)-midnight(previous.id));
  if(!i.offer_minutes)week.offer_minutes=previous.offer_minutes;
  week.revision=1;d.pld_weeks.push(week);
 }
 for(const w of d.pld_weeks||[]){
  if((onlyInstrument&&scope(w)!==onlyInstrument)||!activeWeek(d,w)||w.phase!=='published'||midnight(w.id)+9*DAY<now)continue;
  let changed=false;
  for(const s of weekSlots(w.id)){
   const key=s.key,owner=w.assignments[key];
   const live=d.bookings.find(b=>b.instrument_id===scope(w)&&b.pld_week===w.id&&b.pld_slot===key&&['pending','booked','checked_in','completed','no_show'].includes(b.status));
   if(live){if(owner!==live.user_id){w.assignments[key]=live.user_id;changed=true;}continue;}
   if(owner){delete w.assignments[key];changed=true;}
   const waiting=w.wait.filter(x=>x.slot===key&&['waiting','offered'].includes(x.status));
   if(!waiting.length)continue;
   let held=false;
   for(const entry of waiting.filter(x=>x.status==='offered')){
    if(Date.parse(entry.expires_at)<=now||!open(w,s)||count(w,entry.user_id)>=limit(w,entry.user_id)||!canSchedule(d,w,entry.user_id,s,now)){
     entry.status='expired';changed=true;
    }else held=true;
   }
   if(held||!open(w,s))continue;
   const rank=id=>w.roster.findIndex(r=>r.user_id===id);
   const next=waiting.filter(x=>x.status==='waiting'&&count(w,x.user_id)<limit(w,x.user_id)&&canSchedule(d,w,x.user_id,s,now)).sort((a,b)=>count(w,a.user_id)-count(w,b.user_id)||rank(a.user_id)-rank(b.user_id))[0];
   if(next){next.status='offered';next.expires_at=stamp(Math.min(Date.parse(s.start),now+w.offer_minutes*60000));changed=true;
    notice(d,next.user_id,'pld_offer',next.id,instrumentFor(d,scope(w)).name+' 候補邀請 '+s.day+' '+['09–16','16–24','24–09'][s.part]+'，請於 '+new Date(next.expires_at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'})+' 前回覆。',now);}
  }
  if(changed)w.revision++;
 }
}
export function pldCommand(d,u,action,a,now,ctx){
 const id=a.week,instrumentId=a.instrument_id??LEGACY_WEEKLY,instrument=instrumentFor(d,instrumentId);
 need(usesPreferences(instrument),'invalid_booking_mode');
 need(typeof id==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(id)&&Number.isFinite(midnight(id))&&weekMonday(midnight(id))===id);
 d.pld_weeks??=[];let w=d.pld_weeks.find(x=>belongs(x,instrumentId)&&x.id===id);
 const admin=manager(d,u,instrumentId),slots=weekSlots(id),slot=k=>{const s=slots.find(s=>s.key===k);need(s);return s;};
 if(!w){need(action==='pld_setup'&&admin,'forbidden');w=newWeek(d,id,instrumentId);d.pld_weeks.push(w);}
 const respondingToOffer=action==='pld_claim'||action==='pld_decline';
 if(respondingToOffer&&a.offer_id!==undefined){
  const invitation=w.wait.find(x=>x.id===a.offer_id&&x.slot===a.slot&&x.user_id===u.id);
  need(invitation?.status==='offered'&&Date.parse(invitation.expires_at)>now,'pld_offer_inactive');
 }
 need(w.revision===a.revision,'stale_request');
 const before={...w.assignments},published=w.phase==='published',key=a.slot,s=key!==undefined?slot(key):null;
 if(['pld_setup','pld_preview','pld_publish','pld_assign'].includes(action))need(admin,'forbidden');
 if(action==='pld_setup'){
  need(Array.isArray(a.roster)&&a.roster.length<=500&&new Set(a.roster.map(r=>r.user_id)).size===a.roster.length);
  for(const r of a.roster)need(d.users.some(x=>x.id===r.user_id)&&groups.includes(r.group)&&Number.isInteger(r.limit)&&r.limit>=0&&r.limit<=21);
  const roster=groups.flatMap(g=>a.roster.filter(r=>r.group===g).map(({user_id,group,limit})=>({user_id,group,limit})));
  need(Array.isArray(a.nights)&&a.nights.every(day=>slots.some(s=>s.day===day)));
  need(Object.entries(w.assignments).every(([k,owner])=>(slot(k).part!==2||a.nights.includes(slot(k).day))&&roster.some(r=>r.user_id===owner)),'pld_resolve_assigned');
  need(Number.isFinite(Date.parse(a.deadline))&&localDay(Date.parse(a.deadline))===id);
  need(Number.isInteger(a.offer_minutes)&&a.offer_minutes>=1&&a.offer_minutes<=1440);
  if(!published)w.phase='open';
  Object.assign(w,{roster,nights:[...new Set(a.nights)],deadline:stamp(Date.parse(a.deadline)),offer_minutes:a.offer_minutes});
 }else if(action==='pld_preferences'){
  need(availableUser(d,u,now)&&currentBookingCertification(d,u.id,instrumentId,now),'instrument_access');
  need(!published&&localDay(now)===id&&now<Date.parse(w.deadline),'pld_closed');
  need(limit(w,u.id)>0,'instrument_access');need(Number.isInteger(a.total)&&a.total>=0&&a.total<=21&&Array.isArray(a.ranks)&&new Set(a.ranks).size===a.ranks.length&&a.ranks.length<=21);
  need(a.ranks.every(k=>open(w,slot(k))&&eligible(d,u.id,slot(k),now,instrumentId)),'instrument_access');
  w.preferences[u.id]={total:a.total,ranks:a.ranks};w.phase='open';
 }else if(action==='pld_preview'){
  need(!published,'pld_closed');
  w.assignments=Object.fromEntries(Object.entries(before).filter(([k])=>w.locked.includes(k)));
  for(let round=0;round<21;round++){
   let any=false;for(const r of w.roster){const pref=w.preferences[r.user_id];if(!pref||count(w,r.user_id)>=Math.min(r.limit,pref.total))continue;
    const k=pref.ranks.find(k=>!w.locked.includes(k)&&!w.assignments[k]&&open(w,slot(k))&&canSchedule(d,w,r.user_id,slot(k),now));
    if(k!==undefined){w.assignments[k]=r.user_id;any=true;}
   }if(!any)break;
  }w.phase='preview';
 }else if(action==='pld_assign'){
  need(Array.isArray(a.changes)&&a.changes.length>0&&a.changes.length<=21&&new Set(a.changes.map(x=>x.slot)).size===a.changes.length);
  for(const change of a.changes){const s=slot(change.slot);need(open(w,s)&&Date.parse(s.start)>now,'pld_closed');
   if(change.user_id){need(w.roster.some(r=>r.user_id===change.user_id)&&eligible(d,change.user_id,s,now,instrumentId),'instrument_access');w.assignments[s.key]=change.user_id;}
   else delete w.assignments[s.key];if(!w.locked.includes(s.key))w.locked.push(s.key);
  }
 }else if(action==='pld_publish'){need(w.phase==='preview'&&now>=Date.parse(w.deadline),'pld_preview_required');w.phase='published';}
 else{
  need(published&&s&&open(w,s)&&Date.parse(s.start)>now,'pld_closed');
  const offer=w.wait.find(x=>x.slot===key&&x.status==='offered');
  if(action==='pld_wait'){
   need(w.assignments[key]&&w.assignments[key]!==u.id&&eligible(d,u.id,s,now,instrumentId)&&limit(w,u.id)>0,'instrument_access');
   need(!w.wait.some(x=>x.slot===key&&x.user_id===u.id&&['waiting','offered'].includes(x.status)),'duplicate_request');
   w.wait.push({id:crypto.randomUUID(),slot:key,user_id:u.id,status:'waiting'});
  }else if(action==='pld_decline'){need(offer?.user_id===u.id,'forbidden');offer.status='declined';}
  else if(action==='pld_release'){need(w.assignments[key]===u.id,'forbidden');delete w.assignments[key];}
  else if(action==='pld_claim'){
   need(!w.assignments[key]&&(!offer||offer.user_id===u.id&&Date.parse(offer.expires_at)>now),'pld_held');
   need(count(w,u.id)<limit(w,u.id),'pld_limit');need(canSchedule(d,w,u.id,s,now),'instrument_access');
   w.assignments[key]=u.id;if(offer)offer.status='accepted';
  }else throw Error('invalid_input');
 }
 if(!published&&action==='pld_assign'){
  for(const change of a.changes){
   const k=change.slot;if(before[k]===w.assignments[k])continue;
   for(const person of [before[k],w.assignments[k]].filter(Boolean))notice(d,person,'pld_manual',instrumentId+'|'+id+'|'+w.revision+'|'+k,instrument.name+' 公布前人工調整：'+slot(k).day+' '+['09–16','16–24','24–09'][slot(k).part]+(w.assignments[k]===person?' 已指定給您。':' 已釋出。'),now);
  }
 }
 if(w.phase==='published'){
  const dirty=slots.filter(s=>published?before[s.key]!==w.assignments[s.key]:!!w.assignments[s.key]);
  for(const s of dirty){const old=published&&before[s.key];if(!old)continue;
   const b=d.bookings.find(b=>b.instrument_id===instrumentId&&b.pld_week===id&&b.pld_slot===s.key&&['booked','pending'].includes(b.status)&&b.user_id===old);
   need(b,'stale_request');const synced=b.status==='booked';Object.assign(b,{status:'cancelled',cancelled_by:u.id,cancelled_at:stamp(now)});if(synced)ctx.queueCalendar(d,b,ctx.calendarMode,stamp(now));else b.calendar_status='not_required';
   notice(d,old,'pld_change',b.id+'cancel',instrument.name+' 原時段已釋出或調整：'+s.day+' '+['09–16','16–24','24–09'][s.part],now);
  }
   const batches=new Map();
  for(const s of dirty){const owner=w.assignments[s.key];if(!owner)continue;
   need(canSchedule(d,w,owner,s,now),'pld_conflict');
   const user=d.users.find(x=>x.id===owner),pricing=priced(d,user,ctx.rulesFor(d,user,instrumentId).hourly_rate);
   const b={...bookingExtras(d,user,{...s,instrument_id:instrumentId},now),id:crypto.randomUUID(),pld_week:id,pld_slot:s.key,instrument_id:instrumentId,instrument_name:instrument.name,user_id:owner,lab_id:user.lab_id,booking_method:'self',qualification_at_booking:d.certifications.find(c=>c.instrument_id===instrumentId&&c.user_id===owner).level,start:s.start,end:s.end,status:'booked',purpose:instrument.name,approved_by:admin?u.id:w.published_by,responsible_id:admin?u.id:w.published_by,created_at:stamp(now),pricing,hourly_rate:pricing.amount};
   lockBilling(d,user,b,action==='pld_claim'&&owner===u.id?a:{});
   if(instrument.review_required){
    requireBookingReviewers(d,b,now);
    b.status='pending';b.calendar_status='awaiting_approval';
    delete b.approved_by;delete b.responsible_id;
    if(!batches.has(owner))batches.set(owner,b.id);
    b.approval_batch=batches.get(owner);
    d.bookings.push(b);
   }else{
    d.bookings.push(b);ctx.queueCalendar(d,b,ctx.calendarMode,stamp(now));
    notice(d,owner,'pld_change',b.id,instrument.name+' 預約已確認：'+s.day+' '+['09–16','16–24','24–09'][s.part],now);
   }
   for(const x of w.wait.filter(x=>x.slot===s.key&&x.status==='offered'))x.status=x.user_id===owner?'accepted':'waiting';
  }
  if(!published)w.published_by=u.id;
 }
 w.revision++;reconcilePld(d,now,instrumentId);
 d.audit.unshift({id:crypto.randomUUID(),action,instrument_id:instrumentId,entity_id:id,actor_id:u.id,user_id:u.id,lab_id:u.lab_id,created_at:stamp(now),detail:{before,after:{...w.assignments},changes:a.changes,revision:w.revision}});
 return {id,instrument_id:instrumentId,revision:w.revision,phase:w.phase};
}
export {rotatedRoster};
