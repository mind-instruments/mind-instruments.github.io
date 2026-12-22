import {bulletinProjection,bulletinAction,bulletinCommand} from './bulletins.js';
import {lockBilling,recordSamples,saveTariff} from './billing.js';
import {stockProjection,stockCommand,guardConvertedStock,setBoxCategory} from './consumables.js';
import {validateWeeklyApproval,pldCommand,pldSnapshot,reconcilePld,pausedHolds,updateCertifiedOffers} from './pld.js';
import {boxSlots} from './box-inventory.js';
import {boxInventory,canTakeItem,canViewItem,listedForBox,purchaseAllowed,setBoxAccess,filterBoxHistory} from './box-access.js';
import {refreshPendingProbeQuotes,updateProbePrice,projectProbeFees,lockProbeCharge,checkProbeQuote} from './probe-prices.js';
import {priced,feeCategories,pricingCommand} from './pricing.js';
import {importHistory} from './history-import.js';
import {validTimestamp} from './dates.js';
import {notice,validateEarlyArrival,releaseBufferUntil,validatePlanningSlot,operatorLevel,operatorAuthorized,bookingExtras,assertAcknowledged,planningSnapshot,afterPlanningMutation,dateException,mayCertify,canApprove,reviewCandidates,reviewRow,requireBookingReviewers,certificationValid,reserveRequiredAccessories} from './planning-core.js';
import {applyPlanning,previewPlanning,reconcilePlanning,refreshWaitlist,reviewWaitlistEligibility,reviewExpiredHolds} from './planning-actions.js';
import {applyHandover,handoverSnapshot,historyAccess,bookingAccount} from './handover.js';
import {attendanceRevision,attendanceTimes,attendanceSettings,isAfmAttendance} from './attendance.js';
import {applyWorkflow, slotsFor,closeAttendanceRequests} from './workflows.js';
import {visibleProbeModels} from './probe-models.js';
import { DEFAULT_INSTRUMENT, defaultInstrument, upgradeData, resourceId, instrumentFor, instrumentAdmin, instrumentAccess, usesPreferences, bookingEpoch, bookingTargetId, configureInstrument, openingPolicy, openingStage, openingDayOffset, validatedOpeningPolicy, instrumentView, certificationLevels, certificationFor, qualification, bookingMethod, currentBookingCertification } from './resources.js';
// Authoritative mutations execute on the server; the browser reuses validation for feedback.
export const HOUR = 3600000;
export const active = (u, now = Date.now()) => u?.status === 'approved' && !u.blacklisted_at && (!u.suspended_until || +new Date(u.suspended_until) <= now);
import {moveUnit,unitChange} from './unit-change.js';
export const system = u => u?.role === 'system_admin';
export const manager = u => ['system_admin', 'lab_manager'].includes(u?.role);
export const manages = (u, target) => system(u) || (u?.role === 'lab_manager' && target?.lab_id === u.lab_id && ['user','instrument_manager'].includes(target.role));
export const labAccess = (u, lab) => system(u) || (u?.role === 'lab_manager' && lab === u.lab_id);
export const occupied = b => ['booked', 'checked_in'].includes(b.status);
const fail = code => { throw new Error(code); };
const need = (ok, code = 'forbidden') => { if (!ok) fail(code); };
const uid = () => crypto.randomUUID();
const text = (s, max = 2000) => String(s ?? '').trim().slice(0, max);
export const dateKey = (d = new Date()) => new Date(+new Date(d) + 8 * HOUR).toISOString().slice(0, 10);
export const plusDays = (d, n) => dateKey(new Date(+new Date(`${d}T12:00:00+08:00`) + n * 24 * HOUR));
export function cleanName(value){
 need(typeof value==='string'&&value.trim().length>0&&value.trim().length<=100&&!/[\u0000-\u001f\u007f]/.test(value),'invalid_name');
 return value.trim().replace(/\s+/gu,' ');
}
function labName(d,value,exclude){
 const name=cleanName(value),key=x=>x.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();
 need(!d.labs.some(l=>!l.deleted_at&&l.id!==exclude&&key(l.name)===key(name)),'lab_duplicate');
 return name;
}
export function registrationLab(data,body){
 if(body.lab_id==='+new')return {lab_id:null,requested_lab_name:labName(data,body.new_lab_name)};
 need(data.labs.some(l=>!l.deleted_at&&l.id===body.lab_id),'invalid_input');
 return {lab_id:body.lab_id};
}
export function seed(now = Date.now()) {
  const mk = (id, name, role, lab, level = 'basic') => ({ id, name, role, lab_id: lab, level, status: 'approved', can_book: true, can_take: true, strikes: 0 });
  const users = [mk('admin', '系統管理者', 'system_admin', 'center', 'advanced'), mk('manager-a', '實驗室 A 代表', 'lab_manager', 'lab-a', 'advanced'), mk('user-a', '使用者 A', 'user', 'lab-a'), mk('manager-b', '實驗室 B 代表', 'lab_manager', 'lab-b', 'advanced'), mk('user-b', '使用者 B', 'user', 'lab-b', 'advanced')];
  let day = plusDays(dateKey(now), 1);
  while ([0, 6].includes(new Date(`${day}T12:00:00+08:00`).getUTCDay())) day = plusDays(day, 1);
  const probes = ['A1', 'A2', 'A3', 'B1', 'B2', 'C1'].map((slot, i) => ({ id: `probe-${i + 1}`, serial: `OPUS-${String(i + 1).padStart(6, '0')}`, slot, model: 'OPUS Silicon Tip', lab_id: i < 3 ? 'lab-a' : i === 3 ? 'lab-b' : null, price: 1000, status: i === 0 ? 'in_use' : 'available', condition: 'good', holder: i === 0 ? 'user-a' : null, grants: i < 3 ? ['user-a'] : i === 3 ? ['user-b'] : [] }));
  probes.forEach(p => p.table_id = 'table-opus');
  return { version: 2, instruments:[defaultInstrument()], certifications:users.map(u=>({id:uid(),user_id:u.id,instrument_id:DEFAULT_INSTRUMENT,level:u.level,certified_by:'admin',certified_at:new Date(now).toISOString(),revision:1})), users, labs: [{ id: 'center', name: '奈微與材料科技中心' }, { id: 'lab-a', name: '實驗室 A' }, { id: 'lab-b', name: '實驗室 B' }], probe_tables: [{ id: 'table-opus', name: 'OPUS Silicon Tip', model: 'OPUS Silicon Tip', lab_id: null, rows: 4, columns: 6, created_by: 'admin', created_at: new Date(now).toISOString() }], probes,
    bookings: [{ id: uid(), user_id: 'user-a', lab_id: 'lab-a', start: `${day}T10:00:00+08:00`, end: `${day}T11:00:00+08:00`, purpose: '表面形貌量測 / Surface topography', status: 'booked', approved_by: 'manager-a', responsible_id: 'manager-a', calendar_status: 'simulated', hourly_rate: null, created_at: new Date(now).toISOString() }],
    purchases: [], extensions: [], usages: [{ id: uid(), probe_id: 'probe-1', user_id: 'user-a', actor_id: 'manager-a', taken_at: new Date(now).toISOString(), returned_at: null }], audit: [], calendar_jobs: [],
    rules: { global: { start_hour: 9, end_hour: 19, max_hours: 4, weekend: 'advanced', evening: 'advanced', extension_role: 'lab_manager', hourly_rate: null }, labs: {} } };
}
export function rulesFor(d, user, instrumentId=DEFAULT_INSTRUMENT) {
  const custom=instrumentFor(d,instrumentId)?.rules;const g = {...d.rules.global,...custom}, l = d.rules.labs[user.lab_id];if(d.rules.global.extension_role==='system_admin')g.extension_role='system_admin';
  if (!l) return { ...g };
  const rank = { all: 0, advanced: 1, closed: 2 };
  return { ...g, ...l, start_hour: Math.max(g.start_hour, l.start_hour), end_hour: Math.min(g.end_hour, l.end_hour), max_hours: Math.min(g.max_hours, l.max_hours), weekend: rank[g.weekend] >= rank[l.weekend] ? g.weekend : l.weekend, evening: rank[g.evening] >= rank[l.evening] ? g.evening : l.evening, extension_role: g.extension_role === 'system_admin' ? 'system_admin' : l.extension_role, hourly_rate: g.hourly_rate };
}
function validateUse(d,user,start,end,now,instrumentId,extension=false){
  need(active(user,now)&&(manager(user)||user.can_book),'inactive');
  const i=instrumentFor(d,instrumentId);need(i,'instrument_not_found');need(i.status==='available','instrument_unavailable');need(instrumentAccess(user,i,d),'instrument_access');
  need(currentBookingCertification(d,user.id,instrumentId,now),'certification_expired');
  const s=+new Date(start),e=+new Date(end),r=rulesFor(d,user,instrumentId),exception=dateException(d,instrumentId,start);
  {
    if (!extension) need(e - s <= r.max_hours * HOUR, 'max_hours');
    need(dateKey(s) === dateKey(e - 1), 'same_day');
    for (let t = s; t < e; t += HOUR) {
      const dt = new Date(t + 8 * HOUR), h = dt.getUTCHours(), w = [0, 6].includes(dt.getUTCDay());
      const allowed = rule => rule === 'all' || (rule === 'advanced' && qualification(d,user.id,instrumentId) === 'advanced');
      if(exception){need(exception.kind==='open'&&h>=exception.start_hour&&h<exception.end_hour&&allowed(exception.access),'date_closed');}
      else {if (w) need(allowed(r.weekend), 'weekend_restricted');if (h < r.start_hour || h >= r.end_hour) need(allowed(r.evening), 'evening_restricted');}
    }
  }
}
// The persisted sunday_opening field retains the configurable priority clock.
// Only the day changes. A booking week is [Monday 09:00, next Monday 09:00) in Taipei.
export const priorityOpeningTime=(d,id=DEFAULT_INSTRUMENT)=>instrumentFor(d,id)?.sunday_opening??'00:00';
// Keep older cached clients working while the new calendar is rolling out.
export const afmSundayTime=priorityOpeningTime;
const DAY=24*HOUR;
const taipeiMonday=ms=>{
 const local=new Date(ms+8*HOUR);
 return Math.floor(+local/DAY)*DAY-8*HOUR-((local.getUTCDay()+6)%7)*DAY;
};
function afmOpens(d,user,monday,instrumentId){
 const stage=openingStage(d,user,instrumentId);
 const i=instrumentFor(d,instrumentId);
 const {day,time}=(i?.opening_policy||openingPolicy(i)).stages[stage-1];
 const [hour,minute]=time.split(':').map(Number);
 return monday+openingDayOffset(day)*DAY+hour*HOUR+minute*60000;
}
export function afmCalendar(d,user,now=Date.now(),instrumentId=DEFAULT_INSTRUMENT){
 let monday=taipeiMonday(now);
 if(afmOpens(d,user,monday,instrumentId)>now)monday-=7*DAY;
 if(afmOpens(d,user,monday+7*DAY,instrumentId)<=now)monday+=7*DAY;
 return {stage:openingStage(d,user,instrumentId),through:dateKey(monday+7*DAY),next:afmOpens(d,user,monday+7*DAY,instrumentId),from:dateKey(monday+7*DAY),to:dateKey(monday+14*DAY)};
}
export function afmOpening(d,user,slot,instrumentId=DEFAULT_INSTRUMENT){
 return afmOpens(d,user,taipeiMonday(+new Date(slot)-9*HOUR),instrumentId);
}
export function validateSlot(d, user, start, end, now, exclude, extension = false, instrumentId=DEFAULT_INSTRUMENT, extra={}) {
  const target=instrumentFor(d,instrumentId);
  const original=exclude&&d.bookings.find(b=>b.id===exclude&&resourceId(b)===instrumentId);
  const retained=original&&+new Date(original.start)===+new Date(start)&&+new Date(original.end)===+new Date(end);
  need(!usesPreferences(target)||retained&&!original.pld_week,'pld_week_only');
  need(validTimestamp(start)&&validTimestamp(end),'invalid_time');
  const s = +new Date(start), e = +new Date(end), r = rulesFor(d, user,instrumentId);
  need(Number.isFinite(s) && Number.isFinite(e) && e > s && e > now && (extension || s > now), 'invalid_time');
  need(s % HOUR === 0 && e % HOUR === 0, 'whole_hours');
  validateUse(d,user,start,end,now,instrumentId,extension);
  if(!retained&&target.sunday_opening!==null)need(now>=afmOpening(d,user,e-1,instrumentId),'afm_not_open');
  if(!extra.skipAvailability)need(!d.bookings.some(b => resourceId(b)===instrumentId && b.id !== exclude && occupied(b) && s < +new Date(b.end) && e > +new Date(b.start)), 'overlap');
  if(!extra.skipAvailability&&!usesPreferences(target))need(!pausedHolds(d,instrumentId).some(h=>Date.parse(h.expires_at)>now&&s<Date.parse(h.end)&&e>Date.parse(h.start)),'waitlist_hold');
  validatePlanningSlot(d,user,start,end,now,exclude,instrumentId,extra);
}
export {listedForBox};
export function canSign(d,user,p,now=Date.now()){
 return canTakeItem(d.probe_tables?.find(t=>t.id===p.table_id),user,p,now);
}
// Operators record attendance and quantities. Charges belong to the requester and paying lab.
function bookingView(u,b,now=Date.now()){
 if(u.id===b.user_id||active(u,now)&&labAccess(u,b.lab_id))return b;
 const {billing,pricing,hourly_rate,penalty_amount,...visible}=b;
 if(billing?.method==='sample')visible.billing={method:'sample'};
 return visible;
}
export function snapshot(d, id, calendarMode = 'simulated') {
  d=upgradeData(structuredClone(d));
  const u = d.users.find(x => x.id === id); need(u && !u.blacklisted_at, 'login_required');
  const inventory=boxInventory(d,u);
  projectProbeFees(d,inventory,u);
  const retiredLabs=new Set(d.labs.filter(l=>l.deleted_at).map(l=>l.id));
  const ownOrManaged = x => x.user_id === id || x.operator_id === id || (active(u) && labAccess(u, x.lab_id));
  const usersById=new Map(d.users.map(x=>[x.id,x]));
  const certificationAccess=(targetId,instrumentId)=>targetId===id||(active(u)&&mayCertify(u,usersById.get(targetId),instrumentId));
  const certifier=active(u)&&u.role==='instrument_manager'&&u.managed_instrument_ids?.length;
  const managed=active(u)?d.instruments.filter(i=>instrumentAdmin(u,i)):[];
  const selected=new Set(managed.flatMap(i=>[...(i.opening_policy?.user_ids||[]),...Object.keys(i.billing_versions?.at(-1)?.users||{})]));
  const planning=planningSnapshot(d,u);
  const reviewing=new Set(planning.delegated_bookings.map(b=>b.user_id));
  const result = {
    ...(managed.length?{review_candidates:reviewCandidates(d,u,managed),priority_members:d.users.filter(x=>x.status==='approved'&&!x.blacklisted_at||selected.has(x.id)).map(({id,name,lab_id})=>({id,name,lab_id}))}:{}),
    pld:pldSnapshot(d,u),
    probe_models:active(u)?visibleProbeModels(d,u):[],
    fee_categories:feeCategories(d), version: d.version, schema_revision:d.schema_revision||6, certifications:(d.certifications||[]).filter(c=>certificationAccess(c.user_id,c.instrument_id)), instruments:(d.instruments||[defaultInstrument()]).map(i=>instrumentView(i,u,active(u)&&instrumentAdmin(u,i),retiredLabs)), me: u, labs: d.labs.filter(l=>!l.deleted_at), retired_labs:d.labs.filter(l=>l.deleted_at).map(({id,name})=>({id,name})), rules: { afm_sunday_time:priorityOpeningTime(d), global: d.rules.global, labs: system(u) ? d.rules.labs : { [u.lab_id]: d.rules.labs[u.lab_id] } }, calendarMode,
    ...(certifier?{certification_members:d.users.filter(x=>x.lab_id&&!x.blacklisted_at).map(({id,name,lab_id,status})=>({id,name,lab_id,status}))}:{}),
    users: d.users.filter(x => x.id === id || (active(u) && (system(u) || x.lab_id === u.lab_id && manager(u)))).map(x=>{if(system(u))return x;if(x.id===id)return u;const {blacklist_history,blacklist_reason,blacklisted_by,managed_instrument_ids,requested_lab_id,lab_change_id,lab_change_at,...visible}=x;return visible;}),
    people: d.users.filter(x => reviewing.has(x.id) || u.lab_id && x.lab_id === u.lab_id || system(x) || d.bookings.some(b => b.user_id === id && b.responsible_id === x.id)).map(({ id, name }) => ({ id, name })),
    ...inventory,...stockProjection(d,u),...bulletinProjection(d,u),
    // Occupancy is shared. Private fields and identities are not.
    bookings: d.bookings.filter(b => historyAccess(d,u,'bookings',b.id)||ownOrManaged(b) || (active(u) && ['booked', 'checked_in', 'pending', 'completed'].includes(b.status))).map(b => historyAccess(d,u,'bookings',b.id) ? b : ownOrManaged(b) ? bookingView(u,b) : { id: b.id, instrument_id:resourceId(b), start: b.start, end: b.end, status: b.status, before_minutes:b.before_minutes,after_minutes:b.after_minutes,accessory_ids:b.accessory_ids||[],private: true,
       ...(b.released_from?{released_from:new Date(Math.ceil(Date.parse(b.released_from)/HOUR)*HOUR).toISOString()}:{}),
       ...(b.status==='completed'&&releaseBufferUntil(d,b)?{buffer_until:releaseBufferUntil(d,b)}:{}),
       ...(b.status==='checked_in'&&b.checked_in_at&&isAfmAttendance(b)&&Date.parse(b.checked_in_at)<Date.parse(b.start)?{occupied_from:new Date(Math.floor(Date.parse(b.checked_in_at)/HOUR)*HOUR).toISOString()}:{} ) }),
    // A filtered inventory must not leak hidden probes through pending requests.
    purchases: d.purchases.filter(ownOrManaged), extensions: d.extensions.filter(ownOrManaged),
    usages: d.usages.filter(x => x.user_id === id || (active(u) && labAccess(u, x.lab_id ?? d.probes.find(p=>p.id===x.probe_id)?.lab_id))),
    audit: d.audit.filter(x => (!['set_certifications','certification_validity'].includes(x.action)||certificationAccess(x.user_id,x.instrument_id||d.certifications.find(c=>c.id===x.entity_id)?.instrument_id))&&(system(u)||x.action!=='set_blacklist')&&(x.actor_id === id || x.user_id === id || (active(u) && labAccess(u, x.lab_id)))),
    ...handoverSnapshot(d,u),...planning,notification_rules:d.notification_rules,
    attendance_requests:d.attendance_requests.filter(ownOrManaged).map(x=>x.before?{...x,before:bookingView(u,x.before)}:x),
    stock_movements:d.stock_movements.filter(x=>active(u)&&labAccess(u,x.lab_id)),
    mail_jobs:d.mail_jobs.filter(x=>x.user_id===id||active(u)&&labAccess(u,x.lab_id)).map(({body,to,...x})=>x),
    calendar_jobs: active(u) && system(u) ? d.calendar_jobs : []
  };
  // History keeps the event and its actor, but a past assignment must not
  // grant access to either version of an instrument's user lists.
  result.audit=result.audit.map(event=>{
    if(!['set_afm_opening','save_instrument'].includes(event.action)||
       managed.some(i=>i.id===(event.instrument_id||event.entity_id)))return event;
    const detail={...event.detail};
    for(const side of ['before','after']){
      if(!detail[side]||typeof detail[side]!=='object')continue;
      const {billing_versions,opening_policy,authorized_user_ids,manager_ids,reviewer_ids,user_ids,lab_ids,...visible}=detail[side];
      detail[side]=visible;
    }
    return {...event,detail};
  });
  result.waitlist_holds.push(...pausedHolds(d));
  filterBoxHistory(d,result,u);
  return structuredClone(result);
}
function queueCalendar(d, b, mode, now) {
  const desired = ['cancelled', 'no_show','released','expired'].includes(b.status) ? 'delete' : 'upsert';
  // A single desired-state job per booking prevents stale create/delete races.
  let job = d.calendar_jobs.find(j => j.booking_id === b.id);
  if (!job) { job = { id: uid(), booking_id: b.id, event_id: 'afm' + b.id.replaceAll('-', ''), attempts: 0 }; d.calendar_jobs.push(job); }
  Object.assign(job, { operation: desired, revision: (job.revision || 0) + 1, status: mode === 'google' ? 'pending' : mode === 'disabled' ? 'not_configured' : 'simulated', updated_at: now, error: null, next_attempt:null, attempts:0 });
  b.calendar_status = job.status;
}
// Copy-on-write: failed validation never partially changes persisted data.

