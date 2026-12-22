import {feeEditor,bindFeeEditor,tariff,lockedPrice,sampleField,sampleArg} from './billing-ui.js';
import {categoryNames,categoryEditor,bindCategoryEditor,categoryArgs,createConsumablesUI,boxTranslator} from './consumables-ui.js';
import {attendanceTimes,attendanceSummary,isAfmAttendance,savedMinutes} from './attendance.js';
import {attendanceEditor,bindAttendanceEditor,attendanceArgs} from './attendance-ui.js';
import {pldScreen,pldAction} from './pld-ui.js';
import {purchaseAllowed} from './box-access.js';
import {accessFields,bindAccessFields,accessArgs} from './box-access-ui.js';
import {createSettlement,settlementCsv} from './settlement-ui.js';
import {analyticsCsv,downloadBlob} from './exports.js';
import {createMyCalendar} from './my-calendar.js';
import {createSecurityUI} from './security-ui.js';
import {operatorLevel,operatorAuthorized} from './planning-core.js';
import {createPlanningUI} from './planning-ui.js';
import {createAccountUI} from './account-ui.js';
import {unitPicker,bindUnitPicker} from './unit-picker.js';
import {canBackfill} from './history-import.js';
import {issuePreview} from './probe-prices.js';
import {feeCategory,priced} from './pricing.js';
import {createPricingUI} from './pricing-ui.js';
import {createHistoryUI} from './history-import-ui.js';
import {createUserDirectory} from './user-directory-ui.js';
import {createWorkflowUI,bookingReviewLabel,reviewRequest} from './workflow-ui.js';
import {analysisView} from './analytics-ui.js';
import { DEFAULT_INSTRUMENT, defaultInstrument, stampBooking, usesPreferences, instrumentFor, instrumentAdmin, resourceId, certificationLevels, certificationFor, qualification, bookingMethod, selectableInstruments, openingPolicy } from './resources.js';
import { selectionGroups, validateSelection, rangeSelection, nextAvailableDay } from './calendar.js';
import { Client } from './client.js';
import { manager, system, manages, labAccess, active, occupied, canSign, listedForBox, afmCalendar, afmOpening, rulesFor, validateSlot, dateKey, plusDays, HOUR } from './model.js';
import {createBulletinsUI} from './bulletins-ui.js';
import { labels, errors } from './i18n.js';
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const state={lang:localStorage.getItem('vero-language')||'zh',page:'home',manage:false,week:dateKey(),tab:'bookings',calendarHours:'day',selected:new Set(),anchor:null,probeTable:null,auth:'login',instrument:DEFAULT_INSTRUMENT,calendarReady:false,certDraft:new Map(),certSearch:'',certLab:'',userDirectory:{search:'',lab:'',role:'',sort:'lab',descending:false,days:90},analyticsResult:null,analyticsLoading:false,analyticsError:'',analyticsSequence:0,analysis:{period:'30',from:plusDays(dateKey(),-29),to:dateKey(),today:dateKey(),instrument:'',lab:'',tab:'instruments',group:''}};
function resetDirectory(){state.userDirectory={search:'',lab:'',role:'',sort:'lab',descending:false,days:90};}
const t=(zh,en)=>state.lang==='en'?en:zh;
const label=k=>labels[k]?t(...labels[k]):k;
const calendarLabel=k=>k==='pending'?t('等待日曆同步','Calendar sync pending'):label(k);
const err=e=>errors[e.message]?t(...errors[e.message]):t('操作失敗，請重新整理後重試。','The action failed. Refresh and try again.');
const badge=(s,custom)=>`<span class="badge ${esc(s)}">${esc(custom||label(s))}</span>`;
const button=(title,action,id='',cls='secondary small',extra='')=>`<button class="btn ${cls}" data-action="${action}" data-id="${esc(id)}" ${extra}>${title}</button>`;
const empty=msg=>`<div class="empty-state">${msg||t('目前沒有資料','Nothing here yet')}</div>`;
const api=new Client();let d,busy=false,toastTimer,dialogView=null;
const photoCache=new Map();let photoEpoch=api.sessionEpoch,photoIdentity=api.identityKey;
function dropPhoto(id){
 const item=photoCache.get(id);photoCache.delete(id);clearTimeout(item.timer);
 if(item.url){
  for(const img of document.querySelectorAll('img[data-photo-id]'))if(img.src===item.url)img.removeAttribute('src');
  URL.revokeObjectURL(item.url);
 }
}
function clearPhotos(){
 for(const id of photoCache.keys())dropPhoto(id);
 photoEpoch=api.sessionEpoch;photoIdentity=api.identityKey;
}
async function loadPhoto(id,item){
 item.loading=true;
 // A new grant or session may already have started its own request for this ID.
 const current=()=>photoCache.get(id)===item&&photoEpoch===api.sessionEpoch&&photoIdentity===api.identityKey;
 try{
  const response=await api.resource('photo/'+encodeURIComponent(id));
  if([401,403,404,410].includes(response.status)){item.blocked=true;return;}
  if(response.ok&&response.headers.get('content-type')?.startsWith('image/jpeg')){
   const blob=await response.blob();
   if(!current())return;
   item.url=URL.createObjectURL(blob);
   for(const img of document.querySelectorAll('img[data-photo-id]'))if(img.dataset.photoId===id)img.src=item.url;
   return;
  }
 }catch{}finally{item.loading=false;}
 if(!current())return;
 // One retry schedule per photo, independent of dialog mutations and rerenders.
 const delay=[15000,30000,60000][item.failures++];
 if(delay)item.timer=setTimeout(()=>{item.timer=null;hydratePhotos();},delay);
 else item.resumeAt=performance.now()+60000;
}
// After the bounded retries, only a deliberate return or restored connection
// should try again. A denied photo must wait for an access/session change.
function resumePhotos(online=false){
 for(const [id,item] of photoCache){
  if(item.failures&&!item.url&&!item.loading&&!item.blocked&&(online||item.resumeAt<=performance.now()))dropPhoto(id);
 }
 hydratePhotos();
}
window.addEventListener('online',()=>resumePhotos(true));
document.addEventListener('change',e=>{if(e.target.id==='probe-table')queueMicrotask(resumePhotos);});
function hydratePhotos(){
 if(!api.external)return;
 if(photoEpoch!==api.sessionEpoch||photoIdentity!==api.identityKey||!d&&photoCache.size)clearPhotos();
 if(!d||!api.identityKey||api.authChanging)return;
 const images=document.querySelectorAll('img[data-photo-id]');
 if(!images.length&&!photoCache.size)return;
 const allowed=new Set(d.probe_tables.map(table=>table.photo_id).filter(Boolean));
 for(const id of photoCache.keys())if(!allowed.has(id))dropPhoto(id);
 if(document.visibilityState!=='visible')return;
 for(const img of images){
  const id=img.dataset.photoId;
  if(!allowed.has(id)||img.closest('dialog:not([open])'))continue;
  if(!photoCache.has(id))photoCache.set(id,{failures:0});
  const item=photoCache.get(id);
  if(item.url){if(img.src!==item.url)img.src=item.url;continue;}
  if(!item.loading&&!item.timer&&!item.resumeAt&&!item.blocked)void loadPhoto(id,item);
 }
}
new MutationObserver(hydratePhotos).observe(document.documentElement,{childList:true,subtree:true});
const pldContext=()=>({d,state,me,t,esc,button,head,instrumentBar,management,field,modal,run,options,render});
const bulletins=createBulletinsUI(()=>({d,state,t,esc,button,panel,head,options,management,active,me,empty,labname,field,modal,run,refresh,err}));
const consumables=createConsumablesUI(()=>({d,state,t,esc,button,panel,head,options,instrumentBar,management,labAccess,me,empty,fmt,username,labname,field,modal,run,system,render}));
const wf=createWorkflowUI(()=>({d,state,t:state.page==='probes'?boxTranslator(instrument(),t,esc):t,esc,button,panel,head,options,instrumentBar,management,labAccess,me,badge,canSign,empty,label,fmt,username,field,modal,run,api,system,optionName,toast}));
const planner=createPlanningUI(()=>({d,stamp:stampFromView,state,t,esc,button,panel,head,options,management,me,empty,label,fmt,username,field,modal,run,api,system,toast,labname,active,range,refresh,err,render,money,optionName}));
const accounts=createAccountUI(()=>({d,state,t,esc,button,panel,head,options,management,me,empty,label,fmt,username,field,modal,run,api,system,toast,labname,active,range,refresh,err,render}));
const settlement=createSettlement(()=>({d,state,me,system,t,esc,head,panel,button,modal,field,options,run,labname,legacy:pricingUI.view}));
const pricingUI=createPricingUI(()=>({d,me,t,esc,head,panel,button,modal,field,options,run}));
const historyUI=createHistoryUI(()=>({d,me,active,t,esc,head,button,panel,system,run,refresh,render,toast,modal,field,err}));
const directory=createUserDirectory(()=>({d,state,t,esc,button,head,options,system,me,username,labname,label,active,manages,badge,fmt}));
const myCalendar=createMyCalendar(()=>({d,state,t,esc,button,panel,options,empty,label,me,bookingCard,modal,render}));
const security=createSecurityUI(()=>({d,state,t,esc,button,panel,field,me,modal,api,system,active,fmt,toast,languageControls,bindLanguage,refresh,err}));
const me=()=>d.me;
const instrument=()=>d.instruments.find(i=>i.id===state.instrument);
const resourceChoices=()=>selectableInstruments(d,me(),management());
const noInstruments=()=>head(t('儀器預約','Instrument bookings'),'')+panel(t('目前沒有可使用的儀器','No instruments available'),t('請聯絡實驗室管理者確認儀器認證。','Contact your lab manager to check your instrument certifications.'));
const iname=id=>d.instruments.find(i=>i.id===(id||DEFAULT_INSTRUMENT))?.name||'Vero AFM';
const optionName=o=>o?(state.lang==='en'?(o.en||o.name):o.name):'—';
function openCalendar(){state.page='calendar';render();}
const management=()=>state.manage&&manager(me())&&active(me());
const demoNames={admin:['系統管理者','System admin'],'manager-a':['實驗室 A 代表','Lab A manager'],'manager-b':['實驗室 B 代表','Lab B manager'],'user-a':['使用者 A','Member A'],'user-b':['使用者 B','Member B']};
const username=id=>{const u=d.users.find(x=>x.id===id)||d.people?.find(x=>x.id===id);return !u?t('其他使用者','Another user'):state.lang==='en'?(demoNames[id]?.[0]===u.name?demoNames[id][1]:u.name):u.name;};
const labname=id=>{
 if(!id)return t('中心待購庫存','Center stock');
 const lab=d.labs.find(x=>x.id===id)||d.retired_labs?.find(x=>x.id===id);
 return lab?.name||id;
};
const fmt=value=>value?new Intl.DateTimeFormat(state.lang==='en'?'en-GB':'zh-TW',{timeZone:'Asia/Taipei',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value)):'—';
const time=value=>new Date(+new Date(value)+8*HOUR).toISOString().slice(11,16);
const range=b=>`${fmt(b.start)} – ${dateKey(+new Date(b.start))===dateKey(+new Date(b.end))?time(b.end):fmt(b.end)}`;
const money=n=>n==null?t('待設定','Not set'):`NT$ ${Number(n).toLocaleString()}`;
const head=(title,sub,action='')=>`<div class="page-head"><div><h1>${title}</h1><p class="subtitle">${sub}</p></div>${action}</div>`;
const panel=(title,content,sub='',action='')=>`<section class="panel"><div class="panel-head"><div><h2>${title}</h2>${sub?`<p>${sub}</p>`:''}</div>${action}</div><div class="panel-body">${content}</div></section>`;
const field=(title,input)=>`<label class="field">${title}${input}</label>`;
const options=(values,selected)=>values.map(([v,l])=>`<option value="${esc(v)}" ${v===selected?'selected':''}>${esc(l)}</option>`).join('');
function toast(msg){$('#toast').textContent=msg;$('#toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').classList.remove('show'),5000);}
function resetIdentityView(){dialogView=null;historyUI.reset();d=null;state.manage=false;state.page='home';state.selected.clear();state.anchor=null;state.probeTable=null;state.stockCategory=null;state.calendarReady=false;state.certDraft.clear();resetDirectory();state.analyticsResult=null;state.analyticsSequence++;state.analysis.lab='';state.auth='login';const dialog=$('#dialog');dialog.close();dialog.innerHTML='';busy=false;if(api.info)renderAuth();else $('#app').textContent=t('確認登入狀態…','Checking sign-in…');}
let pendingIdentityRefresh=false;
function refreshIdentity(){
 pendingIdentityRefresh=false;
 (api.info?refresh():api.init().then(refresh)).catch(e=>toast(err(e)));
}
api.onSessionChange=phase=>{
 clearPhotos();resetIdentityView();
 pendingIdentityRefresh=phase==='changed';
 if(pendingIdentityRefresh&&document.visibilityState==='visible')refreshIdentity();
};
function pendingText(p){
 const generic=t('操作待確認','Pending action');
 try{
  const {action,args}=JSON.parse(p.encoded);
  if(!['create_booking','create_bookings'].includes(action))return generic;
  const title=t('預約申請','Booking request');
  const target=d?.instruments?.find(i=>i.id===(args.instrument_id||DEFAULT_INSTRUMENT));
  if(!target||p.identity!==api.identityKey)return title;
  const slots=args.slots||[args];
  return [title,target.name,...slots.map(range)].join(' · ');
 }catch{return generic;}
}
function pendingPanel(){const p=api.pending();if(!p)return '';return '<section class="panel"><div class="panel-body"><strong>'+t('上次操作結果尚未確認','An earlier operation needs confirmation')+'</strong><p>'+esc(pendingText(p))+' · '+t('請確認結果後再繼續。已成功的操作不會重複建立。','Resolve it before continuing. Completed operations will not be repeated.')+'</p><div class="card-actions">'+button(t('檢查／重試上次操作','Check / retry'),'recover-pending')+button(t('撤回未確認操作','Withdraw unconfirmed operation'),'abandon-pending')+'</div></div></section>';}
api.onPendingChange=()=>{const box=$('#pending-operation');if(box)box.innerHTML=pendingPanel();};
async function refresh(periodic=false){try{const next=await api.snapshot(state.page==='account',periodic===true);if(JSON.stringify(next)===JSON.stringify(d)&&state.renderMinute===Math.floor(Date.now()/60000))return;const scroll=[...document.querySelectorAll('.calendar-wrap,.table-scroll')].map(el=>[el.scrollLeft,el.scrollTop]);
 const moved=d&&(d.me.lab_id!==next.me.lab_id||(d.me.unit_revision??0)!==(next.me.unit_revision??0));
 if(moved){
  clearPhotos();historyUI.reset();resetDirectory();state.analyticsSequence++;state.analyticsResult=null;state.analysis.lab='';
  state.selected.clear();state.anchor=null;state.calendarReady=false;state.probeTable=null;state.stockCategory=null;state.pldWeek=null;
 }
 if(d&&(moved||d.me.role!==next.me.role||!active(next.me)||JSON.stringify(d.me.managed_instrument_ids)!==JSON.stringify(next.me.managed_instrument_ids))){
  state.certDraft.clear();state.certSearch='';state.certLab='';
 }
 if(d&&state.instrument&&(instrumentFor(d,state.instrument)?.booking_epoch??0)!==(instrumentFor(next,state.instrument)?.booking_epoch??0)){
  state.selected.clear();state.anchor=null;state.drag=null;state.pldWeek=null;state.calendarReady=false;
 }
 if(state.instrument&&state.selected.size){
  const target=instrumentFor(next,state.instrument);
  if(target&&!usesPreferences(target)){
   // Recheck every selected hour. Another booking or a revised opening may
   // affect only part of a range, including selections outside the viewport.
   const now=Date.now();
   const mine=next.bookings.filter(b=>resourceId(b)===state.instrument&&b.status==='pending'&&b.user_id===next.me.id);
   for(const ts of state.selected){
    // Match the calendar and the booking endpoint, including other labs'
    // pending waitlist holds, early occupancy and setup/cleanup buffers.
    let blocked=mine.some(b=>ts<Date.parse(b.end)&&ts+HOUR>Date.parse(b.start));
    if(!blocked)try{
     validateSlot(next,next.me,new Date(ts).toISOString(),new Date(ts+HOUR).toISOString(),now,undefined,false,state.instrument);
    }catch(error){
     blocked=['overlap','waitlist_hold','buffer_conflict','accessory_conflict','maintenance_window','afm_not_open','invalid_time'].includes(error.message);
    }
    if(blocked){
     state.selected.delete(ts);
     if(state.anchor===ts)state.anchor=null;
    }
   }
  }
 }
 d=next;
 if(location.hash==='#approvals'){
  history.replaceState(null,'',location.pathname+location.search);
  state.manage=manager(me())&&active(me());state.page='approvals';
 }
 render();document.querySelectorAll('.calendar-wrap,.table-scroll').forEach((el,i)=>{if(scroll[i]){el.scrollLeft=scroll[i][0];el.scrollTop=scroll[i][1];}});}catch(e){if(e.message==='session_changed')return;if(['login_required','password_change_required'].includes(e.message)){d=null;state.auth=e.message==='password_change_required'?'change-password':'login';if(state.auth==='change-password'){const auth=await api.request('auth-state');api.sessionContext=auth.sessionContext||null;}if(!api.info)await api.init();$('#dialog').close();$('#dialog').innerHTML='';renderAuth();}else throw e;}}
