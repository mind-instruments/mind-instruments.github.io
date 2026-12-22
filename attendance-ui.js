import {isAfmAttendance,savedMinutes} from './attendance.js';

export function attendanceEditor(current,{t,field,canSetAfm=false}){
 const afm=isAfmAttendance(current),settings=savedMinutes(current);
 const hasValues=!current||settings.checkin_minutes!=null;
 function minutes(key,caption,min=1){
  const n=settings[key]??(current?'':20);
  return field(caption,'<input type="number" inputmode="numeric" step="1" min="'+min+'" max="1440" name="'+key+'" value="'+n+'" placeholder="'+t('沿用原規則','Use existing rule')+'" '+(hasValues?'required':'')+(afm&&!canSetAfm?' disabled':'')+'>');
 }
 const fields=afm?
  minutes('checkin_before_minutes',t('簽到提前（分鐘）','Check-in opens (minutes before start)'),0)+
  minutes('checkin_minutes',t('簽到截止（開始後分鐘）','Check-in deadline (minutes after start)'))+
  minutes('checkout_minutes',t('簽退截止（結束後分鐘）','Check-out deadline (minutes after end)')):
  minutes('checkin_minutes',t('簽到開放（分鐘）','Check-in window (minutes)'))+
  minutes('checkout_minutes',t('簽退開放（分鐘）','Check-out window (minutes)'));
 const note=afm?
  (canSetAfm?t('變更僅適用於新預約。','Changes apply to new bookings only. '):t('僅主系統管理者可修改。','Only system administrators can edit these settings. '))+
  t('簽到後即可簽退，未使用的完整時段會自動釋出。簽退寬限不延長使用時間。','Check out any time after check-in. Unused full slots are released. The grace period does not extend the session.'):
  t('簽到從預約開始起算，簽退從結束起算。只套用於新預約，不延長使用時段。','Windows start at the scheduled start and end. Changes apply to new bookings and do not extend usage.')+
  (!hasValues?t(' 兩欄都留白可沿用原規則。',' Leave both blank to retain existing rules.'):'');
 return '<section class="instrument-policy"><h3>'+t('簽到與簽退','Check-in and check-out')+'</h3><div class="form-grid">'+fields+'</div><p class="note">'+note+'</p></section>'+
  '<section class="instrument-policy"><label class="check-row"><input type="checkbox" name="review_required" '+(current?.review_required?'checked':'')+'><strong>'+t('預約需審核','Require designated approval')+'</strong></label>'+
  '<p class="note">'+t('未勾選時沿用原流程。啟用後僅勾選的人員可審核，不能自審。','Keep unchecked for the existing process. Only selected reviewers may decide, and never on their own requests.')+'</p>'+
  '<fieldset data-reviewers hidden><legend>'+t('審核人員','Reviewers')+'</legend><div class="review-choices"></div><p class="note" role="status"></p></fieldset></section>';
}
export function bindAttendanceEditor(form,current,{d,t,label,esc,system,me}){
 const ui=form.elements,box=form.querySelector('[data-reviewers]');
 const chosen=new Set(current?.reviewer_ids||[]);
 const render=()=>{
  const active=ui.review_required.checked;
  box.hidden=!active;box.disabled=!active;
  const managers=system(me())?[...form.querySelectorAll('[name=manager_ids]:checked')].map(e=>e.value):current?.manager_ids||[];
  const list=(d.review_candidates||[]).filter(u=>u.role==='system_admin'||
    (u.role==='instrument_manager'&&current&&u.managed_instrument_ids?.includes(current.id))||
    (u.role==='lab_manager'&&managers.includes(u.id)));
  list.sort((a,b)=>Number(b.role==='instrument_manager')-Number(a.role==='instrument_manager')||a.name.localeCompare(b.name,'zh-TW'));
  box.querySelector('.review-choices').innerHTML=list.map(u=>
   '<label class="check-row"><input name="reviewer_ids" value="'+esc(u.id)+'" type="checkbox" '+(chosen.has(u.id)?'checked':'')+'><span>'+esc(u.name)+'<small>'+esc(label(u.role))+'</small></span></label>').join('');
  box.querySelector('.note').textContent=list.length?t('至少選一人，任一人核准即可。','Select one or more reviewers. One approval is sufficient.'):t('目前沒有合資格的審核人員。','No eligible reviewers available.');
 };
 for(const el of form.querySelectorAll('[name=manager_ids],[name=review_required]'))el.addEventListener('change',render);
 box.addEventListener('change',e=>{const item=e.target;if(item.name==='reviewer_ids')item.checked?chosen.add(item.value):chosen.delete(item.value);});
 render();
}
export function attendanceArgs(f){
 const before=f.get('checkin_before_minutes'),ci=f.get('checkin_minutes'),co=f.get('checkout_minutes'),review_required=f.has('review_required');
 const reviewer_ids=review_required?f.getAll('reviewer_ids'):[];
 if(review_required&&!reviewer_ids.length)throw Error('invalid_reviewers');
 if(!!ci!==!!co)throw Error('attendance_minutes');
 return {...(before!=null?{checkin_before_minutes:Number(before)}:{}),...(ci?{checkin_minutes:Number(ci),checkout_minutes:Number(co)}:{}),review_required,reviewer_ids};
}