// Persist the notification in the same transaction as the decision. Historical
// confirmed reservations do not create mail when the scheduler first runs.
function notifyApproval(d,b,now,extension){
 const time=value=>new Date(Date.parse(value)+8*HOUR).toISOString().slice(0,16).replace('T',' ');
 const name=(b.instrument_name||instrumentFor(d,resourceId(b)).name).replace(/\s+\/\s+/g,'／');
 const when=name+' · '+time(b.start)+' – '+time(b.end);
 const message=(extension?'延長預約已核准':'預約已核准')+'。'+when+'（台北時間） / '+
  (extension?'Extension approved':'Booking approved')+'. '+when+' (Taipei time)';
 notice(d,b.user_id,extension?'extension_approved':'booking_approved',extension?.id||b.id,message,now,
  {booking_id:b.id,approval_schedule:b.start+'|'+b.end});
}
export function command(source, actorId, action, a = {}, { now = Date.now(), calendarMode = 'simulated', acceptingWaitlist, mailEnabled=false } = {}) {
  const d = upgradeData(structuredClone(source)), u = d.users.find(x => x.id === actorId), stamp = new Date(now).toISOString();
  need(u, 'login_required');
  need(!u.blacklisted_at, 'blacklisted');
  need(active(u, now) || action==='rename_self'&&u.status==='pending' || ['cancel_booking', 'return_probe', 'probe_condition', 'checkout_booking', 'request_attendance'].includes(action), 'inactive');
  if(bulletinAction(action))return {data:d,result:bulletinCommand(d,u,action,a,now,mailEnabled)};
  const epoch=bookingEpoch(d,action,a);
  if(a.booking_unit_revision!==undefined)need(a.booking_unit_revision===(u.unit_revision??0),'unit_changed');
  if(a.attendance_revision!==undefined){const target=instrumentFor(d,bookingTargetId(d,action,a));need(a.attendance_revision===(typeof a.attendance_revision==='number'?(target?.mode_revision??0):attendanceRevision(target)),'stale_request');}
  if(epoch!==undefined)need((a.booking_epoch===undefined?0:a.booking_epoch)===epoch,'booking_mode_changed');
  if(d.labs.some(l=>l.deleted_at&&[a.lab_id,...(Array.isArray(a.lab_ids)?a.lab_ids:[]),a.scope==='lab'&&a.subject_id,a.kind==='lab'&&a.id].includes(l.id)))fail('lab_unavailable');
  if(['save_stock_item','move_stock_item','classify_stock_table'].includes(action))return {data:d,result:stockCommand(d,u,action,a,stamp)};
  if(action==='save_instrument_billing')return saveTariff(d,u,a,stamp);
  guardConvertedStock(d,action,a);
  if(['save_fee_category','assign_fee_category'].includes(action)){const result=pricingCommand(d,u,action,a);refreshPendingProbeQuotes(d);d.audit.unshift({id:uid(),action,entity_id:result.id,actor_id:u.id,user_id:u.id,lab_id:u.lab_id,created_at:stamp,detail:{...result}});return {data:d,result};}
  if(action==='preview_history'||action==='import_history'){
    const result=importHistory(d,u,a.rows,a.reason,now);
    if(action==='preview_history'||result.errors.length)return {data:structuredClone(source),result};
    d.audit.unshift({id:uid(),action,entity_id:result.id,actor_id:u.id,user_id:u.id,lab_id:u.lab_id,created_at:stamp,detail:{reason:a.reason,added:result.added,skipped:result.skipped}});
    return {data:d,result};
  }
  if(action==='set_backfill_permission'){
    need(system(u)&&typeof a.enabled==='boolean','forbidden');const target=d.users.find(x=>x.id===a.id);need(target&&target.role!=='system_admin'&&!target.blacklisted_at,'forbidden');target.can_backfill=a.enabled;
    d.audit.unshift({id:uid(),action,entity_id:target.id,actor_id:u.id,user_id:target.id,lab_id:target.lab_id,created_at:stamp,detail:{enabled:a.enabled}});return {data:d,result:{id:target.id,enabled:a.enabled}};
  }
  const find = (xs, id) => { const x = xs.find(x => x.id === id); need(x, 'not_found'); return x; };
  let entity, subject = u, detail = {};
  const checkMethod=b=>need(!b.booking_method||b.booking_method===bookingMethod(d,b.user_id,resourceId(b)),'booking_qualification_changed');
  const booking = () => find(d.bookings, a.id);
  const ownerOrManager = b => b.user_id === u.id || active(u, now) && manages(u, find(d.users, b.user_id));
  const approveBooking = b => { const t = find(d.users, b.user_id); need(canApprove(d,u,b,now) && b.status === 'pending', 'forbidden');need(now<+new Date(b.approval_deadline||b.start),'approval_deadline'); reviewExpiredHolds(d,now,validateSlot,b); if(b.pld_week)validateWeeklyApproval(d,b,now);else validateSlot(d, t, b.start, b.end, now, b.id,false,resourceId(b));checkMethod(b);reserveRequiredAccessories(d,b);lockBilling(d,t,b); Object.assign(b, { status: 'booked', approved_by: u.id, responsible_id: u.id, approved_at: stamp, pricing:priced(d,t,rulesFor(d,t,resourceId(b)).hourly_rate),hourly_rate: priced(d,t,rulesFor(d,t,resourceId(b)).hourly_rate).amount }); queueCalendar(d, b, calendarMode, stamp); };
  const approvePurchase = p => { const t = find(d.users, p.user_id), item = find(d.probes, p.probe_id); need(active(t,now), 'inactive'); need(t.lab_id===p.lab_id,'wrong_lab'); need(purchaseAllowed(d,d.probe_tables.find(b=>b.id===item.table_id),t,now,item),'box_restricted'); need(p.status === 'pending' && (!item.lab_id) && item.status === 'available' && (!item.condition||item.condition==='good') && d.probe_tables.find(t=>t.id===item.table_id)?.status==='published', 'stock_unavailable'); // A purchase transfers custody. Former center permissions must not become pickup grants.
    delete item.view_access;delete item.take_access;
    Object.assign(item,{lab_id:p.lab_id,grants:[t.id]});
    const table=find(d.probe_tables,item.table_id);table.revision=(table.revision||0)+1; Object.assign(p, { status: 'approved', approved_by: u.id, approved_at: stamp, pricing:priced(d,t,item.price,'probe'),price: priced(d,t,item.price,'probe').amount }); for(const other of d.purchases.filter(x=>x.id!==p.id&&x.probe_id===p.probe_id&&x.status==='pending'))Object.assign(other,{status:'unavailable',reason:'stock_unavailable'}); };
  if(action.startsWith('pld_'))return {data:d,result:pldCommand(d,u,action,a,now,{rulesFor,queueCalendar,calendarMode})};
  const planningContext={command,validateSlot,queueCalendar,calendarMode};
  const listedMember=(table,id,p)=>listedForBox(table,id,d.users.find(x=>x.id===id),p);
  const workflow=applyPlanning(d,u,action,a,now,planningContext)||applyHandover(d,u,action,a,now,{validateSlot,bookingMethod,queueCalendar,calendarMode,listedForBox:listedMember})||applyWorkflow(d,u,action,a,now,listedMember);
  if(action==='certification_validity'&&workflow?.after?.instrument_id){
    updateCertifiedOffers(source,d,new Set([workflow.user_id]),now,workflow.after.instrument_id);
    reviewWaitlistEligibility(source,d,now,validateSlot,new Set([workflow.user_id]),workflow.after.instrument_id);
  }
  if(['plan_maintenance','close_maintenance','cancel_training'].includes(action)&&workflow)
    refreshWaitlist(d,now,validateSlot,[workflow]);
  if(action==='add_probe_table'&&workflow)setBoxCategory(d,workflow,a);
  if(action==='correct_probe'&&workflow){
   const usage=d.usages.at(-1);
   lockProbeCharge(d,find(d.probes,usage.probe_id),find(d.users,usage.user_id),usage);
  }
  if(action==='confirm_instrument_release'&&workflow)closeAttendanceRequests(d,workflow,'checkout',stamp);
  if(action==='approve_attendance'&&workflow){
    const b=d.bookings.find(x=>x.id===workflow.booking_id);
    if(b?.status==='completed'&&isAfmAttendance(b)&&!b.released_from&&now<Date.parse(b.end)&&Date.parse(b.checked_out_at)<=now){
     b.released_from=b.checked_out_at;
     refreshWaitlist(d,now,validateSlot,[b]);
    }
  }
  if(workflow){afterPlanningMutation(source,d,action,u,now);d.audit.unshift({id:uid(),action,entity_id:workflow.id,...(action==='certification_validity'?{instrument_id:workflow.after.instrument_id}:{}),actor_id:u.id,user_id:workflow.user_id||u.id,lab_id:workflow.lab_id||u.lab_id,created_at:stamp,detail:{args:{...a,model_photo:undefined,new_model:a.new_model?{name:a.new_model.name}:undefined,stock_stamp:undefined}}});return {data:d,result:structuredClone(workflow)};}
  switch (action) {
    case 'create_bookings': {
      need(Array.isArray(a.slots) && a.slots.length > 0 && a.slots.length <= 36, 'invalid_selection');
      let next = d; const created = [];
      for (const slot of a.slots) { const result = command(next, actorId, 'create_booking', { ...a, ...slot, slots:undefined, instrument_id:a.instrument_id }, { now, calendarMode }); next = result.data; created.push(result.result); }
      // Mark the whole operation only after all selected slots succeeded.
      const ids=new Set(created.filter(b=>b.status==='pending').map(b=>b.id));
      if(ids.size)for(const b of [...next.bookings,...created])if(ids.has(b.id))b.approval_batch=created[0].id;
      return { data: next, result: created };
    }
    case 'create_booking': {
      const instrument_id=a.instrument_id||DEFAULT_INSTRUMENT;
      // Public input can select resources, never validation bypasses or reserved timing.
      const extra={accessory_ids:a.accessory_ids,project_id:a.project_id,acceptingWaitlist};
      reviewExpiredHolds(d,now,validateSlot,{instrument_id,start:a.start,end:a.end});
      validateSlot(d, u, a.start, a.end, now,undefined,false,instrument_id,extra);assertAcknowledged(d,u,{...a,instrument_id});const confirmed=manager(u)&&!a.force_pending&&!instrumentFor(d,instrument_id).review_required;
      need(!d.bookings.some(b => resourceId(b)===instrument_id && b.user_id === u.id && b.status === 'pending' && +new Date(a.start) < +new Date(b.end) && +new Date(a.end) > +new Date(b.start)), 'duplicate_request');
      const method=bookingMethod(d,u.id,instrument_id);need(a.booking_method==null||a.booking_method===method,'booking_method_denied');
      const b = { ...bookingExtras(d,u,{...a,instrument_id},now),...bookingAccount(d,u,a.lab_account_id),id: uid(), instrument_id,booking_method:method,qualification_at_booking:qualification(d,u.id,instrument_id),instrument_name:instrumentFor(d,instrument_id).name, user_id: u.id, lab_id: u.lab_id, start: a.start, end: a.end, purpose: text(a.purpose), created_at: stamp, status: confirmed ? 'booked' : 'pending', calendar_status: confirmed ? 'pending' : 'awaiting_approval', pricing:priced(d,u,rulesFor(d,u,instrument_id).hourly_rate),hourly_rate: priced(d,u,rulesFor(d,u,instrument_id).hourly_rate).amount };
      lockBilling(d,u,b,a);
      if (confirmed) { b.approved_by = u.id; b.responsible_id = u.id; queueCalendar(d, b, calendarMode, stamp); }
      if(!confirmed){requireBookingReviewers(d,b,now);b.approval_batch=b.id;}
      d.bookings.push(b); entity = b; break;
    }
    case 'approve_booking': { entity = booking(); subject = find(d.users, entity.user_id); approveBooking(entity); notifyApproval(d,entity,now); break; }
    case 'reject_booking': { entity = booking(); subject = find(d.users, entity.user_id); need(canApprove(d,u,entity,now) && entity.status === 'pending', 'forbidden'); need(text(a.reason), 'reason_required'); Object.assign(entity, { status: 'rejected', calendar_status: 'not_required', reason: text(a.reason), reviewed_by: u.id, reviewed_at: stamp }); break; }
    case 'cancel_booking': { entity = booking(); subject = find(d.users, entity.user_id); need(ownerOrManager(entity) && ['booked', 'pending'].includes(entity.status), 'forbidden'); need(now < +new Date(entity.start) || active(u, now) && manager(u), 'already_started'); const synced = entity.status === 'booked'; Object.assign(entity, { status: 'cancelled', cancelled_at: stamp, cancelled_by: u.id }); if (synced) queueCalendar(d, entity, calendarMode, stamp); else entity.calendar_status = 'not_required'; for (const x of d.extensions.filter(x => x.booking_id === entity.id && x.status === 'pending')) x.status = 'cancelled'; break; }
    case 'checkin_booking': { entity = booking(); subject = find(d.users, entity.user_id);need((entity.booking_method||bookingMethod(d,subject.id,resourceId(entity)))!=='assisted'||entity.operator_id,'operator_required'); need((entity.operator_id||entity.user_id) === u.id && entity.status === 'booked', 'forbidden'); need(instrumentFor(d,resourceId(entity)).status==='available','instrument_unavailable');need(qualification(d,u.id,resourceId(entity))!=='none','instrument_access');need(certificationValid(certificationFor(d,u.id,resourceId(entity)),new Date(now).toISOString()),'certification_expired');need(!d.bookings.some(b=>b.id!==entity.id&&resourceId(b)===resourceId(entity)&&b.status==='checked_in'),'previous_session_running');validatePlanningSlot(d,subject,entity.start,entity.end,now,entity.id,resourceId(entity),{skipApproval:true});if(!entity.pld_week)validateUse(d,subject,entity.start,entity.end,now,resourceId(entity),true);checkMethod(entity);const {inFrom,inUntil}=attendanceTimes(d,entity);need(now>=inFrom&&now<inUntil,'checkin_window');if(isAfmAttendance(entity)&&now<Date.parse(entity.start))validateEarlyArrival(d,entity,now);need(!entity.checked_in_at&&!entity.checked_out_at,'stale_request');closeAttendanceRequests(d,entity,'checkin',stamp); reserveRequiredAccessories(d,entity);Object.assign(entity, { status: 'checked_in', checked_in_at: stamp, checked_in_by:u.id }); break; }
    case 'checkout_booking': {
      entity=booking();subject=find(d.users,entity.user_id);need((entity.operator_id||entity.user_id)===u.id&&entity.status==='checked_in','forbidden');
      const {outFrom,outUntil}=attendanceTimes(d,entity);need(now>=outFrom&&now<outUntil,'checkout_window');

      const instrument=instrumentFor(d,resourceId(entity)),status=instrument.checkout_statuses.find(x=>x.id===a.instrument_status),mode=instrument.modes.find(x=>x.id===a.usage_mode);
      need(status&&mode,'checkout_required');need(!status.requires_notes||text(a.notes,5000),'notes_required');
      need(!entity.checked_out_at&&now>=Date.parse(entity.checked_in_at),'stale_request');closeAttendanceRequests(d,entity,'checkout',stamp);
      if(entity.billing?.method==='sample')recordSamples(entity,a.sample_count,true);
      Object.assign(entity,{status:'completed',checked_out_at:stamp,checked_out_by:u.id,notes:text(a.notes,5000),instrument_status:{...status},usage_mode:{...mode}});
      if(isAfmAttendance(entity)&&now<Date.parse(entity.end)){
       entity.released_from=stamp;
       detail={start:entity.start,end:entity.end,checked_in_at:entity.checked_in_at,checked_out_at:stamp,released_from:stamp};
      }
      if(status.blocks_booking){instrument.status='maintenance';instrument.issue_booking_id=entity.id;}
      for(const x of d.extensions.filter(x=>x.booking_id===entity.id&&x.status==='pending'))x.status='cancelled';break;
    }
    case 'no_show': { entity = booking(); subject = find(d.users, entity.user_id); need(manages(u, subject) && entity.status === 'booked', 'forbidden'); need(!entity.checked_in_at&&!entity.checked_out_at,'stale_request'); need(now>=attendanceTimes(d,entity).inUntil,'too_early'); entity.status = 'no_show'; entity.penalty_amount = entity.hourly_rate == null ? null : entity.hourly_rate * (+new Date(entity.end) - +new Date(entity.start)) / HOUR * .4; subject.strikes++; if (subject.strikes > 3) { const until = new Date(now); until.setUTCMonth(until.getUTCMonth() + 1); subject.suspended_until = until.toISOString(); subject.suspension_reason = 'no_show'; } for (const x of d.extensions.filter(x => x.booking_id === entity.id && x.status === 'pending')) x.status = 'cancelled'; queueCalendar(d, entity, calendarMode, stamp); break; }
    case 'request_extension': {
      const b = booking(); subject = find(d.users, b.user_id); need(ownerOrManager(b) && occupied(b), 'forbidden'); need(!d.extensions.some(x => x.booking_id === b.id && x.status === 'pending'), 'duplicate_request'); need(+new Date(a.end) > +new Date(b.end), 'invalid_time'); reviewExpiredHolds(d,now,validateSlot,{...b,start:b.end,end:a.end}); validateSlot(d, subject, b.start, a.end, now, b.id, true,resourceId(b));checkMethod(b);
      const r = rulesFor(d, subject,resourceId(b)), x = { id: uid(), booking_id: b.id,instrument_id:resourceId(b), user_id: b.user_id, lab_id: b.lab_id, original_end: b.end, end: a.end, status: 'pending', created_at: stamp, requested_by: u.id, approval_role: r.extension_role };
      if (system(u) || r.extension_role === 'lab_manager' && labAccess(u, b.lab_id)) { x.status = 'approved'; x.approved_by = u.id; x.approved_at = stamp; b.end = x.end;reserveRequiredAccessories(d,b); queueCalendar(d, b, calendarMode, stamp); }
      d.extensions.push(x); entity = x; break;
    }
    case 'approve_extension': case 'reject_extension': {
      const x = find(d.extensions, a.id), b = find(d.bookings, x.booking_id); subject = find(d.users, x.user_id); need(x.status === 'pending' && occupied(b), 'stale_request'); const role = rulesFor(d, subject,resourceId(b)).extension_role; need(system(u) || role === 'lab_manager' && labAccess(u, b.lab_id), 'forbidden');
      if (action === 'approve_extension') { need(b.end === x.original_end, 'stale_request'); reviewExpiredHolds(d,now,validateSlot,{...b,start:b.end,end:x.end}); validateSlot(d, subject, b.start, x.end, now, b.id, true,resourceId(b));checkMethod(b); b.end = x.end;reserveRequiredAccessories(d,b); queueCalendar(d, b, calendarMode, stamp); x.status = 'approved'; } else { need(text(a.reason), 'reason_required'); x.status = 'rejected'; x.reason = text(a.reason); }
      Object.assign(x, { approved_by: u.id, reviewed_at: stamp }); if(action==='approve_extension')notifyApproval(d,b,now,x); entity = x; break;
    }
    case 'set_probe_price': {
      entity=updateProbePrice(d,u,a);detail={scope:entity.scope,price:entity.price,count:entity.count,table_id:entity.table_id};break;
    }
    case 'purchase_probe': { const p = find(d.probes, a.probe_id);need(purchaseAllowed(d,d.probe_tables.find(b=>b.id===p.table_id),u,now,p),'box_restricted');need(!p.price_pending,'price_pending');checkProbeQuote(a,p,priced(d,u,p.price,'probe').amount); need(!p.lab_id && p.status === 'available' && (!p.condition||p.condition==='good') && d.probe_tables.find(t=>t.id===p.table_id)?.status==='published', 'stock_unavailable'); need(!d.purchases.some(x => x.user_id === u.id && x.probe_id === p.id && x.status === 'pending'), 'duplicate_request'); const x = { id: uid(), probe_id: p.id, user_id: u.id, lab_id: u.lab_id, price_revision:p.price_revision??0, status: 'pending', created_at: stamp, pricing:priced(d,u,p.price,'probe'),price: priced(d,u,p.price,'probe').amount }; d.purchases.push(x); if (manager(u)) approvePurchase(x); entity = x; break; }
    case 'approve_purchase': case 'reject_purchase': { const x = find(d.purchases, a.id); subject = find(d.users, x.user_id); need(manages(u, subject) && x.status === 'pending', 'forbidden'); if (action === 'approve_purchase') {
       const item=find(d.probes,x.probe_id);checkProbeQuote(a,item,priced(d,subject,item.price,'probe').amount);approvePurchase(x);
     } else { need(text(a.reason), 'reason_required'); Object.assign(x, { status: 'rejected', reason: text(a.reason), reviewed_at: stamp, reviewed_by: u.id }); } entity = x; break; }
    case 'sign_probe': {
      const p = find(d.probes, a.id), t = find(d.users, a.user_id); need(d.probe_tables?.some(table => table.id === p.table_id && table.status !== 'draft'), 'table_required'); need(t.id === u.id || manages(u, t), 'forbidden');
      if(t.id!==u.id||a.expected_unit_revision!==undefined)need((a.expected_unit_revision??0)===(t.unit_revision??0),'unit_changed');
      need(listedForBox(d.probe_tables.find(table=>table.id===p.table_id),t.id,t,p),'box_restricted');
      need(canSign(d, t, p,now), 'probe_permission');
      need(t.id===u.id||canViewItem(d.probe_tables.find(b=>b.id===p.table_id),u,p,now),'forbidden');
      need(p.status==='available'&&!p.holder&&(!p.condition||p.condition==='good'),'probe_unavailable');
      Object.assign(p, { holder: t.id, status: 'in_use' }); d.usages.push({ id: uid(), probe_id: p.id, user_id: t.id, actor_id: u.id, taken_at: stamp, instrument_id:p.instrument_id,lab_id:p.lab_id,model:p.model,returned_at: null });lockProbeCharge(d,p,t,d.usages.at(-1),a); entity = p; subject = t; break;
    }
    case 'probe_condition': case 'return_probe': {
      const p = find(d.probes, a.id); need(p.status === 'in_use' && (p.holder === u.id || active(u) && labAccess(u, p.lab_id)), 'forbidden'); subject = find(d.users, p.holder); need(['good', 'worn', 'contaminated', 'damaged'].includes(a.condition), 'invalid_condition');
      const usage = d.usages.find(x => x.probe_id === p.id && !x.returned_at); need(usage, 'not_found');
      Object.assign(usage, { condition: a.condition, notes: text(a.notes), condition_at: stamp }); p.condition = a.condition;
      if (action === 'return_probe' || a.condition === 'damaged') { usage.returned_at = stamp; p.holder = null; p.status = a.condition === 'good' ? 'available' : 'inspection'; }
      entity = p; detail.condition = a.condition; break;
    }
    case 'review_probe': { const p = find(d.probes, a.id); need(labAccess(u, p.lab_id) && p.status === 'inspection', 'forbidden'); need(text(a.notes), 'notes_required'); p.status = a.retire ? 'retired' : 'available'; p.condition = a.retire ? 'damaged' : 'good'; entity = p; detail.notes = text(a.notes); break; }
    case 'probe_permissions': {
      const p=find(d.probes,a.id);need(labAccess(u,p.lab_id),'forbidden');
      const table=find(d.probe_tables,p.table_id);
      need(a.revision===undefined||a.revision===table.revision,'stale_request');
      if(a.view_access!==undefined||a.take_access!==undefined){
        need(a.revision===table.revision,'stale_request');
        setBoxAccess(d,u,p,a);
        table.revision++;
        if(a.user_ids===undefined){entity=p;break;}
      }
      need(Array.isArray(a.user_ids),'invalid_input'); for (const id of a.user_ids) { const t = find(d.users, id); need(t.lab_id === p.lab_id, 'wrong_lab'); } p.grants = [...new Set(a.user_ids)]; entity = p; detail.grants = p.grants; break; }
    case 'add_probe': { need(manager(u), 'forbidden'); const table = find(d.probe_tables || [], a.table_id); need(labAccess(u, table.lab_id), 'forbidden'); need(boxSlots(table).includes(a.slot) && text(a.serial, 80) && text(a.model, 100)===table.model, 'invalid_input'); need(Number.isFinite(a.price) && a.price >= 0, 'invalid_price'); const lab = table.lab_id; need(!d.probes.some(p => p.serial === text(a.serial, 80) || p.table_id === table.id && p.slot === a.slot && p.status !== 'retired'), 'duplicate_probe'); entity = { id: uid(), table_id: table.id,instrument_id:table.instrument_id, serial: text(a.serial, 80), model: text(a.model, 100), slot: a.slot, price: a.price, lab_id: lab, grants:(table.default_grants||[]).filter(id=>lab&&d.users.some(x=>x.id===id&&x.lab_id===lab)), status: 'available', condition: 'good', holder: null }; setBoxAccess(d,u,entity,a);const replacement=d.probes.some(p=>p.table_id===table.id&&p.slot===a.slot&&p.status==='retired');if(replacement)table.replacement_quantity=(table.replacement_quantity||0)+1;else{table.received_quantity++;table.ordered_quantity=Math.max(table.ordered_quantity,table.received_quantity);}d.probes.push(entity); d.stock_movements.push({id:uid(),probe_id:entity.id,table_id:table.id,type:replacement?'replacement':'receipt',actor_id:u.id,lab_id:lab,created_at:new Date(now).toISOString(),before:null,after:structuredClone(entity)}); table.revision++; break; }
    case 'set_certifications': {
      need(manager(u)||u.role==='instrument_manager','forbidden');need(Array.isArray(a.changes)&&a.changes.length>0&&a.changes.length<=500,'invalid_input');
      const seen=new Set(),results=[];
      for(const change of a.changes){
        const target=find(d.users,change.user_id);need(mayCertify(u,target,change.instrument_id),'forbidden');find(d.instruments,change.instrument_id);
        need(certificationLevels.includes(change.level),'invalid_input');
        const key=JSON.stringify([target.id,change.instrument_id]);need(!seen.has(key),'invalid_input');seen.add(key);
        const previous=certificationFor(d,target.id,change.instrument_id);need(change.revision===(previous?.revision||0),'certification_stale');
        if(u.role==='lab_manager')need((change.expected_unit_revision??0)===(target.unit_revision??0),'unit_changed');
        const explicit=Object.hasOwn(change,'can_operate');
        if(explicit){
          need(system(u)||u.role==='instrument_manager','forbidden');
          need(typeof change.can_operate==='boolean'&&(!change.can_operate||operatorLevel(change.level)),'invalid_input');
        }
        const can_operate=operatorLevel(change.level)&&(explicit?change.can_operate:operatorAuthorized(previous));
        const affected=d.bookings.filter(b=>b.instrument_id===change.instrument_id&&['pending','booked'].includes(b.status)&&(
          b.user_id===target.id&&previous?.level!==change.level||
          b.operator_id===target.id&&operatorAuthorized(previous)!==can_operate
        ));
        for(const b of affected)b.qualification_notice_at=stamp;
        const next={id:previous?.id||uid(),user_id:target.id,instrument_id:change.instrument_id,level:change.level,can_operate,certified_by:u.id,certified_at:stamp,revision:(previous?.revision||0)+1};
        if(previous)Object.assign(previous,next);else d.certifications.push(next);
        d.audit.unshift({id:uid(),action:'set_certifications',instrument_id:next.instrument_id,entity_id:next.id,actor_id:u.id,user_id:target.id,lab_id:target.lab_id,created_at:stamp,detail:{before:source.certifications?.find(c=>c.id===next.id)||null,after:{...next}}});
        results.push({...next});
      }
      for(const id of new Set(results.map(c=>c.instrument_id))){
        const changed=new Set(results.filter(c=>c.instrument_id===id).map(c=>c.user_id));
        updateCertifiedOffers(source,d,changed,now,id);
        reviewWaitlistEligibility(source,d,now,validateSlot,changed,id);
      }
      return {data:d,result:results};
    }
    case 'save_instrument': {
      const current=a.id?find(d.instruments,a.id):null;const item=configureInstrument(d,u,a,current,now);Object.assign(item,attendanceSettings(a,current,system(u)));if(current){detail.before=structuredClone(current);Object.assign(current,item);entity=current;}else{d.instruments.push(item);entity=item;}detail.after=structuredClone(item);
      if(current&&detail.before.booking_mode!==item.booking_mode&&usesPreferences(item))reconcilePld(d,now,item.id);
      break;
    }
    case 'set_afm_opening': {
      need(system(u),'forbidden');
      const item=find(d.instruments,a.instrument_id||DEFAULT_INSTRUMENT);
      need(!usesPreferences(item),'invalid_booking_mode');
      if(a.mode_revision!==undefined||item.booking_epoch||a.opening_policy!==undefined||item.opening_policy)need(a.mode_revision===item.mode_revision,'stale_request');
      const before=openingPolicy(item);
      if(a.opening_policy===undefined){
        need(typeof a.time==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(a.time),'invalid_time');
        const p=openingPolicy(item);p.stages[0].time=a.time;
        if(item.opening_policy)item.opening_policy=validatedOpeningPolicy(d,p,item.opening_policy);
        item.sunday_opening=a.time;
      }else{
        item.opening_policy=validatedOpeningPolicy(d,a.opening_policy,item.opening_policy);
        item.sunday_opening=item.opening_policy.stages[0].time;
      }
      detail={before,after:openingPolicy(item)};item.mode_revision++;
      entity={id:item.id,instrument_id:item.id,time:item.sunday_opening,opening_policy:openingPolicy(item)};break;
    }
    case 'request_lab_change': case 'withdraw_lab_change': case 'review_lab_change': {
      ({entity,subject,detail}=unitChange(d,u,action,a,stamp));break;
    }
    case 'rename_self': {
      need(a.id===undefined||a.id===u.id,'forbidden');
      const name=cleanName(a.name);
      detail={before:u.name,after:name};u.name=name;entity={id:u.id,name};break;
    }
    case 'rename_lab':
    case 'delete_lab': {
      need(system(u),'forbidden');
      const lab=find(d.labs,a.id);need(!lab.deleted_at,'stale_request');
      need(!a.expected_name||a.expected_name===lab.name,'stale_request');
      if(action==='rename_lab'){
        const name=labName(d,a.name,lab.id);detail={before:lab.name,after:name};lab.name=name;
      }else{
        need(a.confirm===true,'confirmation_required');
        need(!(d.stock_items||[]).some(item=>item.lab_id===lab.id&&item.quantity),'lab_in_use');
        need(lab.id!=='center'&&!d.users.some(x=>x.lab_id===lab.id||x.requested_lab_id===lab.id),'lab_in_use');
        need(![...d.bookings,...d.purchases,...d.extensions,...d.attendance_requests].some(x=>x.lab_id===lab.id&&x.status==='pending'),'lab_in_use');
        for(const item of d.instruments)if(item.opening_policy?.lab_ids.includes(lab.id)){
          item.opening_policy.lab_ids=item.opening_policy.lab_ids.filter(id=>id!==lab.id);
          item.mode_revision++;
        }
        lab.deleted_at=stamp;lab.deleted_by=u.id;detail={name:lab.name};
      }
      entity={id:lab.id,lab_id:lab.id,name:lab.name};break;
    }
    case 'add_lab': {
      need(system(u), 'forbidden'); const name=labName(d,a.name); entity = { id: uid(), name }; d.labs.push(entity); break;
    }
    case 'update_user': {
      need(['can_book','can_take'].every(k=>a[k]===undefined||typeof a[k]==='boolean'),'invalid_input');
      const t = find(d.users, a.id); need(t.id !== u.id && manages(u, t), 'forbidden'); need(['approved', 'disabled', 'pending'].includes(a.status) && ['basic', 'advanced'].includes(a.level), 'invalid_input');
      need(!t.blacklisted_at,'blacklisted');
      const before = { ...t };
      if(!system(u))need(a.lab_id===undefined||a.lab_id===t.lab_id,'forbidden');
      if(a.expected_unit_revision!==undefined)need(a.expected_unit_revision===(t.unit_revision??0),'unit_changed');
      if(a.expected_lab_id!==undefined)need(t.lab_id===a.expected_lab_id,'stale_request');
      if(a.requested_lab_name!==undefined)need(t.requested_lab_name===a.requested_lab_name,'stale_request');
      if(t.requested_lab_name){
        need(system(u),'forbidden');
        if(a.status==='approved'){
          need(a.lab_id&&a.requested_lab_name===t.requested_lab_name,'lab_review_required');
          if(a.lab_id==='+new'){
            const lab={id:uid(),name:labName(d,t.requested_lab_name)};
            d.labs.push(lab);a={...a,lab_id:lab.id};
          }
          delete t.requested_lab_name;
        }else{
          need(a.role==='user','lab_review_required');
          a={...a,lab_id:null,can_book:false,can_take:false};
        }
      }
      if (system(u)) { need(['system_admin', 'lab_manager', 'instrument_manager', 'user'].includes(a.role), 'invalid_input'); moveUnit(d,t,a.lab_id); if(a.role!==t.role&&['user','instrument_manager'].includes(a.role))for(const h of d.handovers.filter(h=>h.to_id===t.id&&!['completed','cancelled'].includes(h.status))){h.approved_by=null;h.approved_at=null;h.requires_approval=true;h.status=h.accepted_at?'awaiting_approval':'awaiting_acceptance';h.revision++;}
      const assigned=t.managed_instrument_ids||[];
      if(a.expected_managed_instrument_ids!==undefined)need(JSON.stringify(assigned)===JSON.stringify(a.expected_managed_instrument_ids),'instrument_scope_changed');
      if(a.role==='instrument_manager'){
        const ids=a.managed_instrument_ids;
        need(Array.isArray(ids)&&ids.length>0,'managed_instruments_required');
        need(ids.length<=d.instruments.length&&new Set(ids).size===ids.length&&ids.every(id=>d.instruments.some(i=>i.id===id)),'invalid_input');
        t.managed_instrument_ids=[...ids];
      }else delete t.managed_instrument_ids;
      if(manager(t)&&!['system_admin','lab_manager'].includes(a.role))for(const i of d.instruments)i.manager_ids=i.manager_ids.filter(id=>id!==t.id);
      t.role = a.role; if (t.role === 'lab_manager') { t.certified_by = u.id; t.certified_at = stamp; } }
      else need((!a.role || a.role === t.role)&&a.managed_instrument_ids===undefined, 'forbidden');
      Object.assign(t, { status: a.status, level: a.level, can_book: a.can_book??t.can_book, can_take: a.can_take??t.can_take }); if(a.status==='approved'&&before.lab_id===t.lab_id&&(before.status!=='approved'||(before.role===t.role&&JSON.stringify(before.managed_instrument_ids)===JSON.stringify(t.managed_instrument_ids))))t.suspended_until=null; entity = t; subject = t; detail = { before, after: { ...t } }; break;
    }
    case 'offboard_manager': {
      need(system(u),'forbidden');
      const t=find(d.users,a.id),successor=find(d.users,a.successor_id),reason=text(a.reason,500);
      need(t.id!==u.id&&manager(t),'forbidden');need(reason,'reason_required');
      need(successor.id!==t.id&&active(successor,now)&&successor.role===t.role&&(t.role==='system_admin'||successor.lab_id===t.lab_id),'offboard_successor');
      need(!d.bookings.some(b=>(b.user_id===t.id||b.operator_id===t.id)&&(['pending','booked'].includes(b.status)&&+new Date(b.end)>now||b.status==='checked_in'))&&!d.probes.some(p=>p.holder===t.id)&&!d.lab_accounts.some(x=>x.custodian_id===t.id&&x.status==='active')&&!d.handovers.some(h=>[h.from_id,h.to_id].includes(t.id)&&!['completed','cancelled'].includes(h.status)),'offboard_obligations');
      const before={...t},reassigned=[];
      for(const b of d.bookings.filter(b=>b.responsible_id===t.id&&['pending','booked','checked_in'].includes(b.status)&&+new Date(b.end)>now)){b.original_responsible_id||=t.id;b.responsible_id=successor.id;reassigned.push(b.id);}
      for(const instrument of d.instruments){if(instrument.manager_ids?.includes(t.id)){instrument.manager_ids=instrument.manager_ids.filter(id=>id!==t.id);if(successor.role==='lab_manager'&&!instrument.manager_ids.includes(successor.id))instrument.manager_ids.push(successor.id);}}
      Object.assign(t,{role:'user',status:'disabled',can_book:false,can_take:false,offboarded_at:stamp,offboarded_by:u.id,offboarded_to:successor.id,offboard_reason:reason});
      entity=t;subject=t;detail={before,after:{...t},successor_id:successor.id,reassigned_booking_ids:reassigned,reason};break;
    }
    case 'set_blacklist': {
      need(system(u),'forbidden');const t=find(d.users,a.id),reason=text(a.reason,500);
      need(t.id!==u.id,'forbidden');need(typeof a.enabled==='boolean'&&reason,'reason_required');
      need(Boolean(t.blacklisted_at)!==a.enabled,'invalid_input');
      const before={...t};t.blacklist_history||=[];t.blacklist_history.push({at:stamp,by:u.id,enabled:a.enabled,reason});
      if(a.enabled){Object.assign(t,{blacklisted_at:stamp,blacklisted_by:u.id,blacklist_reason:reason,status:'disabled',can_book:false,can_take:false});d.password_resets=(d.password_resets||[]).filter(x=>x.user_id!==t.id);for(const job of d.mail_jobs||[])if(job.kind==='password_reset'&&job.user_id===t.id&&['pending','failed','not_configured'].includes(job.status)){job.status='cancelled';delete job.body;}}
      else {t.blacklisted_at=null;t.blacklisted_by=null;t.blacklist_reason=null;}
      entity=t;subject=t;detail={before,after:{...t},reason};break;
    }
    case 'update_rules': {
      need(manager(u), 'forbidden'); const r = a.rules; need(r && Number.isInteger(r.start_hour) && Number.isInteger(r.end_hour) && r.start_hour >= 0 && r.end_hour <= 24 && r.start_hour < r.end_hour && Number.isInteger(r.max_hours) && r.max_hours >= 1 && r.max_hours <= 24 && ['all', 'advanced', 'closed'].includes(r.weekend) && ['all', 'advanced', 'closed'].includes(r.evening) && ['system_admin', 'lab_manager'].includes(r.extension_role), 'invalid_rules');
      const clean = { start_hour: r.start_hour, end_hour: r.end_hour, max_hours: r.max_hours, weekend: r.weekend, evening: r.evening, extension_role: r.extension_role };
      if (system(u) && !a.lab_id) { need(r.hourly_rate == null || Number.isFinite(r.hourly_rate) && r.hourly_rate >= 0, 'invalid_price'); d.rules.global = { ...clean, hourly_rate: r.hourly_rate ?? null }; }
      else { const lab = system(u) ? a.lab_id : u.lab_id; find(d.labs, lab); d.rules.labs[lab] = clean; }
      entity = { id: a.lab_id || (system(u) ? 'global' : u.lab_id) }; detail = clean; break;
    }
    case 'retry_calendar': { need(system(u), 'forbidden'); const j = find(d.calendar_jobs, a.id); need(['failed', 'pending'].includes(j.status), 'invalid_input'); j.status = 'pending'; j.next_attempt = null; entity = j; break; }
    default: fail('unknown_action');
  }
  afterPlanningMutation(source,d,action,u,now);
  if(action==='checkout_booking'&&entity.released_from)refreshWaitlist(d,now,validateSlot,[entity]);
  if(['cancel_booking','reject_booking'].includes(action)){
    if(entity.pld_week)reconcilePld(d,now,resourceId(entity));
    refreshWaitlist(d,now,validateSlot,[entity]);
  }
  if(['update_user','offboard_manager','set_blacklist'].includes(action))reviewWaitlistEligibility(source,d,now,validateSlot,new Set([entity.id]));
  if(['update_rules','save_instrument','set_afm_opening'].includes(action))d.rule_history.push({at:stamp,before:{rules:structuredClone(source.rules),instruments:structuredClone(source.instruments||[])},after:{rules:structuredClone(d.rules),instruments:structuredClone(d.instruments)}});
  d.audit.unshift({ id: uid(), action,instrument_id:entity?.instrument_id||(action==='save_instrument'?entity.id:undefined), entity_id: entity?.id, actor_id: u.id, user_id: subject.id, lab_id: entity?.lab_id || subject.lab_id, created_at: stamp, detail });
  // A sign-out/return receipt can be replayed after the box becomes hidden.
  // It must never include authorization lists or private inventory details.
  if(['sign_probe','return_probe','probe_condition'].includes(action)){
   const {id,status,condition,holder}=entity;
   return {data:d,result:{id,status,condition,holder}};
  }
  if(['checkin_booking','checkout_booking'].includes(action))return {data:d,result:structuredClone(bookingView(u,entity,now))};
  // A command receipt can be replayed after the designated reviewer is removed.
  if(['approve_booking','reject_booking'].includes(action))return {data:d,result:structuredClone(reviewRow(d,u,entity))};
  return { data: d, result: structuredClone(entity) };
}

export function planningPreview(source,actorId,kind,args,now=Date.now()){const d=upgradeData(structuredClone(source)),u=d.users.find(x=>x.id===actorId);need(u,'login_required');return previewPlanning(d,u,kind,args,now,{command,validateSlot});}
export function planningTick(source,now=Date.now(),calendarMode='disabled'){const d=reconcilePlanning(upgradeData(structuredClone(source)),now,{validateSlot,queueCalendar,calendarMode});reconcilePld(d,now);return d;}