// A dialog must submit the version it displayed, including multi-step previews.
function stampFromView(action,args){return stampBooking($('#dialog').open&&dialogView?dialogView:d,action,args);}
async function run(action,args){
 try{const result=await api.mutate(action,stampFromView(action,args));toast(label(action));return result;}
 catch(e){if(e.message==='session_changed')toast(err(e));throw e;}
}
function modal(title,body,onSubmit){const dialog=$('#dialog');
 if(!dialog.open){dialogView=d;dialog.onclose=()=>{if(!dialog.open)dialogView=null;};}
 dialog.classList.remove('wide-dialog');dialog.innerHTML=`<div class="dialog-head"><h2 id="dialog-title">${title}</h2><button class="dialog-close" aria-label="${t('關閉','Close')}" type="button">×</button></div>${onSubmit?'<form>':''}${body}<div class="form-error" role="alert"></div>${onSubmit?`<div class="form-foot"><button class="btn" type="submit">${t('確認送出','Confirm')}</button></div></form>`:''}`;dialog.querySelector('.dialog-close').onclick=()=>dialog.close();if(onSubmit)dialog.querySelector('form').onsubmit=async e=>{e.preventDefault();if(busy)return;busy=true;const btn=e.currentTarget.querySelector('[type=submit]');btn.disabled=true;dialog.querySelector('.form-error').replaceChildren();try{const outcome=await onSubmit(new FormData(e.currentTarget));if(outcome!==false){
 btn.textContent=t('正在更新…','Updating…');
 try{await refresh();}catch(failure){
  if(!['server_error','storage_unavailable'].includes(failure.message))throw failure;
  toast(t('操作已完成，但畫面未更新。請重新整理確認，無須再次送出。','Operation completed, but the view did not update. Reload to check it without submitting again.'));
 }finally{if(dialog.contains(btn))dialog.close();}
}}catch(e){if(e.message!=='session_changed'){const error=dialog.querySelector('.form-error');if(dialog.open&&error){
 error.textContent=err(e);
 if(api.pending()&&['submission_unconfirmed','server_error','storage_unavailable','pending_submission','pending_context_changed'].includes(e.message)){
  const show=document.createElement('button');show.type='button';show.className='btn secondary small';
  show.textContent=t('查看待確認操作','View pending action');
  show.onclick=()=>{dialog.close();$('#pending-operation [data-action="recover-pending"]')?.focus();};
  error.append(' ',show);
 }
 if(['booking_mode_changed','unit_changed','afm_not_open','overlap','stale_request'].includes(e.message)){
  const reload=document.createElement('button');reload.type='button';reload.className='btn secondary small';
  reload.textContent=t('關閉並重新整理','Close and refresh');
  reload.onclick=async()=>{dialog.close();try{await refresh();}catch(err2){toast(err(err2));}};
  error.append(' ',reload);
 }
 }else toast(err(e));}}finally{busy=false;btn.disabled=btn.dataset.stale==='1';}};bindUnitPicker(dialog);if(!dialog.open)dialog.showModal();syncAttendanceButtons();}
function render(){
 state.renderMinute=Math.floor(Date.now()/60000);
 if(!manager(me()))state.manage=false;
 const choices=resourceChoices();
 if(!choices.some(i=>i.id===state.instrument)){
  state.instrument=choices[0]?.id||null;state.pldWeek=null;state.calendarReady=false;state.selected.clear();state.anchor=null;state.probeTable=null;state.stockCategory=null;
 }
 if(state.page==='instrument-settings'&&(!instrument()||!instrumentAdmin(me(),instrument())))state.page='calendar';
 if(state.page==='calendar'&&state.instrument&&!state.calendarReady){
  state.week=usesPreferences(instrument())?dateKey():nextAvailableDay(d,me(),state.instrument);state.calendarReady=true;
 }
 const nav=[['home',t('我的實驗','My experiments'),'◈'],['account',t('我的帳戶','My account'),'◎'],['calendar',t('儀器預約','Instrument bookings'),'▦'],['planning',t('預約協作','Booking coordination'),'⇆'],...(active(me())&&canBackfill(me())?[['history',t('歷史補登','Historical records'),'↥']]:[]),['records',management()?t('管理紀錄','Management records'):t('個人紀錄','My records'),'≡'],...(management()?[['pricing',t('收費與結算','Rates and settlement'),'＄'],['analytics',t('分析圖表','Analytics'),'▥'],['approvals',t('申請審核','Approvals'),'✓'],['users',t('帳號與權限','Accounts & access'),'♙'],['handovers',t('帳戶繼承','Account succession'),'⇄'],['certifications',t('儀器認證','Instrument certification'),'◇'],['settings',t('預約規則','Booking rules'),'⚙']]:[])];
 if(active(me())&&me().role==='instrument_manager'&&me().managed_instrument_ids?.length)nav.push(['certifications',t('儀器認證','Instrument certification'),'◇']);
 if(!management()&&active(me())&&(d.delegated_bookings?.length||me().role==='instrument_manager'&&me().managed_instrument_ids?.length))nav.push(['approvals',t('申請審核','Approvals'),'✓']);
 if(bulletins.canManage())nav.push(['bulletins',t('公告與群發信件','Announcements and email'),'✉']);
 if(!nav.some(x=>x[0]===state.page)&&!['probes','instrument-settings'].includes(state.page))state.page='home';document.documentElement.lang=state.lang==='en'?'en':'zh-Hant';document.title=t('儀器預約平台','Instrument Booking Platform');
 $('#app').innerHTML=`<div class="shell"><aside class="sidebar"><div class="brand"><svg viewBox="0 0 64 64" aria-hidden="true" focusable="false"><g fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="10" width="52" height="48" rx="9"/><path d="M19 5v10m26-10v10M7 23h50M24 30h16l-8 12zM20 49h24"/></g></svg><strong class="platform-title">${t('儀器預約平台','Instrument Booking Platform')}</strong></div><div class="nav-label">${management()?t('管理工作區','MANAGEMENT'):t('個人工作區','WORKSPACE')}</div><nav class="nav" aria-label="${t('主要功能','Main navigation')}">${nav.map(([id,name,ico])=>`<button data-page="${id}" class="${(id===state.page||id==='calendar'&&['probes','instrument-settings'].includes(state.page))?'active':''}" ${id===state.page?'aria-current="page"':''}><span class="nav-icon">${ico}</span>${name}${id==='approvals'&&pendingCount()?`<span class="nav-count">${pendingCount()}</span>`:''}</button>`).join('')}</nav><div class="side-bottom"><div class="profile"><div class="avatar">${esc(username(me().id).slice(-1))}</div><div><strong>${esc(username(me().id))}</strong><small>${esc(label(me().role))}</small></div></div>${button(t('登出','Sign out'),'logout','','secondary small')}</div></aside><main class="main"><header class="topbar"><span><i class="status-dot"></i>${t('國立清華大學','NTHU')}</span><div class="top-actions">${manager(me())&&active(me())?button(management()?t('切換使用者介面','Member view'):t('切換管理模式','Manage'),'mode','','secondary small'):''}<div class="language" aria-label="Language"><button data-lang="zh" class="${state.lang==='zh'?'active':''}" aria-pressed="${state.lang==='zh'}">中文</button><button data-lang="en" class="${state.lang==='en'?'active':''}" aria-pressed="${state.lang==='en'}">EN</button></div>${button('↻','refresh','','icon-btn',`aria-label="${t('重新整理','Refresh')}"`)}</div></header><div id="pending-operation" aria-live="polite">${pendingPanel()}</div>${d.access?.testing?`<div class="test-bar"><strong>${t('管理者角色測試','Administrator role testing')}</strong><select id="test-user" aria-label="${t('測試身分','Test identity')}">${options(d.testAccounts.map(u=>[u.id,`${state.lang==='en'?(demoNames[u.id]?.[0]===u.name?demoNames[u.id][1]:u.name):u.name} · ${label(u.role)}`]),me().id)}</select>${button(t('結束測試','End test'),'end-test')}</div>`:''}${!active(me())?`<div class="app-error">${me().requested_lab_name&&me().status==='pending'?t('新增實驗室與帳號申請等待主系統管理者審核。','Your lab and account request is awaiting system administrator review.'):me().status==='pending'?t('帳號等待實驗室管理者核准。','Your account is awaiting lab manager approval.'):t('帳號已停用；仍可簽退、取消預約與歸還耗材。','Account suspended. You can still check out, cancel bookings and return probes.')}</div>`:''}${({bulletins:bulletins.view,home:()=>homeView()+accounts.inbox()+planner.notices(),pricing:settlement.view,history:historyUI.view,planning:planner.view,account:()=>accounts.accountView()+security.panel(),handovers:accounts.handoversView,calendar:calendarView,probes:probesView,records:recordsView,approvals:approvalsView,users:usersView,certifications:certificationsView,analytics:analyticsView,settings:settingsView,'instrument-settings':instrumentSettingsView}[state.page])()}<footer class="institution"><a href="https://cnmm.site.nthu.edu.tw/p/406-1188-241920,r104.php?Lang=zh-tw" target="_blank" rel="noopener noreferrer">${t('國立清華大學 奈微與材料科技中心','National Tsing Hua University · Center for Nanotechnology, Materials Science and Microsystems')} ↗</a><a href="/guide/" target="_blank" rel="noopener">${t('操作指南','User guide')}</a> · <a href="/about.html" target="_blank" rel="noopener">${t('關於本站','About this service')}</a> · <a href="/privacy.html" target="_blank" rel="noopener">${t('隱私權與 Google 資料使用','Privacy & Google data use')}</a><span>${t('台北時間 UTC+8','Taipei · UTC+8')}</span></footer></main></div>`;bind();syncAttendanceButtons();
}
// Local button deadlines must not wait for the next network refresh.
let attendanceTimer;
function syncAttendanceButtons(){
 clearTimeout(attendanceTimer);
 if(!d||document.hidden)return;
 const controls=document.querySelectorAll('button[data-action="checkin"],button[data-action="checkout"]');
 if(!controls.length)return;
 const now=Date.now(),byId=new Map(d.bookings.map(b=>[b.id,b]));
 let next=Infinity;
 for(const el of controls){
  const b=byId.get(el.dataset.id);
  if(!b){el.disabled=true;continue;}
  const a=attendanceTimes(d,b),enter=el.dataset.action==='checkin';
  const from=enter?a.inFrom:a.outFrom,until=enter?a.inUntil:a.outUntil;
  el.disabled=now<from||now>=until||(enter?(!active(me(),now)||b.status!=='booked'):b.status!=='checked_in');
  if(from>now)next=Math.min(next,from);
  if(until>now)next=Math.min(next,until);
 }
 if(Number.isFinite(next))attendanceTimer=setTimeout(syncAttendanceButtons,Math.min(2147483647,Math.max(next-Date.now(),1)));
}
function bookingCard(b,attendance=false,ts){
 const own=(b.operator_id||b.user_id)===me().id,operatorNeeded=(b.booking_method||bookingMethod(d,b.user_id,b.instrument_id))==='assisted'&&!b.operator_id,canManage=management()&&manages(me(),d.users.find(x=>x.id===b.user_id)),pendingExt=d.extensions.find(x=>x.booking_id===b.id&&x.status==='pending');
 const sync=b.calendar_status==='pending'?t('等待日曆同步','Calendar sync pending'):label(b.calendar_status||'awaiting_approval');
 const {inFrom,inUntil,outFrom,outUntil}=attendanceTimes(d,b),missing=!b.checked_in_at&&!b.checked_out_at;
 const canIn=active(me())&&Date.now()>=inFrom&&Date.now()<inUntil,canOut=Date.now()>=outFrom&&Date.now()<outUntil;
 return `<article class="reservation"><div class="reservation-top"><div><strong>${esc(range(b))}</strong><small>${b.private?t('已被預約','Occupied'):esc(username(b.user_id))} · ${esc(b.instrument_name||iname(b.instrument_id))}</small></div>${badge(b.status)}</div>${!b.private?`<p class="booking-purpose">${esc(b.purpose||t('未填寫量測內容','No measurement notes'))}</p><div class="booking-meta">${b.billing?lockedPrice(b,t):b.pricing?`<span>${esc(b.pricing.category_name)} ×${b.pricing.multiplier} · ${money(b.hourly_rate)} / ${t('小時','hour')}</span>`:''}${b.booking_method?badge(b.booking_method,methodLabel(b.booking_method)):''}${b.qualification_at_booking?badge('available',certLabel(b.qualification_at_booking)):''}${d.calendarMode==='google'?badge(b.calendar_status||'awaiting_approval',sync):''}${b.responsible_id?`<span>${t('負責管理者','Responsible manager')}: ${esc(username(b.responsible_id))}</span>`:''}${pendingExt?badge('pending',t('延長審核中','Extension pending')):''}</div>${b.released_from?'<p class="note">'+t('已提前簽退','Checked out early')+' · '+esc(range({start:b.checked_in_at,end:b.checked_out_at}))+'</p>':''}${b.qualification_notice_at?`<p class="note">${t('此預約的儀器資格已變更，請確認最新資格。','Instrument qualification changed. Review your current access.')}</p>`:''}${b.reason?`<p class="note">${esc(b.reason)}</p>`:''}<div class="card-actions">${(own||b.user_id===me().id)&&['booked','checked_in','completed','no_show','released'].includes(b.status)&&Date.now()>+new Date(b.start)?wf.attendanceButtons(b):''}${canManage&&b.booking_method==='assisted'&&['pending','booked'].includes(b.status)?button(t('指定操作員','Assign operator'),'operator',b.id):''}${(own||canManage)&&['booked','pending'].includes(b.status)?button(t('取消預約','Cancel'),'cancel',b.id):''}${(own||canManage)&&occupied(b)&&active(me())?button(t('延長預約','Extend'),'extend',b.id,'secondary small',pendingExt?'disabled':''):''}${attendance&&own&&!operatorNeeded&&missing&&b.status==='booked'?button(t('預約簽到','Check in'),'checkin',b.id,'small',canIn?'':'disabled'):''}${attendance&&own&&b.status==='checked_in'?button(t('預約簽退','Check out'),'checkout',b.id,'small',canOut?'':'disabled'):''}${canManage&&missing&&b.status==='booked'&&Date.now()>=inUntil?button(t('確認未到場','Mark no-show'),'no-show',b.id,'danger small'):''}</div>${attendance&&operatorNeeded&&b.status==='booked'?`<p class="note">${t('等待管理者指定代工操作員，由操作員簽到與簽退。','Waiting for an assigned operator, who will check in and out.')}</p>`:''}${attendance&&['pending','booked','checked_in'].includes(b.status)?attendanceSummary(d,b,null,t):''}`:''}${planner.bookingTools(b,ts)}</article>`;
}
function homeViewBase(){
 const mine=d.bookings.filter(b=>(b.user_id===me().id||b.operator_id===me().id)),current=mine.filter(b=>['pending','booked','checked_in'].includes(b.status)).sort((a,b)=>new Date(a.start)-new Date(b.start)),held=d.probes.filter(p=>p.holder===me().id);
 return head(t('我的實驗','My experiments'),esc(me().requested_lab_name||labname(me().lab_id)),button(t('＋ 預約儀器','＋ Instrument bookings'),'new-booking','','',active(me())?'':'disabled'))+bulletins.home()+`<div class="stats"><div class="stat"><div class="stat-label">${t('已確認預約','Confirmed sessions')}</div><strong>${mine.filter(occupied).length.toString().padStart(2,'0')}</strong><small>${t('只顯示自己的安排','Your own schedule')}</small></div><div class="stat"><div class="stat-label">${t('等待核准','Awaiting approval')}</div><strong>${mine.filter(b=>b.status==='pending').length.toString().padStart(2,'0')}</strong><small>${t('由直屬管理者審核','Reviewed by your lab manager')}</small></div><div class="stat"><div class="stat-label">${t('持有耗材','Items in your care')}</div><strong>${held.length.toString().padStart(2,'0')}</strong><small>${esc(labname(me().lab_id))}</small></div></div>${myCalendar.view()}<div class="my-consumables">${panel(t('持有耗材','My consumables'),held.length?held.map(p=>`<article class="held-probe"><div class="probe-glyph">${p.slot}</div><div><strong>${esc(p.serial)}</strong><small>${esc(iname(p.instrument_id))} · ${esc(p.model)}</small>${badge(p.condition)}</div><div class="card-actions">${button(t('更新狀況','Update condition'),'condition',p.id)}${button(t('歸還','Return'),'return',p.id)}</div></article>`).join(''):empty(t('目前沒有持有耗材。','You are not holding any consumables.')),'')}</div>`;
}
function homeView(){return homeViewBase()+wf.attendancePanel();}
function showProbeDetail(p){
 const box=d.probe_tables.find(x=>x.id===p.table_id),title=esc(p.slot)+' · '+esc(p.serial);
 const canEdit=management()&&labAccess(me(),p.lab_id)&&box&&!box.stock_item_id&&!p.stock_item_id&&p.status!=='retired';
 let body=probeCard(p);
 if(p.holder)body+='<p>'+t('基礎單價','Base price')+' · '+(p.price_pending?'—':money(p.price))+'</p>';
 if(p.purchased_amount!=null)body+='<p>'+t('已核准購買金額','Approved purchase')+' · '+money(p.purchased_amount)+'</p>';
 if(!canEdit){modal(title,body);return;}
 const eligible=d.probes.filter(x=>x.table_id===p.table_id&&labAccess(me(),x.lab_id)&&x.status==='available'&&!x.holder&&!x.already_issued);
 const modes=[['single',t('僅修改此支探針','This probe only')]];
 if(eligible.length)modes.push(['box',t('同一針盒內所有未領用的探針','All never-issued probes in this box')+' ('+eligible.length+')']);
 body+=field(t('探針單價（NT$，0 元免費）','Probe price (NT$, 0 is free)'),'<input name="price" type="number" min="0" max="1000000000" step="0.01" required value="'+(p.price_pending?'':esc(p.price))+'">')+
 field(t('套用範圍','Apply to'),'<select name="scope">'+options(modes,'single')+'</select>')+
 '<p class="note">'+t('僅調整管理範圍內的探針。已核准的購買與歷史領用保留原價。','Only probes you manage are included. Approved purchases and past issues retain their original charges.')+'</p>';
 modal(title,body,f=>run('set_probe_price',{id:p.id,table_id:box.id,revision:box.revision,scope:f.get('scope'),price:Number(f.get('price'))}));
 for(const control of document.querySelectorAll('#dialog form [data-action]'))control.type='button';
 $('#dialog [type="submit"]').textContent=t('儲存價格','Save price');
}
function showProbeSign(p){
 const view=d,people=d.users.filter(u=>(u.id===me().id||management()&&manages(me(),u))&&canSign(d,u,p));
 modal(t('簽署耗材','Sign out item'),'<p>'+esc(p.serial)+' · '+esc(p.slot)+'</p>'+
  field(t('拿取人','Person taking the item'),'<select name="user" required>'+options(people.map(u=>[u.id,username(u.id)]),me().id)+'</select>')+
  '<p data-issue-total aria-live="polite"></p><p class="note">'+t('每支探針只在首次領用時列入結算，歸還後再領不重複計費。','Each probe is billed on its first issue only. A reissue after return adds no charge.')+'</p>',
  f=>{
   const person=people.find(x=>x.id===f.get('user'));if(!person)throw Error('probe_permission');
   return run('sign_probe',{id:p.id,user_id:person.id,expected_unit_revision:person.unit_revision??0,
    expected_price_revision:p.price_revision??0,expected_amount:issuePreview(view,p,person)});
  });
 const holder=$('#dialog [name="user"]');
 const renderFee=()=>{
  const person=people.find(x=>x.id===holder.value),due=person?issuePreview(view,p,person):null;
  $('#dialog [data-issue-total]').textContent=t('領用費用','Issue fee')+' · '+(due===undefined?t('依核准購買金額','As purchased'):due==null?t('待核對','Review needed'):money(due));
 };
 holder.onchange=renderFee;renderFee();
}
function probeCard(p){
 const box=d.probe_tables.find(s=>s.id===p.table_id);
 const restricted=!listedForBox(box,me().id,me(),p);
 const published=d.probe_tables.find(s=>s.id===p.table_id)?.status==='published',eligible=canSign(d,me(),p),manage=management()&&labAccess(me(),p.lab_id);return `<article class="probe-cell ${p.status}"><div class="cell-top"><span class="slot">${esc(p.slot)}</span>${badge(p.status,!published?t('草稿・不可領用','Draft · unavailable'):!p.lab_id?t('待購庫存','For purchase'):null)}</div><strong class="serial">${esc(p.serial)}</strong><div class="owner">${esc(labname(p.lab_id))}<br>${esc(p.model)}</div><div class="holder">${p.holder?`${t('拿取人','Holder')}: ${esc(username(p.holder))}`:p.price_pending?'—':money(p.price)} · ${label(p.condition)}</div><div class="card-actions">${!p.lab_id&&p.status==='available'&&!p.price_pending?button(manager(me())?t('直接購買','Purchase'):t('申請購買','Request purchase'),'purchase',p.id,'small',active(me())&&published&&purchaseAllowed(d,box,me(),Date.now(),p)?'':'disabled'):p.status==='available'?button(t('簽署耗材','Sign out'),'sign',p.id,'small',(eligible||manage&&d.users.some(x=>manages(me(),x)&&canSign(d,x,p)))&&active(me())&&published&&(!p.condition||p.condition==='good')?'':'disabled'):''}${p.holder&&(p.holder===me().id||manage)?button(t('更新狀況','Condition'),'condition',p.id)+button(t('歸還','Return'),'return',p.id):''}${manage?button(t('查看與領用權限','View and sign-out access'),'permissions',p.id)+(p.status==='in_use'?button(t('更正位置','Correct position'),'correct-probe',p.id):button(t('盤點／調撥','Adjust inventory'),'stock-adjust',p.id)):''}${!published?`<small>${t('針盒尚未發佈，不能購買或簽領。','Publish this box before purchasing or signing out items.')}</small>`:''}${published&&!p.lab_id&&p.status==='available'&&!purchaseAllowed(d,box,me(),Date.now(),p)?`<small>${t('僅可查看，無申購權限。','View only. Purchase not allowed.')}</small>`:''}${published&&!eligible&&p.status==='available'&&p.lab_id?`<small>${restricted?t('此針盒限指定人員領用','Only designated users may sign out probes from this box.'):t('尚未取得這支耗材的領用權限；請聯絡實驗室管理者。','Access has not been granted. Contact your lab manager.')}</small>`:''}${manage&&p.status==='inspection'?button(t('檢查處理','Inspect'),'review',p.id):''}</div></article>`;}
