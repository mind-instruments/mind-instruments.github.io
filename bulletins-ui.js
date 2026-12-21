// Authoring and delivery are independent of the booking and reminder workflows.
// Only the server can resolve recipients, issue a preview, and authorize delivery.
const local=v=>v?new Date(Date.parse(v)+28800000).toISOString().slice(0,16):'';
const dateTime=v=>v?local(v).replace('T',' '):'—';
const toISO=v=>{
 if(!v)return null;
 const ms=Date.parse(v+':00+08:00');
 if(!Number.isFinite(ms)||local(new Date(ms).toISOString())!==v)throw Error('campaign_dates');
 return new Date(ms).toISOString();
};
const ref=row=>({id:row.id,revision:row.revision});
const modes=t=>[['board',t('只貼布告欄','Board only')],['mail',t('只寄電子郵件','Email only')],['both',t('同步發布','Board and email')]];
const hasBoard=row=>row.mode!=='mail';
const hasMail=row=>row.mode!=='board';
const statusText=(t,s)=>({
 active:t('刊登中','On the board'),removed:t('已撤下','Removed'),expired:t('已下架','Expired'),
 draft:t('草稿','Draft'),published:t('已發布','Published'),pending:t('等待寄送','Queued'),
 sending:t('寄送中','Sending'),accepted:t('寄件服務已接受','Accepted by provider'),failed:t('寄送失敗','Failed'),
 invalid:t('無效信箱','Invalid address'),unknown:t('結果未確認','Delivery unconfirmed'),skipped:t('已略過','Skipped')
})[s]||'—';
const statusKeys=['pending','sending','accepted','failed','unknown','invalid','skipped'];
const tally=(t,stats={})=>statusKeys.filter(k=>stats[k]>0).map(k=>statusText(t,k)+' '+stats[k]).join(' · ');
const tick=(name,value,label,checked,esc)=>'<label class="bulletin-check"><input type="checkbox" name="'+name+'" value="'+esc(value)+'"'+(checked?' checked':'')+'><span>'+esc(label)+'</span></label>';
const chip=text=>'<span class="bulletin-chip">'+text+'</span>';
const line=(key,value)=>'<dt>'+key+'</dt><dd>'+value+'</dd>';
const msg=(row,esc)=>'<p class="bulletin-copy">'+esc(row.body)+'</p>';
const readBoard=(d,onlyActive=false)=>(d.bulletins||[]).map(row=>row.status==='active'&&row.expires_at&&Date.parse(row.expires_at)<=Date.now()?{...row,status:'expired'}:row)
 .filter(x=>!onlyActive||x.status==='active')
 .sort((a,b)=>Number(b.pinned&&b.status==='active')-Number(a.pinned&&a.status==='active')||Date.parse(b.published_at)-Date.parse(a.published_at));

