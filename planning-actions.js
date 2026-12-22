import {billingRule,recordSamples} from './billing.js';
import {autoReleaseAt} from './attendance.js';
import {includeHistoricalProbes} from './archive-history.js';
import {HOUR,DAY,need,clean,uid,time,day,validDay,enabled,mayCertify,currentWaitlistEntry,managesLab,managesInstrument,find,overlaps,committed,defaults,policyFor,bufferWindow,holdWindow,reservedDuring,certificationValid,qualifiedOperator,notice,bookingReviewers,notifyManagers,bookingExtras,personalConflicts,costRows,afterPlanningMutation,operatorRequestCurrent,closeObsoleteOperatorRequests,reserveRequiredAccessories} from './planning-core.js';
import {parseImport} from './planning-import.js';
const stamp=now=>new Date(now).toISOString();
const future=b=>['pending','booked'].includes(b.status);
const fingerprint=rows=>JSON.stringify(rows.map(x=>[x.id||x.index,x.start,x.end,x.status,x.error||'',x.revision||0]));
const impact=(d,id,start,end)=>d.bookings.filter(b=>b.instrument_id===id&&['pending','booked','checked_in'].includes(b.status)&&overlaps(start,end,...bufferWindow(d,b))).map(({id,start,end,status})=>({id,start,end,status}));
function seriesSlots(a){need(Number.isInteger(a.count)&&a.count>=1&&a.count<=36&&Number.isInteger(a.interval_days)&&a.interval_days>=1&&a.interval_days<=30,'series_limit');return Array.from({length:a.count},(_,index)=>({index,start:stamp(time(a.start)+index*a.interval_days*DAY),end:stamp(time(a.end)+index*a.interval_days*DAY),purpose:a.purpose}));}
export function previewPlanning(d,u,kind,a,now,ctx){
 need(enabled(u,now),'inactive');
 if(kind==='maintenance'){need(managesInstrument(d,u,a.instrument_id),'forbidden');need(time(a.end)>time(a.start)&&time(a.end)>now,'invalid_time');const rows=impact(d,a.instrument_id,a.start,a.end);return {rows,token:fingerprint(rows)};}
 if(kind==='policy'||kind==='date_exception'){need(managesInstrument(d,u,a.instrument_id),'forbidden');const rows=d.bookings.filter(b=>b.instrument_id===a.instrument_id&&future(b)&&time(b.end)>now&&(kind==='policy'||day(b.start)===a.date)).map(({id,start,end,status})=>({id,start,end,status}));return {rows,token:kind==='date_exception'?JSON.stringify({rows:fingerprint(rows),dateRules:d.date_exceptions.filter(e=>e.instrument_id===a.instrument_id&&e.date===a.date).map(e=>[e.id,e.revision||0,e.status,e.kind,e.start_hour,e.end_hour,e.access])}):fingerprint(rows)};}
 need(['series','import','selection','recheck'].includes(kind));const input=kind==='series'?seriesSlots(a):kind==='import'?parseImport(a.text,a.format,a.timezone):(a.slots||[]).map((x,index)=>({...x,index}));need(input.length>0&&input.length<=72,'invalid_selection');let temp=structuredClone(d);const rows=[];
 for(const slot of input){try{if(slot.error)throw Error(slot.error);if(kind==='import'&&temp.import_sources.some(x=>x.user_id===u.id&&x.instrument_id===a.instrument_id&&x.source_uid===slot.source_uid))throw Error('import_duplicate');const args={...a,...slot,force_pending:kind==='import',acknowledge_conflicts:a.acknowledge_conflicts||false};const out=ctx.command(temp,u.id,'create_booking',args,{now,calendarMode:'simulated'});if(kind!=='recheck')temp=out.data;if(kind==='import')temp.import_sources.push({user_id:u.id,instrument_id:a.instrument_id,source_uid:slot.source_uid});rows.push({...slot,status:'ready',warnings:personalConflicts(d,u,slot.start,slot.end,a.instrument_id).length?['personal_conflict_ack']:[]});}catch(e){rows.push({...slot,status:'blocked',error:e.message});}}
 // A recurring/CSV preview also fixes the applicant, paying unit and tariff revision.
 const revision=d.instruments.find(i=>i.id===a.instrument_id)?.billing_revision??0;
 const scope=['series','import'].includes(kind)?JSON.stringify([u.id,u.lab_id,u.unit_revision??0,a.instrument_id,revision])+'|':'';
 return {rows,token:scope+fingerprint(rows),checked_at:stamp(now)};
}
export function applyPlanning(d,u,action,a,now,ctx){
 const exec=(actor,action,args,acceptingWaitlist)=>{const out=ctx.command(d,actor,action,args,{now,calendarMode:ctx.calendarMode,acceptingWaitlist});Object.assign(d,out.data);return out.result;};
 const canInstrument=id=>need(managesInstrument(d,u,id),'forbidden');
 const matching=(kind)=>{const p=previewPlanning(d,u,kind,a,now,ctx);need(a.preview_token===p.token,'preview_stale');return p;};
 const auditSystem=(action,b,detail)=>d.audit.unshift({id:uid(),action,entity_id:b.id,user_id:b.user_id,lab_id:b.lab_id,actor_id:u.id,created_at:stamp(now),detail});
 switch(action){
 case 'create_series':case 'import_bookings':{
  const kind=action==='create_series'?'series':'import',p=matching(kind),selected=a.selected_indices??p.rows.map(r=>r.index);need(Array.isArray(selected)&&selected.length>0&&new Set(selected).size===selected.length,'invalid_selection');need(selected.every(i=>p.rows.some(r=>r.index===i&&r.status==='ready')),'preview_stale');need(['all','skip'].includes(a.conflict_policy),'invalid_input');if(a.conflict_policy==='all')need(selected.length===p.rows.length&&p.rows.every(r=>r.status==='ready'),'series_conflict');
  const group={id:uid(),user_id:u.id,lab_id:u.lab_id,instrument_id:a.instrument_id,kind,created_at:stamp(now),booking_ids:[],skipped:p.rows.filter(r=>!selected.includes(r.index)).map(r=>({index:r.index,start:r.start,error:r.error||'not_selected'}))};
  for(const row of p.rows.filter(r=>selected.includes(r.index))){const b=exec(u.id,'create_booking',{...a,...row,force_pending:kind==='import'}),saved=find(d.bookings,b.id);saved.series_id=group.id;group.booking_ids.push(b.id);if(kind==='import')d.import_sources.push({id:uid(),user_id:u.id,lab_id:u.lab_id,instrument_id:a.instrument_id,source_uid:row.source_uid,booking_id:b.id,created_at:stamp(now)});}
  d.booking_series.push(group);return group;
 }
 case 'cancel_series':{const s=find(d.booking_series,a.id);need(u.id===s.user_id||managesLab(u,s.lab_id),'forbidden');need(clean(a.reason),'reason_required');for(const id of s.booking_ids){const b=find(d.bookings,id);if(future(b)&&time(b.start)>now)exec(u.id,'cancel_booking',{id,booking_epoch:a.booking_epoch});}const saved=find(d.booking_series,s.id);saved.cancelled_at=stamp(now);saved.cancel_reason=clean(a.reason);return saved;}
 case 'join_waitlist':{
  need(!d.waitlist.some(w=>w.user_id===u.id&&w.instrument_id===a.instrument_id&&time(w.start)===time(a.start)&&time(w.end)===time(a.end)&&['waiting','offered','requested'].includes(w.status)),'duplicate_waitlist');ctx.validateSlot(d,u,a.start,a.end,now,undefined,false,a.instrument_id,{...a,skipAvailability:true,skipQuota:true,skipApproval:true});const w={id:uid(),instrument_id:a.instrument_id,user_id:u.id,lab_id:u.lab_id,start:a.start,end:a.end,purpose:clean(a.purpose),accessory_ids:a.accessory_ids||[],project_id:a.project_id||null,status:'waiting',created_at:stamp(now),sequence:d.waitlist.length+1};
  if(billingRule(d.instruments.find(i=>i.id===w.instrument_id),w.start)?.method==='sample')recordSamples(w,a.sample_count);
  d.waitlist.push(w);return w;
 }
 case 'cancel_waitlist':{const w=find(d.waitlist,a.id),live=currentWaitlistEntry(w,find(d.users,w.user_id));need(w.user_id===u.id||managesLab(u,live.lab_id),'forbidden');need(['waiting','offered'].includes(w.status),'stale_request');Object.assign(w,live);w.status='cancelled';w.cancelled_at=stamp(now);refreshWaitlist(d,now,ctx.validateSlot,[w]);return w;}
 case 'accept_waitlist':{const w=find(d.waitlist,a.id);need(w.user_id===u.id&&w.status==='offered'&&time(w.expires_at)>now,'waitlist_expired');const b=exec(u.id,'create_booking',{...w,sample_count:a.sample_count??w.sample_count,booking_epoch:a.booking_epoch,acknowledge_conflicts:!!a.acknowledge_conflicts},w.id);const saved=find(d.waitlist,w.id);Object.assign(saved,currentWaitlistEntry(saved,u));saved.status=b.status==='pending'?'requested':'fulfilled';saved.booking_id=b.id;return b;}
 case 'save_booking_policy':{canInstrument(a.instrument_id);matching('policy');const old=d.booking_policies[a.instrument_id];need((old?.revision||0)===(a.revision||0),'stale_request');const p={...defaults,...a.policy};for(const k of ['before_minutes','after_minutes','approval_lead_minutes','approval_timeout_minutes','auto_release_minutes','offer_minutes'])need(Number.isInteger(p[k])&&p[k]>=0&&p[k]<=10080,'invalid_rules');need(p.offer_minutes>=1&&['warn','block'].includes(p.person_conflict),'invalid_rules');need(Array.isArray(p.required_accessory_ids)&&p.required_accessory_ids.every(id=>d.accessories.some(x=>x.id===id&&x.instrument_ids.includes(a.instrument_id))),'accessory_unavailable');d.booking_policies[a.instrument_id]={...p,requires_presence:!!p.requires_presence,revision:(old?.revision||0)+1,updated_at:stamp(now),updated_by:u.id};return {id:a.instrument_id,...d.booking_policies[a.instrument_id]};}
 case 'save_accessory':{need(u.role==='system_admin','forbidden');need(clean(a.name,100)&&Array.isArray(a.instrument_ids)&&a.instrument_ids.length&&a.instrument_ids.every(id=>d.instruments.some(i=>i.id===id))&&['available','maintenance','inactive'].includes(a.status));const old=a.id?find(d.accessories,a.id):null;if(old)need(old.revision===a.revision,'stale_request');const x={id:old?.id||uid(),name:clean(a.name,100),instrument_ids:[...new Set(a.instrument_ids)],status:a.status,revision:(old?.revision||0)+1};if(old)Object.assign(old,x);else d.accessories.push(x);return x;}
 case 'save_date_exception':{canInstrument(a.instrument_id);need(validDay(a.date)&&a.date>=day(now)&&['open','closed'].includes(a.kind)&&['all','advanced'].includes(a.access),'invalid_rules');need(Number.isInteger(a.start_hour)&&Number.isInteger(a.end_hour)&&a.start_hour>=0&&a.end_hour<=24&&a.end_hour>a.start_hour,'invalid_rules');need(clean(a.reason),'reason_required');matching('date_exception');const old=d.date_exceptions.find(x=>x.instrument_id===a.instrument_id&&x.date===a.date&&x.status==='active');const x={id:old?.id||uid(),instrument_id:a.instrument_id,date:a.date,kind:a.kind,start_hour:a.start_hour,end_hour:a.end_hour,access:a.access,reason:clean(a.reason),revision:(old?.revision||0)+1,status:'active',updated_by:u.id,updated_at:stamp(now)};if(old)Object.assign(old,x);else d.date_exceptions.push(x);for(const b of impact(d,a.instrument_id,a.date+'T00:00:00+08:00',stamp(time(a.date+'T00:00:00+08:00')+DAY)))notice(d,find(d.bookings,b.id).user_id,'date_exception',x.id+'|'+x.updated_at,'開放日期規則已變更，請查看預約。 / Date availability changed; review your booking.',now,{booking_id:b.id});return x;}
 case 'remove_date_exception':{const x=find(d.date_exceptions,a.id);canInstrument(x.instrument_id);need(x.status==='active'&&(x.revision||0)===(a.revision||0),'stale_request');need(clean(a.reason),'reason_required');x.revision=(x.revision||0)+1;x.status='removed';x.removed_by=u.id;x.removed_at=stamp(now);x.remove_reason=clean(a.reason);return x;}
 case 'certification_validity':{const c=find(d.certifications,a.id),target=find(d.users,c.user_id);need(mayCertify(u,target,c.instrument_id),'forbidden');need(c.revision===a.revision,'certification_stale');if(u.role==='lab_manager')need((a.expected_unit_revision??0)===(target.unit_revision??0),'unit_changed');need((!a.valid_from||validDay(a.valid_from))&&(!a.valid_until||validDay(a.valid_until))&&(!a.valid_from||!a.valid_until||a.valid_from<=a.valid_until));need(clean(a.reason),'reason_required');const before={...c};Object.assign(c,{valid_from:a.valid_from||null,valid_until:a.valid_until||null,certified_by:u.id,certified_at:stamp(now),revision:c.revision+1});for(const b of d.bookings.filter(b=>(b.user_id===target.id||b.operator_id===target.id)&&b.instrument_id===c.instrument_id&&future(b)))b.qualification_notice_at=stamp(now);return {id:c.id,user_id:target.id,lab_id:target.lab_id,before,after:{...c},reason:clean(a.reason)};}
 case 'assign_operator':{const b=find(d.bookings,a.id),operator=find(d.users,a.operator_id);need(managesLab(u,b.lab_id),'forbidden');need(!b.operator_id,'operator_consent_required');need(b.booking_method==='assisted'&&future(b));ctx.validateSlot(d,find(d.users,b.user_id),b.start,b.end,now,b.id,false,b.instrument_id,{operator_id:operator.id});b.operator_id=operator.id;return b;}
 case 'propose_operator':{const b=find(d.bookings,a.id),to=find(d.users,a.operator_id);need(managesLab(u,b.lab_id)||managesInstrument(d,u,b.instrument_id),'forbidden');need(future(b)&&b.booking_method==='assisted'&&time(b.start)>now,'invalid_time');need(clean(a.reason),'reason_required');need(qualifiedOperator(d,to,b.instrument_id,b.start,b.end,now),'operator_unqualified');closeObsoleteOperatorRequests(d,new Set([b.id]),now,u.id);need(!d.operator_requests.some(x=>x.booking_id===b.id&&x.status==='pending'),'duplicate_request');const x={id:uid(),booking_id:b.id,instrument_id:b.instrument_id,user_id:b.user_id,lab_id:b.lab_id,from_id:b.operator_id||null,to_id:to.id,reason:clean(a.reason),status:'pending',created_by:u.id,created_at:stamp(now),booking_start:b.start,booking_end:b.end};d.operator_requests.push(x);notice(d,to.id,'operator_offer',x.id,'有代工接任邀請，請確認。 / Please review an operator assignment.',now);return x;}
 case 'accept_operator':case 'decline_operator':{const x=find(d.operator_requests,a.id),b=find(d.bookings,x.booking_id);need(x.to_id===u.id&&x.status==='pending','forbidden');need(operatorRequestCurrent(x,b,now),'stale_request');if(action==='accept_operator'){const owner=find(d.users,b.user_id);ctx.validateSlot(d,owner,b.start,b.end,now,b.id,false,b.instrument_id,{operator_id:u.id});x.before={operator_id:b.operator_id||null};b.operator_id=u.id;x.status='accepted';notice(d,b.user_id,'operator_changed',x.id,'代工操作員已更換。 / Your operator assignment changed.',now,{booking_id:b.id});}else{x.status='declined';need(clean(a.reason),'reason_required');x.decline_reason=clean(a.reason);}x.reviewed_at=stamp(now);return x;}
 case 'save_quota':{need(['lab','user'].includes(a.scope),'invalid_input');const lab=a.scope==='lab'?find(d.labs,a.subject_id).id:find(d.users,a.subject_id).lab_id;need(managesLab(u,lab),'forbidden');need(Number.isFinite(a.hours)&&a.hours>0&&a.hours<=10000&&Number.isInteger(a.peak_start)&&Number.isInteger(a.peak_end)&&a.peak_start>=0&&a.peak_end<=24&&a.peak_start<a.peak_end&&['active','inactive'].includes(a.status));need(!a.instrument_id||d.instruments.some(i=>i.id===a.instrument_id));const old=a.id?find(d.quotas,a.id):null;if(old){need(managesLab(u,old.lab_id),'forbidden');need(old.revision===a.revision,'stale_request');}const x={id:old?.id||uid(),scope:a.scope,subject_id:a.subject_id,lab_id:lab,instrument_id:a.instrument_id||null,hours:a.hours,peak_only:!!a.peak_only,peak_start:a.peak_start,peak_end:a.peak_end,status:a.status,revision:(old?.revision||0)+1,updated_at:stamp(now)};if(old)Object.assign(old,x);else d.quotas.push(x);return x;}
 case 'grant_booking_exception':{const target=find(d.users,a.user_id);need(managesLab(u,target.lab_id),'forbidden');find(d.instruments,a.instrument_id);need(['quota','personal_conflict'].includes(a.kind)&&time(a.end)>time(a.start)&&time(a.start)>now);need(clean(a.reason),'reason_required');const x={id:uid(),user_id:target.id,lab_id:target.lab_id,instrument_id:a.instrument_id,start:a.start,end:a.end,kind:a.kind,reason:clean(a.reason),status:'approved',approved_by:u.id,created_at:stamp(now)};d.booking_exceptions.push(x);return x;}
 case 'save_project':{const lab=a.lab_id||u.lab_id;need(managesLab(u,lab),'forbidden');need(clean(a.code,40)&&clean(a.name,100)&&validDay(a.valid_from)&&validDay(a.valid_until)&&a.valid_from<=a.valid_until&&['active','closed'].includes(a.status));const old=a.id?find(d.projects,a.id):null;if(old){need(managesLab(u,old.lab_id),'forbidden');need(old.revision===a.revision,'stale_request');}need(!d.projects.some(x=>x.lab_id===lab&&x.code===clean(a.code,40)&&x.id!==old?.id),'project_duplicate');const x={id:old?.id||uid(),lab_id:lab,code:clean(a.code,40),name:clean(a.name,100),valid_from:a.valid_from,valid_until:a.valid_until,status:a.status,revision:(old?.revision||0)+1,updated_by:u.id,updated_at:stamp(now)};if(old)Object.assign(old,x);else d.projects.push(x);return x;}
 case 'save_approval_delegate':{const target=find(d.users,a.user_id);need(managesLab(u,target.lab_id)&&target.id!==u.id&&enabled(target,now),'forbidden');need(time(a.expires_at)>now&&time(a.expires_at)<=now+90*DAY&&clean(a.reason),'invalid_input');const x={id:uid(),user_id:target.id,lab_id:target.lab_id,expires_at:a.expires_at,status:'active',reason:clean(a.reason),created_by:u.id,created_at:stamp(now)};d.approval_delegations.push(x);return x;}
 case 'revoke_approval_delegate':{const x=find(d.approval_delegations,a.id);need(managesLab(u,x.lab_id),'forbidden');x.status='revoked';x.revoked_at=stamp(now);return x;}
 case 'plan_maintenance':{canInstrument(a.instrument_id);need(clean(a.reason),'reason_required');const p=matching('maintenance');const x={id:uid(),instrument_id:a.instrument_id,start:a.start,end:a.end,reason:clean(a.reason),status:'active',created_by:u.id,created_at:stamp(now),impacted:p.rows.map(r=>({booking_id:r.id,start:r.start,end:r.end,status:'unresolved'}))};d.maintenance_windows.push(x);for(const row of x.impacted){const b=find(d.bookings,row.booking_id);b.maintenance_id=x.id;notice(d,b.user_id,'maintenance',x.id+'|'+b.id,'預約受維修影響，請查看處理進度。 / Maintenance affects this booking.',now,{booking_id:b.id});}return x;}
 case 'maintenance_resolve':{const w=find(d.maintenance_windows,a.maintenance_id);canInstrument(w.instrument_id);const row=find(w.impacted.map(x=>({...x,id:x.booking_id})),a.id),b=find(d.bookings,a.id);need(row.status==='unresolved'&&future(b),'stale_request');need(clean(a.reason),'reason_required');const before={start:b.start,end:b.end,status:b.status};if(a.kind==='cancel'){b.status='cancelled';b.cancelled_by=u.id;b.cancelled_at=stamp(now);}else {need(a.kind==='reschedule');reviewExpiredHolds(d,now,ctx.validateSlot,{instrument_id:b.instrument_id,start:a.start,end:a.end});ctx.validateSlot(d,find(d.users,b.user_id),a.start,a.end,now,b.id,false,b.instrument_id);Object.assign(b,{start:a.start,end:a.end});reserveRequiredAccessories(d,b);if(b.status==='pending')b.approval_deadline=bookingExtras(d,find(d.users,b.user_id),{...b},now).approval_deadline;}for(const e of d.extensions.filter(x=>x.booking_id===b.id&&x.status==='pending'))e.status='cancelled';const saved=w.impacted.find(x=>x.booking_id===b.id);Object.assign(saved,{status:a.kind,reason:clean(a.reason),before,after:{start:b.start,end:b.end,status:b.status},resolved_by:u.id,resolved_at:stamp(now)});if(before.status==='booked')ctx.queueCalendar(d,b,ctx.calendarMode,stamp(now));notice(d,b.user_id,'maintenance_resolved',w.id+'|'+b.id+'|resolved','維修影響的預約已處理。 / Your affected booking has been updated.',now,{booking_id:b.id});return {...saved,id:b.id,user_id:b.user_id,lab_id:b.lab_id};}
 case 'close_maintenance':{const w=find(d.maintenance_windows,a.id);canInstrument(w.instrument_id);need(!w.impacted.some(x=>x.status==='unresolved'&&future(d.bookings.find(b=>b.id===x.booking_id))),'maintenance_unresolved');need(clean(a.reason),'reason_required');w.status='closed';w.closed_at=stamp(now);w.close_reason=clean(a.reason);return w;}
 case 'confirm_unoccupied':{const b=find(d.bookings,a.id);need(managesInstrument(d,u,b.instrument_id)||managesLab(u,b.lab_id),'forbidden');need(b.status==='booked'&&now>=time(b.start)&&clean(a.reason),'invalid_input');b.unoccupied_confirmed_at=stamp(now);b.unoccupied_confirmed_by=u.id;b.unoccupied_reason=clean(a.reason);return b;}
 case 'confirm_instrument_release':{const b=find(d.bookings,a.id);canInstrument(b.instrument_id);need(b.status==='checked_in'&&now>time(b.end)&&clean(a.reason),'invalid_input');const i=find(d.instruments,b.instrument_id),status=find(i.checkout_statuses,a.instrument_status),mode=find(i.modes,a.usage_mode);b.release_before=structuredClone(b);Object.assign(b,{status:'completed',checked_out_at:stamp(now),checked_out_by:u.id,checkout_confirmed_by_manager:true,notes:clean(a.reason),instrument_status:{...status},usage_mode:{...mode}});if(status.blocks_booking)i.status='maintenance';return b;}
 case 'create_training':{canInstrument(a.instrument_id);const cert=d.certifications.find(c=>c.user_id===u.id&&c.instrument_id===a.instrument_id);need(cert?.level==='advanced','instrument_access');need(clean(a.name,100)&&Number.isInteger(a.capacity)&&a.capacity>=1&&a.capacity<=100&&(!a.lab_ids||a.lab_ids.every(id=>d.labs.some(l=>l.id===id))));const b=exec(u.id,'create_booking',{...a,purpose:a.name});const x={id:uid(),booking_id:b.id,instrument_id:b.instrument_id,instructor_id:u.id,user_id:u.id,lab_id:u.lab_id,name:clean(a.name,100),start:b.start,end:b.end,capacity:a.capacity,lab_ids:a.lab_ids||[],attendees:[],status:b.status==='pending'?'pending':'open',created_at:stamp(now)};find(d.bookings,b.id).training_id=x.id;d.training_sessions.push(x);return x;}
 case 'join_training':{const x=find(d.training_sessions,a.id);need(x.status==='open'&&time(x.start)>now&&(!x.lab_ids.length||x.lab_ids.includes(u.lab_id)),'training_closed');need(!x.attendees.some(p=>p.user_id===u.id&&p.status!=='cancelled'),'duplicate_request');need(x.attendees.filter(p=>p.status!=='cancelled').length<x.capacity,'training_full');x.attendees.push({user_id:u.id,lab_id:u.lab_id,name:u.name,status:'enrolled',joined_at:stamp(now)});return {id:x.id,user_id:u.id,lab_id:u.lab_id};}
 case 'leave_training':{const x=find(d.training_sessions,a.id),p=x.attendees.find(p=>p.user_id===u.id&&p.status!=='cancelled');need(p&&time(x.start)>now,'training_closed');p.status='cancelled';p.cancelled_at=stamp(now);return {id:x.id,user_id:u.id,lab_id:u.lab_id};}
 case 'training_attendance':{const x=find(d.training_sessions,a.id);need(x.status==='open','training_closed');need(x.instructor_id===u.id||managesInstrument(d,u,x.instrument_id),'forbidden');need(time(x.start)<=now&&['present','absent'].includes(a.status),'invalid_time');const p=x.attendees.find(p=>p.user_id===a.user_id&&p.status!=='cancelled');need(p,'not_found');p.status=a.status;p.recorded_by=u.id;p.recorded_at=stamp(now);return {id:x.id,user_id:p.user_id,lab_id:p.lab_id,status:a.status};}
 case 'cancel_training':{const x=find(d.training_sessions,a.id);need(x.instructor_id===u.id||managesInstrument(d,u,x.instrument_id),'forbidden');need(time(x.start)>now&&clean(a.reason),'invalid_time');const b=find(d.bookings,x.booking_id),synced=b.status==='booked';need(future(b),'training_closed');b.status='cancelled';b.cancelled_by=u.id;b.cancelled_at=stamp(now);if(synced)ctx.queueCalendar(d,b,ctx.calendarMode,stamp(now));else b.calendar_status='not_required';x.status='cancelled';x.cancel_reason=clean(a.reason);for(const p of x.attendees.filter(p=>p.status!=='cancelled'))notice(d,p.user_id,'training_cancel',x.id,'訓練場次已取消。 / The training session was cancelled.',now);return x;}
 case 'open_cost_dispute':{const b=find(d.bookings,a.id);need(b.user_id===u.id&&['completed','no_show'].includes(b.status),'forbidden');need(!d.cost_disputes.some(x=>x.booking_id===b.id&&x.status==='open'),'duplicate_request');need(clean(a.reason),'reason_required');const x={id:uid(),booking_id:b.id,user_id:u.id,lab_id:b.lab_id,instrument_id:b.instrument_id,status:'open',reason:clean(a.reason),created_at:stamp(now)};d.cost_disputes.push(x);notifyManagers(d,b.lab_id,'cost_dispute',x.id,'有待處理的費用爭議。 / A cost dispute needs review.',now);return x;}
 case 'resolve_cost_dispute':{const x=find(d.cost_disputes,a.id),b=find(d.bookings,x.booking_id);need(managesLab(u,x.lab_id)&&u.id!==x.user_id,'forbidden');need(x.status==='open'&&['approve','reject'].includes(a.decision),'stale_request');need(clean(a.reason),'reason_required');if(a.decision==='approve'){const row=costRows(d,u).find(r=>r.id===b.id);need(row?.base!=null,'cost_unknown');need(Number.isFinite(a.amount)&&Math.abs(a.amount*100-Math.round(a.amount*100))<1e-7&&row.total+a.amount>=0,'invalid_price');d.cost_adjustments.push({id:uid(),booking_id:b.id,user_id:b.user_id,lab_id:b.lab_id,project_code:b.project_code||'',amount:a.amount,currency:'TWD',dispute_id:x.id,reason:clean(a.reason),approved_by:u.id,created_at:stamp(now)});}Object.assign(x,{status:a.decision==='approve'?'resolved':'rejected',review_reason:clean(a.reason),reviewed_by:u.id,reviewed_at:stamp(now)});notice(d,b.user_id,'cost_resolved',x.id,'費用爭議已有處理結果。 / Your cost dispute has been reviewed.',now);return x;}
 case 'read_notice':{const x=find(d.notices,a.id);need(x.user_id===u.id,'forbidden');x.read_at=stamp(now);return x;}
 case 'create_archive':{const lab=a.lab_id||u.lab_id;need(managesLab(u,lab),'forbidden');need(Number.isInteger(a.year)&&a.year>=2000&&a.year<=Number(day(now).slice(0,4)),'invalid_input');const from=`${a.year}-01-01T00:00:00+08:00`,to=`${a.year+1}-01-01T00:00:00+08:00`,within=x=>{const t=time(x.start||x.taken_at||x.created_at||x.approved_at);return t>=time(from)&&t<time(to);};const bookings=d.bookings.filter(b=>b.lab_id===lab&&within(b)),ids=new Set(bookings.map(b=>b.id)),probes=d.probes.filter(p=>p.lab_id===lab),tables=d.probe_tables.filter(t=>t.lab_id===lab||probes.some(p=>p.table_id===t.id));const payload={bookings,users:d.users.filter(u=>u.lab_id===lab).map(({id,name,role,lab_id})=>({id,name,role,lab_id})),instruments:d.instruments.map(({id,name})=>({id,name})),probes,probe_tables:tables.map(t=>({...t,default_grants:t.default_grants.filter(id=>d.users.some(u=>u.id===id&&u.lab_id===lab))})),assets:d.assets.filter(a=>tables.some(t=>t.id===a.table_id))};for(const key of ['usages','purchases','extensions','attendance_requests','audit','stock_movements','cost_disputes','cost_adjustments','quota_movements'])payload[key]=(d[key]||[]).filter(x=>(x.lab_id===lab||!x.lab_id&&d.users.some(u=>u.id===x.user_id&&u.lab_id===lab))&&(ids.has(x.booking_id)||within(x)));payload.handovers=d.handovers.filter(h=>h.lab_id===lab&&h.status==='completed'&&within(h));for(const rows of Object.values(payload))for(const row of rows){if(row.booking_id&&!ids.has(row.booking_id)){const related=d.bookings.find(b=>b.id===row.booking_id&&b.lab_id===lab);if(related){bookings.push(related);ids.add(related.id);}}}includeHistoricalProbes(d,payload,lab,time(to));const people=new Set();const collect=value=>{if(!value||typeof value!=='object')return;for(const [key,v]of Object.entries(value)){if(['user_id','actor_id','operator_id','recorded_by','checked_in_by','checked_out_by','approved_by','responsible_id','requested_by','reviewed_by','created_by','from_id','to_id'].includes(key)&&typeof v==='string')people.add(v);else if(v&&typeof v==='object')collect(v);}};collect(payload);payload.users=d.users.filter(u=>u.lab_id===lab||people.has(u.id)).map(({id,name,role,lab_id})=>({id,name,role,lab_id}));const x={id:uid(),lab_id:lab,year:a.year,revision:d.archives.filter(x=>x.lab_id===lab&&x.year===a.year).length+1,created_by:u.id,created_at:stamp(now),counts:Object.fromEntries(Object.entries(payload).map(([k,v])=>[k,v.length])),payload:structuredClone(payload)};d.archives.push(x);return {id:x.id,lab_id:lab,year:x.year,revision:x.revision,counts:x.counts};}
 default:return undefined;
 }
}

