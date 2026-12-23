// The board, the mail submitted for delivery and the editor's working copy
// have different lifetimes. Only the server keeps the resolved addresses.
import {enabled,certificationValid} from './planning-core.js';
import {validTimestamp} from './dates.js';

// Templates contain text only. Private text belongs to the author; shared
// text is managed by system administrators and is available to other managers.
const templateActions=['save_campaign_template','delete_campaign_template'];
const levels=['assisted','basic','advanced'];
function templateFields(a){
 need(typeof a.name==='string'&&a.name.trim()&&a.name.length<=60&&!/[\x00-\x1f\x7f]/.test(a.name));
 need(a.shared===undefined||typeof a.shared==='boolean');
 return {name:a.name.trim(),...textFields(a),shared:a.shared===true};
}
function canEditTemplate(t,u){
 return t.shared?u.role==='system_admin':t.author_id===u.id;
}
function editTemplate(d,u,action,a,at){
 const list=d.campaign_templates??=[];
 let item;
 const remove=action==='delete_campaign_template';
 if(a.id!=null||remove){
  item=list.find(t=>t.id===a.id);
  need(item&&canEditTemplate(item,u),'forbidden');
  need(item.revision===a.revision,'stale_request');
 }else{
  item={id:uid(),revision:0,author_id:u.id,created_at:at};
  list.push(item);
 }
 if(remove)list.splice(list.indexOf(item),1);
 else{
  const fields=templateFields(a);
  need(!fields.shared||u.role==='system_admin','forbidden');
  // A different admin may update shared copy, not convert it to a private template.
  need(!item.shared||fields.shared||item.author_id===u.id,'forbidden');
  Object.assign(item,fields,{updated_by:u.id,updated_at:at,revision:item.revision+1});
 }
 d.audit.unshift({id:uid(),actor_id:u.id,user_id:u.id,lab_id:u.lab_id,action,entity_id:item.id,created_at:at,
  detail:{shared:item.shared,revision:item.revision}});
 return {id:item.id,revision:item.revision};
}
function validateTemplates(d){
 if(d.campaign_templates===undefined)return;
 need(Array.isArray(d.campaign_templates));
 const users=new Set(d.users.map(x=>x.id)),seen=new Set();
 for(const row of d.campaign_templates){
  need(row&&typeof row.id==='string'&&row.id&&!seen.has(row.id));seen.add(row.id);
  need(users.has(row.author_id)&&users.has(row.updated_by)&&typeof row.shared==='boolean');
  need(validTimestamp(row.created_at)&&validTimestamp(row.updated_at)&&Number.isSafeInteger(row.revision)&&row.revision>0);
  templateFields(row);
 }
}