const openTime=ms=>dateKey(ms)+' '+time(ms);
function afmNotice(){
 if(!instrument()||usesPreferences(instrument())||instrument().sunday_opening===null)return '';
 const window=afmCalendar(d,me(),Date.now(),state.instrument);
 return `<div class="afm-window" role="status" data-stage="${window.stage}"><strong>${t('我的順位','My priority')} · ${stageName(window.stage)}</strong><span>${t('已開放至','Open until')} ${window.through} 09:00</span><span>${t('下次開放','Next opening')} ${openTime(window.next)} · ${t('台灣時間','Taipei time')}</span><span>${t('下批時段','Next period')} ${window.from} 09:00 – ${window.to} 09:00</span></div>`;
}
function calendarView(){
 if(!state.instrument)return noInstruments();
 if(usesPreferences(instrument()))return pldScreen(pldContext());
 const i=instrument(),queue=planner.myQueue(i.id),start=state.week,days=Array.from({length:7},(_,n)=>plusDays(start,n)),hours=state.calendarHours==='all'?Array.from({length:24},(_,h)=>h):Array.from({length:13},(_,h)=>h+9);
 const selection=`<div class="selection-bar"><div><strong id="selection-count"></strong><div id="selection-detail"></div><small id="selection-age"></small><small id="selection-error" role="status"></small></div><div class="toolbar-group">${button(t('重新檢查選取','Recheck selection'),'plan-recheck')}${button(t('清除','Clear'),'clear-selection')}${button(t('新增預約','New booking'),'book-selection','','','id="book-selection"')}</div></div>`;
 return head(t('儀器預約','Instrument bookings'),'')+instrumentBar()+qualificationBanner()+afmNotice()+tariff(d,i,t,days)+planner.calendarQueue(queue)+(d.bookings.some(b=>resourceId(b)===i.id&&b.status==='checked_in'&&Date.parse(b.end)<Date.now())?`<p class="note overdue-notice">${t('前一場尚未簽退；下一位簽到前，需先確認儀器已釋放。','The previous session is still open. Release the instrument before the next check-in.')}</p>`:'')+`<div class="toolbar"><div class="toolbar-group">${button('←','prev-week','','secondary small',`aria-label="${t('上一週','Previous week')}"`)}${button(t('今天','Today'),'this-week')}${button('→','next-week','','secondary small',`aria-label="${t('下一週','Next week')}"`)}<input type="date" id="calendar-date" aria-label="${t('跳至日期','Go to date')}" value="${state.week}">${button(t('下一個可預約日','Next available day'),'next-available')}</div><label>${t('顯示時段','Hours')} <select id="calendar-hours">${options([['day','09:00–22:00'],['all',t('全天 24 小時','All 24 hours')]],state.calendarHours)}</select></label></div><div class="calendar-legend">${badge('selected',t('已選取','Selected'))}${badge('pending')}${badge('booked')}${badge('checked_in')}${badge('buffer_conflict',t('準備／清潔','Setup / cleanup'))}<span>${t('點選多格；拖曳或 Shift 可連續選取','Select multiple slots; drag or Shift for a range')}</span></div>${selection}<div class="calendar-wrap"><div class="week-calendar"><div class="cal-head">UTC+8</div>${days.map(day=>`<div class="cal-head ${day===dateKey()?'today':''}">${new Intl.DateTimeFormat(state.lang==='en'?'en':'zh-TW',{weekday:'short',timeZone:'Asia/Taipei'}).format(new Date(day+'T12:00:00+08:00'))}<strong>${day.slice(5)}</strong></div>`).join('')}${hours.map(h=>`<div class="cal-time">${String(h).padStart(2,'0')}:00</div>${days.map(day=>{
 const ts=+new Date(`${day}T${String(h).padStart(2,'0')}:00:00+08:00`),here=d.bookings.filter(b=>resourceId(b)===i.id&&['pending','booked','checked_in','completed'].includes(b.status)&&ts+HOUR>Math.min(Date.parse(b.start),b.status==='checked_in'?Date.parse(b.occupied_from||b.checked_in_at||b.start):Infinity)&&ts<Date.parse(b.released_from||b.end)),b=here.find(occupied)||here.find(b=>b.user_id===me().id)||here[0],detail=b&&(occupied(b)||b.user_id===me().id||b.status==='completed');let blocked='',code='';
 if(!detail)try{validateSlot(d,me(),new Date(ts).toISOString(),new Date(ts+HOUR).toISOString(),Date.now(),undefined,false,i.id);}catch(e){code=e.message;blocked=code==='afm_not_open'?t('開放時間 ','Opens ')+openTime(afmOpening(d,me(),ts,state.instrument))+' UTC+8':err(e);}
 const blockedLabel=code==='buffer_conflict'?t('準備／清潔','Setup / cleanup'):code==='maintenance_window'?t('維修','Maintenance'):code==='waitlist_hold'?t('候補保留','Waitlist hold'):code==='invalid_time'?t('已過期','Past'):['weekend_restricted','evening_restricted','instrument_access'].includes(code)?t('資格限制','Restricted'):code==='instrument_unavailable'?t('暫停','Paused'):t('未開放','Unavailable');
 const queued=queue.find(w=>ts>=Date.parse(w.start)&&ts<Date.parse(w.end));
 if(queued?.status==='offered'&&Date.parse(queued.expires_at)>Date.now()&&!detail){
  const offer=t('候補邀請','Waitlist offer');
  return '<button class="cal-slot offer-mine" data-action="plan-accept-waitlist" data-id="'+esc(queued.id)+'" data-ts="'+ts+'" aria-label="'+esc(fmt(ts)+' '+offer)+'"><strong>'+offer+'</strong><small>'+t('回覆期限','By')+' '+esc(fmt(queued.expires_at))+'</small></button>';
 }
 if(!detail&&code==='waitlist_hold'){
  const text=queued?t('候補中','Waiting'):t('候補保留','Waitlist hold');
  return '<button class="cal-slot queue-held" data-action="'+(queued?'plan-show-wait':'plan-waitlist')+'" data-id="'+esc(queued?.id||'')+'" data-ts="'+ts+'" aria-label="'+esc(fmt(ts)+' '+text)+'"><strong>'+text+'</strong><small>'+
   (queued?t('查看我的候補','View waitlist'):t('加入候補','Join waitlist'))+'</small></button>';
 }
 const queueLabel=queued?.status==='waiting'?t('候補中','Waiting'):queued?.status==='requested'?t('候補已送審','Under review'):'';
 return `<button class="cal-slot ${b?b.status:''} ${blocked?'blocked '+code:''} ${b?.user_id===me().id?'mine':''} ${state.selected.has(ts)?'selected':''}" data-action="${detail?'booking':blocked?'unavailable-slot':'select-slot'}" data-id="${b?.id||''}" data-ts="${ts}" ${!detail&&!blocked?`aria-pressed="${state.selected.has(ts)}"`:''} ${blocked?`data-reason="${esc(blocked)}" title="${esc(blocked)}"`:''} aria-label="${day} ${String(h).padStart(2,'0')}:00 ${queueLabel||(b?label(b.status):blocked?blockedLabel:t('可選取','Available'))}">${b?`<strong>${label(b.status)}</strong><small>${queueLabel||(b.private?'':esc(username(b.user_id)))}</small>`:blocked?`<span class="blocked-label">${blockedLabel}</span>`:`<span class="slot-plus">＋</span>`}</button>`;
 }).join('')}`).join('')}</div></div>`;
}