// Entry ids are single use. Renewing a certification cannot revive an offer
// that had already lapsed before the next scheduler pass.
function eligibleForQueue(d,w,now){
 const u=d.users.find(x=>x.id===w.user_id);
 if(!enabled(u,now)||u.blacklisted_at||(!managesLab(u,u.lab_id)&&!u.can_book))return false;
 const cert=d.certifications.find(c=>c.user_id===w.user_id&&c.instrument_id===w.instrument_id);
 return certificationValid(cert,now)&&certificationValid(cert,w.start,time(w.end)-1);
}
const replyLimit=(d,w,u)=>time(w.start)-(managesLab(u,u.lab_id)&&!d.instruments.find(i=>i.id===w.instrument_id)?.review_required?0:policyFor(d,w.instrument_id).approval_lead_minutes*60000);
const taipeiTime=ts=>stamp(time(ts)+8*HOUR).slice(0,16).replace('T',' ');
function offerNotice(d,w,now){
 const name=find(d.instruments,w.instrument_id).name.replace(/\s+\/\s+/g,'／');
 const slot=name+' · '+taipeiTime(w.start)+' – '+taipeiTime(w.end);
 const limit=taipeiTime(w.expires_at);
 notice(d,w.user_id,'waitlist_offer',w.id,
  '候補邀請 · '+slot+'，請於 '+limit+' 前回覆（台北時間）。 / Waitlist offer · '+slot+'. Reply before '+limit+' (Taipei time).',
  now,{waitlist_id:w.id,instrument_id:w.instrument_id});
}
function ineligible(d,w,now,reason){
 w.status='ineligible';w.reason=reason;
 notice(d,w.user_id,'waitlist_ineligible',w.id,'候補資格已變更，請重新確認。 / Your waitlist eligibility changed.',now);
}
function advanceWaitlist(d,now,validateSlot,rows,before){
 for(const w of rows){
  if(w.status==='requested'){
   const b=d.bookings.find(b=>b.id===w.booking_id);
   if(b&&['booked','checked_in','completed'].includes(b.status))w.status='fulfilled';
   else if(!b||b.status!=='pending'||time(b.approval_deadline||b.start)<=now)w.status='closed';
   continue;
  }
  if(w.status==='offered'&&(time(w.expires_at)<=now||time(w.start)<=now)){
   w.status='expired';
   notice(d,w.user_id,'waitlist_expired',w.id,'候補確認期限已過。 / Your waitlist offer expired.',now);
   continue;
  }
  if(!['waiting','offered'].includes(w.status))continue;
  if(!eligibleForQueue(d,w,now)||before&&w.status==='offered'&&!eligibleForQueue(before,w,now)){
   ineligible(d,w,now,'certification_expired');continue;
  }
  if(w.status==='offered'){
   // A change of priority alone is rechecked at acceptance and preserves
   // the existing invitation window. Loss of actual eligibility is final.
   const u=find(d.users,w.user_id);
   try{validateSlot(d,u,w.start,w.end,now,undefined,false,w.instrument_id,{...w,skipAvailability:true,skipQuota:true});}
   catch(e){if(['instrument_access','certification_expired','inactive','project_unavailable','weekend_restricted','evening_restricted','approval_deadline','maintenance_window'].includes(e.message))ineligible(d,w,now,e.message);}
  }
 }
 for(const w of rows.filter(x=>x.status==='waiting').sort((a,b)=>a.sequence-b.sequence)){
  const u=find(d.users,w.user_id);
  if(time(w.start)<=now){w.status='ineligible';continue;}
  // Another active request by this applicant cannot consume a second hold.
  if(d.bookings.some(b=>b.status==='pending'&&b.user_id===w.user_id&&b.instrument_id===w.instrument_id&&overlaps(w.start,w.end,b.start,b.end)))continue;
  try{validateSlot(d,u,w.start,w.end,now,undefined,false,w.instrument_id,w);}
  catch(e){
   if(['instrument_access','certification_expired','inactive','project_unavailable','approval_deadline'].includes(e.message))ineligible(d,w,now,e.message);
   continue;
  }
  w.status='offered';w.offered_at=stamp(now);
  w.expires_at=stamp(Math.min(replyLimit(d,w,u),now+policyFor(d,w.instrument_id).offer_minutes*60000));
  offerNotice(d,w,now);
 }
}

