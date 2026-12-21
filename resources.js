import {saveBilling,scopeBilling} from './billing.js';
import {applyCategories} from './consumables.js';
import {attendanceRevision} from './attendance.js';
import {upgradePlanning,certificationValid,enabled,reviewEligible} from './planning-core.js';
import {upgradeWorkflows} from './workflows.js';
export const DEFAULT_INSTRUMENT='vero-afm';
export const LEGACY_WEEKLY='pld';
export const usesPreferences=i=>i?.booking_mode==='preferences';
export const validClock=v=>typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v);
// Day numbers use the JavaScript convention. Monday belongs to the target
// booking week and Tuesday through Sunday belong to the preceding week.
export const openingDayOffset=day=>day>1?day-8:day-1;
export function openingPolicy(instrument){
 return structuredClone(instrument?.opening_policy??{
  stages:[{day:6,time:instrument?.sunday_opening??'00:00'},{day:0,time:'00:00'},{day:1,time:'09:00'}],
  lab_ids:[],user_ids:[]
 });
}
export function validatedOpeningPolicy(d,policy,prior){
 if(!Array.isArray(policy?.stages)||policy.stages.length!==3)throw Error('invalid_opening_order');
 let last=-Infinity;
 const stages=Array.from(policy.stages,row=>{
  if(!Number.isInteger(row?.day)||row.day<0||row.day>6||!validClock(row.time))throw Error('invalid_opening_order');
  const [h,m]=row.time.split(':').map(Number);
  const minute=openingDayOffset(row.day)*1440+h*60+m;
  if(minute<=last)throw Error('invalid_opening_order');
  last=minute;
  return {day:row.day,time:row.time};
 });
 const ids=(values,allowed)=>{
  if(!Array.isArray(values)||new Set(values).size!==values.length||values.some(id=>typeof id!=='string'||!allowed.has(id)))throw Error('invalid_opening_members');
  return values.slice();
 };
 return {stages,
  lab_ids:ids(policy.lab_ids,new Set(d.labs.filter(l=>!l.deleted_at).map(l=>l.id))),
  user_ids:ids(policy.user_ids,new Set(d.users.filter(u=>u.status==='approved'&&!u.blacklisted_at||prior?.user_ids?.includes(u.id)).map(u=>u.id)))};
}
export function openingStage(d,user,id=DEFAULT_INSTRUMENT){
 const instrument=instrumentFor(d,id);
 if(qualification(d,user.id,id)==='advanced')return 1;
 const p=instrument?.opening_policy;
 // Only the approved, effective affiliation is represented by user.lab_id.
 if(p&&(p.user_ids.includes(user.id)||p.lab_ids.includes(user.lab_id)))return 2;
 return 3;
}
export function instrumentView(i,user,admin,retiredLabs){
 const result={...i,authorized_user_ids:admin?i.authorized_user_ids:i.authorized_user_ids.filter(id=>id===user.id)};
 if(!admin)delete result.reviewer_ids;
 scopeBilling(result,user,admin,retiredLabs);
 if(i.opening_policy&&!admin){
  const p=i.opening_policy;
  result.opening_policy={stages:p.stages,lab_ids:p.lab_ids.filter(id=>id===user.lab_id),user_ids:p.user_ids.filter(id=>id===user.id)};
 }
 return result;
}
export function defaultInstrument(){return {id:DEFAULT_INSTRUMENT,booking_mode:'tiered',name:'Vero AFM',location:'',status:'available',access:'approved',authorized_user_ids:[],manager_ids:[],rules:null,modes:[{id:'self',name:'自行操作',en:'Self-operated'},{id:'assisted',name:'委託操作',en:'Assisted service'},{id:'training',name:'教育訓練',en:'Training'}],checkout_statuses:[{id:'normal',name:'正常',en:'Normal',requires_notes:false,blocks_booking:false},{id:'issue',name:'異常但可使用',en:'Issue — usable',requires_notes:true,blocks_booking:false},{id:'stop',name:'故障／停止使用',en:'Fault — stop use',requires_notes:true,blocks_booking:true}]};}
export function upgradeData(d){
 d.instruments||=[defaultInstrument()];
 // Only the legacy conversion needs to know the two old instrument identifiers.
 if(!d.instruments.some(i=>i.id===LEGACY_WEEKLY))d.instruments.push({...defaultInstrument(),id:LEGACY_WEEKLY,name:'PLD 長膜機',access:'trained',booking_mode:'preferences'});
 for(const i of d.instruments){
  const legacy=i.booking_mode===undefined;
  if(legacy)i.booking_mode=i.id===LEGACY_WEEKLY?'preferences':'tiered';
  if(i.sunday_opening===undefined)i.sunday_opening=i.id===DEFAULT_INSTRUMENT?(d.rules.afm_sunday_time??'00:00'):!usesPreferences(i)?null:'00:00';
  i.mode_revision??=0;
 }
 for(const w of d.pld_weeks||[])w.instrument_id??=LEGACY_WEEKLY;
 d.schema_revision=18;
 // Legacy account levels alone are not proof of instrument certification.
 d.certifications||=[];
 for(const i of d.instruments){i.manager_ids||=[];i.authorized_user_ids||=[];i.access||='approved';}
 for(const b of d.bookings){b.instrument_id||=DEFAULT_INSTRUMENT;b.instrument_name||=d.instruments.find(i=>i.id===b.instrument_id)?.name||'Vero AFM';}
 for(const t of d.probe_tables||[])t.instrument_id||=DEFAULT_INSTRUMENT;
 for(const p of d.probes)p.instrument_id||=d.probe_tables?.find(t=>t.id===p.table_id)?.instrument_id||DEFAULT_INSTRUMENT;
 for(const x of d.extensions)x.instrument_id||=d.bookings.find(b=>b.id===x.booking_id)?.instrument_id||DEFAULT_INSTRUMENT;
 return upgradePlanning(upgradeWorkflows(d));
}
export const resourceId=x=>x?.instrument_id||DEFAULT_INSTRUMENT;
export const instrumentFor=(d,id=DEFAULT_INSTRUMENT)=>d.instruments?.find(i=>i.id===id)||(id===DEFAULT_INSTRUMENT&&!d.instruments?defaultInstrument():null);
export const instrumentAdmin=(u,i)=>u?.role==='system_admin'||u?.role==='lab_manager'&&i?.manager_ids?.includes(u.id);
export const certificationLevels=['none','assisted','basic','advanced'];
// A week revision does not change when its instrument switches away and back.
// Resolve record actions from the stored entity, never a caller-supplied instrument.
export function bookingTargetId(d,action,a={}){
 const record=list=>d[list]?.find(x=>x.id===a.id);
 let id;
 if(action.startsWith('pld_'))id=a.instrument_id??LEGACY_WEEKLY;
 else if(['create_booking','create_bookings','create_series','import_bookings','join_waitlist','create_training'].includes(action))id=a.instrument_id||DEFAULT_INSTRUMENT;
 else if(['approve_booking','reject_booking','cancel_booking','request_extension','no_show','confirm_unoccupied','confirm_instrument_release'].includes(action))id=record('bookings')?.instrument_id;
 else if(['approve_extension','reject_extension'].includes(action))id=record('extensions')?.instrument_id;
 else if(['accept_waitlist','cancel_waitlist'].includes(action))id=record('waitlist')?.instrument_id;
 else if(action==='cancel_series')id=record('booking_series')?.instrument_id;
 return id;
}
export function bookingEpoch(d,action,a={}){
 const id=bookingTargetId(d,action,a);
 if(id)return instrumentFor(d,id)?.booking_epoch??0;
}
export function stampBooking(d,action,args){
 if(!d||args?.booking_epoch!==undefined)return args;
 const epoch=bookingEpoch(d,action,args);
 if(epoch!==undefined&&['create_booking','create_bookings','create_series','import_bookings','create_training','accept_waitlist','pld_claim','pld_preferences'].includes(action)){
  const id=bookingTargetId(d,action,args);
  const unit=d.me?{booking_unit_revision:d.me.unit_revision??0}:{};
  return {...args,...unit,booking_epoch:epoch,attendance_revision:attendanceRevision(instrumentFor(d,id))};
 }
 return epoch===undefined?args:{...args,booking_epoch:epoch};
}
export const certificationFor=(d,userId,instrumentId=DEFAULT_INSTRUMENT)=>d.certifications?.find(c=>c.user_id===userId&&c.instrument_id===instrumentId);
export const qualification=(d,userId,instrumentId=DEFAULT_INSTRUMENT)=>certificationFor(d,userId,instrumentId)?.level||'none';
export const bookingMethod=(d,userId,instrumentId=DEFAULT_INSTRUMENT)=>({assisted:'assisted',basic:'self',advanced:'self'})[qualification(d,userId,instrumentId)]||null;
export function instrumentAccess(u,i,d){return !!u&&!!i&&!!bookingMethod(d,u.id,i.id);}
export function currentBookingCertification(d,userId,instrumentId,now){
 const cert=certificationFor(d,userId,instrumentId);
 if(!certificationValid(cert,now)||!['assisted','basic','advanced'].includes(cert.level))return null;
 return usesPreferences(instrumentFor(d,instrumentId))&&cert.level==='assisted'?null:cert;
}
export function selectableInstruments(d,user,management=false,now=Date.now()){
 if(!enabled(user,now)||user.blacklisted_at)return [];
 return d.instruments.filter(instrument=>{
  if(management&&instrumentAdmin(user,instrument))return true;
  if(!['system_admin','lab_manager'].includes(user.role)&&!user.can_book)return false;
  return !!currentBookingCertification(d,user.id,instrument.id,now);
 });
}
export function configureInstrument(d,u,a,existing,now=Date.now()){
 const need=(ok,code='invalid_input')=>{if(!ok)throw Error(code);},trim=x=>String(x??'').trim();
 need(existing?instrumentAdmin(u,existing):u.role==='system_admin','forbidden');
 need(trim(a.name)&&trim(a.name).length<=100&&['available','maintenance','inactive'].includes(a.status));
 const booking_mode=a.booking_mode===undefined&&existing?existing.booking_mode:a.booking_mode;
 need(['tiered','preferences'].includes(booking_mode),'invalid_booking_mode');
 const switching=existing&&booking_mode!==existing.booking_mode;
 if(existing&&(a.mode_revision!==undefined||existing.booking_epoch))need(a.mode_revision===existing.mode_revision,'stale_request');
 if(switching){
  need(a.confirm_booking_mode===true&&a.previous_booking_mode===existing.booking_mode,'confirm_booking_mode');
  need(a.mode_revision===existing.mode_revision,'stale_request');
 }
 const sunday_opening=booking_mode==='tiered'&&a.sunday_opening!==undefined?a.sunday_opening:existing?.sunday_opening===null&&!switching?null:existing?.sunday_opening??'00:00';
 need(validClock(sunday_opening)||sunday_opening===null&&existing?.sunday_opening===null,'invalid_input');
 const pref=key=>booking_mode==='preferences'&&a[key]!==undefined?a[key]:existing?.[key];
 const preference_deadline=pref('preference_deadline'),offer_minutes=pref('offer_minutes');
 if(preference_deadline!==undefined)need(validClock(preference_deadline),'invalid_input');
 if(offer_minutes!==undefined)need(Number.isInteger(offer_minutes)&&offer_minutes>=1&&offer_minutes<=1440,'invalid_input');
 const settings={...saveBilling(d,a,existing),booking_mode,sunday_opening,mode_revision:(existing?.mode_revision||0)+1};
 if(booking_mode==='tiered'&&a.opening_policy!==undefined){
  if(existing)need(a.mode_revision===existing.mode_revision,'stale_request');
  settings.opening_policy=validatedOpeningPolicy(d,a.opening_policy,existing?.opening_policy);
  settings.sunday_opening=settings.opening_policy.stages[0].time;
 }else if(existing?.opening_policy){
  const original=openingPolicy(existing);
  if(booking_mode==='tiered'&&a.sunday_opening!==undefined&&a.sunday_opening!==existing.sunday_opening){
   need(a.mode_revision===existing.mode_revision,'stale_request');
   original.stages[0].time=sunday_opening;
  }
  settings.opening_policy=validatedOpeningPolicy(d,original,existing.opening_policy);
 }
 // Only method changes invalidate an existing booking view. Keep old records unchanged.
 if(switching||existing?.booking_epoch)settings.booking_epoch=(existing?.booking_epoch??0)+(switching?1:0);
 if(preference_deadline!==undefined)settings.preference_deadline=preference_deadline;
 if(offer_minutes!==undefined)settings.offer_minutes=offer_minutes;
 const cleanOptions=(items,kind)=>{need(Array.isArray(items)&&items.length>0&&items.length<=40,'checkout_options');const seen=new Set();return items.map(x=>{const name=trim(x.name),en=trim(x.en);need(name&&name.length<=100&&en.length<=100&&!seen.has(name),'checkout_options');seen.add(name);const id=existing?.[kind]?.some(v=>v.id===x.id)?x.id:crypto.randomUUID();return {id,name,en:en||name,...(kind==='checkout_statuses'?{requires_notes:!!x.requires_notes,blocks_booking:!!x.blocks_booking}:{})};});};
 const modes=cleanOptions(a.modes,'modes'),statuses=cleanOptions(a.checkout_statuses,'checkout_statuses');
 need(new Set(modes.map(x=>x.id)).size===modes.length&&new Set(statuses.map(x=>x.id)).size===statuses.length,'checkout_options');
 const ids=u.role==='system_admin'?(Array.isArray(a.authorized_user_ids)?[...new Set(a.authorized_user_ids)]:[]):existing.authorized_user_ids;need(ids.every(id=>d.users.some(u=>u.id===id)));need(['approved','trained'].includes(a.access));
 const managerIds=u.role==='system_admin'?[...new Set(a.manager_ids||[])]:existing.manager_ids;need(managerIds.every(id=>d.users.some(u=>u.id===id&&['system_admin','lab_manager'].includes(u.role))));
 if(a.review_required!==undefined||a.reviewer_ids!==undefined){
  if(existing)need(a.mode_revision===existing.mode_revision,'stale_request');
  const enabled=a.review_required===undefined?existing?.review_required??false:a.review_required;
  need(typeof enabled==='boolean','invalid_reviewers');
  const list=a.reviewer_ids===undefined?existing?.reviewer_ids||[]:a.reviewer_ids;
  need(Array.isArray(list),'invalid_reviewers');
  if(enabled){
   const instrument={id:existing?.id,manager_ids:managerIds};
   need(list.length>0&&list.length<=d.users.length&&new Set(list).size===list.length&&
    list.every(id=>reviewEligible(d.users.find(x=>x.id===id),instrument,now)),'invalid_reviewers');
  }
  settings.review_required=enabled;
  settings.reviewer_ids=enabled?[...list]:[];
 }else if(existing?.review_required){
  // Partial edits may not remove the only qualifying reviewer.
  const instrument={...existing,manager_ids:managerIds};
  need(existing.reviewer_ids.some(id=>reviewEligible(d.users.find(x=>x.id===id),instrument,now)),'invalid_reviewers');
 }
 let rules=null;if(a.rules){const r=a.rules;need(Number.isInteger(r.start_hour)&&Number.isInteger(r.end_hour)&&r.start_hour>=0&&r.end_hour<=24&&r.start_hour<r.end_hour&&Number.isInteger(r.max_hours)&&r.max_hours>=1&&r.max_hours<=24&&['all','advanced','closed'].includes(r.weekend)&&['all','advanced','closed'].includes(r.evening)&&['system_admin','lab_manager'].includes(r.extension_role),'invalid_rules');need(r.hourly_rate==null||Number.isFinite(r.hourly_rate)&&r.hourly_rate>=0,'invalid_price');rules={start_hour:r.start_hour,end_hour:r.end_hour,max_hours:r.max_hours,weekend:r.weekend,evening:r.evening,extension_role:r.extension_role,hourly_rate:r.hourly_rate??null};}
 applyCategories(settings,existing,a);
 return {...settings,id:existing?.id||crypto.randomUUID(),name:trim(a.name),location:trim(a.location).slice(0,200),status:a.status,access:u.role==='system_admin'?a.access:existing.access,authorized_user_ids:ids,manager_ids:managerIds,rules,modes,checkout_statuses:statuses};
}