function updateSelection(){
 if(!$('#selection-count'))return;
 document.querySelectorAll('[data-action="select-slot"]').forEach(el=>{const selected=state.selected.has(Number(el.dataset.ts));el.classList.toggle('selected',selected);el.setAttribute('aria-pressed',String(selected));});
 if(!state.selected.size)state.selectionStarted=null;else state.selectionStarted||=Date.now();
 $('#selection-age').textContent=state.selected.size?t('選取於 '+fmt(state.selectionStarted)+'；尚未保留時段','Selected '+fmt(state.selectionStarted)+'; times are not held'):'';
 $('#selection-count').textContent=state.selected.size?t(`已選取 ${state.selected.size} 小時`,`${state.selected.size} hours selected`):t('尚未選取時段','No slots selected');
 $('#selection-detail').textContent=selectionGroups([...state.selected]).map(range).join(' / ');let message='';try{validateSelection(d,me(),[...state.selected],Date.now(),state.instrument);}catch(e){if(state.selected.size)message=err(e);}
 $('#selection-error').textContent=message;$('#book-selection').disabled=!state.selected.size||!!message;
}
function selectSlot(ts,shift){
 const values=shift&&state.anchor?rangeSelection(state.anchor,ts):[ts];
 for(const value of values){const el=document.querySelector(`[data-action="select-slot"][data-ts="${value}"]`);if(!el||el.disabled)continue;if(!shift&&state.selected.has(value))state.selected.delete(value);else state.selected.add(value);}
 state.anchor=ts;updateSelection();
}
function bindSelection(){
 updateSelection();const grid=$('.week-calendar');if(!grid)return;
 grid.onpointerdown=e=>{const el=e.target.closest('[data-action="select-slot"]');if(e.pointerType==='touch'||e.button!==0||!el||el.disabled)return;state.suppressClick=false;state.drag={start:Number(el.dataset.ts),base:new Set(state.selected),remove:state.selected.has(Number(el.dataset.ts)),moved:false};};
 grid.onpointerover=e=>{const el=e.target.closest('[data-action="select-slot"]');if(!state.drag||!el||el.disabled)return;try{const values=rangeSelection(state.drag.start,Number(el.dataset.ts));if(values.length>1)state.drag.moved=true;state.selected=new Set(state.drag.base);for(const value of values){const cell=grid.querySelector(`[data-action="select-slot"][data-ts="${value}"]`);if(cell&&!cell.disabled){if(state.drag.remove)state.selected.delete(value);else state.selected.add(value);}}updateSelection();}catch{}};
}
document.addEventListener('pointerup',()=>{if(state.drag?.moved){state.suppressClick=true;setTimeout(()=>{state.suppressClick=false;},0);}state.drag=null;});
document.addEventListener('pointercancel',()=>{state.drag=null;});
function instrumentBar(){const i=instrument();return `<section class="instrument-context"><div class="instrument-picker"><label for="instrument-select">${t('儀器','Instrument')}</label><select id="instrument-select">${options(resourceChoices().map(i=>[i.id,i.name]),i.id)}</select>${badge(i.status,i.status==='available'?t('開放預約','Available'):label(i.status))}${i.location?`<small>${esc(i.location)}</small>`:''}${management()&&system(me())?button(t('＋ 新增儀器','＋ Add instrument'),'new-instrument'):''}</div><nav class="resource-tabs" aria-label="${t('儀器功能','Instrument sections')}">${[['calendar',t('預約時段','Reservations')],['probes',t('耗材','Consumables')],...(management()&&instrumentAdmin(me(),i)?[['instrument-settings',t('儀器設定','Instrument settings')]]:[])].map(([id,name])=>`<button data-resource-page="${id}" class="${state.page===id?'active':''}">${name}</button>`).join('')}</nav></section>`;}
function probesView(){return state.instrument?consumables.view(wf):noInstruments();}
function checkoutDialog(id){const b=d.bookings.find(b=>b.id===id),i=instrumentFor(d,resourceId(b));modal(t('預約簽退','Check out'),`<p>${esc(b.instrument_name||i.name)} · ${range(b)}</p>${isAfmAttendance(b)?attendanceSummary(d,b,null,t)+(Date.now()<Date.parse(b.end)?'<p class="note">'+t('提前簽退後，剩餘的完整時段將自動釋出。原預約與實際簽到、簽退時間都會保留。','Checking out early releases the remaining full slots. Your reservation and actual attendance times are retained.')+'</p>':''):''}${sampleField(b.billing,t,true)}${field(t('儀器使用狀態','Instrument condition'),`<select name="instrument_status" required><option value="">${t('請選擇','Select')}</option>${options(i.checkout_statuses.map(o=>[o.id,optionName(o)]),'')}</select>`)}${field(t('使用模式','Usage mode'),`<select name="usage_mode" required><option value="">${t('請選擇','Select')}</option>${options(i.modes.map(o=>[o.id,optionName(o)]),'')}</select>`)}${field(t('使用紀錄／異常說明','Usage / issue notes'),'<textarea name="notes" maxlength="5000"></textarea>')}<p id="checkout-hint" class="note"></p>`,f=>run('checkout_booking',{id,...sampleArg(f),instrument_status:f.get('instrument_status'),usage_mode:f.get('usage_mode'),notes:f.get('notes')}));const select=$('#dialog [name=instrument_status]');select.onchange=()=>{const o=i.checkout_statuses.find(o=>o.id===select.value);$('#dialog [name=notes]').required=!!o?.requires_notes;$('#checkout-hint').textContent=o?.blocks_booking?t('此狀態會暫停新的預約，待管理者恢復開放。','This condition pauses new reservations until a manager reopens the instrument.'):o?.requires_notes?t('請填寫異常說明。','Please describe the issue.'):'';};}
function optionEditor(kind,items){return `<div class="option-editor" data-kind="${kind}">${items.map(o=>optionRow(kind,o)).join('')}</div>${button(t('＋ 新增選項','＋ Add option'),'add-option',kind,'secondary small','type="button"')}`;}
function optionRow(kind,o={}){return `<div class="option-row" data-option-kind="${kind}" data-option-id="${esc(o.id||'')}"><div class="option-text"><input name="${kind}_name" value="${esc(o.name||'')}" placeholder="${t('選項名稱','Option name')}" aria-label="${t('選項名稱','Option name')}" maxlength="100" required><input name="${kind}_en" value="${esc(o.en||'')}" placeholder="English" aria-label="English label" maxlength="100"></div>${kind==='checkout_statuses'?`<label><input type="checkbox" data-option-flag="requires_notes" ${o.requires_notes?'checked':''}>${t('必填說明','Require notes')}</label><label><input type="checkbox" data-option-flag="blocks_booking" ${o.blocks_booking?'checked':''}>${t('暫停預約','Pause booking')}</label>`:''}${button('×','remove-option','','icon-btn',`type="button" aria-label="${t('移除選項','Remove option')}"`)}</div>`;}
function afmTimingInfo(i){
 const w=savedMinutes(i);
 return t('簽到提前 ','Check in ')+w.checkin_before_minutes+t(' 分鐘至開始後 ',' min before to ')+w.checkin_minutes+t(' 分鐘，簽退至結束後 ',' min after start. Check out by ')+w.checkout_minutes+t(' 分鐘',' min after end');
}
function instrumentSettingsView(){const i=instrument(),r=rulesFor(d,me(),i.id);if(!management()||!instrumentAdmin(me(),i))return empty();return head(t('儀器設定','Instrument settings'),'')+instrumentBar()+`<div class="settings-grid">${panel(t('儀器資料','Instrument details'),`<div class="rule-values"><div>${t('名稱','Name')}<b>${esc(i.name)}</b></div><div>${t('預約方式','Booking method')}<b>${bookingModeName(i.booking_mode)}</b></div><div>${t('耗材類別','Consumable categories')}<b class="wrap">${categoryNames(i,{t,esc})}</b></div><div>${t('簽到／簽退','Check-in / out')}<b>${isAfmAttendance(i)?afmTimingInfo(i):i.checkin_minutes?i.checkin_minutes+' / '+i.checkout_minutes+t(' 分鐘',' min'):t('沿用原規則','Existing rules')}</b></div><div>${t('預約審核','Review')}<b>${i.review_required?t('指定審核人員','Designated reviewers'):t('沿用原流程','Existing process')}</b></div><div>${t('位置','Location')}<b>${esc(i.location||'—')}</b></div><div>${t('狀態','Status')}<b>${i.status==='available'?t('開放預約','Available'):label(i.status)}</b></div><div>${t('預約資格','Booking access')}<b>${t('依個人儀器認證','Individual instrument certification')}</b></div><div>${t('一般開放時段','Standard hours')}<b>${r.start_hour}:00–${r.end_hour}:00</b></div></div>${button(t('編輯儀器','Edit instrument'),'edit-instrument',i.id,'')}`)}${panel(t('簽退選單','Check-out options'),`<h3>${t('使用模式','Usage modes')}</h3><div class="option-summary">${i.modes.map(o=>badge('available',optionName(o))).join('')}</div><h3>${t('儀器狀態','Instrument conditions')}</h3><div class="option-summary">${i.checkout_statuses.map(o=>badge(o.blocks_booking?'inspection':'available',optionName(o))).join('')}</div>${button(t('編輯選單','Edit options'),'edit-instrument',i.id)}`)}</div>`;}
const bookingModeName=value=>value==='preferences'?t('志願登記','Ranked preferences'):t('分級開放','Staged opening');
// These days run from the previous Tuesday to the Monday of the booking week.
const openingDays=[2,3,4,5,6,0,1];
const openingDayName=day=>{
 const name=t(['週日','週一','週二','週三','週四','週五','週六'],['Sun','Mon','Tue','Wed','Thu','Fri','Sat'])[day];
 return (day===1?t('當週','This '):t('前一週','Previous '))+name;
};
const stageName=n=>t(['第一階段','第二階段','第三階段'][n-1],'Stage '+n);
const stageAudience=n=>[
 t('進階使用者','Advanced users'),
 t('指定實驗室或使用者','Selected labs or users'),
 t('其餘一般及代工使用者','All other standard and assisted users')
][n-1];
const openingInterval=()=>t('台北時間。每批可預約當週一 09:00 至下週一 09:00 前的時段。','Taipei time. All stages cover the week starting Monday at 09:00 and ending just before the next Monday at 09:00.');
function openingMembers(policy){
 const labs=new Map(d.labs.map(l=>[l.id,l.name]));
 const people=new Map(d.users.filter(u=>u.lab_id&&u.status==='approved'&&!u.blacklisted_at).map(u=>[u.id,u]));
 for(const u of d.priority_members||[])people.set(u.id,u);
 // Never silently discard an existing assignment if a name is no longer listed.
 for(const id of policy.lab_ids)if(!labs.has(id))labs.set(id,labname(id));
 for(const id of policy.user_ids)if(!people.has(id))people.set(id,{id,name:username(id)});
 function list(title,name,rows,ids){
  const selected=new Set(ids);
  const labels=rows.map(([id,text,unit])=>`<label class="check-row"><input type="checkbox" name="${name}" value="${esc(id)}" ${selected.has(id)?'checked':''}><span>${esc(text)}${unit?`<small>${esc(unit)}</small>`:''}</span></label>`).join('');
  return `<div role="group" aria-label="${title}"><strong>${title}</strong><div class="box-members">${labels}<small data-opening-empty ${rows.length?'hidden':''}>${t('找不到符合的項目','No matches')}</small></div></div>`;
 }
 return `<details class="opening-members box-access-set" data-opening-members>
  <summary>${t('指定第二階段名單','Select stage 2 participants')} <span data-opening-count aria-live="polite"></span></summary>
  <p>${t('可複選。符合任一項即可提前預約，仍須具備此儀器的有效認證。','Select any number of labs or people. One match is enough. Valid instrument certification is still required.')}</p>
  <input type="search" data-opening-search class="search" aria-label="${t('搜尋實驗室或姓名','Search labs or names')}" placeholder="${t('搜尋實驗室或姓名','Search labs or names')}">
  <div class="form-grid">
   ${list(t('實驗室／單位','Labs / units'),'opening_lab_ids',[...labs],policy.lab_ids)}
   ${list(t('使用者','Users'),'opening_user_ids',[...people.values()].map(u=>[u.id,u.name,u.lab_id?labname(u.lab_id):'']),policy.user_ids)}
  </div>
 </details>`;
}
function openingFields(i,firstName){
 const legacy=i?.sunday_opening===null;
 const policy=openingPolicy(i||defaultInstrument());
 const days=openingDays.map(day=>[String(day),openingDayName(day)]);
 const rows=policy.stages.map(({day,time},index)=>{
  const number=index+1,name=index===0?firstName:'opening_time_'+number,stage=stageName(number);
  return `<div class="opening-row">
   <div class="opening-target"><strong>${stage}</strong><span>${stageAudience(number)}</span></div>
   ${field(t('星期','Day'),`<select aria-label="${stage} ${t('星期','day')}" name="opening_day_${number}" required>${options(days,String(day))}</select>`)}
   ${field(t('開放時間','Opens at'),`<input aria-label="${stage} ${t('開放時間','opening time')}" type="time" step="60" name="${name}" value="${legacy&&index===0?'':esc(time)}" ${legacy&&index===0?'':'required'}>`)}
  </div>${index===1?openingMembers(policy):''}`;
 }).join('');
 return `<div class="opening-editor" data-opening-editor>
  <p>${openingInterval()}</p>
  ${legacy?`<p>${t('目前不限週次。填入第一階段時間才會啟用分級開放。','Currently unrestricted. Set the first opening time to enable the three stages.')}</p>`:''}
  ${rows}<div class="opening-order-error" role="alert" hidden></div>
 </div>`;
}
function readOpening(formData,firstName){
 if(!formData.get(firstName))return null;
 const stages=[1,2,3].map(n=>({day:Number(formData.get('opening_day_'+n)),time:formData.get(n===1?firstName:'opening_time_'+n)}));
 return {stages,lab_ids:formData.getAll('opening_lab_ids'),user_ids:formData.getAll('opening_user_ids')};
}
function bindOpeningFields(form,firstName){
 const editor=form.querySelector('[data-opening-editor]'),search=editor.querySelector('[data-opening-search]');
 const first=form.elements[firstName],error=editor.querySelector('.opening-order-error');
 function checkOrder(){
  const disabled=first.disabled||(!first.required&&!first.value);
  for(const el of editor.querySelectorAll('select,input'))if(el!==first)el.disabled=disabled;
  let previous=-1,invalid=false;
  for(const n of [1,2,3]){
   const clock=form.elements[n===1?firstName:'opening_time_'+n];
   const day=Number(form.elements['opening_day_'+n].value);
   const minute=openingDays.indexOf(day)*1440+clock.valueAsNumber/60000;
   const conflict=!disabled&&minute<=previous;
   const message=conflict?err(Error('invalid_opening_order')):'';
   clock.setCustomValidity(message);clock.setAttribute('aria-invalid',String(conflict));
   if(conflict)invalid=true;
   previous=minute;
  }
  error.hidden=!invalid;error.textContent=invalid?err(Error('invalid_opening_order')):'';
 }
 function updateCount(){
  const amount=key=>editor.querySelectorAll('input[name="opening_'+key+'_ids"]:checked').length;
  const labs=amount('lab'),users=amount('user');
  editor.querySelector('[data-opening-count]').textContent=t(labs+' 個單位 · '+users+' 位使用者',labs+' labs · '+users+' people');
 }
 search.onkeydown=e=>{if(e.key==='Enter')e.preventDefault();};
 search.oninput=()=>{
  const q=search.value.trim().toLowerCase();
  for(const group of editor.querySelectorAll('.box-members')){
   let found=false;
   for(const label of group.querySelectorAll('.check-row')){
    label.hidden=!label.textContent.toLowerCase().includes(q);
    if(!label.hidden)found=true;
   }
   group.querySelector('[data-opening-empty]').hidden=found;
  }
 };
 editor.addEventListener('input',e=>{if(e.target.type==='time'||e.target.tagName==='SELECT')checkOrder();});
 editor.addEventListener('change',e=>{if(e.target.type==='checkbox')updateCount();else checkOrder();});
 updateCount();checkOrder();
 return checkOrder;
}
function bookingModeFields(i){
 const modes=[['',t('請選擇預約方式','Choose a booking method')],...['tiered','preferences'].map(key=>[key,bookingModeName(key)])];
 return field(t('預約方式（必填）','Booking method (required)'),`<select name="booking_mode" required>${options(modes,i?.booking_mode||'')}</select>`)+
 `<div data-method="tiered" hidden>
  ${openingFields(i,'sunday_opening')}
 </div>
 <div data-method="preferences" hidden>
  <div class="form-grid">${field(t('週一志願截止時間','Monday deadline'),`<input name="preference_deadline" type="time" step="60" required value="${esc(i?.preference_deadline||'18:00')}">`)}
  ${field(t('候補回覆期限（分鐘）','Offer duration (minutes)'),`<input name="offer_minutes" type="number" min="1" max="1440" required value="${esc(String(i?.offer_minutes||60))}">`)}</div>
  <p class="note">${t('台北時間。儲存後到「每週設定」指定輪選名單及夜間時段。此處的預設值不更動已排定的週次。','Taipei time. Set the roster and overnight blocks in Week settings. These defaults leave scheduled weeks unchanged.')}</p>
 </div>`;
}
function bindBookingMode(){
 const form=$('#dialog form'),select=form.elements.booking_mode;
 const checkOpening=bindOpeningFields(form,'sunday_opening');
 function show(){
  for(const group of form.querySelectorAll('[data-method]')){
   group.hidden=group.dataset.method!==select.value;
   for(const el of group.querySelectorAll('[name]'))el.disabled=group.hidden;
  }
  checkOpening();
 }
 select.onchange=show;show();
}
function modeSubmission(f,current){
 const booking_mode=f.get('booking_mode'),switching=current&&current.booking_mode!==booking_mode;
 if(switching){
  const from=bookingModeName(current.booking_mode),to=bookingModeName(booking_mode),name=f.get('name').trim();
  const title=current.name===name?name:current.name+' → '+name;
  if(!window.confirm(t(`確認變更「${title}」的預約方式？`,`Change the booking method for “${title}”?`)+
   '\n\n'+from+' → '+to+'\n\n'+t('既有預約、週排程和歷史紀錄都會保留。','Existing reservations, weekly schedules and history will be retained.'))){
   const select=$('#dialog form').elements.booking_mode;select.value=current.booking_mode;select.onchange();select.focus();return null;
  }
 }
 const args={booking_mode,mode_revision:current?.mode_revision,previous_booking_mode:current?.booking_mode,confirm_booking_mode:!!switching};
 if(booking_mode==='tiered'){
  const policy=readOpening(f,'sunday_opening');
  if(policy)args.opening_policy=policy;
  else args.sunday_opening=null;
 }
 else{
  const deadline=f.get('preference_deadline'),minutes=Number(f.get('offer_minutes'));
  if(!current||switching||deadline!==(current.preference_deadline||'18:00'))args.preference_deadline=deadline;
  if(!current||switching||minutes!==(current.offer_minutes||60))args.offer_minutes=minutes;
 }
 return args;
}
function instrumentDialog(id){const current=d.instruments.find(i=>i.id===id),i=current||{...defaultInstrument(),name:'',location:''},r=i.rules||d.rules.global;modal(current?t('編輯儀器','Edit instrument'):t('新增儀器','Add instrument'),`${field(t('儀器名稱','Instrument name'),`<input name="name" value="${esc(i.name)}" maxlength="100" required>`)}${bookingModeFields(current)}${attendanceEditor(current,{t,field,canSetAfm:system(me())})}${current&&system(me())?'<button type="button" class="btn secondary" data-action="instrument-pricing" data-id="'+esc(current.id)+'">'+t('收費標準 · 前往收費與結算','Open rates and settlement')+'</button>':''}${feeEditor(current,t)}${categoryEditor(current,{t,options,esc})}${field(t('位置','Location'),`<input name="location" value="${esc(i.location)}" maxlength="200">`)}<div class="form-grid">${field(t('儀器狀態','Instrument status'),`<select name="status">${options(['available','maintenance','inactive'].map(x=>[x,x==='available'?t('開放預約','Available'):label(x)]),i.status)}</select>`)}</div>${system(me())?`<details><summary>${t('儀器設定管理者','Instrument settings managers')}</summary><h3>${t('儀器設定管理者','Instrument settings managers')}</h3>${d.users.filter(manager).map(u=>`<label class="check-row"><input type="checkbox" name="manager_ids" value="${esc(u.id)}" ${i.manager_ids.includes(u.id)?'checked':''}>${esc(username(u.id))}</label>`).join('')}</details>`:''}<details><summary>${t('預約規則','Booking rules')}</summary><label class="check-row"><input type="checkbox" name="custom_rules" ${i.rules?'checked':''}>${t('使用此儀器的個別規則','Use instrument-specific rules')}</label><div class="form-grid">${field(t('開始時刻','Start hour'),`<input name="start_hour" type="number" min="0" max="23" value="${r.start_hour}" required>`)}${field(t('結束時刻','End hour'),`<input name="end_hour" type="number" min="1" max="24" value="${r.end_hour}" required>`)}</div>${field(t('單次上限（小時）','Session limit (hours)'),`<input name="max_hours" type="number" min="1" max="24" value="${r.max_hours}" required>`)}<div class="form-grid">${['weekend','evening'].map(k=>field(k==='weekend'?t('週末','Weekends'):t('晚間','After hours'),`<select name="${k}">${options(['all','advanced','closed'].map(x=>[x,label(x)]),r[k])}</select>`)).join('')}</div>${field(t('延長審核者','Extension approver'),`<select name="extension_role">${options(['lab_manager','system_admin'].map(x=>[x,label(x)]),r.extension_role)}</select>`)}${field(t('每小時費率（NT$）','Hourly rate (NT$)'),`<input name="hourly_rate" type="number" min="0" step="0.01" value="${r.hourly_rate??''}">`)}</details><h3>${t('使用模式','Usage modes')}</h3>${optionEditor('modes',i.modes)}<h3>${t('簽退時的儀器狀態','Instrument conditions at check-out')}</h3>${optionEditor('checkout_statuses',i.checkout_statuses)}`,async f=>{const readOptions=kind=>[...$('#dialog').querySelectorAll(`[data-option-kind="${kind}"]`)].map(row=>({id:row.dataset.optionId,name:row.querySelector(`[name="${kind}_name"]`).value,en:row.querySelector(`[name="${kind}_en"]`).value,requires_notes:!!row.querySelector('[data-option-flag="requires_notes"]')?.checked,blocks_booking:!!row.querySelector('[data-option-flag="blocks_booking"]')?.checked}));const rules=f.has('custom_rules')?{start_hour:Number(f.get('start_hour')),end_hour:Number(f.get('end_hour')),max_hours:Number(f.get('max_hours')),weekend:f.get('weekend'),evening:f.get('evening'),extension_role:f.get('extension_role'),hourly_rate:f.get('hourly_rate')===''?null:Number(f.get('hourly_rate'))}:null;const mode=modeSubmission(f,current);if(!mode)return false;const result=await run('save_instrument',{...mode,...attendanceArgs(f),...$('#dialog [data-fees]').readBilling(),...categoryArgs($('#dialog form')),id:current?.id,name:f.get('name'),location:f.get('location'),status:f.get('status'),access:f.get('access')||i.access,manager_ids:f.getAll('manager_ids'),authorized_user_ids:i.authorized_user_ids,rules,modes:readOptions('modes'),checkout_statuses:readOptions('checkout_statuses')});state.instrument=result.id;state.calendarReady=false;state.selected.clear();state.page='instrument-settings';state.pldWeek=null;});$('#dialog').classList.add('wide-dialog');bindBookingMode();bindAttendanceEditor($('#dialog form'),current,{d,t,label,esc,system,me});bindFeeEditor($('#dialog form'),current,d,t);bindCategoryEditor($('#dialog form'),{t,options,esc});}