// A release can also free an adjacent hour previously blocked by setup,
// actual early arrival or cleanup. Match the pre-release occupied interval.
function affectsWaitlist(d,x,w){
 if(x.instrument_id!==w.instrument_id)return false;
 if(overlaps(x.start,x.end,w.start,w.end))return true;
 const slot=holdWindow(d,w);
 return x.released_from?reservedDuring(d,{...x,status:'checked_in'},...slot):overlaps(...holdWindow(d,x),...slot);
}
// Restrict immediate reconciliation to the released interval(s). A command
// affecting one resource must not advance another instrument's unrelated queue.
export function refreshWaitlist(d,now,validateSlot,affected,before){
 if(!affected.length)return;
 const rows=d.waitlist.filter(w=>['waiting','offered','requested'].includes(w.status)&&
  affected.some(x=>affectsWaitlist(d,x,w)));
 advanceWaitlist(d,now,validateSlot,rows,before);
}
export function reviewWaitlistEligibility(before,d,now,validateSlot,userIds,instrumentId){
 const affected=d.waitlist.filter(w=>['waiting','offered'].includes(w.status)&&userIds.has(w.user_id)&&
  (!instrumentId||instrumentId===w.instrument_id)&&(!eligibleForQueue(before,w,now)||!eligibleForQueue(d,w,now)||
   w.status==='offered'&&instrumentId));
 refreshWaitlist(d,now,validateSlot,affected,before);
}
export function reviewExpiredHolds(d,now,validateSlot,slot){
 if(!Number.isFinite(time(slot.start))||!Number.isFinite(time(slot.end)))return;
 const due=d.waitlist.filter(w=>w.instrument_id===slot.instrument_id&&(
  w.status==='offered'&&time(w.expires_at)<=now||
  w.status==='requested'&&d.bookings.some(b=>b.id===w.booking_id&&b.status==='pending'&&time(b.approval_deadline||b.start)<=now))&&affectsWaitlist(d,slot,w));
 refreshWaitlist(d,now,validateSlot,due);
}

