import {sampleField} from './billing-ui.js';
import {boxEditor,modelImage,modelPhotoInput} from './box-editor.js';
import {purchaseAllowed} from './box-access.js';
import {boxSlots,occupiedProbes} from './box-inventory.js';
export function reviewRequest(d,id,kind){const rows=kind==='booking'?[...(d.delegated_bookings||[]),...d.bookings]:kind==='purchase'?d.purchases:kind==='extension'?d.extensions:[];return rows.find(r=>r.id===id&&r.status==='pending'&&!r.private);}
export function bookingReviewLabel(d,id,fmt,t){const b=d.bookings.find(x=>x.id===id);if(!b)return t('原預約已不可用','Original booking unavailable');const i=d.instruments.find(x=>x.id===b.instrument_id);return (b.instrument_name||i?.name||b.instrument_id)+' · '+fmt(b.start)+' – '+fmt(b.end);}
import {probeSpecFields} from './probe-models.js';
import {slotsFor,layoutFor} from './workflows.js';
import {eligibleOperators} from './planning-core.js';
export function createWorkflowUI(context){
 const get=()=>context();
 const upload=async(api,file,table)=>{if(!file?.size)return;if(file.size>3*1024*1024)throw Error('invalid_photo');const base64=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file);});await api.request('photo',{table_id:table.id,revision:table.revision,base64});};
 const finishPhoto=async(c,file,table)=>{try{await upload(c.api,file,table);}catch(error){if(error.message==='session_changed')throw error;c.toast(c.t('針盒資料已保存；照片尚未完成。請在此針盒的「編輯針盒」補傳，勿重新建立針盒。','Box details saved; photo upload is incomplete. Use Edit details & photo on this box to retry; do not create another box.'));}};
 const specLabels={tip:['探針尖端（Tip）','Tip'],tip_radius:['尖端半徑（nm）','Tip radius (nm)'],coating:['鍍膜（Coating）','Coating'],resonance_frequency:['共振頻率（kHz）','Resonance frequency (kHz)'],force_constant:['力常數（N/m）','Force constant (N/m)']};
 const specFields=(c,m={})=>probeSpecFields.map(k=>c.field(c.t(...specLabels[k]),`<input name="${k}" value="${c.esc(m[k]||'')}" maxlength="200">`)).join('');
 const catalogModels=c=>(c.d.probe_models||[]).filter(m=>m.instrument_id===c.state.instrument);
 const metadataFields=(c,t={})=>['vendor','supplier_phone','batch','purchase_date','arrival_date','location','lead_days','safety_stock'].map(k=>c.field(c.t({vendor:'供應商',supplier_phone:'供應商聯絡手機',batch:'批號',purchase_date:'採購日期',arrival_date:'到貨日期',location:'儲位',lead_days:'補貨交期（天）',safety_stock:'安全庫存（支）'}[k],{vendor:'Supplier',supplier_phone:'Supplier mobile phone',batch:'Lot number',purchase_date:'Purchase date',arrival_date:'Arrival date',location:'Storage location',lead_days:'Lead time (days)',safety_stock:'Safety stock (items)'}[k]),`<input name="${k}" type="${k.endsWith('_date')?'date':['lead_days','safety_stock'].includes(k)?'number':k==='supplier_phone'?'tel':'text'}" value="${c.esc(t[k]||'')}" maxlength="200">`)).join('');
 function sheetView(categoryTabs=''){const c=get(),{d,state,t,esc,button,panel,head,options,instrumentBar,management,labAccess,me,badge,canSign}=c;
  const sheets=d.probe_tables.filter(s=>s.instrument_id===state.instrument&&!s.stock_item_id&&(!s.category_id||s.category_id===state.stockCategory));if(!sheets.some(x=>x.id===state.probeTable))state.probeTable=sheets[0]?.id;const sheet=sheets.find(x=>x.id===state.probeTable),edit=management()&&sheet&&labAccess(me(),sheet.lab_id);
  let body=head(t('耗材','Consumables'),'',management()?button(t('＋ 建立針盒','＋ Create box'),'new-sheet','','')+button(t('型號管理','Model management'),'probe-models'):'')+instrumentBar()+categoryTabs;if(!sheet)return body+panel(t('針盒','Boxes'),c.empty());
  const items=d.probes.filter(p=>p.table_id===sheet.id),available=items.filter(p=>p.status==='available'&&(!p.condition||p.condition==='good')).length;
  body+=`<div class="toolbar"><select id="probe-table" aria-label="${t('針盒','Box')}">${options(sheets.map(s=>[s.id,s.name+(s.status==='draft'?t(' · 草稿',' · Draft'):'')]),sheet.id)}</select><span>${esc(sheet.model||'—')} · ${occupiedProbes(d,sheet).length} / ${boxSlots(sheet).length} · ${t('在庫','In stock')} ${available}</span></div><section class="panel box-summary compact-box">${sheet.photo_id?`<img class="box-photo" data-photo-id="${esc(sheet.photo_id)}" ${c.api?.external?'':`src="./api/photo/${esc(sheet.photo_id)}"`} alt="${esc(sheet.name)}">`:''}<div><strong>${esc(sheet.name)}</strong><p>${esc(sheet.vendor||'—')} · ${esc(sheet.batch||'—')} · ${esc(sheet.location||'—')}</p><p>${t('聯絡手機','Mobile phone')} ${esc(sheet.supplier_phone||'—')}</p><details><summary>${t('探針規格','Probe specifications')}</summary><dl class="spec-grid">${probeSpecFields.map(k=>`<dt>${t(...specLabels[k])}</dt><dd>${esc(sheet[k]||'—')}</dd>`).join('')}</dl></details><small>${t('採購','Purchased')} ${esc(sheet.purchase_date||'—')} / ${t('到貨','Arrived')} ${esc(sheet.arrival_date||'—')}</small><p>${t('已收貨 / 訂購','Received / ordered')} ${sheet.received_quantity??'—'} / ${sheet.ordered_quantity??'—'} · ${sheet.rows} × ${sheet.columns} ${badge(sheet.status,sheet.status==='draft'?t('草稿','Draft'):t('已發佈','Published'))}</p>${!sheet.take_access&&sheet.allowed_signers!==undefined?`<p class="box-policy">${edit?t('僅限指定使用者','Designated users only')+' · '+sheet.allowed_signers.length:sheet.allowed_signers.includes(me().id)?t('已在指定名單內','On the designated list'):t('此針盒限指定人員領用','Only designated users may sign out probes from this box.')}</p>`:''}${edit?`<div class="card-actions">${button(t('編輯針盒','Edit box'),'edit-sheet',sheet.id)}${sheet.take_access?'':button(t('批次領用權限','Bulk access'),'sheet-grants',sheet.id)}${sheet.received_quantity<sheet.ordered_quantity?button(t('登記到貨','Receive delivery'),'receive-sheet',sheet.id):''}${sheet.status==='draft'?button(t('預覽並發佈','Review & publish'),'publish-sheet',sheet.id,''):''}</div>`:''}</div></section>`;
  body+=`<div class="sheet-legend">${badge('available',t('在庫','In stock'))}${badge('in_use')}${badge('inspection')}${badge('vacant',t('未入庫位置','Unfilled position'))}</div><section class="panel compact-sheet"><div class="table-scroll"><table class="probe-sheet"><thead><tr><th></th>${Array.from({length:sheet.columns},(_,i)=>`<th>${i+1}</th>`).join('')}</tr></thead><tbody>${Array.from({length:sheet.rows},(_,r)=>`<tr><th>${String.fromCharCode(65+r)}</th>${slotsFor(1,sheet.columns).map((_,n)=>{const slot=String.fromCharCode(65+r)+(n+1),p=items.find(p=>p.slot===slot&&p.status!=='retired'),old=items.some(p=>p.slot===slot&&p.status==='retired');if(!boxSlots(sheet).includes(slot)||sheet.partial&&!p)return '<td></td>';const hint=p?(sheet.status!=='published'?t('草稿・不可領用','Draft · unavailable'):p.status==='available'&&!p.lab_id?(purchaseAllowed(d,sheet,me(),Date.now(),p)?t('待購庫存','For purchase'):t('僅可查看','View only')):p.status==='available'?(canSign(d,me(),p)?t('可簽署','May sign out'):t('在庫・尚未授權','In stock · access required')):c.label(p.status)):old?t('歷史位置','Position history'):t('未入庫','Unfilled');return `<td><button class="sheet-cell ${p?p.status:'vacant'}" data-action="${p?'probe-detail':'slot-history'}" data-id="${esc(p?p.id:slot)}" aria-label="${slot} ${hint}" title="${hint}">${slot}</button></td>`;}).join('')}</tr>`).join('')}</tbody></table></div></section>`;
  const retired=items.filter(p=>p.status==='retired');
  if(retired.length)body+=`<details class="panel"><summary>${t('歷史格位','Position history')} (${retired.length})</summary>${retired.map(p=>`<p>${esc(p.slot)} · ${esc(p.serial)} · ${t('已退庫','Retired')}</p>`).join('')}</details>`;
  return body;
 }
 function sideName(kind,t){
  return kind==='checkin'?t('補簽到','Correct check-in'):kind==='checkout'?t('補簽退','Correct check-out'):t('出勤補登','Correct attendance');
 }
 function attendanceButtons(b){
  const {d,t,button}=get();
  const pending=(d.attendance_requests||[]).filter(x=>x.booking_id===b.id&&x.status==='pending');
  const sides=b.checked_in_at&&b.checked_out_at?['both']:[...(!b.checked_in_at?['checkin']:[]),...(!b.checked_out_at?['checkout']:[])];
  return sides.map(kind=>{
   const title=sideName(kind,t);
   if(pending.some(x=>!x.kind||x.kind==='both'||kind==='both'||x.kind===kind))
    return '<small>'+title+' · '+t('待審核','Pending review')+'</small>';
   return button(title,'attendance-'+(kind==='both'?'request':kind),b.id);
  }).join('');
 }
 function sampleReview(x,b,c){
  if(x.kind==='checkin'||(b?.billing?.method!=='sample'&&x.sample_count==null))return '';
  const value=x.sample_count??b?.actual_sample_count;
  return ' · '+c.t('實際樣品數','Actual samples')+' · '+(value==null?c.t('未填，待核對','Pending'):c.esc(value));
 }
 function attendanceTime(x,c){
  if(x.kind==='checkin')return sideName(x.kind,c.t)+' · '+c.fmt(x.start);
  if(x.kind==='checkout')return sideName(x.kind,c.t)+' · '+c.fmt(x.end);
  return c.fmt(x.start)+' – '+c.fmt(x.end);
 }
 function attendancePanel(){
  const c=get(),{d,t,panel,button,esc,fmt,management,username}=c,viewer=c.me().id;
  const req=(d.attendance_requests||[]).filter(x=>management()||x.user_id===viewer||x.operator_id===viewer);
  if(!req.length)return '';
  return panel(t('出勤補登','Attendance corrections'),req.map(x=>{
   const b=d.bookings.find(b=>b.id===x.booking_id),canReview=management()&&x.status==='pending'&&![x.user_id,x.requested_by,x.operator_id,b?.operator_id].includes(viewer);
   const closed=x.closure_reason==='checkin_recorded'?t('已完成現場簽到','Checked in on site'):x.closure_reason==='checkout_recorded'?t('已完成現場簽退','Checked out on site'):'';
   return '<article class="reservation"><strong>'+esc(username(x.user_id))+' · '+attendanceTime(x,c)+sampleReview(x,b,c)+'</strong><p>'+
    t('原預約','Original booking')+': '+esc(bookingReviewLabel(d,x.booking_id,fmt,t))+'</p><p>'+esc(x.reason)+'</p><small>'+
    c.label(x.status)+(x.review_reason||closed?' · '+esc(x.review_reason||closed):'')+'</small>'+
    (canReview?'<div class="card-actions">'+button(t('核准補登','Approve correction'),'attendance-approve',x.id)+button(t('退回','Decline'),'attendance-reject',x.id)+'</div>':'')+'</article>';
  }).join(''));
 }
 function notifications(){const c=get(),{d,t,panel,button,esc,fmt}=c;return panel(t('出勤提醒','Attendance reminders'),`<p>${d.mailMode==='smtp'?t('郵件服務已設定','Mail service configured'):t('郵件尚未啟用；提醒會保留在此處。','Email is not enabled; reminders are retained here.')}</p>${c.system(c.me())?button(t('提醒規則','Reminder rules'),'reminder-rules'):''}<div class="history-list">${(d.mail_jobs||[]).slice(-30).reverse().map(j=>`<div class="history-row">${fmt(j.created_at)} · ${esc(j.subject||j.kind)} · ${esc(({not_configured:t('待設定寄件','Awaiting mail setup'),pending:t('待寄送','Queued'),accepted:t('寄件服務已接受','Accepted by mail server'),failed:t('等待重試','Retry pending'),permanent_failure:t('寄件失敗','Failed'),unknown:t('結果待查','Outcome unknown'),cancelled:t('已取消','Cancelled'),sending:t('寄送中','Sending')})[j.status]||j.status)}</div>`).join('')}</div>`);}
 async function action(action,id){const c=get(),{d,state,t,esc,field,modal,run,options,api,me,system,button}=c;const sheet=()=>d.probe_tables.find(x=>x.id===id);
  if(action==='probe-models'){
   const models=catalogModels(c);modal(t('型號管理','Model management'),button(t('＋ 建立探針型號','＋ Create probe model'),'new-probe-model')+models.map(m=>`<article class="reservation"><strong>${esc(m.name)}</strong><p>${esc(m.vendor||'—')} · ${esc(m.supplier_phone||'—')}</p><small>${t('所屬單位','Owning lab')} · ${esc(d.labs.find(l=>l.id===m.lab_id)?.name||t('中心共用','Shared by center'))}</small>${system(me())||m.lab_id===me().lab_id?button(t('編輯型號','Edit model'),'edit-probe-model',m.id):''}</article>`).join(''));return true;
  }
  if(action==='new-probe-model'||action==='edit-probe-model'){
   const m=action==='edit-probe-model'?(d.probe_models||[]).find(x=>x.id===id):{};
   modal(t(action==='new-probe-model'?'建立探針型號':'編輯探針型號',action==='new-probe-model'?'Create probe model':'Edit probe model'),field(t('型號名稱','Model name'),`<input name="name" value="${esc(m.name||'')}" maxlength="100" required>`)+`<div class="form-grid">${specFields(c,m)}${field(t('供應商','Supplier'),`<input name="vendor" value="${esc(m.vendor||'')}" maxlength="200">`)}${field(t('供應商聯絡手機','Supplier mobile phone'),`<input type="tel" name="supplier_phone" value="${esc(m.supplier_phone||'')}" maxlength="200">`)}</div>`+field(t('型號照片（選填）','Model photo (optional)'),modelPhotoInput)+(m.model_photo?`<img class="box-photo" src="${esc(m.model_photo)}" alt="${esc(m.name)}">`:'')+(action==='new-probe-model'&&system(me())?field(t('所屬單位','Owning lab'),`<select name="lab_id">${options([['',t('中心共用','Shared by center')],...d.labs.map(l=>[l.id,l.name])],'')}</select>`):'')+`<p class="note">${t('修改後會同步更新已綁定針盒的規格。','Specification changes apply to linked boxes.')}</p>`,async f=>run(action==='new-probe-model'?'add_probe_model':'edit_probe_model',{...Object.fromEntries(f),model_image:undefined,model_photo:await modelImage(f.get('model_image')),id:m.id,revision:m.revision,instrument_id:state.instrument}));return true;
  }
  if(action==='new-sheet'||action==='edit-sheet'){
   boxEditor(c,action==='edit-sheet'?sheet():null,{models:catalogModels(c),specFields,metadataFields,finishPhoto});return true;
  }
  if(action==='publish-sheet'){const s=sheet();modal(t('發佈針盒','Publish box'),`<p>${esc(s.name)} · ${s.received_quantity} ${t('支','items')} · ${s.rows} × ${s.columns}</p>${s.photo_id?`<img class="box-photo" data-photo-id="${esc(s.photo_id)}" ${api?.external?'':`src="./api/photo/${esc(s.photo_id)}"`} alt="${esc(s.name)}">`:''}<p>${t('發佈後，已獲授權的成員即可簽領。','Authorized members can sign out items after publication.')}</p>`,()=>run('publish_probe_table',{id,revision:s.revision}));return true;}
  if(action==='sheet-grants'){
   const s=sheet(),restricted=s.allowed_signers!==undefined;
   const people=d.users.filter(u=>u.lab_id&&(!s.lab_id||u.lab_id===s.lab_id)&&u.status==='approved'&&!u.blacklisted_at);
   modal(t('批次領用權限','Bulk access'),
    `<p><strong>${esc(s.name)}</strong></p>`+
    field(t('領用範圍','Sign-out access'),`<select name="access_mode">${options([['original',t('依原有規則開放','Use existing rules')],['restricted',t('僅限指定使用者','Designated users only')]],restricted?'restricted':'original')}</select>`)+
    `<p class="note">${t('指定名單只限制新領用。帳號、所屬單位及格位權限仍須符合原有規則。','Restrictions apply to new sign-outs. Existing account, lab and position permissions still apply.')}</p>
     <div id="box-access-list">
      <input class="search" type="search" id="box-access-search" aria-label="${t('搜尋人員','Find users')}" placeholder="${t('搜尋姓名、信箱或實驗室','Search name, email or lab')}">
      <p id="box-count" role="status"></p><div class="box-members">${people.map(user=>`<label class="check-row"><input type="checkbox" name="members" value="${esc(user.id)}" ${s.allowed_signers?.includes(user.id)?'checked':''}><span>${esc(user.name)}<small>${esc(d.labs.find(l=>l.id===user.lab_id)?.name)} · ${esc(user.email)}</small></span></label>`).join('')}</div>
      <small id="box-empty" hidden>${t('沒有符合的人員','No matching users')}</small>
     </div>
     ${s.lab_id?button(t('編輯原有格位授權','Edit underlying grants'),'sheet-base-grants',s.id,'secondary small','type="button"'):''}`,
     f=>run('table_permissions',{id,revision:s.revision,mode:f.get('access_mode'),user_ids:f.getAll('members')}));
   const form=document.querySelector('#dialog form'),list=form.querySelector('#box-access-list'),search=form.querySelector('#box-access-search');
   function update(){
    list.hidden=form.elements.access_mode.value!=='restricted';
    const filter=search.value.toLowerCase().trim();
    let count=0,visible=0;
    for(const row of list.querySelectorAll('label')){
     row.hidden=!row.textContent.toLowerCase().includes(filter);
     if(!row.hidden)visible++;
     if(row.querySelector('input').checked)count++;
    }
    form.querySelector('#box-empty').hidden=!!visible;
    form.querySelector('#box-count').textContent=count?t('已選取 '+count+' 人',count+' selected'):t('名單為空，儲存後暫停新領用。','An empty list pauses new sign-outs.');
   }
   form.onchange=update;search.oninput=update;update();return true;
  }
  if(action==='sheet-base-grants'){const s=sheet();modal(t('原有格位授權','Box access'),d.users.filter(u=>u.lab_id===s.lab_id).map(u=>`<label class="check-row"><input type="checkbox" name="members" value="${esc(u.id)}" ${s.default_grants.includes(u.id)?'checked':''}>${esc(u.name)}</label>`).join('')+`<p>${t('套用至盒內現有耗材及之後的到貨；個別格位仍可另外調整。','Applies to current items and future receipts; individual exceptions can be edited per position.')}</p>`,f=>run('table_permissions',{id,revision:s.revision,user_ids:f.getAll('members')}));return true;}
  if(action==='receive-sheet'){const s=sheet();modal(t('登記到貨','Receive delivery'),field(t('數量','Quantity'),`<input name="quantity" type="number" min="1" max="${s.ordered_quantity-s.received_quantity}" required>`)+field(t('單價','Unit price'),'<input name="price" type="number" min="0" step="0.01" required>'),f=>run('receive_probe_table',{id,revision:s.revision,quantity:Number(f.get('quantity')),price:Number(f.get('price'))}));return true;}
  if(action==='slot-history'){const s=d.probe_tables.find(x=>x.id===state.probeTable);modal(t('位置歷史','Position history'),`<p>${esc(s.name)} · ${esc(id)}</p>`+d.probes.filter(p=>p.table_id===s.id&&p.slot===id).map(p=>`<p>${esc(p.serial)} · ${c.label(p.status)}</p>`).join('')+(c.management()&&c.labAccess(me(),s.lab_id)?button(t('補入新耗材','Add replacement'),'add-probe',id):''));return true;}
  if(['attendance-request','attendance-checkin','attendance-checkout'].includes(action)){
   const b=d.bookings.find(x=>x.id===id),i=d.instruments.find(x=>x.id===b.instrument_id);
   const kind=action==='attendance-request'?'both':action.slice('attendance-'.length),local=x=>new Date(+new Date(x)+8*3600000).toISOString().slice(0,16);
   const now=Date.now(),start=b.checked_in_at||b.start,end=b.checked_out_at||Math.min(now,+new Date(b.end));
   const timeInput=(name,value)=>'<input name="'+name+'" type="datetime-local" max="'+local(now)+'" value="'+local(value)+'" required>';
   const existing=kind==='checkin'&&b.checked_out_at?t('已簽退','Checked out')+' · '+c.fmt(b.checked_out_at):
    kind==='checkout'&&b.checked_in_at?t('已簽到','Checked in')+' · '+c.fmt(b.checked_in_at):'';
   const body='<p>'+esc(bookingReviewLabel(d,id,c.fmt,t))+' · '+t('台北時間','Taipei time')+'</p>'+
    (existing?'<p class="note">'+existing+'</p>':'')+
    (kind!=='checkout'?field(t('實際到場時間','Actual arrival'),timeInput('start',start)):'')+
    (kind!=='checkin'?sampleField(b.billing,t,true,b.actual_sample_count)+field(t('實際離場時間','Actual departure'),timeInput('end',end))+
      field(t('儀器狀態','Instrument condition'),'<select name="instrument_status" required>'+options(i.checkout_statuses.map(x=>[x.id,c.optionName(x)]),b.instrument_status?.id||'normal')+'</select>')+
      field(t('使用模式','Usage mode'),'<select name="usage_mode" required>'+options(i.modes.map(x=>[x.id,c.optionName(x)]),b.usage_mode?.id||'self')+'</select>'):'')+
    field(t('補登原因／使用說明','Correction reason / usage notes'),'<textarea name="reason" required maxlength="2000"></textarea>');
   modal(sideName(kind,t),body,f=>{
    const args={id,kind,...Object.fromEntries(f)};if(args.sample_count)args.sample_count=Number(args.sample_count);
    for(const key of ['start','end'])if(args[key]){
     // Preserve precision on review when a minute-only field was not changed.
     const recorded=key==='start'?b.checked_in_at:b.checked_out_at;
     args[key]=recorded&&args[key]===local(recorded)?recorded:args[key]+':00+08:00';
    }
    return run('request_attendance',args);
   });return true;
  }
  if(action==='attendance-approve'||action==='attendance-reject'){
   const request=d.attendance_requests.find(x=>x.id===id),b=d.bookings.find(x=>x.id===request.booking_id);
   const opposite=request.kind==='checkin'&&b?.checked_out_at?t('已簽退','Checked out')+' · '+c.fmt(b.checked_out_at):
    request.kind==='checkout'&&b?.checked_in_at?t('已簽到','Checked in')+' · '+c.fmt(b.checked_in_at):'';
   modal(t('審核補登','Review correction'),'<p>'+esc(c.username(request.user_id))+' · '+esc(bookingReviewLabel(d,request.booking_id,c.fmt,t))+'</p><p>'+
    attendanceTime(request,c)+sampleReview(request,b,c)+'</p>'+(opposite?'<p class="note">'+opposite+'</p>':'')+'<p>'+esc(request.reason)+'</p>'+
    field(t('處理說明','Review reason'),'<textarea name="reason" required></textarea>'),
    f=>run(action==='attendance-approve'?'approve_attendance':'reject_attendance',{id,reason:f.get('reason')}));
   return true;
  }
  if(action==='operator'){const b=d.bookings.find(x=>x.id===id),operators=eligibleOperators(d,b);modal(t('指定操作員','Assign operator'),operators.length?field(t('操作員','Operator'),`<select name="operator_id">${options(operators.map(u=>[u.id,u.name]),b.operator_id)}</select>`):`<p>${t('目前沒有符合此預約資格與效期的操作員。請先確認帳號狀態及儀器認證。','No operator is qualified for this booking period. Check account status and instrument certification.')}</p>`,operators.length?f=>run('assign_operator',{id,operator_id:f.get('operator_id')}):undefined);return true;}
  if(action==='reminder-rules'){const names={checkin_before:['開放簽到：開始前幾分鐘','Check-in opens (minutes before)'],checkin_close:['簽到截止：開始後幾分鐘','Check-in closes (minutes after)'],checkin_reminder:['未簽到提醒：開始後幾分鐘','Missing check-in reminder (minutes after)'],checkout_reminder:['未簽退提醒：結束後幾分鐘','Missing check-out reminder (minutes after)'],escalation:['通知管理者：結束後幾分鐘','Escalation (minutes after end)']};modal(t('出勤提醒規則','Attendance rules'),'<p class="note">'+t('前兩欄僅適用於沿用原規則的儀器。AFM 的簽到與簽退時間由主系統管理者在「編輯儀器」設定。','The first two fields apply only to instruments using the original rules. System administrators set AFM windows in Edit instrument.')+'</p>'+Object.entries(names).map(([k,v])=>field(t(...v),`<input name="${k}" type="number" min="0" max="1440" value="${d.notification_rules[k]}" required>`)).join(''),f=>run('notification_rules',Object.fromEntries([...f].map(([k,v])=>[k,Number(v)]))));return true;}
  if(action==='stock-adjust'){const p=d.probes.find(x=>x.id===id);modal(t('盤點與調撥','Inventory adjustment'),field(t('類型','Type'),`<select name="kind">${options([['lost',t('遺失','Lost')],['transfer',t('移動／調撥','Move / transfer')]],'lost')}</select>`)+field(t('移入針盒','Destination box'),`<select name="table_id">${options(d.probe_tables.filter(s=>s.model===p.model&&s.instrument_id===p.instrument_id).map(s=>[s.id,s.name]),p.table_id)}</select>`)+field(t('目的格位','Destination position'),`<input name="slot" value="${esc(p.slot)}">`)+field(t('原因','Reason'),'<textarea name="reason" required></textarea>'),f=>run('stock_adjustment',{id,...Object.fromEntries(f)}));return true;}
  if(action==='correct-probe'){modal(t('更正拿取位置','Correct taken position'),field(t('實際拿取的耗材','Actual item'),`<select name="target_id">${options(d.probes.filter(p=>p.status==='available'&&p.lab_id===d.probes.find(x=>x.id===id).lab_id&&p.instrument_id===d.probes.find(x=>x.id===id).instrument_id).map(p=>[p.id,p.serial+' · '+p.slot]),'')}</select>`)+field(t('原因','Reason'),'<textarea name="reason" required></textarea>'),f=>run('correct_probe',{id,...Object.fromEntries(f)}));return true;}
  if(action==='forgot-password'){modal(t('重設密碼','Reset password'),field(t('帳號信箱','Account email'),'<input name="email" type="email" required>'),async f=>{await api.request('forgot-password',{email:f.get('email')});c.toast(t('若帳號存在，將透過已設定的郵件服務傳送重設連結。','If the account exists, the configured mail service will send a reset link.'));});return true;}
  return false;
 }
 return {sheetView,attendanceButtons,attendancePanel,notifications,action};
}