function pendingCount(){return pendingRequests().length+(management()?(d.attendance_requests||[]).filter(x=>x.status==='pending'&&x.user_id!==me().id&&x.requested_by!==me().id).length:0);}
function pendingRequests(){
 const assigned=(d.delegated_bookings||[]).map(b=>({...b,kind:'booking'}));
 if(!management())return assigned;
 return assigned.concat([...d.purchases.filter(x=>x.status==='pending').map(x=>({...x,kind:'purchase'})),...d.extensions.filter(x=>x.status==='pending').map(x=>({...x,kind:'extension'}))].filter(x=>system(me())||x.lab_id===me().lab_id));
}
function requestTitle(x,kind){if(kind==='booking')return `${iname(x.instrument_id)} · ${range(x)}${x.booking_method?' · '+methodLabel(x.booking_method):''}`;if(kind==='purchase')return `${d.probes.find(p=>p.id===x.probe_id)?.serial||x.probe_id} · ${money(x.price)}`;return `${bookingReviewLabel(d,x.booking_id,fmt,t)} · ${t('延長至','Extend to')} ${fmt(x.end)}`;}
function requestTable(items,kind){return items.length?`<section class="panel table-scroll"><table class="table"><thead><tr><th>${t('申請者','Applicant')}</th><th>${t('內容','Request')}</th><th>${t('狀態','Status')}</th><th>${t('處理說明','Review')}</th></tr></thead><tbody>${items.map(x=>`<tr><td>${esc(username(x.user_id))}</td><td>${esc(requestTitle(x,kind))}</td><td>${badge(x.status)}</td><td>${esc(x.reason||(x.approved_by?username(x.approved_by):'—'))}</td></tr>`).join('')}</tbody></table></section>`:empty();}
function approvalsViewBase(){const requests=pendingRequests();return head(t('申請審核','Approvals'),t('僅列出可由你處理的申請。','Only requests assigned to you are shown.'))+(requests.length?`<div class="approval-grid">${requests.map(x=>{const role=x.kind==='extension'?rulesFor(d,d.users.find(u=>u.id===x.user_id),resourceId(x)).extension_role:'lab_manager',allowed=system(me())||role!=='system_admin';return panel(esc(requestTitle(x,x.kind)),`<p>${esc(username(x.user_id))} · ${esc(labname(x.lab_id))}</p>${x.purpose?`<p class="wrap">${esc(x.purpose)}</p>`:''}<p class="note">${t('核准權限','Approval authority')}: ${x.kind==='booking'?t('可審核此預約','Eligible to review'):label(role)}</p><div class="card-actions">${button(t('核准','Approve'),`approve-${x.kind}`,x.id,'',allowed?'':'disabled')}${button(t('不核准','Decline'),`reject-${x.kind}`,x.id,'danger',allowed?'':'disabled')}</div>`,t({booking:'儀器預約',purchase:'耗材購買',extension:'延長預約'}[x.kind],{booking:'Booking',purchase:'Consumable purchase',extension:'Extension'}[x.kind]));}).join('')}</div>`:pendingCount()?'':panel(t('已處理完畢','All caught up'),empty(t('目前沒有待審申請。','There are no pending requests.'))));}
function approvalsView(){return approvalsViewBase()+(management()?wf.attendancePanel():'');}
function certLabel(level){return ({none:t('未認證','Not certified'),assisted:t('代工','Assisted only'),basic:t('一般','Standard'),advanced:t('進階','Advanced')})[level]||'—';}
function methodLabel(method){return method==='assisted'?t('代工預約','Assisted booking'):method==='self'?t('自行操作','Self-operated'):'—';}
function qualificationBanner(){const level=qualification(d,me().id,state.instrument);return `<div class="qualification-banner ${level==='none'?'uncertified':''}"><div>${badge(level,certLabel(level))}<span>${level==='none'?t('尚未取得此儀器資格，請聯絡直屬實驗室管理者。','You are not certified for this instrument. Contact your lab manager.'):level==='assisted'?t('僅可預約代工服務','Assisted service bookings only'):level==='basic'?t('自行操作 · 一般開放時段','Self-operated · standard hours'):t('自行操作 · 可依規則使用進階時段','Self-operated · advanced hours as permitted')}</span></div>${management()?button(t('管理認證','Manage certification'),'member-certifications',me().id):''}</div>`;}
function certificationCell(u,i,scoped){
 const displayName=user=>scoped?user.name:username(user.id);
 const c=certificationFor(d,u.id,i.id),key=JSON.stringify([u.id,i.id]),draft=state.certDraft.get(key);
 const value=draft?.level||c?.level||'none',editable=scoped?me().id!==u.id:manages(me(),u);
 const mayGrant=editable&&(scoped||system(me()));
 const checked=operatorLevel(value)&&(draft?.can_operate??operatorAuthorized(c));
 const labelText=t('代工操作員','Assisted-service operator');
 return `<td><select data-cert-user="${esc(u.id)}" data-cert-instrument="${esc(i.id)}" aria-label="${esc(displayName(u)+' · '+i.name)}" class="cert-select ${value} ${draft?'changed':''}" ${editable?'':'disabled'}>${options(certificationLevels.map(v=>[v,certLabel(v)]),value)}</select>
 <label class="check-row"><input type="checkbox" data-cert-operator="${esc(u.id)}" data-cert-instrument="${esc(i.id)}" aria-label="${esc(displayName(u)+' · '+i.name+' · '+labelText)}" ${checked?'checked':''} ${mayGrant&&operatorLevel(value)?'':'disabled'}>${labelText}</label>
 <small title="${esc(c?username(c.certified_by)+' · '+fmt(c.certified_at):'')}">${c?t('更新','Updated')+' '+fmt(c.certified_at):t('尚無認證紀錄','No certification record')}</small>${scoped&&editable&&c?`<small>${esc(c.valid_until||t('未設定期限','No expiry'))}</small>`+button(t('設定／續證','Set / renew'),'plan-validity',c.id):''}</td>`;
}
function certificationAuditLabel(cert){
 const level=certLabel(cert?.level||'none');
 return operatorAuthorized(cert)?level+t('、可代工',' + operator'):level;
}
function certificationsView(){
 const scoped=me().role==='instrument_manager';
 const instruments=scoped?d.instruments.filter(i=>me().managed_instrument_ids?.includes(i.id)):d.instruments;
 const members=scoped?d.certification_members||[]:d.users;
 const displayName=u=>scoped?u.name:username(u.id);
 return head(t('儀器認證','Instrument certification'),scoped?t('只顯示負責的儀器，自己的認證由其他管理者設定。','Only assigned instruments are shown. Another administrator manages your own certification.'):system(me())?t('逐人設定各儀器資格','Set each member’s instrument qualification'):t('僅可設定直屬一般成員','Manage your lab’s members'))+`<div class="cert-legend"><span><b>${certLabel('none')}</b> ${t('不可預約','No booking')}</span><span><b>${certLabel('assisted')}</b> ${t('僅代工','Assisted only')}</span><span><b>${certLabel('basic')}</b> ${t('一般時段自操','Standard-hours self-use')}</span><span><b>${certLabel('advanced')}</b> ${t('含規則允許的進階時段','Includes permitted advanced hours')}</span><span><b>${t('代工操作員','Operator')}</b> ${t('一般或進階成員可另行授權，不影響預約順位。','Authorize a basic or advanced member separately. Booking priority stays the same.')}</span></div><div class="cert-toolbar"><div class="toolbar-group"><input id="cert-search" type="search" aria-label="${t('搜尋成員','Search members')}" placeholder="${scoped?t('搜尋姓名','Search name'):t('搜尋姓名或信箱','Search name or email')}" value="${esc(state.certSearch)}">${scoped||system(me())?`<select id="cert-lab" aria-label="${t('篩選實驗室','Filter lab')}">${options([['',t('所有實驗室','All labs')],...d.labs.map(l=>[l.id,labname(l.id)])],state.certLab)}</select>`:''}</div><div class="toolbar-group"><span id="cert-change-count" role="status"></span>${button(t('捨棄變更','Discard'),'discard-certifications','','secondary small','id="discard-certifications"')}${button(t('儲存認證','Save certification'),'save-certifications','','','id="save-certifications"')}</div></div><section class="panel table-scroll cert-table"><table class="table"><thead><tr><th>${t('成員 / 單位','Member / lab')}</th>${instruments.map(i=>`<th>${esc(i.name)}${i.status!=='available'?`<small>${label(i.status)}</small>`:''}</th>`).join('')}</tr></thead><tbody>${members.map(u=>`<tr data-cert-member="${esc(u.id)}"><th scope="row"><strong>${esc(displayName(u))}</strong><small>${esc(labname(u.lab_id))}${scoped?'':' · '+label(u.role)}</small>${!active(u)?badge('disabled',label(u.status)):''}</th>${instruments.map(i=>certificationCell(u,i,scoped)).join('')}</tr>`).join('')}</tbody></table><div id="cert-empty" class="empty-state" hidden>${t('找不到符合的成員','No matching members')}</div></section>`;}