export function reconcilePlanning(d,now,ctx){
 const before=structuredClone(d),stampNow=stamp(now);
 const log=(action,b)=>d.audit.unshift({id:uid(),action,entity_id:b.id,actor_id:'system',user_id:b.user_id,lab_id:b.lab_id,created_at:stampNow,detail:{}});
 for(const b of d.bookings){
  if(b.status==='pending'&&time(b.approval_deadline||b.start)<=now){b.status='expired';b.expired_at=stampNow;b.calendar_status='not_required';notice(d,b.user_id,'approval_expired',b.id,'預約未在期限內核准，已到期。 / Booking approval expired.',now,{booking_id:b.id});log('approval_expired',b);}
  else if(b.status==='pending'&&time(b.approval_deadline||b.start)-now<=30*60000){
   if(b.approval_batch||d.instruments.find(i=>i.id===b.instrument_id)?.review_required){
    for(const reviewer of bookingReviewers(d,b,now))notice(d,reviewer.id,'approval_due',b.id,'預約即將超過審核期限。 / Booking approval is due soon.',now);
   }else{notifyManagers(d,b.lab_id,'approval_due',b.id,'預約即將超過審核期限。 / Booking approval is due soon.',now);for(const delegate of d.approval_delegations.filter(x=>x.lab_id===b.lab_id&&x.status==='active'&&time(x.expires_at)>now))notice(d,delegate.user_id,'approval_due',b.id,'有即將到期的代理審核。 / Delegated approval is due soon.',now);}
  }
  const p=policyFor(d,b.instrument_id);
  if(b.status==='booked'&&!b.checked_in_at&&!b.checked_out_at&&p.auto_release_minutes>0&&now>=autoReleaseAt(b,d.notification_rules,p.auto_release_minutes)&&b.unoccupied_confirmed_at&&time(b.unoccupied_confirmed_at)>=time(b.start)&&!d.bookings.some(x=>x.id!==b.id&&x.instrument_id===b.instrument_id&&x.status==='checked_in')){b.status='released';b.released_at=stampNow;b.release_reason='verified_unoccupied';ctx.queueCalendar(d,b,ctx.calendarMode,stampNow);for(const e of d.extensions.filter(x=>x.booking_id===b.id&&x.status==='pending'))e.status='cancelled';notice(d,b.user_id,'booking_released',b.id,'經確認未使用，預約時段已釋放；未自動記點或收費。 / Verified unused booking released without automatic penalty.',now,{booking_id:b.id});log('booking_released',b);}
  if(b.status==='checked_in'&&now>=time(b.end)){const next=d.bookings.filter(x=>x.id!==b.id&&x.instrument_id===b.instrument_id&&x.status==='booked'&&time(x.start)<=now+30*60000&&time(x.end)>now);for(const x of next){notice(d,x.operator_id||x.user_id,'previous_running',b.id+'|'+x.id,'前一場尚未簽退，請等待管理者確認儀器可用。 / The prior session is still running.',now,{booking_id:x.id});notifyManagers(d,x.lab_id,'previous_running',b.id+'|'+x.id,'前一場未簽退，影響後續預約。 / An overdue session affects the next booking.',now);}}
 }
 for(const c of d.certifications.filter(c=>c.valid_until&&time(c.valid_until+'T23:59:59+08:00')-now<=7*DAY)){const u=d.users.find(u=>u.id===c.user_id);if(enabled(u,now))notice(d,u.id,'certification_expiry',c.id+'|'+c.revision,'儀器資格將到期或已到期，請安排續證。 / Instrument certification needs renewal.',now,{instrument_id:c.instrument_id});}
 advanceWaitlist(d,now,ctx.validateSlot,d.waitlist);
 afterPlanningMutation(before,d,'planning_tick',null,now);return d;
}