export function createBulletinsUI(get){
 const dialog=()=>document.getElementById('dialog');
 const canManage=()=>{
  const {d,me,management,active}=get();
  return !!d?.campaign_groups&&active(me())&&(management()||me().role==='instrument_manager');
 };
 const editable=()=>{if(!canManage())throw Error('forbidden');};
 const ready=()=>{
  const {d,t}=get();
  if(d.access?.testing)return t('角色測試僅可張貼布告欄，不能寄信。','Role testing is board-only. Email is disabled.');
  if(d.mailMode==='not_configured')return t('寄信服務尚未連線，可先儲存草稿。','The sender is not connected. You can save a draft.');
  return '';
 };
 function targetText(targets={}){
  const {d,t,labname}=get(),machine=id=>d.instruments.find(x=>x.id===id)?.name||t('原儀器','Former instrument');
  return [
   targets.all?t('全體已核准且啟用的使用者','All approved active users'):'',
   ...(targets.instrument_ids||[]).map(id=>machine(id)+' '+t('使用者','users')),
   ...(targets.bookings||[]).map(x=>machine(x.instrument_id)+' '+t('預約者','bookers')+' · '+dateTime(x.start)+' – '+dateTime(x.end)),
   ...(targets.lab_ids||[]).map(id=>labname(id)),
   ...(targets.user_ids||[]).map(id=>d.campaign_members?.find(x=>x.id===id)?.name||t('原指定成員','Previously selected member'))
  ].filter(Boolean).join(t('、',', '))||t('尚未選擇對象','No audience selected');
 }
 function post(row){
  const {t,esc}=get();
  const pin=row.status==='active'&&row.pinned?chip(t('置頂','Pinned')):'';
  return '<details class="bulletin-post"><summary>'+pin+'<strong>'+esc(row.title)+'</strong><small>'+esc(row.author_name)+' · '+dateTime(row.published_at)+'</small></summary>'+
   msg(row,esc)+'<small>'+statusText(t,row.status)+(row.expires_at?' · '+t('下架時間','Expires')+' '+dateTime(row.expires_at):'')+
   (row.updated_at&&row.updated_at!==row.published_at?' · '+t('更新','Updated')+' '+dateTime(row.updated_at):'')+'</small></details>';
 }
 function home(){
  const {d,t,esc,active,me,button}=get();
  if(!active(me())||!d.bulletins?.some(x=>x.recipient!==false))return '';
  const visible=readBoard(d,true).filter(x=>x.recipient!==false);
  return '<section class="bulletin-home"><div class="bulletin-heading"><h2>'+t('布告欄','Bulletin board')+'</h2>'+
   button(t('歷史公告','Announcement history'),'bulletin-history')+'</div>'+
   (visible.length?visible.slice(0,3).map(post).join(''):'<small>'+esc(t('目前沒有刊登中的公告。','No current announcements.'))+'</small>')+'</section>';
 }
 function history(){
  const {d,t,modal}=get();
  modal(t('歷史公告','Announcement history'),readBoard(d).filter(x=>x.recipient!==false).map(post).join(''));
  dialog().classList.add('wide-dialog');
 }
 function find(id){
  editable();const item=get().d.campaigns?.find(x=>x.id===id);
  if(!item)throw Error('stale_request');
  return item;
 }
 function activePost(id){
  const item=find(id),row=readBoard(get().d,true).find(x=>x.id===id);
  if(!row||item.author_id!==get().me().id)throw Error('stale_request');
  return row;
 }
 function authorCard(item){
  const {d,t,button,esc,me}=get();
  const draft=item.status==='draft',board=readBoard(d).find(x=>x.id===item.id);
  const canEdit=board?.status==='active'&&item.author_id===me().id;
  const label=modes(t).find(x=>x[0]===item.mode)?.[1]||'';
  const b=(name,action,cls)=>button(name,action,item.id,cls);
  return '<article class="bulletin-item"><div class="bulletin-heading"><h3>'+esc(board?.title||item.title||t('未命名草稿','Untitled draft'))+'</h3>'+chip(label)+'</div>'+
   '<small>'+esc(item.author_name)+' · '+dateTime(item.published_at||item.updated_at||item.created_at)+
   (board?' · '+statusText(t,board.status)+(canEdit&&board.pinned?' · '+t('置頂','Pinned'):''):'')+'</small>'+
   '<p>'+esc(targetText(item.targets))+'</p>'+
   (draft&&item.test_status?'<small>'+t('測試信','Test email')+' · '+statusText(t,item.test_status)+'</small>':'')+
   (!draft&&hasMail(item)?'<small>'+tally(t,item.stats)+'</small>':'')+
   '<div class="card-actions">'+(draft?
    b(t('編輯草稿','Edit draft'),'campaign-edit')+b(t('預覽','Preview'),'campaign-preview','small'):
    b(t('發布紀錄','Publication record'),'campaign-record')+
    (canEdit?b(t('編輯公告','Edit announcement'),'bulletin-edit')+b(t('撤下公告','Remove announcement'),'bulletin-remove','danger small'):'')+
    (hasMail(item)?b(t('另寄更正信','New correction email'),'campaign-correct'):'')+
    (item.stats?.failed>0?b(t('重寄失敗項目','Retry failed emails'),'campaign-retry','small'):''))+'</div></article>';
 }
 function view(){
  const {d,t,head,panel,button,empty}=get();editable();
  const rows=(d.campaigns||[]).slice().sort((a,b)=>Date.parse(b.updated_at)-Date.parse(a.updated_at));
  const list=draft=>rows.filter(x=>(x.status==='draft')===draft).map(authorCard).join('');
  return head(t('公告與群發信件','Announcements and email'),t('我的草稿與發布紀錄','My drafts and publications'),
    button(t('＋ 新增公告','＋ New announcement'),'campaign-new','',''))+
   '<div class="bulletin-admin">'+panel(t('草稿','Drafts'),list(true)||empty(t('尚無草稿。','No drafts.')))+
   panel(t('發布紀錄','Publications'),list(false)||empty(t('尚無發布紀錄。','No publications.')),'',button(t('更新結果','Refresh results'),'refresh'))+'</div>';
 }
 function footer(label){
  const box=dialog();box.classList.add('wide-dialog');
  const form=box.querySelector('form'),submit=form.querySelector('button[type=submit]');
  submit.textContent=label;
  box.scrollTop=0;
  return {box,form,submit,foot:form.querySelector('.form-foot')};
 }
 function toolbar(foot,label,id,fn){
  const b=document.createElement('button');b.type='button';b.className='btn secondary';b.dataset.bulletin=id;b.textContent=label;
  b.onclick=async()=>{
   if(b.disabled||foot.dataset.locked)return;
   const buttons=[...foot.querySelectorAll('button:not(:disabled)')];
   buttons.forEach(x=>{x.disabled=true;});
   const error=dialog().querySelector('.form-error');error.textContent='';
   try{await fn(b);}catch(e){error.textContent=get().err(e);}finally{buttons.forEach(x=>{x.disabled=!!x.dataset.submitted;});}
  };
  foot.insertBefore(b,foot.querySelector('[type=submit]'));
  return b;
 }
 function contents(row,mail=false){
  const {t,field,esc}=get();
  return field(t('標題','Title'),'<input name="title" maxlength="120" value="'+esc(row.title)+'" required>')+
   (mail?'<small class="bulletin-subject" data-subject>'+t('郵件主旨與標題相同。','The title is also the email subject.')+'</small>':'')+
   field(t('內文','Message'),'<textarea name="body" rows="5" maxlength="8000" required>'+esc(row.body)+'</textarea>');
 }
 function boardFields(row){
  const {t,esc,field}=get();
  return '<div class="bulletin-time" data-board-fields>'+tick('pinned','1',t('置頂','Pin to top'),row.pinned,esc)+
   field(t('下架時間（台北時間，選填）','Expires (Taipei time, optional)'),'<input type="datetime-local" name="expires_at" value="'+local(row.expires_at)+'">')+'</div>';
 }
 function audience(row){
  const {d,esc,t,labname}=get(),groups=d.campaign_groups,a=row.targets||{};
  const list=(name,label,entries)=>!entries.length?'':'<details class="bulletin-group" data-choices="'+name+'"'+(a[name]?.length?' open':'')+'><summary>'+label+' <small data-count></small></summary>'+
    (entries.length>6?'<input type="search" placeholder="'+t('搜尋名稱','Search by name')+'" aria-label="'+label+'">':'')+
    '<div class="bulletin-list">'+entries.map(([id,title])=>tick(name,id,title,a[name]?.includes(id),esc)).join('')+'</div></details>';
  return '<fieldset class="bulletin-scope"><legend>'+t('通知對象','Audience')+'</legend>'+
   '<p class="note">'+t('可複選。合併後每位使用者只計一次。','Combine groups. Each person is counted once.')+'</p>'+
   (groups.all?tick('all','1',t('全體已核准且啟用的使用者','All approved active users'),a.all,esc):'')+
   list('instrument_ids',t('儀器使用者','Instrument users'),groups.instrument_ids.map(id=>[id,d.instruments.find(i=>i.id===id)?.name||id]))+
   (groups.instrument_ids.length?'<details class="bulletin-group" data-booking-audience'+(a.bookings?.length?' open':'')+'><summary>'+t('時段內的預約者','Bookers during a time range')+' <small data-range-count></small></summary>'+
    '<p class="note">'+t('台北時間，含與時段重疊的已核准、使用中及已完成預約。','Taipei time. Includes overlapping approved, in-use and completed bookings.')+'</p>'+
    '<div data-booking-list></div><button type="button" class="btn secondary small" data-add-range>'+t('＋ 新增時段','＋ Add time range')+'</button></details>':'')+
   list('lab_ids',t('實驗室','Labs'),groups.lab_ids.map(id=>[id,labname(id)]))+
   list('user_ids',t('個人','People'),(d.campaign_members||[]).map(u=>[u.id,u.name+(u.lab_id?' · '+labname(u.lab_id):'')]))+'</fieldset>';
 }
 function bindAudience(form,row){
  const {d,t,options,field}=get();
  for(const group of form.querySelectorAll('[data-choices]')){
   const counter=group.querySelector('[data-count]');
   const update=()=>{const n=group.querySelectorAll(':checked').length;counter.textContent=n?' · '+n:'';};
   group.addEventListener('change',update);update();
   const search=group.querySelector('[type=search]');
   if(search)search.oninput=()=>{for(const x of group.querySelectorAll('label'))x.hidden=!x.textContent.toLowerCase().includes(search.value.trim().toLowerCase());};
  }
  const list=form.querySelector('[data-booking-list]');
  if(!list)return;
  const count=()=>{form.querySelector('[data-range-count]').textContent=list.childElementCount?' · '+list.childElementCount:'';};
  const add=range=>{
   const line=document.createElement('div');line.className='bulletin-range';
   const choices=d.campaign_groups.instrument_ids.map(id=>[id,d.instruments.find(x=>x.id===id)?.name||id]);
   line.innerHTML=field(t('儀器','Instrument'),'<select name="range_instrument">'+options(choices,range.instrument_id)+'</select>')+
    field(t('開始','From'),'<input name="range_start" type="datetime-local" required value="'+local(range.start)+'">')+
    field(t('結束','To'),'<input name="range_end" type="datetime-local" required value="'+local(range.end)+'">')+
    '<button type="button" class="btn secondary small">'+t('移除','Remove')+'</button>';
   line.querySelector('button').onclick=()=>{line.remove();count();};list.append(line);count();
  };
  for(const range of row.targets?.bookings||[])add(range);
  form.querySelector('[data-add-range]').onclick=()=>add({});
 }
 function readTargets(f){
  const starts=f.getAll('range_start'),ends=f.getAll('range_end');
  return {all:f.has('all'),instrument_ids:f.getAll('instrument_ids'),lab_ids:f.getAll('lab_ids'),user_ids:f.getAll('user_ids'),
   bookings:f.getAll('range_instrument').map((instrument_id,i)=>{
    const start=toISO(starts[i]),end=toISO(ends[i]);
    if(!start||!end||end<=start)throw Error('campaign_dates');
    return {instrument_id,start,end};
   })};
 }
 function readBody(f,board){
  const expires_at=board?toISO(f.get('expires_at')):null;
  if(expires_at&&Date.parse(expires_at)<=Date.now())throw Error('campaign_expired');
  return {title:f.get('title').trim(),body:f.get('body').trim(),pinned:board&&f.has('pinned'),expires_at};
 }
 function compose(row={}){
  editable();
  const {t,esc,modal,run,refresh}=get();
  let draft=row.id?ref(row):{},intent='preview';
  const method=modes(t).map(([key,title])=>'<label><input type="radio" name="mode" value="'+key+'"'+((row.mode||'board')===key?' checked':'')+'><span>'+title+'</span></label>').join('');
  modal(row.id?t('編輯草稿','Edit draft'):t('新增公告','New announcement'),
   '<div class="bulletin-form"><fieldset class="bulletin-modes"><legend>'+t('發布方式','Channels')+'</legend>'+method+'</fieldset>'+
   contents(row,true)+boardFields(row)+audience(row)+'</div>',async f=>{
    editable();
    const mode=f.get('mode'),payload={...draft,mode,...readBody(f,mode!=='mail'),targets:readTargets(f)};
    const saved=await run('save_campaign',payload);
    draft=ref(saved);
    if(intent==='draft')return;
    let preview;
    try{
     preview=await run('preview_campaign',draft);
    }finally{
     // Keep the saved revision even if validation or the network interrupted preview.
     await refresh();
    }
    if(box.open&&box.contains(form))confirmDraft({...payload,...draft},preview);
    return false;
   });
  const {box,form,foot,submit}=footer(t('預覽','Preview'));
  const save=document.createElement('button');save.className='btn secondary';save.type='submit';save.formNoValidate=true;save.dataset.bulletin='save';
  save.textContent=t('儲存草稿','Save draft');foot.append(save);
  form.addEventListener('submit',e=>{intent=e.submitter===save?'draft':'preview';},true);
  const sync=()=>{
   const m=form.elements.mode.value;
   form.querySelector('[data-board-fields]').hidden=m==='mail';
   form.querySelector('[data-subject]').hidden=m==='board';
  };
  form.addEventListener('change',sync);sync();bindAudience(form,row);
  submit.dataset.bulletin='preview';
 }
 function confirmDraft(row,preview){
  editable();if(row.id!==preview.id||row.revision!==preview.revision)throw Error('stale_request');
  const {t,esc,labname,modal,run,refresh}=get(),mail=hasMail(row),board=hasBoard(row);
  const blocked=mail?ready():'';
  const recipients=preview.recipients||[],invalid=recipients.filter(p=>!p.valid),duplicates=recipients.filter(p=>p.duplicate);
  const person=p=>esc(p.name)+(p.lab_id?' · '+esc(labname(p.lab_id)):'');
  const buttonText=mail?(board?t('確認發布並寄信給 ','Publish and email '):t('確認寄信給 ','Email '))+preview.valid+t(' 人',' people'):
   t('確認發布給 ','Publish to ')+preview.total+t(' 人',' people');
  const noMail=mail&&!preview.valid;
  const body='<div class="bulletin-preview"><dl>'+
   line(t('標題','Title'),'<strong>'+esc(row.title)+'</strong>')+
   line(t('內文','Message'),msg(row,esc))+
   line(t('通知對象','Audience'),esc(targetText(row.targets))+
    '<br><strong>'+t('合併後共 ','Unique recipients · ')+preview.total+t(' 人','')+'</strong>'+
    (mail?' · '+t('可寄送 ','Deliverable · ')+preview.valid+t(' 人','')+' · '+t('無效信箱 ','Invalid addresses · ')+preview.invalid:'')+
    (mail&&duplicates.length?' · '+t('略過重複信箱 ','Duplicate addresses skipped · ')+duplicates.length:'')+
    (mail&&invalid.length?'<p class="bulletin-warning">'+invalid.map(person).join(t('、',', '))+'</p>':'')+
    '<details><summary>'+t('核對名單','Review recipients')+'</summary><ul class="bulletin-results">'+recipients.map(p=>'<li>'+person(p)+(mail&&!p.valid?' · '+t('無效信箱','Invalid address'):mail&&p.duplicate?' · '+t('重複信箱','Duplicate address'):'')+'</li>').join('')+'</ul></details>')+
   (board?line(t('布告欄','Board'),(row.pinned?t('置頂','Pinned')+' · ':'')+(row.expires_at?t('下架時間','Expires')+' '+dateTime(row.expires_at):t('未設定下架時間','No expiration'))):'')+
   '</dl><div class="bulletin-channels">'+(board?chip('✓ '+t('張貼至布告欄','Post to board')):'')+(mail?chip('✓ '+t('寄送電子郵件','Send email')):'')+'</div></div>'+
   (mail?'<p class="note">'+t('主旨與標題相同。每人分開寄送，已寄出的郵件無法收回。','The title is the subject. Each recipient gets a separate email. Sent messages cannot be recalled.')+'</p>':'')+
   (blocked?'<p class="bulletin-warning">'+blocked+'</p>':'')+
   (noMail?'<p class="bulletin-warning">'+t('沒有可寄送的信箱，請返回編輯。','No deliverable addresses. Please edit the audience.')+'</p>':'')+
   (mail&&!blocked&&!noMail?tick('verified','1',t('已核對通知對象、人數與無效信箱','I checked the recipients, count and invalid addresses'),false,esc):'')+
   '<p class="note" data-test-status role="status"></p>';
  modal(t('發布前確認','Confirm publication'),body,async()=>{
   editable();
   if(stale)throw Error('campaign_preview_stale');
   if(testing||blocked||noMail)throw Error('campaign_no_email');
   if(mail&&!form.elements.verified?.checked)throw Error('confirmation_required');
   foot.dataset.locked='1';
   try{await run('send_campaign',{...ref(row),token:preview.token,confirm:true});}catch(e){
    delete foot.dataset.locked;
    if(['preview_stale','stale_request'].includes(e.message)){
     stale=true;submit.dataset.stale='1';
     if(form.elements.verified){form.elements.verified.checked=false;form.elements.verified.disabled=true;}
     await refresh();
     throw Error('campaign_preview_stale');
    }
    throw e;
   }
  });
  const {form,submit,foot}=footer(buttonText);let testing=false,stale=false;
  submit.dataset.bulletin='confirm';
  submit.disabled=mail||!preview.total;
  if(form.elements.verified)form.elements.verified.onchange=()=>{submit.disabled=testing||!form.elements.verified.checked;};
  toolbar(foot,t('返回編輯','Back to edit'),'back',async()=>{compose(stale?find(row.id):row);});
  if(mail){
   const test=toolbar(foot,t('寄測試信給自己','Send me a test'),'test',async()=>{
    editable();if(stale)throw Error('campaign_preview_stale');testing=true;
    if(form.elements.verified)form.elements.verified.disabled=true;
    const info=form.querySelector('[data-test-status]');
    try{
     await run('test_campaign',ref(row));
     test.dataset.submitted='1';
     info.textContent=t('已安排測試信，請到自己的收件匣確認。','Test email queued. Check your own inbox.');
     await refresh();
    }finally{testing=false;if(form.elements.verified)form.elements.verified.disabled=false;}
   });
   test.disabled=!!blocked||['pending','sending','accepted','unknown'].includes(row.test_status);
   if(row.test_status)form.querySelector('[data-test-status]').textContent=t('測試信','Test email')+' · '+statusText(t,row.test_status);
  }
 }
 async function previewDraft(id){
  const row=find(id),{run,me}=get(),owner=me().id;
  if(!row.title||!row.body){compose(row);dialog().querySelector('form').reportValidity();return;}
  const preview=await run('preview_campaign',ref(row));
  if(get().state.page==='bulletins'&&get().me()?.id===owner&&!dialog().open)confirmDraft(row,preview);
 }
 function record(id){
  const row=find(id),{t,esc,modal}=get();
  const results=row.results||[];
  modal(t('發布紀錄','Publication record'),'<div class="bulletin-record"><dl>'+
   line(t('發布人','Published by'),esc(row.author_name))+
   line(t('發布時間','Published'),dateTime(row.published_at))+
   line(t('發布方式','Channels'),modes(t).find(x=>x[0]===row.mode)?.[1]||'')+
   line(t('原始標題','Original title'),esc(row.title))+
   line(t('原始內文','Original message'),msg(row,esc))+
   line(t('通知對象','Audience'),esc(targetText(row.targets))+' · '+(row.stats?.total??results.length)+t(' 人',' people'))+
   (hasMail(row)?line(t('寄送結果','Result'),tally(t,row.stats)):'')+'</dl>'+
   (results.length?'<ul class="bulletin-results">'+results.map(x=>'<li><strong>'+esc(x.name)+'</strong> '+(hasMail(row)?statusText(t,x.status):'')+
    (x.error==='duplicate_address'?' · '+t('重複信箱','Duplicate address'):x.error==='recipient_changed'?' · '+t('對象或權限已變更','Recipient or access changed'):'')+
    (x.sent_at?' · '+dateTime(x.sent_at):'')+(x.attempts?' · '+t('嘗試 ','Attempts · ')+x.attempts+t(' 次',''):'')+'</li>').join('')+'</ul>':'')+
   (row.stats?.unknown?'<p class="note">'+t('結果未確認的信件可能已寄出，請先核對，不列入重寄。','Unconfirmed messages may have been delivered. They cannot be retried here.')+'</p>':'')+'</div>');
  dialog().classList.add('wide-dialog');
 }
 function retry(id){
  const row=find(id),{t,esc,modal,run}=get(),failed=(row.results||[]).filter(r=>r.status==='failed');
  if(!row.stats?.failed||row.stats.failed!==failed.length)throw Error('campaign_failed_only');
  const blocked=ready();
  modal(t('重寄失敗項目','Retry failed emails'),'<h3>'+esc(row.title)+'</h3><p>'+t('只重寄明確失敗的信件。已接受或結果未確認的信件不重寄。','Only definite failures will be retried. Accepted or unconfirmed messages are excluded.')+'</p>'+
   '<ul class="bulletin-results">'+failed.map(r=>'<li>'+esc(r.name)+'</li>').join('')+'</ul>'+
   (blocked?'<p class="bulletin-warning">'+blocked+'</p>':''),async()=>{
    editable();if(blocked)throw Error('mail_not_configured');
    try{await run('retry_campaign',{...ref(row),confirm:true,failed_ids:failed.map(r=>r.id)});}
    catch(e){if(e.message==='preview_stale'){retrySubmit.dataset.stale='1';await get().refresh();throw Error('campaign_retry_stale');}throw e;}
   });
  const retrySubmit=footer(t('確認重寄 ','Retry ')+row.stats.failed+t(' 封',' emails')).submit;
  retrySubmit.disabled=!!blocked;
 }
 function updatePost(id,remove){
  const row=activePost(id),{t,esc,modal,run}=get();
  modal(remove?t('撤下公告','Remove announcement'):t('編輯公告','Edit announcement'),
   '<p class="note">'+t('只修改布告欄，已寄出的郵件不變。需要更正時請另寄更正信。','Only the board will change. Sent emails are unaffected. Send a separate correction if needed.')+'</p>'+
   (remove?'<h3>'+esc(row.title)+'</h3>':contents(row)+boardFields(row)),
   async f=>{
    editable();await run(remove?'unpublish_bulletin':'save_bulletin',{...ref(row),...(!remove?readBody(f,true):{})});
   });
  footer(remove?t('確認撤下','Confirm removal'):t('儲存公告','Save announcement'));
 }
 async function action(key,id){
  switch(key){
   case 'bulletin-history':history();break;
   case 'campaign-new':compose();break;
   case 'campaign-edit':compose(find(id));break;
   case 'campaign-preview':await previewDraft(id);break;
   case 'campaign-record':record(id);break;
   case 'campaign-retry':retry(id);break;
   case 'campaign-correct':{
    const row=find(id);
    compose({mode:'mail',title:(get().t('更正','Correction')+' · '+row.title).slice(0,120),body:row.body,targets:row.targets});break;
   }
   case 'bulletin-edit':updatePost(id,false);break;
   case 'bulletin-remove':updatePost(id,true);break;
   default:return false;
  }
  return true;
 }
 return {canManage,home,view,action};
}