function bindCertifications(){
 if(!$('#cert-search'))return;
 const filter=()=>{let count=0;document.querySelectorAll('[data-cert-member]').forEach(row=>{const u=(d.certification_members||d.users).find(u=>u.id===row.dataset.certMember);row.hidden=!!(state.certLab&&u.lab_id!==state.certLab)||!((u.name+' '+(u.email||'')+' '+username(u.id)).toLowerCase().includes(state.certSearch.toLowerCase()));if(!row.hidden)count++;});$('#cert-empty').hidden=!!count;};
 $('#cert-search').oninput=e=>{state.certSearch=e.target.value;filter();};if($('#cert-lab'))$('#cert-lab').onchange=e=>{state.certLab=e.target.value;filter();};
 document.querySelectorAll('[data-cert-user]').forEach(select=>{
  const user_id=select.dataset.certUser,instrument_id=select.dataset.certInstrument;
  const c=certificationFor(d,user_id,instrument_id),key=JSON.stringify([user_id,instrument_id]);
  const operator=select.closest('td').querySelector('[data-cert-operator]');
  const mayGrant=!select.disabled&&(system(me())||me().role==='instrument_manager');
  const change=()=>{
   const level=select.value,allowed=operatorLevel(level);
   if(!allowed)operator.checked=false;
   else if(operator.disabled)operator.checked=operatorAuthorized(c);
   operator.disabled=!mayGrant||!allowed;
   if(level===(c?.level||'none')&&(!mayGrant||operator.checked===operatorAuthorized(c)))state.certDraft.delete(key);
   else state.certDraft.set(key,{user_id,instrument_id,level,...(mayGrant?{can_operate:operator.checked}:{}),
    revision:state.certDraft.get(key)?.revision??c?.revision??0,expected_unit_revision:d.users.find(u=>u.id===user_id)?.unit_revision??0});
   select.className='cert-select '+level+(state.certDraft.has(key)?' changed':'');
   updateCertificationCount();
  };
  select.onchange=change;
  operator.onchange=change;
 });filter();updateCertificationCount();
}
function updateCertificationCount(){const count=state.certDraft.size;$('#cert-change-count').textContent=count?t(count+' 項未儲存',count+' unsaved changes'):t('已儲存','Saved');$('#save-certifications').disabled=!count;$('#discard-certifications').disabled=!count;}

function analyticsView(){return analysisView(state.analyticsResult,state.analysis,{t,instruments:d.instruments,labs:d.labs,admin:system(me()),labName:labname,loading:state.analyticsLoading,error:state.analyticsError});}
async function loadAnalytics(){
 if(!management())return;
 const seq=++state.analyticsSequence;state.analysis.today=dateKey();if(!system(me()))state.analysis.lab=me().lab_id;
 state.analyticsLoading=true;state.analyticsError='';render();
 try{const {from,to,instrument,lab}=state.analysis;const result=await api.request('analytics?'+new URLSearchParams({from,to,instrument,lab}));if(seq===state.analyticsSequence)state.analyticsResult=result;}
 catch(e){if(seq===state.analyticsSequence)state.analyticsError=err(e);}
 finally{if(seq===state.analyticsSequence){state.analyticsLoading=false;if(d&&['analytics','pricing'].includes(state.page))render();}}
}
function bindAnalytics(){
 if(!$('#analytics-period'))return;
 const filters=state.analysis;
 $('#analytics-period').onchange=e=>{filters.period=e.target.value;if(filters.period!=='custom'){filters.to=dateKey();filters.from=plusDays(filters.to,1-Number(filters.period));loadAnalytics();}};
 for(const key of ['from','to','instrument','lab']){const el=$('#analytics-'+key);if(el)el.onchange=()=>{filters[key]=el.value;if(['from','to'].includes(key))filters.period='custom';loadAnalytics();};}
 if($('#analytics-group'))$('#analytics-group').onchange=e=>{filters.group=e.target.value;render();};
 document.querySelectorAll('[data-analysis-tab]').forEach(el=>el.onclick=()=>{filters.tab=el.dataset.analysisTab;render();});
}

