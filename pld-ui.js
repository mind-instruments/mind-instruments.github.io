import {tariff,quote} from './billing-ui.js';
import {attendanceSummary} from './attendance.js';
import {localDay,weekMonday,weekSlots,rotatedRoster} from './pld.js';
const periods=['09:00–16:00','16:00–24:00','24:00–09:00'];
const viewFor=(d,id)=>d.pld?.by_instrument?.[id]||(d.pld?.instrument_id===id?d.pld:null)||{weeks:[],people:[]};
export function pldScreen(c){
 const {d,state,t,esc,button,head,instrumentBar,management}=c,view=viewFor(d,state.instrument),instrument=d.instruments?.find(i=>i.id===state.instrument);
 const id=state.pldWeek||weekMonday(),w=view.weeks.find(w=>w.id===id),manager=view.manager&&management();
 const now=Date.now(),day=localDay(now),pastDeadline=w&&now>=Date.parse(w.deadline);
 const accepting=w&&w.phase!=='published'&&day===id&&!pastDeadline;
 const person=id=>view.people.find(p=>p.id===id)?.name||(id===d.me.id?t('我的時段','My slot'):t('已分配','Allocated'));
 const actions=(manager?button(t('每週設定','Week settings'),'pld-setup'):'')+
   (w&&manager?button(t('人工調整','Adjust assignments'),'pld-assign'):'')+
   (w&&manager&&w.phase!=='published'?button(t('試排志願','Preview allocation'),'pld-preview')+(w.phase==='preview'&&pastDeadline?button(t('公布本週結果','Publish results'),'pld-publish'):''):'')+
   (accepting&&view.personalEligible!==false&&w.roster.some(r=>r.user_id===d.me.id&&r.limit>0)?button(t('填寫／修改志願','Rank preferences'),'pld-pref'):'');
 let html=head((instrument?esc(instrument.name)+' · ':'')+t('每週預約','Weekly booking'),'')+instrumentBar()+
  `<div class="toolbar">${button('←','pld-prev')}${esc(id)} ${t('週一分配','Monday allocation')}${button('→','pld-next')}</div>`;
 if(w){
  const preferenceStatus=accepting?t('填寫志願','Preferences open'):day<id?t('志願尚未開放','Preferences not open yet'):t('志願已截止','Preferences closed');
  const phase={open:preferenceStatus,preview:t('試排中','Preview')+' · '+preferenceStatus,published:t('已公布','Published')};
  html+=`<p>${phase[w.phase]} · ${t('志願截止','Preference deadline')} ${new Date(w.deadline).toLocaleString(state.lang==='en'?'en-GB':'zh-TW',{timeZone:'Asia/Taipei'})}</p>`;
 }else html+=`<p>${t('本週尚未開放。','This week has not been opened.')}</p>`;
 const slots=weekSlots(id);
 const starts=[...new Set(slots.filter(s=>s.part!==2||w?.nights?.includes(s.day)).map(s=>localDay(Date.parse(s.start))))];
 html+=tariff(d,instrument,t,starts)+'<div class="card-actions">'+actions+'</div>';
 html+='<div class="panel table-scroll"><table class="probe-sheet"><thead><tr><th></th>'+slots.filter(s=>s.part===0).map(s=>'<th>'+s.day.slice(5)+'</th>').join('')+'</tr></thead><tbody>';
 for(let part=0;part<3;part++){
  html+='<tr><th>'+periods[part]+'</th>'+slots.filter(s=>s.part===part).map(s=>{
   const owner=w?.assignments[s.key],open=w&&(part!==2||w.nights.includes(s.day)),mine=w?.wait.find(x=>x.slot===s.key&&x.user_id===d.me.id&&['waiting','offered'].includes(x.status)),held=w?.held?.includes(s.key)||w?.wait.some(x=>x.slot===s.key&&x.status==='offered');
   const name=!open?t('關閉','Closed'):owner?person(owner):held?t('候補保留','Held'):w.phase==='published'?t('可預約','Available'):t('待分配','Unassigned');
   return '<td>'+(open&&w.phase==='published'&&Date.parse(s.start)>Date.now()?button(name+(mine?' · '+t('候補','Waitlist'):''),'pld-slot',s.key):esc(name))+'</td>';
  }).join('')+'</tr>';
 }
 html+='</tbody></table></div>';
 if(w){html+='<div class="panel">'+w.roster.map(r=>`<p>${esc(person(r.user_id))} · ${esc(r.group)} · ${t('已分配／上限','Allocated / limit')} ${Object.values(w.assignments).filter(id=>id===r.user_id).length} / ${r.limit}</p>`).join('')+'</div>';}
 return html;
}
export async function pldAction(c,action,key){
 if(!action.startsWith('pld-'))return false;
 const {d,state,t,esc,modal,field,options,run,render}=c,instrumentId=state.instrument,instrument=d.instruments.find(i=>i.id===instrumentId),view=viewFor(d,instrumentId),id=state.pldWeek||weekMonday(),w=view.weeks.find(x=>x.id===id),slots=weekSlots(id);
 const submit=(op,args={})=>run(op,{instrument_id:instrumentId,week:id,revision:w?.revision||0,...args});
 const label=s=>s.day+' '+periods[s.part],isOpen=s=>s.part!==2||w?.nights.includes(s.day);
 const input=(name,value,min,max,type='number')=>`<input type="${type}" name="${name}" value="${esc(String(value))}" min="${min}" max="${max}">`;
 const name=id=>view.people.find(p=>p.id===id)?.name||id;
 if(action==='pld-prev'||action==='pld-next'){
  state.pldWeek=weekMonday(Date.parse(id+'T12:00:00+08:00')+(action==='pld-prev'?-7:7)*86400000);render();return true;
 }
 if(action==='pld-setup'){
  const previous=w?.roster||rotatedRoster({pld_weeks:view.weeks},id,instrumentId);
  const rows=[...previous,...view.people.filter(p=>!previous.some(r=>r.user_id===p.id)).map(p=>({user_id:p.id,group:'',limit:2}))];
  modal(esc(instrument.name)+' · '+t('每週設定','Week settings'),field(t('週一志願截止時間（台北）','Monday deadline (Taipei)'),input('deadline',w?new Date(Date.parse(w.deadline)+28800000).toISOString().slice(11,16):instrument.preference_deadline||'18:00','00:00','23:59','time'))+
   field(t('候補回覆期限（分鐘）','Waitlist response (minutes)'),input('minutes',w?.offer_minutes||instrument.offer_minutes||60,1,1440))+
   '<h3>'+t('開放深夜時段','Enable overnight blocks')+'</h3>'+slots.filter(s=>s.part===2).map(s=>`<label><input type="checkbox" name="nights" value="${s.day}" ${w?.nights.includes(s.day)?'checked':''}>${s.day.slice(5)} </label>`).join('')+
   '<h3>'+t('輪選名單','Allocation roster')+'</h3><p>'+t('先在「儀器認證」授予此儀器一般或進階資格。選擇組別即列入名單。','Grant basic or advanced certification for this instrument, then select a group to enroll a member.')+'</p>'+rows.map((r,i)=>
    `<div class="panel"><strong>${esc(name(r.user_id))}</strong><div class="form-grid">${field(t('組別','Group'),`<select name="g${i}">${options([['',t('不列入','Exclude')],['博士生',t('博士生','PhD')],['碩士生',t('碩士生','Master’s')],['專題生',t('專題生','Project student')]],r.group)}</select>`)}${field(t('順位','Order'),input('r'+i,i+1,1,500))}${field(t('上限','Limit'),input('l'+i,r.limit,0,21))}</div></div>`).join(''),f=>submit('pld_setup',{deadline:id+'T'+f.get('deadline')+':00+08:00',offer_minutes:Number(f.get('minutes')),nights:f.getAll('nights'),roster:rows.map((r,i)=>({user_id:r.user_id,group:f.get('g'+i),limit:Number(f.get('l'+i)),order:Number(f.get('r'+i))})).filter(r=>r.group).sort((a,b)=>a.order-b.order)}));
 }else if(action==='pld-pref'){
  const pref=w.preferences[d.me.id]||{total:1,ranks:[]};
  modal(t('每週志願','Weekly preferences'),field(t('希望取得的總格數','Total blocks requested'),input('total',pref.total,0,21))+'<p>'+t('可接受的時段填 1、2、3…，1 為最優先，其餘留白。','Rank acceptable slots starting at 1. Leave other slots blank.')+'</p><div class="form-grid">'+slots.filter(isOpen).map(s=>field(label(s),input('s'+s.key,pref.ranks.includes(s.key)?pref.ranks.indexOf(s.key)+1:'',1,21)+attendanceSummary(d,s,instrument,t)+quote(d,instrument.id,s,t))).join('')+'</div>',f=>{
   const ranked=slots.filter(s=>f.get('s'+s.key)).map(s=>[s.key,Number(f.get('s'+s.key))]).sort((a,b)=>a[1]-b[1]);if(new Set(ranked.map(x=>x[1])).size!==ranked.length)throw Error('pld_rank');
   return submit('pld_preferences',{total:Number(f.get('total')),ranks:ranked.map(x=>x[0])});
  });
 }else if(action==='pld-assign'){
  const available=slots.filter(s=>isOpen(s)&&Date.parse(s.start)>Date.now());
  modal(t('調整、互換或釋出時段','Assign, swap or release blocks'),'<div class="form-grid">'+available.map(s=>field(label(s),`<select name="s${s.key}">${options([['',t('未分配','Unassigned')],...w.roster.map(r=>[r.user_id,name(r.user_id)])],w.assignments[s.key]||'')}</select>`)).join('')+'</div>',f=>submit('pld_assign',{changes:available.filter(s=>(f.get('s'+s.key)||'')!==(w.assignments[s.key]||'')).map(s=>({slot:s.key,user_id:f.get('s'+s.key)||null}))}));
 }else if(action==='pld-preview'||action==='pld-publish'){
  modal(action==='pld-preview'?t('依志願重新試排','Preview ranked preferences'):t('公布本週結果','Publish this week'),esc(id),()=>submit(action==='pld-preview'?'pld_preview':'pld_publish'));
 }else if(action==='pld-slot'){
  const owner=w.assignments[key],wait=w.wait.find(x=>x.slot===key&&x.user_id===d.me.id&&['offered','waiting'].includes(x.status));
  const held=w.held?.includes(key)||w.wait.some(x=>x.slot===key&&x.status==='offered');
  const offer=wait?.status==='offered'?wait:null;
  const choices=owner===d.me.id?[['pld_release',t('釋出此格','Release block')]]:offer?[['pld_claim',t('接受候補','Accept offer')],['pld_decline',t('婉拒','Decline')]]:owner?wait?[]:[['pld_wait',t('登記候補','Join waitlist')]]:held?[]:[['pld_claim',t('預約此格','Book block')]];
  const info=held?t('此格保留給收到邀請的候補者。','This block is reserved for the invited person.'):t('已登記候補','On waiting list');
  modal(label(slots.find(s=>s.key===key)),attendanceSummary(d,slots.find(s=>s.key===key),instrument,t)+quote(d,instrument.id,slots.find(s=>s.key===key),t)+(instrument.review_required?t('<p>預約需經指定人員審核。</p>','<p>Designated review required.</p>'):'')+(choices.length?field(t('操作','Action'),`<select name="op">${options(choices,choices[0][0])}</select>`):info),choices.length?f=>submit(f.get('op'),offer?{slot:key,offer_id:offer.id}:{slot:key}):undefined);
 }
 return true;
}
