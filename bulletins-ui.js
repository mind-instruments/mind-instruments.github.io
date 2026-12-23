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
const qualificationLabels=t=>[['assisted',t('代工','Assisted only')],['basic',t('一般','Standard')],['advanced',t('進階','Advanced')]];
const supportsLevels=groups=>['assisted','basic','advanced'].every(k=>groups?.instrument_levels?.includes(k));
const selectedLevels=(targets,id)=>targets?.instrument_levels?.find(x=>x.instrument_id===id)?.levels;
const restricted=targets=>targets?.instrument_levels?.some(x=>x.levels.length<3);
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
   ...(targets.instrument_ids||[]).map(id=>{
    const levels=selectedLevels(targets,id);
    const selected=qualificationLabels(t).filter(([k])=>!levels||levels.includes(k)).map(([,label])=>label);
    return machine(id)+' '+t('使用者','users')+' ('+selected.join(' / ')+')';
   }),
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
    '<div class="bulletin-actions">'+button(t('＋ 新增公告','＋ New announcement'),'campaign-new','','')+
    (d.campaign_groups.instrument_ids.length&&supportsLevels(d.campaign_groups)?button(t('群組發信','Group email'),'campaign-group-mail','','secondary'):'')+'</div>')+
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
 function machines(row,quick){
  const {d,t,esc}=get(),groups=d.campaign_groups,ids=groups.instrument_ids,a=row.targets||{};
  if(!ids.length)return '';
  if(!supportsLevels(groups))return '<p class="bulletin-warning">'+t('儀器權限篩選尚未就緒，請重新整理後再試。','Refresh before selecting instrument permissions.')+'</p>';
  const labels=qualificationLabels(t);
  const cards=ids.map(id=>{
   const name=d.instruments.find(i=>i.id===id)?.name||id,chosen=a.instrument_ids?.includes(id),levels=selectedLevels(a,id);
   return '<div class="bulletin-machine">'+tick('instrument_ids',id,name,chosen,esc)+
    '<fieldset class="bulletin-levels"'+(chosen?'':' disabled hidden')+'>'+
      '<legend>'+esc(name)+' · '+t('使用權限','User permissions')+'</legend>'+
      '<div>'+tick('all_levels','1',t('全選','Select all'),false,esc)+
      labels.map(([value,label])=>tick('instrument_level',value,label,!levels||levels.includes(value),esc)).join('')+'</div>'+
      '<small class="bulletin-warning" role="alert" hidden>'+t('請至少勾選一種權限，或取消選取這台儀器。','Select at least one permission or uncheck this instrument.')+'</small></fieldset></div>';
  }).join('');
  return '<details class="bulletin-group" data-choices="instrument_ids"'+(quick||a.instrument_ids?.length?' open':'')+'>'+
   '<summary>'+t('儀器使用者','Instrument users')+' <small data-count></small></summary>'+
   '<p class="note">'+t('勾選儀器後，可分別選擇有效的使用權限。各台儀器預設全選。','Choose instruments, then select valid user permissions for each. All are selected by default.')+'</p>'+
   (ids.length>6?'<input type="search" placeholder="'+t('搜尋儀器','Find instrument')+'" aria-label="'+t('搜尋儀器','Find instrument')+'">':'')+
   '<div class="bulletin-machines">'+cards+'</div></details>';
 }
 function bindMachines(form){
  const {t}=get(),boxes=form.querySelectorAll('.bulletin-machine');
  const message=t('請至少勾選一種使用權限。','Select at least one permission.');
  for(const card of boxes){
   const parent=card.querySelector('[name=instrument_ids]'),panel=card.querySelector('fieldset');
   const all=panel.querySelector('[name=all_levels]'),items=[...panel.querySelectorAll('[name=instrument_level]')];
   function sync(){
    const n=items.filter(x=>x.checked).length;
    panel.hidden=panel.disabled=!parent.checked;
    all.checked=n===items.length;all.indeterminate=n>0&&n<items.length;
    panel.querySelector('.bulletin-warning').hidden=!!n;
    all.setCustomValidity(n||!parent.checked?'':message);
   }
   all.addEventListener('change',()=>{for(const item of items)item.checked=all.checked;});
   card.addEventListener('change',sync);
   sync();
  }
  form.addEventListener('invalid',e=>{
   if(!e.target.closest('.bulletin-machine'))return;
   const g=e.target.closest('details');g.open=true;
   const search=g.querySelector('[type=search]');
   if(search){search.value='';search.dispatchEvent(new Event('input'));}
  },true);
 }
 function audience(row,quick){
  const {d,esc,t,labname}=get(),groups=d.campaign_groups,a=row.targets||{};
  const list=(name,label,entries)=>!entries.length?'':'<details class="bulletin-group" data-choices="'+name+'"'+(a[name]?.length?' open':'')+'><summary>'+label+' <small data-count></small></summary>'+
    (entries.length>6?'<input type="search" placeholder="'+t('搜尋名稱','Search by name')+'" aria-label="'+label+'">':'')+
    '<div class="bulletin-list">'+entries.map(([id,title])=>tick(name,id,title,a[name]?.includes(id),esc)).join('')+'</div></details>';
  if(quick)return '<fieldset class="bulletin-scope"><legend>'+t('收件對象','Recipients')+'</legend>'+machines(row,true)+
   '<small class="note">'+t('同時符合多台儀器的使用者只收一封信。','Users matching multiple instruments receive one email.')+'</small></fieldset>';
  return '<fieldset class="bulletin-scope"><legend>'+t('通知對象','Audience')+'</legend>'+
   '<p class="note">'+t('各組對象合併後去重。權限篩選只套用於儀器使用者，其他勾選對象會一併加入。','Groups are combined without duplicates. Permissions filter instrument users only. Other selected groups are included separately.')+'</p>'+
   (groups.all?tick('all','1',t('全體已核准且啟用的使用者','All approved active users'),a.all,esc):'')+
   machines(row,false)+
   (groups.instrument_ids.length?'<details class="bulletin-group" data-booking-audience'+(a.bookings?.length?' open':'')+'><summary>'+t('時段內的預約者','Bookers during a time range')+' <small data-range-count></small></summary>'+
    '<p class="note">'+t('台北時間，含與時段重疊的已核准、使用中及已完成預約。','Taipei time. Includes overlapping approved, in-use and completed bookings.')+'</p>'+
    '<div data-booking-list></div><button type="button" class="btn secondary small" data-add-range>'+t('＋ 新增時段','＋ Add time range')+'</button></details>':'')+
   list('lab_ids',t('實驗室','Labs'),groups.lab_ids.map(id=>[id,labname(id)]))+
   list('user_ids',t('個人','People'),(d.campaign_members||[]).map(u=>[u.id,u.name+(u.lab_id?' · '+labname(u.lab_id):'')]))+'</fieldset>';
 }
 function bindAudience(form,row){
  const {d,t,options,field}=get();
  bindMachines(form);
  for(const group of form.querySelectorAll('[data-choices]')){
   const counter=group.querySelector('[data-count]');
   const update=()=>{const n=group.querySelectorAll('input[name="'+group.dataset.choices+'"]:checked').length;counter.textContent=n?' · '+n:'';};
   group.addEventListener('change',update);update();
   const search=group.querySelector('[type=search]');
   if(search)search.oninput=()=>{
    for(const x of group.querySelectorAll('.bulletin-list label,.bulletin-machine')){
     const label=x.querySelector(':scope>.bulletin-check')||x;
     x.hidden=!label.textContent.toLowerCase().includes(search.value.trim().toLowerCase());
    }
   };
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
 function readTargets(f,form){
  const starts=f.getAll('range_start'),ends=f.getAll('range_end');
  const instrument_ids=f.getAll('instrument_ids'),instrument_levels=[];
  for(const card of form.querySelectorAll('.bulletin-machine')){
   const parent=card.querySelector('[name=instrument_ids]');
   if(!parent.checked)continue;
   const levels=[...card.querySelectorAll('[name=instrument_level]:checked')].map(x=>x.value);
   if(!levels.length)throw Error('campaign_empty');
   if(levels.length<3)instrument_levels.push({instrument_id:parent.value,levels});
  }
  if(instrument_ids.length&&!supportsLevels(get().d.campaign_groups))throw Error('stale_request');
  return {all:f.has('all'),instrument_ids,instrument_levels,lab_ids:f.getAll('lab_ids'),user_ids:f.getAll('user_ids'),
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
 function templates(){
  const {d,t,me,field,esc}=get();
  if(!Array.isArray(d.campaign_templates))return '';
  const action=(id,label)=>'<button type="button" class="btn secondary small" data-template="'+id+'">'+label+'</button>';
  return '<section class="bulletin-templates">'+
   field(t('常用信件範本','Message templates'),'<select name="template_id"></select>')+
   '<div class="bulletin-actions">'+action('apply',t('套用範本','Apply template'))+action('new',t('另存為範本','Save as template'))+
    action('update',t('更新範本','Update template'))+action('delete',t('刪除','Delete'))+'</div>'+
   '<fieldset data-template-panel disabled hidden><p class="note" data-template-note></p><div data-template-fields>'+
    field(t('範本名稱','Template name'),'<input name="template_name" maxlength="60">')+
    (me().role==='system_admin'?tick('template_shared','1',t('分享給其他管理者','Share with other managers'),false,esc):'')+'</div>'+
    '<div class="bulletin-actions">'+action('cancel',t('取消','Cancel'))+action('confirm','')+'</div>'+
    '</fieldset><small role="status" data-template-status></small></section>';
 }
 function bindTemplates(form){
  const root=form.querySelector('.bulletin-templates');
  if(!root)return;
  const {t,options,run,refresh,err}=get();
  const btn=id=>root.querySelector('[data-template="'+id+'"]');
  const getField=key=>form.elements.namedItem(key);
  const input=getField('template_id'),name=getField('template_name'),share=getField('template_shared');
  const title=getField('title'),body=getField('body'),panel=root.querySelector('[data-template-panel]');
  const status=root.querySelector('[data-template-status]');
  let list=[],active=null,busy=false;
  const selected=()=>list.find(x=>x.id===input.value);
  const tell=(value,bad=false)=>{status.textContent=value;status.classList.toggle('bulletin-warning',bad);};
  const close=()=>{
   active=null;panel.hidden=panel.disabled=true;input.disabled=false;
   btn('apply').disabled=!selected();
   btn('new').disabled=false;
   btn('update').disabled=btn('delete').disabled=false;
   btn('update').hidden=btn('delete').hidden=!selected()?.editable;
  };
  const populate=(id='')=>{
   list=get().d.campaign_templates||[];
   input.innerHTML=options([['',t('選擇範本','Select a template')],...list.map(x=>[x.id,x.name+(x.shared?t(' · 共用',' · Shared'):'')])],id);
   close();
  };
  populate();
  const use=x=>{
   title.value=x.title;body.value=x.body;
   close();tell(t('已套用標題與內文，收件對象不變。','Title and message applied. Recipients are unchanged.'));
  };
  const intents={
   new:[t('儲存目前的標題與內文，不含收件對象。','Save the current title and message without recipients.'),t('確認儲存','Save template')],
   update:[t('用目前的標題與內文更新所選範本。','Update the selected template with the current title and message.'),t('確認更新','Confirm update')],
   apply:[t('套用後會取代目前的標題與內文。','This replaces the current title and message.'),t('確認取代','Confirm replacement')],
   delete:[t('刪除後無法復原。已儲存的草稿及寄信紀錄會保留。','Deletion is permanent. Drafts and sent messages are retained.'),t('確認刪除','Confirm deletion')]
  };
  function begin(kind){
   const x=selected(),save=kind==='update'||kind==='new';
   if(kind!=='new'&&!x||busy||active)return;
   if(kind==='apply'&&!title.value.trim()&&!body.value.trim()){use(x);return;}
   if(save&&(!title.value.trim()||!body.value.trim())){
    tell(t('請先填寫標題與內文。','Enter a title and message first.'),true);
    (title.value.trim()?body:title).focus();return;
   }
   active=kind;tell('');
   panel.hidden=panel.disabled=false;
   input.disabled=true;
   for(const action of Object.keys(intents))btn(action).disabled=true;
   root.querySelector('[data-template-note]').textContent=intents[kind][0];
   btn('confirm').textContent=intents[kind][1];btn('confirm').classList.toggle('danger',kind==='delete');
   root.querySelector('[data-template-fields]').hidden=!save;
   name.value=kind==='new'?title.value.trim().slice(0,name.maxLength):x.name;
   if(share)share.checked=kind==='update'&&!!x.shared;
   if(save){name.focus();name.select();}else btn('cancel').focus();
  }
  async function commit(){
   if(busy||!active)return;
   const x=selected(),kind=active;
   if(kind==='apply'){use(x);return;}
   const remove=kind==='delete';
   if(!remove&&(!name.value.trim()||!title.value.trim()||!body.value.trim())){
    tell(t('請填寫範本名稱、標題與內文。','Enter the template name, title and message.'),true);return;
   }
   busy=true;panel.disabled=true;tell('');
   try{
    editable();
    const value=remove?ref(x):{...(kind==='new'?{}:ref(x)),name:name.value.trim(),title:title.value.trim(),body:body.value.trim(),shared:!!share?.checked};
    const result=await run(remove?'delete_campaign_template':'save_campaign_template',value);
    await refresh();populate(remove?'':result.id);
    tell(remove?t('範本已刪除。','Template deleted.'):t('範本已儲存。','Template saved.'));
   }catch(e){
    panel.disabled=false;
    if(e.message==='stale_request'){await refresh().catch(()=>{});populate();}
    tell(err(e),true);
   }finally{busy=false;}
  }
  input.onchange=()=>{close();tell('');};
  for(const kind of Object.keys(intents))btn(kind).onclick=()=>begin(kind);
  btn('cancel').onclick=()=>{close();tell('');};
  btn('confirm').onclick=commit;
  name.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();commit();}};
  form.addEventListener('submit',e=>{
   if(!active&&!busy)return;
   e.preventDefault();e.stopImmediatePropagation();
   tell(t('請先確認或取消範本操作。','Confirm or cancel the template action first.'),true);
   root.scrollIntoView({block:'nearest'});
  },true);
 }
 function compose(row={},quick=false){
  editable();
  const {t,esc,modal,run,refresh}=get();
  let draft=row.id?ref(row):{},intent='preview';
  if((quick||row.targets?.instrument_ids?.length)&&!supportsLevels(get().d.campaign_groups))throw Error('stale_request');
  const method=modes(t).map(([key,title])=>'<label><input type="radio" name="mode" value="'+key+'"'+((row.mode||'board')===key?' checked':'')+'><span>'+title+'</span></label>').join('');
  const channel=quick?'<input type="hidden" name="mode" value="mail">':'<fieldset class="bulletin-modes"><legend>'+t('發布方式','Channels')+'</legend>'+method+'</fieldset>';
  modal(quick?t('群組發信','Group email'):row.id?t('編輯草稿','Edit draft'):t('新增公告','New announcement'),
   '<div class="bulletin-form">'+channel+(quick?audience(row,true):'')+
   templates()+contents(row,true)+boardFields(row)+(quick?'':audience(row,false))+'</div>',async f=>{
    editable();
    const mode=f.get('mode'),payload={...draft,mode,...readBody(f,mode!=='mail'),targets:readTargets(f,form)};
    if(quick&&!payload.targets.instrument_ids.length)throw Error('campaign_empty');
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
    if(box.open&&box.contains(form))confirmDraft({...payload,...draft},preview,quick);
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
  form.addEventListener('change',sync);sync();bindAudience(form,row);bindTemplates(form);
  submit.dataset.bulletin='preview';
 }
 function confirmDraft(row,preview,quick=false){
  editable();if(row.id!==preview.id||row.revision!==preview.revision)throw Error('stale_request');
  const {t,esc,labname,modal,run,refresh}=get(),mail=hasMail(row),board=hasBoard(row);
  if(restricted(row.targets)){
   const current=find(row.id);
   if(!supportsLevels(get().d.campaign_groups)||current.revision!==row.revision||row.targets.instrument_levels.some(x=>{
    const saved=selectedLevels(current.targets,x.instrument_id);
    return !saved||saved.length!==x.levels.length||x.levels.some(level=>!saved.includes(level));
   }))throw Error('campaign_preview_stale');
  }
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
  toolbar(foot,t('返回編輯','Back to edit'),'back',async()=>{compose(stale?find(row.id):row,quick);});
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
   case 'campaign-group-mail':{
    const ids=get().d.campaign_groups?.instrument_ids||[];
    if(!ids.length)throw Error('forbidden');
    compose({mode:'mail',targets:{instrument_ids:ids.length===1?ids:[]}},true);break;
   }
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