function usersView(){return accounts.requests()+directory.view();}
function settingsViewBase(){const r=rulesFor(d,me()),g=d.rules.global;return head(t('預約規則','Booking rules'),system(me())?t('設定全系統使用時段與審核權限。','Set system-wide access hours and approval authority.'):t('設定本實驗室規則；主系統限制仍優先適用。','Set lab rules. System-wide restrictions still take precedence.'))+`<div class="settings-grid">${panel(t('目前生效規則','Effective rules'),`<div class="rule-values"><div>${t('一般開放時段','Standard hours')}<b>${r.start_hour}:00–${r.end_hour}:00</b></div><div>${t('單次預約上限','Session limit')}<b>${r.max_hours} ${t('小時','hours')}</b></div><div>${t('週末','Weekends')}<b>${label(r.weekend)}</b></div><div>${t('一般時段以外','After hours')}<b>${label(r.evening)}</b></div><div>${t('延長批准權限','Extension approver')}<b>${label(r.extension_role)}</b></div><div>${t('每小時費率','Hourly rate')}<b>${money(g.hourly_rate)}</b></div></div>${button(t('修改規則','Edit rules'),'rules','','')}`,t('時段依各儀器認證；一般使用者的預約仍須送審。','Hours follow instrument certification; members still need approval.'))}${panel(t('Google 日曆','Google Calendar'),`<p>${d.calendarMode==='google'?t('已啟用後臺同步。','Server synchronization is enabled.'):t('尚未連線','Not connected')}</p><p class="note">${t('未核准申請不建立事件。取消或延長會更新同一筆事件；同步失敗保留紀錄並重試。','Pending requests create no events. Cancellations and extensions update the same event. Failed syncs are retained and retried.')}</p>${system(me())&&d.calendar_jobs.length?`<div class="history-list">${d.calendar_jobs.map(j=>`<div class="history-row">${esc(j.booking_id.slice(0,8))} · ${j.operation==='delete'?t('刪除','Delete'):t('建立 / 更新','Create / update')} ${badge(j.status,calendarLabel(j.status))} ${j.status==='failed'?button(t('重試','Retry'),'retry',j.id):''}</div>`).join('')}</div>`:''}`)}</div>`;}
function settingsView(){
 const timing=d.instruments.filter(i=>!usesPreferences(i)).map(i=>{
  const policy=openingPolicy(i);
  const summary=i.sunday_opening===null?t('目前不限週次','No weekly restriction'):
   `<div class="rule-values">${policy.stages.map(({day,time},index)=>`<div><span>${stageName(index+1)} · ${stageAudience(index+1)}</span><b>${openingDayName(day)} ${esc(time)}</b></div>`).join('')}</div>
   <p class="note">${openingInterval()}</p>`;
  return panel(esc(i.name)+t(' 預約開放時間',' booking window'),summary,
   '',system(me())?button(t('設定分級開放','Edit stages'),'afm-opening',i.id):'');
 }).join('');
 return settingsViewBase()+timing+wf.notifications();
}
function table(headers,rows){return rows.length?`<section class="panel table-scroll"><table class="table"><thead><tr>${headers.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></section>`:empty();}
function recordsView(){
 const scope=x=>management()||x.user_id===me().id||x.operator_id===me().id,tabs=[['bookings',t('預約與出勤','Bookings & attendance')],['probes',t('耗材使用','Consumable usage')],['requests',t('購買與延長','Purchases & extensions')],['audit',t('操作紀錄','Activity log')]];let content='';
 if(state.tab==='bookings')content=table([t('使用者 / 時段','Member / session'),t('狀態 / 日曆','Status / calendar'),t('實際簽到','Actual check-in'),t('實際簽退','Actual check-out'),t('紀錄 / 負責人','Notes / responsible manager')],d.bookings.filter(b=>!b.private&&scope(b)).map(b=>`<tr><td>${esc(username(b.user_id))}<small>${esc(b.instrument_name||iname(b.instrument_id))} · ${range(b)}</small>${b.booking_method?`<small>${methodLabel(b.booking_method)} · ${certLabel(b.qualification_at_booking)}</small>`:''}</td><td>${badge(b.status)}<small>${calendarLabel(b.calendar_status||'awaiting_approval')}</small></td><td>${fmt(b.checked_in_at)}</td><td>${fmt(b.checked_out_at)}</td><td class="wrap">${esc(optionName(b.instrument_status))} · ${esc(optionName(b.usage_mode))}<small>${esc(b.notes||b.reason||'')}</small><small>${esc(b.responsible_id?username(b.responsible_id):'—')}</small>${(b.user_id===me().id||b.operator_id===me().id)&&['booked','checked_in','completed','no_show','released'].includes(b.status)&&Date.now()>+new Date(b.start)?wf.attendanceButtons(b):''}</td></tr>`));
 if(state.tab==='probes')content=table([t('耗材','Probe'),t('拿取人 / 登記者','Holder / operator'),t('領用 / 歸還','Taken / returned'),t('領用費用','Issue fee'),t('狀況 / 備註','Condition / notes')],d.usages.filter(scope).map(x=>`<tr><td>${esc(d.probes.find(p=>p.id===x.probe_id)?.serial||x.probe_id)}</td><td>${esc(username(x.user_id))}<small>${esc(username(x.actor_id))}</small></td><td>${fmt(x.taken_at)}<small>${fmt(x.returned_at)}</small></td><td>${x.correction_reason?'—':x.probe_charge?.amount==null?t('待核對','Review needed'):money(x.probe_charge.amount)}</td><td>${x.condition?label(x.condition):'—'}<small class="wrap">${esc(x.notes)}</small></td></tr>`));
 if(state.tab==='requests')content=`<h2 class="section-title">${t('耗材購買','Purchases')}</h2>${requestTable(d.purchases.filter(scope),'purchase')}<h2 class="section-title">${t('延長預約','Extensions')}</h2>${requestTable(d.extensions.filter(scope),'extension')}`;
 if(state.tab==='audit')content=table([t('時間','Time'),t('操作者','Actor'),t('動作','Action'),t('對象','Subject'),t('紀錄編號','Record ID')],d.audit.filter(x=>management()||x.user_id===me().id||x.actor_id===me().id).map(x=>`<tr><td>${fmt(x.created_at)}</td><td>${esc(username(x.actor_id))}</td><td>${label(x.action)}${x.action==='set_certifications'?`<small>${esc(iname(x.instrument_id))} · ${certificationAuditLabel(x.detail?.before)} → ${certificationAuditLabel(x.detail?.after)}</small>`:''}</td><td>${esc(username(x.user_id))}</td><td class="mono">${esc(x.entity_id?.slice(0,8))}</td></tr>`));
 return head(management()?t('管理紀錄','Management records'):t('個人紀錄','My records'),management()?(system(me())?t('全系統預約、出勤、耗材與操作歷程。','System-wide reservations, attendance, probes and activity.'):t('直屬實驗室的使用歷程與核准責任。','Your lab’s usage history and approval responsibility.')):t('僅顯示與你相關的使用與操作紀錄。','Only your usage and related actions are shown.'))+`<div class="toolbar"><div class="tabs">${tabs.map(([k,v])=>`<button data-tab="${k}" class="${state.tab===k?'active':''}">${v}</button>`).join('')}</div></div>${content}`;
}
function conditionDialog(id,returning=false){modal(returning?t('歸還耗材','Return item'):t('更新耗材狀況','Update item condition'),`${field(t('狀況','Condition'),`<select name="condition">${options(['good','worn','contaminated','damaged'].map(x=>[x,label(x)]),d.probes.find(p=>p.id===id).condition)}</select>`)}${field(t('使用與檢查備註','Usage and inspection notes'),'<textarea name="notes" maxlength="2000"></textarea>')}<p class="note">${t('回報已損壞時，會結束領用並轉入待檢查，保留歷史紀錄。','Reporting damage ends the sign-out and moves the item to inspection. Its history is retained.')}</p>`,f=>run(returning?'return_probe':'probe_condition',{id,condition:f.get('condition'),notes:f.get('notes')}));}
function userDialog(id){const u=d.users.find(x=>x.id===id);if(u.blacklisted_at){modal(t('帳號列入黑名單','Account blacklisted'),`<p>${t('需先由主系統管理者解除黑名單，之後才能另行恢復帳號。','A system administrator must remove the blacklist before account access can be restored.')}</p>`);return;}modal(t('帳號與權限','Account access'),`<p>${esc(username(id))} · ${esc(u.requested_lab_name||labname(u.lab_id))}</p>${system(me())?`<div class="form-grid">${field(t('角色','Role'),`<select name="role">${options(['user','lab_manager','instrument_manager','system_admin'].map(x=>[x,label(x)]),u.role)}</select>`)}${unitPicker(d.labs,u.requested_lab_name?'+new':u.lab_id,t,esc,options,field,u.requested_lab_name)}</div>${u.requested_lab_name?`<p class="note">${t('核准時可建立申請的實驗室，或選擇既有實驗室。','Approve the new lab or select an existing one.')}</p>`:''}`:''}<div class="form-grid">${field(t('帳號狀態','Account status'),`<select name="status">${options(['approved','disabled','pending'].map(x=>[x,label(x)]),u.requested_lab_name&&u.status==='pending'?'approved':u.status)}</select>`)}${system(me())?`<fieldset hidden disabled class="instrument-assignments"><legend>${t('負責儀器（可複選）','Assigned instruments (select one or more)')}</legend>${d.instruments.map(i=>`<label class="check-row"><input type="checkbox" name="managed_instrument_ids" value="${esc(i.id)}" ${u.managed_instrument_ids?.includes(i.id)?'checked':''}>${esc(i.name)}</label>`).join('')}</fieldset>`:''}</div><label class="check-row"><input type="checkbox" name="book" ${u.can_book?'checked':''}>${t('可申請預約','May request bookings')}</label><label class="check-row"><input type="checkbox" name="take" ${u.can_take?'checked':''}>${t('可簽署已個別授權的耗材','May sign out individually authorized probes')}</label>`,f=>run('update_user',{id,requested_lab_name:u.requested_lab_name,expected_lab_id:u.lab_id,expected_unit_revision:u.unit_revision??0,expected_managed_instrument_ids:system(me())?(u.managed_instrument_ids||[]):undefined,managed_instrument_ids:f.get('role')==='instrument_manager'?f.getAll('managed_instrument_ids'):undefined,role:f.get('role')||u.role,lab_id:f.get('lab')||u.lab_id,status:f.get('status'),level:u.level,can_book:f.has('book'),can_take:f.has('take')}));
 if(system(me())){
  const form=$('#dialog form'),role=form.querySelector('[name=role]'),box=form.querySelector('.instrument-assignments'),submit=form.querySelector('[type=submit]');
  const update=()=>{
   const scoped=role.value==='instrument_manager';
   box.hidden=box.disabled=!scoped;
   submit.disabled=scoped&&!box.querySelector('input:checked');
  };
  role.addEventListener('change',update);box.addEventListener('change',update);update();
 }
}
function offboardDialog(id){const u=d.users.find(x=>x.id===id),successors=d.users.filter(x=>x.id!==id&&active(x)&&x.role===u.role&&(u.role==='system_admin'||x.lab_id===u.lab_id));const title=t('管理者退場','Offboard manager');const intro=`<p>${esc(username(id))} · ${esc(labname(u.lab_id))}</p><p class="note">${t('先完成本人預約、持有耗材、實驗室帳戶與未結交接。進行退場後，未結的管理責任交給接任者，歷史核准者仍保留原姓名。','Complete personal bookings, held items, lab accounts and pending handovers first. Open management responsibility moves to the successor; historical approver names remain.')}</p>`;if(!successors.length){modal(title,intro+`<p>${t('請先認證另一位同層級管理者作為接任者。','Certify another manager of the same role first.')}</p>`);return;}modal(title,intro+field(t('接任管理者','Successor'),`<select name="successor" required>${options(successors.map(x=>[x.id,username(x.id)]))}</select>`)+field(t('退場原因','Reason'),'<textarea name="reason" required maxlength="500"></textarea>'),f=>run('offboard_manager',{id,successor_id:f.get('successor'),reason:f.get('reason')}));}
function blacklistDialog(id){const u=d.users.find(x=>x.id===id),enabled=!u.blacklisted_at;modal(enabled?t('列入黑名單','Blacklist account'):t('解除黑名單','Remove blacklist'),`<p>${esc(username(id))}</p><p class="note">${enabled?t('立即禁止登入及所有操作，撤銷待用的密碼重設連結；原有預約與紀錄保留。','Immediately blocks sign-in and all actions and revokes pending reset links. Existing reservations and records remain.'):t('解除後仍維持停用，須另行檢查並恢復帳號。','The account stays disabled afterward. Review it before restoring access.')}</p>`+field(t('處理原因','Reason'),'<textarea name="reason" required maxlength="500"></textarea>'),f=>run('set_blacklist',{id,enabled,reason:f.get('reason')}));}
function rulesDialog(){const r=system(me())?d.rules.global:(d.rules.labs[me().lab_id]||d.rules.global);modal(t('修改預約規則','Edit booking rules'),`<div class="form-grid">${field(t('一般時段開始（時）','Standard start (hour)'),`<input name="start" type="number" min="0" max="23" value="${r.start_hour}" required>`)}${field(t('一般時段結束（時）','Standard end (hour)'),`<input name="end" type="number" min="1" max="24" value="${r.end_hour}" required>`)}</div>${field(t('單次上限（小時）','Maximum session (hours)'),`<input name="max" type="number" min="1" max="24" value="${r.max_hours}" required>`)}<div class="form-grid">${field(t('週末開放對象','Weekend eligibility'),`<select name="weekend">${options(['all','advanced','closed'].map(x=>[x,label(x)]),r.weekend)}</select>`)}${field(t('一般時段以外開放對象','After-hours eligibility'),`<select name="evening">${options(['all','advanced','closed'].map(x=>[x,label(x)]),r.evening)}</select>`)}</div>${field(t('延長批准權限','Extension approver'),`<select name="extension">${options(['lab_manager','system_admin'].map(x=>[x,label(x)]),r.extension_role)}</select>`)}${system(me())?field(t('每小時費率（NT$，可留空）','Hourly rate (NT$, optional)'),`<input name="rate" type="number" min="0" step="0.01" value="${r.hourly_rate??''}">`):`<p class="note">${t('本實驗室規則只能在主系統允許範圍內生效。','Lab rules apply only within system-wide limits.')}</p>`}`,f=>run('update_rules',{rules:{start_hour:Number(f.get('start')),end_hour:Number(f.get('end')),max_hours:Number(f.get('max')),weekend:f.get('weekend'),evening:f.get('evening'),extension_role:f.get('extension'),hourly_rate:f.get('rate')?Number(f.get('rate')):null}}));}
function languageControls(){return `<div class="language"><button data-lang="zh" class="${state.lang==='zh'?'active':''}">中文</button><button data-lang="en" class="${state.lang==='en'?'active':''}">EN</button></div>`;}
function renderAuth(){document.title=t('儀器預約平台','Instrument Booking Platform');
 if(state.auth==='change-password'){security.forced();return;}
 if(location.hash.startsWith('#reset=')){const token=location.hash.slice(7);history.replaceState(null,'',location.pathname);modal(t('設定新密碼','Set new password'),field(t('新密碼（至少 12 字元）','New password (at least 12 characters)'),'<input name="password" type="password" minlength="12" maxlength="128" required>'),async f=>{await api.request('reset-password',{token,password:f.get('password')});toast(t('密碼已更新，請重新登入。','Password updated. Please sign in.'));});}

 const setup=state.auth==='setup'&&api.info.setupRequired,register=state.auth==='register'&&!api.info.setupRequired,title=setup?t('建立管理者','Create administrator'):register?t('申請帳號','Create an account'):t('登入','Sign in');
 document.documentElement.lang=state.lang==='en'?'en':'zh-Hant';
 $('#app').innerHTML=`<main class="auth-shell"><header class="auth-top"><strong>${t('國立清華大學','National Tsing Hua University')}</strong>${languageControls()}</header><div class="auth-layout"><section class="auth-intro"><h1 class="platform-title">${t('儀器預約平台','Instrument Booking Platform')}</h1><div class="afm-lines" aria-hidden="true"><span></span><span></span><span></span></div></section><section class="auth-card"><h2>${title}</h2><form id="auth-form">${setup||register?field(t('姓名','Full name'),'<input name="name" autocomplete="name" maxlength="100" required>'):''}${field(t('電子郵件','Email'),'<input name="email" type="email" autocomplete="username" maxlength="254" required>')}${field(t('密碼','Password'),`<input name="password" type="password" autocomplete="${setup||register?'new-password':'current-password'}" ${setup||register?'minlength="12"':''} maxlength="128" required>`)}${setup||register?field(t('確認密碼（至少 12 字元）','Confirm password (at least 12 characters)'),'<input name="confirm" type="password" autocomplete="new-password" minlength="12" maxlength="128" required>'):''}${register?field(t('所屬實驗室','Lab'),`<select name="lab_id" required>${options([['',t('請選擇實驗室','Select a lab')],...api.info.labs.map(l=>[l.id,l.name]),['+new',t('＋ 新增實驗室','＋ Request a new lab')]],'')}</select>`)+`<div id="lab-proposal" hidden>${field(t('新實驗室名稱','Proposed lab name'),'<input name="new_lab_name" maxlength="100" disabled>')}<small>${t('隨帳號一併送審，核准後才會加入清單。','The lab will be listed after approval.')}</small></div>`:''}${register?`<details class="admin-invite-field"><summary>${t('我有管理者邀請碼','I have an administrator invitation')}</summary>${field(t('管理者邀請碼','Administrator invitation code'),'<input name="admin_invite" type="password" autocomplete="off" maxlength="128">')}<p>${t('限受邀信箱使用；建立後須更換初始密碼。','For the invited email only. Replace the initial password after registration.')}</p></details>`:''}${setup?`<p class="note">${t('建立第一位主系統管理者後，此入口即關閉。下一步需更換初始密碼。','This entry closes after the first system administrator is created. Next, replace the initial password.')}</p>`:''}${setup&&api.info.setupKeyRequired?field(t('啟用金鑰','Setup key'),'<input name="setup_key" type="password" required>'):''}<div class="form-error" role="alert"></div><button class="btn auth-submit" type="submit">${title} →</button></form><div class="auth-links">${button(t('忘記密碼','Forgot password'),'forgot-password','','link-btn')}${api.info.setupRequired?button(setup?t('返回登入','Back to sign in'):t('首次啟用：建立管理者','First-time setup'),'auth',setup?'login':'setup','link-btn'):button(register?t('已有帳號？登入','Already registered? Sign in'):t('申請新帳號','Create an account'),'auth',register?'login':'register','link-btn')}</div></section></div><footer class="auth-footer"><a href="https://cnmm.site.nthu.edu.tw/p/406-1188-241920,r104.php?Lang=zh-tw" target="_blank" rel="noopener noreferrer">${t('國立清華大學 奈微與材料科技中心','National Tsing Hua University · Center website')} ↗</a> · <a href="/guide/" target="_blank" rel="noopener">${t('操作指南','User guide')}</a> · <a href="/about.html" target="_blank" rel="noopener">${t('關於本站','About this service')}</a> · <a href="/privacy.html" target="_blank" rel="noopener">${t('隱私權與 Google 資料使用','Privacy & Google data use')}</a></footer></main>`;
 if(register){
  const form=$('#auth-form'),select=form.elements.lab_id,input=form.elements.new_lab_name;
  const update=()=>{
   const invited=!!form.elements.admin_invite.value;
   const proposing=!invited&&select.value==='+new';
   select.disabled=invited;select.required=!invited;
   $('#lab-proposal').hidden=!proposing;input.disabled=!proposing;input.required=proposing;
  };
  select.onchange=update;form.elements.admin_invite.oninput=update;update();
 }
 bindLanguage();$('#auth-form').onsubmit=async e=>{e.preventDefault();if(busy)return;busy=true;const f=new FormData(e.currentTarget),btn=e.currentTarget.querySelector('[type=submit]');btn.disabled=true;try{if((setup||register)&&f.get('password')!==f.get('confirm'))throw Error('password_mismatch');const values=Object.fromEntries(f);if(setup)await api.setup(values);else if(register)await api.register(values);else await api.login(values.email,values.password);state.page='home';state.manage=false;state.calendarReady=false;state.selected.clear();state.anchor=null;await refresh();}catch(error){const box=$('#auth-form .form-error');if(box&&error.message!=='session_changed')box.textContent=err(error);}finally{busy=false;btn.disabled=false;}};
}
function bindLanguage(){document.querySelectorAll('[data-lang]').forEach(b=>b.onclick=()=>{state.lang=b.dataset.lang;localStorage.setItem('vero-language',state.lang);d?render():renderAuth();});}
function bind(){
 myCalendar.bind();bindLanguage();document.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>{if(['analytics','pricing'].includes(b.dataset.page)){state.page=b.dataset.page;if(state.page==='pricing'&&!state.analysis.instrument)state.analysis.instrument=state.instrument||'';loadAnalytics();return;}if(b.dataset.page==='calendar'){openCalendar();return;}state.page=b.dataset.page;render();});document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{state.tab=b.dataset.tab;render();});
 if($('#test-user'))$('#test-user').onchange=async e=>{try{await changeTest(e.target.value);}catch(e){toast(err(e));}};
 if($('#calendar-hours'))$('#calendar-hours').onchange=e=>{state.calendarHours=e.target.value;render();};
 if($('#calendar-date'))$('#calendar-date').onchange=e=>{if(e.target.value){state.week=e.target.value;render();}};
 const boxPicker=$('#probe-table');
 if(boxPicker){const choose=()=>{if(state.probeTable!==boxPicker.value){state.probeTable=boxPicker.value;render();}};boxPicker.oninput=choose;boxPicker.onchange=choose;}
 if($('#instrument-select'))$('#instrument-select').onchange=e=>{state.instrument=e.target.value;state.pldWeek=null;state.selected.clear();state.anchor=null;state.probeTable=null;state.stockCategory=null;state.calendarReady=state.page==='calendar';if(state.page==='instrument-settings'&&!instrumentAdmin(me(),instrument()))state.page='calendar';if(state.page==='calendar')openCalendar();else render();};
 document.querySelectorAll('[data-resource-page]').forEach(el=>el.onclick=()=>{state.page=el.dataset.resourcePage;if(state.page==='calendar')openCalendar();else render();});
 bindAnalytics();if(state.page==='pricing')settlement.bind();bindCertifications();bindSelection();directory.bind();historyUI.bind();
}
async function changeTest(id){historyUI.reset();state.analyticsResult=null;state.analyticsSequence++;state.analysis.lab='';state.certDraft.clear();resetDirectory();await api.switchUser(id);d=null;state.manage=false;state.page='home';state.selected.clear();state.anchor=null;state.probeTable=null;state.stockCategory=null;state.calendarReady=false;await refresh();}
async function releaseAction(action,id,el,event){
 if(await settlement.action(action,id))return true;
 if(action==='instrument-pricing'||action==='analysis-pricing'){
  if(!management())return true;
  if(action==='instrument-pricing'){
   if(!system(me())||!d.instruments.some(i=>i.id===id))throw Error('forbidden');
   if($('#dialog').open){if($('#dialog [data-fees]')?.dataset.edited&&!confirm(t('尚未儲存費率。放棄本次編輯並前往收費與結算？','Discard unsaved edits and open rates?')))return true;$('#dialog').close();}
   state.analysis.instrument=id;
  }
  state.page='pricing';await loadAnalytics();return true;
 }
 if(await pricingUI.action(action,id))return true;
 if(await historyUI.action(action,id))return true;
 if(action==='export-status-csv'){
  if(!management()||state.page!=='analytics'||state.analyticsLoading||state.analyticsError)return true;
  const {from,to,instrument,lab}=state.analysis,seq=state.analyticsSequence,owner=me().id;
  const result=await api.request('analytics?'+new URLSearchParams({from,to,instrument,lab}));
  if(!d||me().id!==owner||seq!==state.analyticsSequence||state.page!=='analytics'||!management()||result.scope?.lab!==(lab||null))throw Error('stale_request');
  downloadBlob(new Blob([analyticsCsv(result.details)],{type:'text/csv;charset=utf-8'}),'booking-status_'+from+'_'+to+'.csv');return true;
 }
 if(['export-payables','export-analytics','settle-details'].includes(action)){
  if(!management()||state.analyticsLoading||!state.analyticsResult||state.analyticsError)return true;
  const {from,to,instrument,lab}=state.analysis;
  const seq=state.analyticsSequence,owner=me().id;

  const {usageWorkbook}=await import('./usage-workbook.js');
  const result=await api.request('analytics?'+new URLSearchParams({from,to,instrument,lab,payable:'1'}));
  if(!d||me().id!==owner||!management()||!['analytics','pricing'].includes(state.page)||seq!==state.analyticsSequence||!result.statement?.rows)throw Error('stale_request');
  const permitted=result.scope;
  if(!permitted||permitted.lab!==(lab||null)||permitted.instrument!==(instrument||null)||permitted.admin!==system(me())||(!permitted.admin&&permitted.lab!==me().lab_id))throw Error('stale_request');
  const scope=[permitted.instrument?iname(permitted.instrument):t('所有儀器','All instruments'),permitted.lab?labname(permitted.lab):t('所有實驗室','All labs')].join(' · ');
  const {rows,...summary}=result.statement;
  state.analyticsResult.statement=summary;render();
  if(action==='settle-details'){settlement.details(result.statement);return true;}
  if(action==='export-analytics'){downloadBlob(new Blob([settlementCsv(rows)],{type:'text/csv;charset=utf-8'}),'charges_'+from+'_'+to+'.csv');return true;}
  const workbook=usageWorkbook(result.statement,scope);
  downloadBlob(workbook,'實驗室用量與應付金額_'+from+'_'+to+'.xlsx');return true;
 }
 if(action==='load-analytics'){await loadAnalytics();return true;}
 if(action==='member-certifications'){state.certSearch=d.users.find(u=>u.id===id)?.name||'';state.certLab='';state.page='certifications';render();return true;}
 if(action==='save-certifications'){busy=true;el.disabled=true;try{await run('set_certifications',{changes:[...state.certDraft.values()]});state.certDraft.clear();await refresh();}catch(e){if(['forbidden','inactive','session_changed','instrument_scope_changed','unit_changed'].includes(e.message)){state.certDraft.clear();await refresh();}throw e;}finally{busy=false;if($('#save-certifications'))updateCertificationCount();}return true;}
 if(action==='discard-certifications'){state.certDraft.clear();await refresh();render();return true;}
 if(action==='new-instrument'||action==='edit-instrument'){instrumentDialog(id);return true;}
 if(action==='add-option'){$('#dialog [data-kind="'+id+'"]').insertAdjacentHTML('beforeend',optionRow(id));return true;}
 if(action==='remove-option'){el.closest('.option-row').remove();return true;}
 if(action==='next-available'){state.week=nextAvailableDay(d,me(),state.instrument);render();return true;}
 if(action==='unavailable-slot'){toast(el.dataset.reason);return true;}

 if(action==='auth'){if(id==='register')await api.init();state.auth=id;renderAuth();return true;}
 if(action==='reconnect'){await api.init();await refresh();return true;}
 if(action==='recover-pending'||action==='abandon-pending'){const withdraw=action==='abandon-pending';modal(withdraw?t('撤回未確認操作','Withdraw unconfirmed operation'):t('復原上次操作','Recover earlier operation'),'<p>'+t(withdraw?'尚未完成的操作會被封鎖，遲到的請求也不會執行；已完成的操作會保留，不會取消。':'先查詢後臺結果；若尚未收到，會使用相同操作編號重試。',withdraw?'An unfinished operation will be blocked, including late requests. Completed work is retained.':'Check the saved result first; if not received, retry using the same operation identifier.')+'</p>',async()=>{const result=await(withdraw?api.abandonPending():api.recoverPending());toast(result.status==='completed'?t('上次操作已確認完成。','The earlier operation is confirmed complete.'):t('未完成的操作已撤回。','The unfinished operation has been withdrawn.'));});return true;}
 if(action==='logout'){state.certDraft.clear();resetDirectory();state.analyticsResult=null;state.analyticsSequence++;state.analysis.lab='';await api.logout();d=null;state.selected.clear();state.anchor=null;state.probeTable=null;state.stockCategory=null;await api.init();state.auth='login';renderAuth();return true;}
 if(action==='start-test'){await changeTest('admin');return true;}
 if(action==='end-test'){await api.exitTest();resetDirectory();d=null;state.page='home';state.manage=false;state.calendarReady=false;state.selected.clear();state.anchor=null;await refresh();return true;}
 if(action==='new-booking'){openCalendar();return true;}
 if(action==='select-slot'){if(state.suppressClick){state.suppressClick=false;return true;}selectSlot(Number(el.dataset.ts),event?.shiftKey);return true;}
 if(action==='clear-selection'){state.selected.clear();state.anchor=null;updateSelection();return true;}
 if(action==='book-selection'){const instrument_id=state.instrument,slots=validateSelection(d,me(),[...state.selected],Date.now(),instrument_id);modal(t('新增預約','New booking'),`<p>${esc(instrument().name)} · ${methodLabel(bookingMethod(d,me().id,state.instrument))} · ${certLabel(qualification(d,me().id,state.instrument))}</p>${d.lab_accounts?.some(a=>a.custodian_id===me().id)?field(t('預約歸屬','Book for'),`<select name="lab_account_id">${options([['',t('個人預約','Personal booking')],...d.lab_accounts.filter(a=>a.custodian_id===me().id).map(a=>[a.id,a.name])],'')}</select>`):''}<div class="selection-review">${slots.map(b=>`<p>${esc(range(b))}${attendanceSummary(d,b,instrument(),t)}</p>`).join('')}</div>${field(t('量測內容','Measurement details'),'<textarea name="purpose" maxlength="2000" required></textarea>')}<p class="note">${instrument().review_required?t('送出後由指定人員審核。','Designated review required.'):manager(me())?t('送出後立即預約。','Confirmed on submission.'):t('送出後交由實驗室管理者審核。','Your lab manager will review this request.')}</p>`,async f=>{await run('create_bookings',{instrument_id,booking_method:bookingMethod(d,me().id,instrument_id),slots,lab_account_id:f.get('lab_account_id'),purpose:f.get('purpose')});state.selected.clear();});return true;}
 if(action==='probe-detail'){showProbeDetail(d.probes.find(p=>p.id===id));return true;}
 if(action==='afm-opening'){
  const item=instrumentFor(d,id);if(!item||usesPreferences(item))throw Error('invalid_booking_mode');
  if(!system(me()))throw Error('forbidden');
  modal(esc(item.name)+' · '+t('設定分級開放','Edit stages'),openingFields(item,'opening'),f=>{
   const opening_policy=readOpening(f,'opening');
   if(opening_policy)return run('set_afm_opening',{instrument_id:id,mode_revision:item.mode_revision,opening_policy});
  });
  $('#dialog').classList.add('wide-dialog');
  bindOpeningFields($('#dialog form'),'opening');
  return true;
 }
 if(action==='manage-labs'){
  modal(t('管理實驗室','Manage labs'),d.labs.map(l=>{
   const members=d.users.filter(x=>x.lab_id===l.id),pending=members.filter(x=>x.status==='pending').length;
   return `<article class="lab-row"><strong>${esc(l.name)}</strong><small>${t('成員','Members')} ${members.length-pending} · ${t('待審','Pending')} ${pending}</small><div class="card-actions">${button(t('編輯名稱','Rename'),'rename-lab',l.id,'small')}${l.id!=='center'?button(t('刪除實驗室','Delete lab'),'delete-lab',l.id,'small danger'):''}</div></article>`;
  }).join(''));
  return true;
 }
 if(action==='rename-lab'||action==='delete-lab'){
  const lab=d.labs.find(l=>l.id===id),removing=action==='delete-lab';
  const save=f=>run(removing?'delete_lab':'rename_lab',{id,expected_name:lab.name,...(removing?{confirm:true}:{name:f.get('name')})});
  if(removing){
   const busyLab=d.users.some(u=>u.lab_id===id);
   modal(t('刪除實驗室','Delete lab'),`<p><strong>${esc(lab.name)}</strong></p><p>${busyLab?t('仍有成員或待審帳號，請先轉移成員並處理申請。','Reassign members and resolve pending applications first.'):t('確認從可選清單移除？既有預約與使用紀錄會保留。','Remove this lab from selection lists? Past bookings and usage will be retained.')}</p>`,busyLab?null:async f=>{await save(f);resetDirectory();});
  }else modal(t('編輯名稱','Rename lab'),field(t('實驗室名稱','Lab name'),`<input name="name" maxlength="100" required value="${esc(lab.name)}">`),save);
  return true;
 }
 if(action==='add-lab'){modal(t('新增實驗室','Add lab'),field(t('實驗室名稱','Lab name'),'<input name="name" required maxlength="100">'),f=>run('add_lab',{name:f.get('name')}));return true;}
 if(action==='add-table'){modal(t('建立耗材表','Create consumable sheet'),`${field(t('耗材表名稱','Sheet name'),'<input name="name" required maxlength="100" placeholder="OPUS · 2026-10">')}${field(t('耗材型號','Item model'),`<input name="model" required maxlength="100" value="${state.instrument===DEFAULT_INSTRUMENT?'OPUS Silicon Tip':''}">`)}<div class="form-grid">${field(t('編號前綴','Serial prefix'),'<input name="prefix" required maxlength="30" pattern="[A-Za-z0-9_-]+" placeholder="OPUS">')}${field(t('數量（0–24）','Item count (0–24)'),'<input name="quantity" type="number" min="0" max="24" value="24" required>')}</div>${field(t('單價（NT$）','Unit price (NT$)'),'<input name="price" type="number" min="0" step="0.01" value="1000" required>')}${system(me())?field(t('所屬單位','Owning lab'),`<select name="lab">${options([['',labname(null)],...d.labs.map(l=>[l.id,labname(l.id)])],'')}</select>`):''}`,async f=>{const result=await run('add_probe_table',{instrument_id:state.instrument,name:f.get('name'),model:f.get('model'),prefix:f.get('prefix'),quantity:Number(f.get('quantity')),price:Number(f.get('price')),lab_id:f.get('lab')});state.probeTable=result.id;});return true;}
 if(action==='add-probe'){const sheet=d.probe_tables.find(x=>x.id===state.probeTable),c={d,t,field,options,esc};modal(t('耗材入庫','Add item'),`<p>${esc(sheet.name)} · ${esc(id)}</p>${field(t('永久編號','Permanent serial'),'<input name="serial" required maxlength="80">')}${field(t('價格（NT$）','Price (NT$)'),'<input name="price" type="number" min="0" step="0.01" required>')}`+accessFields(c,null,true),f=>run('add_probe',{table_id:sheet.id,serial:f.get('serial'),slot:id,model:sheet.model,price:Number(f.get('price')),...accessArgs(f)}));bindAccessFields(c);return true;}
 return false;
}