const actions=new Set([...templateActions,'save_campaign','preview_campaign','test_campaign','send_campaign','retry_campaign','save_bulletin','unpublish_bulletin']);
export const bulletinAction=action=>actions.has(action);
const need=(value,code='invalid_input')=>{if(!value)throw Error(code);};
const uid=()=>crypto.randomUUID();
const stamp=now=>new Date(now).toISOString();
const live=(u,now)=>enabled(u,now)&&!u.blacklisted_at;
const mailAddress=u=>typeof u?.email==='string'?u.email.trim().toLowerCase():'';
const validMail=s=>s.length<=254&&/^[^\s<>@,;:"()\\\[\]\x00-\x1f]+@[^\s<>@,;:"()\\\[\]\x00-\x1f]+\.[^\s<>@,;:"()\\\[\]\x00-\x1f]+$/.test(s);
const isMail=c=>c.mode!=='board';
const boardStatus=(b,now)=>b.removed_at?'removed':b.expires_at&&Date.parse(b.expires_at)<=now?'expired':'active';
function textFields(a,draft=false){
 const title=a.title??'',body=a.body??'';
 need(typeof title==='string'&&title.length<=120&&!/[\x00-\x1f\x7f]/.test(title));
 need(typeof body==='string'&&body.length<=8000&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(body));
 need(draft||title.trim()&&body.trim());
 return {title:title.trim(),body:body.trim()};
}
function boardFields(a,now){
 const end=a.expires_at||null;
 need(!end||validTimestamp(end)&&Date.parse(end)>now);
 need(a.pinned==null||typeof a.pinned==='boolean');
 return {pinned:!!a.pinned,expires_at:end};
}
function targets(raw={}){
 need(raw&&typeof raw==='object'&&!Array.isArray(raw)&&(raw.all==null||typeof raw.all==='boolean'));
 const ids=(list=[])=>{
  need(Array.isArray(list)&&list.every(id=>typeof id==='string'&&id));
  return [...new Set(list)];
 };
 const windows=raw.bookings??[];
 need(Array.isArray(windows)&&windows.length<=100);
 const bookings=windows.map(b=>{
  need(b&&typeof b.instrument_id==='string'&&b.instrument_id&&validTimestamp(b.start)&&validTimestamp(b.end)&&Date.parse(b.start)<Date.parse(b.end));
  return {instrument_id:b.instrument_id,start:b.start,end:b.end};
 });
 const instrument_ids=ids(raw.instrument_ids),filters=raw.instrument_levels===undefined?[]:raw.instrument_levels;
 need(Array.isArray(filters)&&filters.length<=instrument_ids.length);
 const seen=new Set();
 const instrument_levels=filters.map(row=>{
  need(row&&instrument_ids.includes(row.instrument_id)&&!seen.has(row.instrument_id));
  seen.add(row.instrument_id);
  const chosen=ids(row.levels);
  need(chosen.length>0&&chosen.every(level=>levels.includes(level)));
  return {instrument_id:row.instrument_id,levels:levels.filter(level=>chosen.includes(level))};
 });
 return {all:!!raw.all,instrument_ids,instrument_levels,lab_ids:ids(raw.lab_ids),user_ids:ids(raw.user_ids),bookings};
}

// Eligibility is resolved on the server on preview, confirmation and dispatch.
// No authority is granted by supplying a target id in a request.
function groups(d,u,now){
 if(!live(u,now))return null;
 const all=u.role==='system_admin';
 const instrument_ids=d.instruments.filter(i=>all||u.role==='instrument_manager'&&u.managed_instrument_ids?.includes(i.id)).map(i=>i.id);
 const lab_ids=d.labs.filter(l=>!l.deleted_at&&(all||u.role==='lab_manager'&&l.id===u.lab_id)).map(l=>l.id);
 return all||instrument_ids.length||lab_ids.length?{all,instrument_ids,lab_ids,instrument_levels:[...levels]}:null;
}
function scopeOf(u){
 return {role:u.role,lab_id:u.lab_id,unit_revision:u.unit_revision??0,instrument_ids:u.role==='instrument_manager'?[...u.managed_instrument_ids].sort():[]};
}
function sameScope(c,u){
 const s=c.scope;
 return s.role===u.role&&s.lab_id===u.lab_id&&s.unit_revision===(u.unit_revision??0)&&
  (s.role!=='instrument_manager'||s.instrument_ids.some(id=>u.managed_instrument_ids?.includes(id)));
}
function allowed(g,t){
 return g&&(!t.all||g.all)&&t.lab_ids.every(id=>g.lab_ids.includes(id))&&
  t.instrument_ids.every(id=>g.instrument_ids.includes(id))&&t.bookings.every(b=>g.instrument_ids.includes(b.instrument_id));
}
function canEdit(c,u,g){
 return !!g&&c.author_id===u.id&&sameScope(c,u)&&allowed(g,c.targets);
}
function people(d,g,now){
 const members=new Set(d.certifications.filter(c=>g.instrument_ids.includes(c.instrument_id)&&certificationValid(c,now)).map(c=>c.user_id));
 return d.users.filter(u=>live(u,now)&&(g.all||g.lab_ids.includes(u.lab_id)||members.has(u.id)));
}
function audience(d,t,scope,now){
 const users=new Set(t.user_ids),selected=new Set();
 // Match the level on the very same certification, never a role or a
 // permission held on a different machine. Older campaigns selected all.
 const rules=new Map((t.instrument_levels||[]).map(x=>[x.instrument_id,x.levels]));
 for(const cert of d.certifications){
  if(!certificationValid(cert,now))continue;
  const byMachine=t.instrument_ids.includes(cert.instrument_id)&&(rules.get(cert.instrument_id)||levels).includes(cert.level);
  if(byMachine||users.has(cert.user_id)&&scope.instrument_ids.includes(cert.instrument_id))selected.add(cert.user_id);
 }
 if(t.bookings.length)for(const b of d.bookings){
  if(['booked','checked_in','completed'].includes(b.status)&&t.bookings.some(w=>w.instrument_id===b.instrument_id&&
   Date.parse(b.start)<Date.parse(w.end)&&Date.parse(b.end)>Date.parse(w.start)))selected.add(b.user_id);
 }
 return d.users.filter(u=>live(u,now)&&(t.all||t.lab_ids.includes(u.lab_id)||selected.has(u.id)||
  users.has(u.id)&&(scope.role==='system_admin'||scope.role==='lab_manager'&&u.lab_id===scope.lab_id)));
}
// A grant added after save must not silently widen an existing audience.
// Dropping an unrelated machine must not cancel a notice for retained machines.
function currentAudience(d,c,now){
 const s=c.scope;
 if(s.role!=='instrument_manager')return audience(d,c.targets,s,now);
 const author=d.users.find(u=>u.id===c.author_id);
 const g=groups(d,author,now);
 if(!canEdit(c,author,g))return [];
 const instrument_ids=s.instrument_ids.filter(id=>g.instrument_ids.includes(id));
 return audience(d,c.targets,{...s,instrument_ids},now);
}
function accessibleRows(d,c,now){
 if(c.scope.role!=='instrument_manager')return c.rows||[];
 const ids=new Set(currentAudience(d,c,now).map(x=>x.id));
 return (c.rows||[]).filter(r=>ids.has(r.id));
}
function resolve(d,c,now){
 const seen=new Set();
 const rows=currentAudience(d,c,now).map(u=>{
  const to=mailAddress(u),valid=validMail(to),duplicate=valid&&seen.has(to);
  if(valid)seen.add(to);
  return {id:u.id,name:u.name,lab_id:u.lab_id,unit_revision:u.unit_revision??0,to,valid,duplicate};
 });
 return rows;
}
function sameRows(a,b){
 return a.length===b.length&&a.every((r,i)=>['id','name','lab_id','unit_revision','to','valid','duplicate'].every(k=>r[k]===b[i][k]));
}
function preview(c,rows,now){
 need(rows.length,'campaign_empty');
 const token=uid();
 c.preview={token,rows,until:now+30*60000};
 const recipients=rows.map(({id,name,lab_id,valid,duplicate})=>({id,name,lab_id,valid,duplicate}));
 const invalid=rows.filter(r=>!r.valid).length,valid=rows.filter(r=>r.valid&&!r.duplicate).length;
 return {id:c.id,revision:c.revision,token,total:rows.length,valid,invalid,recipients};
}
function resultRow(row){
 const {id,name,status,error,attempts,sent_at}=row;
 return {id,name,status,error,attempts,sent_at};
}
function viewCampaign(d,c,now){
 const {id,revision,author_id,author_name,created_at,updated_at,published_at,status,mode,title,body,pinned,expires_at,targets}=c;
 const results=accessibleRows(d,c,now).map(resultRow);
 const visible=c.scope.role==='instrument_manager'?new Set(currentAudience(d,c,now).map(u=>u.id)):null;
 const shown=visible?{...targets,user_ids:targets.user_ids.filter(id=>visible.has(id))}:targets;
 const stats={total:results.length,invalid:0,pending:0,sending:0,accepted:0,failed:0,unknown:0,skipped:0};
 for(const r of results)if(Object.hasOwn(stats,r.status))stats[r.status]++;
 return {id,revision,author_id,author_name,created_at,updated_at,published_at,status,mode,title,body,pinned,expires_at,targets:shown,
  stats,results,test_status:c.test?.status};
}
export function bulletinProjection(d,u,now=Date.now()){
 const g=groups(d,u,now),bulletins=[],campaigns=[];
 for(const c of d.campaigns||[]){
  const editable=canEdit(c,u,g);
  if(editable)campaigns.push(viewCampaign(d,c,now));
  if(!c.board)continue;
  const status=boardStatus(c.board,now);
  const recipient=status!=='removed'&&c.rows.some(r=>r.id===u.id&&r.unit_revision===(u.unit_revision??0))&&
   currentAudience(d,c,now).some(x=>x.id===u.id);
  if(!editable&&!recipient)continue;
  const {id,author_id,author_name,published_at}=c;
  bulletins.push({id,author_id,author_name,published_at,...c.board,status,editable,recipient});
 }
 bulletins.sort((a,b)=>Number(b.pinned)-Number(a.pinned)||b.published_at.localeCompare(a.published_at));
 if(!g)return {bulletins};
 const campaign_members=people(d,g,now).map(({id,name,lab_id})=>({id,name,lab_id}));
 const campaign_templates=(d.campaign_templates||[]).filter(t=>t.shared||t.author_id===u.id)
  .map(({id,name,title,body,revision,shared,author_id})=>({id,name,title,body,revision,shared,editable:canEditTemplate({shared,author_id},u)}));
 return {bulletins,campaigns:campaigns.reverse(),campaign_groups:g,campaign_members,campaign_templates};
}
export function bulletinCommand(d,u,action,a,now,mailEnabled=false){
 const g=groups(d,u,now);
 need(g&&bulletinAction(action),'forbidden');
 const at=stamp(now);
 if(templateActions.includes(action))return editTemplate(d,u,action,a,at);
 let c=d.campaigns?.find(x=>x.id===a.id);
 if(!c&&action==='save_campaign'&&!a.id){
  c={id:uid(),author_id:u.id,author_name:u.name,scope:scopeOf(u),created_at:at,revision:0,status:'draft',targets:targets()};
  (d.campaigns??=[]).push(c);
 }else{
  need(c&&canEdit(c,u,g),'forbidden');
  const target=action.endsWith('_bulletin')?c.board:c;
  need(target&&a.revision===target.revision,'stale_request');
 }
 const receipt=()=>({id:c.id,revision:c.revision});
 if(action==='save_campaign'){
  need(c.status==='draft','stale_request');
  need(!['pending','sending'].includes(c.test?.status),'campaign_busy');
  need(['mail','board','both'].includes(a.mode));
  // Older clients do not know about filters. Never let them widen a saved selection.
  if(c.targets.instrument_levels?.some(x=>x.levels.length<levels.length))need(a.targets?.instrument_levels!==undefined,'stale_request');
  const t=targets(a.targets);
  need(allowed(g,t),'forbidden');
  const choices=new Set(people(d,g,now).map(x=>x.id));
  need(t.user_ids.every(id=>choices.has(id)),'forbidden');
  const board=boardFields(a.mode==='mail'?{}:a,now);
  Object.assign(c,{...textFields(a,true),...board,mode:a.mode,targets:t,scope:scopeOf(u),updated_at:at});
  c.revision++;delete c.preview;delete c.test;
 }else if(action==='save_bulletin'||action==='unpublish_bulletin'){
  const board=c.board;
  need(boardStatus(board,now)==='active','stale_request');
  if(action==='save_bulletin')Object.assign(board,textFields(a),boardFields(a,now));
  else board.removed_at=at;
  board.updated_at=at;board.revision++;
  audit(d,u,c,action,at);
  return {id:c.id,revision:board.revision};
 }else if(action==='retry_campaign'){
  need(c.status==='published'&&isMail(c),'stale_request');
  need(a.confirm===true,'confirmation_required');need(mailEnabled,'mail_not_configured');
  const visible=accessibleRows(d,c,now);
  const failed=visible.filter(r=>r.status==='failed');
  need(failed.length,'campaign_failed_only');
  // A pending delivery may fail while the author is reading a retry dialog.
  // Never include that new failure without a fresh confirmation.
  if(a.failed_ids!==undefined){
   need(Array.isArray(a.failed_ids)&&a.failed_ids.length===failed.length,'preview_stale');
   const ids=new Set(a.failed_ids);
   need(failed.every(r=>ids.has(r.id)),'preview_stale');
  }else need(!visible.some(r=>['pending','sending'].includes(r.status)),'preview_stale');
  for(const row of failed)row.status='pending';
  c.revision++;c.updated_at=at;
 }else{
  need(c.status==='draft','stale_request');
  textFields(c);
  if(action==='test_campaign'){
   need(mailEnabled,'mail_not_configured');
   const to=mailAddress(u);
   need(validMail(to),'campaign_no_email');
   need(!['pending','sending'].includes(c.test?.status),'campaign_busy');
   need(!['accepted','unknown'].includes(c.test?.status),'campaign_test_done');
   c.test={id:u.id,to,job_id:uid(),status:'pending',attempts:0};
  }else{
   if(c.mode!=='mail')boardFields(c,now);
   const rows=resolve(d,c,now);
   if(action==='preview_campaign')return preview(c,rows,now);
   need(a.confirm===true&&typeof a.token==='string'&&a.token,'confirmation_required');
   need(c.preview?.token===a.token&&c.preview.until>now&&sameRows(c.preview.rows,rows),'preview_stale');
   if(isMail(c)){
    need(mailEnabled,'mail_not_configured');
    need(rows.some(r=>r.valid&&!r.duplicate),'campaign_no_email');
   }
   c.author_name=u.name;
   c.rows=rows.map(({id,name,lab_id,unit_revision,to,valid,duplicate})=>{
    const row={id,name,lab_id,unit_revision,attempts:0};
    if(!isMail(c))return {...row,status:'board'};
    if(!valid)return {...row,status:'invalid'};
    if(duplicate)return {...row,status:'skipped',error:'duplicate_address'};
    return {...row,to,job_id:uid(),status:'pending'};
   });
   if(c.mode!=='mail')c.board={...textFields(c),...boardFields(c,now),updated_at:at,revision:1};
   c.status='published';c.published_at=at;c.updated_at=at;c.revision++;
   delete c.preview;
  }
 }
 audit(d,u,c,action,at);
 return receipt();
}
function audit(d,u,c,action,at){
 d.audit.unshift({id:uid(),actor_id:u.id,user_id:u.id,lab_id:u.lab_id,action,entity_id:c.id,created_at:at,
  detail:{mode:c.mode,total:c.rows?.length||0}});
}

// Low-priority queue. Booking reminders keep their existing delivery policy.
// A claimed delivery is never automatically retried, even after process death.
function campaignRecipient(d,c,row,now){
 const author=d.users.find(u=>u.id===c.author_id);
 if(!canEdit(c,author,groups(d,author,now)))return false;
 if(row===c.test)return row.id===author.id&&row.to===mailAddress(author);
 if(c.status!=='published'||!isMail(c))return false;
 return currentAudience(d,c,now).some(u=>u.id===row.id&&mailAddress(u)===row.to&&
  u.lab_id===row.lab_id&&(u.unit_revision??0)===row.unit_revision);
}
function deliveries(c){
 return c.test?[c.test,...(c.rows||[])]:c.rows||[];
}
function locate(d,job){
 const c=d.campaigns?.find(x=>x.id===job.campaign_id);
 const row=c&&deliveries(c).find(x=>x.job_id===job.id&&x.status==='sending'&&x.attempts===job.attempts);
 return {c,row};
}
export function recoverCampaigns(d){
 for(const c of d.campaigns||[])for(const row of deliveries(c))if(row.status==='sending'){
  row.status='unknown';row.error='mail_delivery_unknown';
 }
}
export function claimCampaign(d,now,testRecipients=[]){
 for(const c of d.campaigns||[])for(const row of deliveries(c)){
  if(row.status!=='pending')continue;
  if(!campaignRecipient(d,c,row,now)||testRecipients.length&&!testRecipients.includes(row.to)){
   row.status='skipped';row.error='recipient_changed';continue;
  }
  row.status='sending';row.attempts++;delete row.error;
  return {kind:'campaign',campaign_id:c.id,id:row.job_id,user_id:row.id,to:row.to,subject:c.title,body:c.body,attempts:row.attempts};
 }
}
export function currentCampaign(d,job,now){
 const {c,row}=locate(d,job);
 return !!row&&row.to===job.to&&row.id===job.user_id&&c.title===job.subject&&c.body===job.body&&campaignRecipient(d,c,row,now);
}
export function settleCampaign(d,job,now,error=null){
 const {row}=locate(d,job);
 if(!row)return;
 if(!error){row.status='accepted';row.sent_at=stamp(now);delete row.error;return;}
 if(error==='mail_review_changed'){row.status='skipped';row.error='recipient_changed';return;}
 // Explicit rejections and failures before Gmail submission are safe to retry.
 if(/^mail_(rejected_(400|401|403|429)|invalid_address|reauthorize|auth_unavailable)$/.test(error)){
  row.status='failed';row.error=error;
 }else{
  row.status='unknown';row.error='mail_delivery_unknown';
 }
}

export function validateCampaigns(d){
 validateTemplates(d);
 if(d.campaigns===undefined)return;
 need(Array.isArray(d.campaigns));
 const users=new Set(d.users.map(x=>x.id)),labs=new Set(d.labs.map(x=>x.id)),instruments=new Set(d.instruments.map(x=>x.id));
 const jobs=new Set();
 for(const c of d.campaigns){
  need(c?.id&&users.has(c.author_id)&&typeof c.author_name==='string'&&validTimestamp(c.created_at)&&validTimestamp(c.updated_at));
  need(Number.isSafeInteger(c.revision)&&c.revision>0&&['draft','published'].includes(c.status)&&['board','both','mail'].includes(c.mode));
  const s=c.scope,t=targets(c.targets);
  need(['system_admin','lab_manager','instrument_manager'].includes(s.role)&&Array.isArray(s.instrument_ids));
  need(t.instrument_ids.every(id=>instruments.has(id))&&t.lab_ids.every(id=>labs.has(id))&&t.user_ids.every(id=>users.has(id)));
  need(t.bookings.every(b=>instruments.has(b.instrument_id)));
  need(allowed({all:s.role==='system_admin',instrument_ids:s.role==='system_admin'?[...instruments]:s.instrument_ids,
   lab_ids:s.role==='system_admin'?[...labs]:s.role==='lab_manager'?[s.lab_id]:[]},t));
  textFields(c,c.status==='draft');boardFields(c,-Infinity);
  if(c.status==='draft'){
   need(!c.board&&!c.rows&&!c.published_at);
   if(c.preview){
    const {rows,token,until}=c.preview;
    need(typeof token==='string'&&token.length>0&&Number.isSafeInteger(until)&&Array.isArray(rows)&&rows.length);
    need(new Set(rows.map(r=>r.id)).size===rows.length);
    for(const r of rows)need(users.has(r.id)&&typeof r.to==='string'&&r.valid===validMail(r.to)&&typeof r.duplicate==='boolean');
   }
  }
  else{
   need(!c.preview&&validTimestamp(c.published_at)&&Array.isArray(c.rows)&&c.rows.length&&!!c.board===(c.mode!=='mail'));
   need(new Set(c.rows.map(r=>r.id)).size===c.rows.length);
   const addresses=c.rows.map(r=>r.to).filter(Boolean);
   need(new Set(addresses).size===addresses.length);
   if(c.board){
    textFields(c.board);boardFields(c.board,-Infinity);
    need(Number.isSafeInteger(c.board.revision)&&c.board.revision>0&&validTimestamp(c.board.updated_at)&&(!c.board.removed_at||validTimestamp(c.board.removed_at)));
   }
   for(const row of c.rows){
    need(labs.has(row.lab_id)&&Number.isSafeInteger(row.unit_revision)&&row.unit_revision>=0);
    need((row.status==='board')===!isMail(c));
   }
  }
  if(c.test)need(c.test.id===c.author_id&&c.test.job_id);
  for(const r of deliveries(c)){
   need(users.has(r.id)&&Number.isSafeInteger(r.attempts)&&r.attempts>=0);
   need(['board','invalid','skipped','pending','sending','accepted','failed','unknown'].includes(r.status));
   if(['board','invalid'].includes(r.status)||r.status==='skipped'&&!r.job_id)need(!r.to&&!r.job_id);
   else{need(typeof r.to==='string'&&validMail(r.to)&&typeof r.job_id==='string'&&r.job_id&&!jobs.has(r.job_id));jobs.add(r.job_id);}
   if(r.status==='accepted')need(validTimestamp(r.sent_at)&&r.attempts>0);
   else need(!r.sent_at);
  }
 }
}