async function handle(action,id,el,event){
 if(await bulletins.action(action,id))return;
 if(await myCalendar.action(action,id))return;
 if(await security.action(action,id))return;
 if(await planner.action(action,id,el))return;
 if(await accounts.action(action,id))return;
 if(await pldAction(pldContext(),action,id))return;
 if(consumables.action(action,id))return;
 if(await wf.action(action,id))return;
 if(await releaseAction(action,id,el,event))return;
 if(action==='mode'){state.manage=!state.manage;state.page=state.manage?'approvals':'home';render();return;}
 if(action==='refresh'){if(['analytics','pricing'].includes(state.page))await loadAnalytics();else await refresh();return;}
 if(['prev-week','next-week','this-week'].includes(action)){state.week=action==='this-week'?dateKey():plusDays(state.week,action==='prev-week'?-7:7);render();return;}
 if(action==='booking'){const b=d.bookings.find(b=>b.id===id);modal(t('預約詳情','Booking details'),bookingCard(b,false,Number(el?.dataset?.ts)));return;}
 if(action==='cancel'){const b=d.bookings.find(b=>b.id===id);modal(t('取消這筆預約？','Cancel this booking?'),`<p>${range(b)}</p><p>${d.calendarMode==='google'?t('取消後會移除 Google 日曆事件。','The Google Calendar event will be removed.'):t('取消後將釋放此時段。','The slot will become available again.')}</p>`,()=>run('cancel_booking',{id}));return;}
 if(action==='checkin'){await run('checkin_booking',{id});$('#dialog').close();await refresh();return;}
 if(action==='checkout'){checkoutDialog(id);return;}
 if(action==='no-show'){modal(t('確認未到場','Confirm no-show'),`<p>${t('記點一次並記錄 40% 費用；超過三次會停權一個月。','Adds one strike and a 40% fee record. More than three strikes suspends access for one month.')}</p>`,()=>run('no_show',{id}));return;}
 if(action==='extend'){const b=d.bookings.find(b=>b.id===id);modal(t('延長預約','Extend booking'),`${field(t('新的結束時間','New end time'),`<input name="end" type="datetime-local" step="3600" value="${new Date(+new Date(b.end)+9*HOUR).toISOString().slice(0,16)}" required>`)}<p class="note">${t('批准權限','Approval authority')}: ${label(rulesFor(d,d.users.find(u=>u.id===b.user_id),resourceId(b)).extension_role)}</p>`,f=>run('request_extension',{id,end:f.get('end')+':00+08:00'}));return;}
 if(action==='condition'||action==='return'){conditionDialog(id,action==='return');return;}
 if(action==='user'){userDialog(id);return;}
 if(action==='offboard-manager'){offboardDialog(id);return;}
 if(action==='blacklist-user'){blacklistDialog(id);return;}
 if(action==='rules'){rulesDialog();return;}
 if(action==='retry'){await run('retry_calendar',{id});await refresh();return;}
 if(action.startsWith('approve-')||action.startsWith('reject-')){const [decision,kind]=action.split('-'),request=reviewRequest(d,id,kind),review=request?`<p>${esc(username(request.user_id))} · ${esc(requestTitle(request,kind))}</p>`:'';modal(decision==='approve'?t('核准申請','Approve request'):t('不核准申請','Decline request'),review+(kind==='booking'&&decision==='approve'?'<p class="note">'+t('預約費率於核准時按預約開始日確認，可能與送審試算不同。','The rate is confirmed on approval using the booking start date and may differ from the original estimate.')+'</p>':'')+(decision==='approve'?`<p>${t('核准者與時間會保存於後臺；預約核准後，由你負責該成員的使用行為。','Your identity and the time are recorded. You are responsible for the member’s approved use.')}</p>`:field(t('原因（必填）','Reason (required)'),'<textarea name="reason" required maxlength="2000"></textarea>')),f=>run(`${decision}_${kind}`,{id,reason:f.get('reason'),...(decision==='approve'&&kind==='purchase'?{expected_price_revision:request.price_revision??0,expected_amount:request.price}:{})}));return;}
 if(action==='purchase'){const p=d.probes.find(p=>p.id===id),quote=priced(d,me(),p.price,'probe');modal(manager(me())?t('購買耗材','Purchase item'):t('申請購買耗材','Request an item purchase'),`<p>${esc(p.serial)} · ${money(quote.amount)}</p><p>${esc(feeCategory(d,me()).name)} · ${t('基礎單價','Base price')} ${money(p.price)} × ${feeCategory(d,me()).probe_multiplier}</p><p>${t('購入後歸屬','Owning lab after purchase')}: ${esc(labname(me().lab_id))}</p><p class="note">${manager(me())?t('立即登記購入，接著可簽署領用。','The purchase is recorded immediately. You may then sign it out.'):t('須經直屬實驗室管理者核准；尚未扣款或保留庫存。','Requires your lab manager’s approval. No payment is taken and stock is not reserved.')}</p>`,()=>run('purchase_probe',{probe_id:id,expected_price_revision:p.price_revision??0,expected_amount:quote.amount}));return;}
 if(action==='sign'){showProbeSign(d.probes.find(p=>p.id===id));return;}
 if(action==='permissions'){const p=d.probes.find(p=>p.id===id),sheet=d.probe_tables.find(b=>b.id===p.table_id),c={d,t,field,options,esc};modal(t('查看與領用權限','View and sign-out access'),`<p>${esc(p.serial)}</p>${accessFields(c,p,true)}<details data-legacy-grants ${sheet.take_access&&sheet.lab_id===p.lab_id?'data-inherited-policy':''}><summary>${t('原有格位授權','Existing position grants')}</summary>${d.users.filter(u=>u.lab_id===p.lab_id).map(u=>`<label class="check-row"><input type="checkbox" name="users" value="${esc(u.id)}" ${p.grants.includes(u.id)?'checked':''}>${esc(username(u.id))} · ${label(u.role)}</label>`).join('')}<p class="note">${t('沿用原有規則時，已勾選的成員可領用這個格位。','These grants apply to ordinary users when both the position and box use existing rules.')}</p></details>`,f=>run('probe_permissions',{id,revision:sheet.revision,user_ids:f.getAll('users'),...accessArgs(f,p)}));bindAccessFields(c,p);return;}
 if(action==='review'){modal(t('檢查耗材','Inspect item'),`${field(t('處理結果','Outcome'),`<select name="retire">${options([['yes',t('永久報廢','Retire permanently')],['no',t('恢復可領用','Return to available')]],'yes')}</select>`)}${field(t('處理說明','Review notes'),'<textarea name="notes" required maxlength="2000"></textarea>')}`,f=>run('review_probe',{id,retire:f.get('retire')==='yes',notes:f.get('notes')}));return;}

}
document.addEventListener('click',async e=>{const el=e.target.closest('[data-action]');if(!el||busy||el.disabled)return;try{await handle(el.dataset.action,el.dataset.id,el,e);}catch(e){const errorBox=$('#dialog[open] .form-error');if(errorBox)errorBox.textContent=err(e);else toast(err(e));}});
try{await api.init();if(api.external&&!api.token)renderAuth();else await refresh();const outcome=new URLSearchParams(location.hash.slice(1)).get('google');if(outcome){history.replaceState(null,'',location.pathname);if(d){state.page='account';render();}toast(outcome==='connected'?t('Google 授權已完成，正在準備同步。','Google authorized. Preparing synchronization.'):outcome==='sender_connected'?t('寄件帳號已授權。','Mail sender authorized.'):err(Error(outcome)));}}catch(e){$('#app').innerHTML=`<div class="state-error"><h1>Vero AFM</h1><p>${esc(err(e))}</p>${button(t('重新連線','Reconnect'),'reconnect')}</div>`;}
let checking=false,lastShared=null;
api.channel?.addEventListener?.('message',event=>{
 const msg=event.data;
 if(msg?.type==='checked'&&msg.context===api.sessionContext)lastShared={...msg,at:performance.now()};
});
async function checkChanges(force=false){
 if(checking||!d||(state.certDraft.size&&me().role!=='instrument_manager')||busy||state.drag||$('#dialog').open||document.visibilityState!=='visible')return;
 if(['INPUT','SELECT','TEXTAREA'].includes(document.activeElement?.tagName))return;
 const before=api.saved?.sync;
 const context=api.sessionContext;
 if(!api.external&&!force&&before&&api.canReuseSnapshot()&&lastShared?.context===context&&lastShared.version===before.version&&performance.now()-lastShared.at<9000&&state.page!=='account'){
  if(state.renderMinute!==Math.floor(Date.now()/60000))render();
  return;
 }
 checking=true;
 try{
  await refresh(!force);
  if(!api.external&&api.saved&&api.sessionContext===context)api.channel?.postMessage({type:'checked',context,version:api.saved.sync.version});
 }catch(e){toast(err(e));}finally{checking=false;}
}
api.onSharedChange=()=>{if(!checking&&!busy)void checkChanges();};
setInterval(()=>checkChanges(),10000);
document.addEventListener('visibilitychange',()=>{
 syncAttendanceButtons();
 if(document.visibilityState!=='visible')return;
 if(pendingIdentityRefresh)refreshIdentity();
 else void checkChanges(true).then(resumePhotos);
});
