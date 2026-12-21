const keys=['view_access','take_access'];

export function accessFields(c,record,position=false,quantity=false){
 const {t,field,options}=c;
 const modes=[
  ['original',quantity&&!record?t('預設權限','Default access'):position?t('沿用針盒設定','Inherit box rules'):t('沿用原有規則','Use existing rules')],
  ['all',t('所有使用者','All users')],['labs',t('指定實驗室或單位','Selected labs or units')],
  ['users',t('指定使用者','Selected users')],['managers',t('僅限管理者','Managers only')]
 ];
 const fields=keys.map(key=>{
  const title=key==='view_access'?t('查看權限','View access'):t('領用權限','Sign-out access');
  return '<div class="box-access-set">'+field(title,'<select name="'+key+'">'+options(modes,record?.[key]?.mode||'original')+'</select>')+
    '<div data-pick="'+key+'" hidden><input type="search" class="search" aria-label="'+title+' '+t('搜尋','Search')+'"><small role="status"></small><div class="box-members"></div></div></div>';
 }).join('');
 return '<div class="form-grid box-access">'+fields+'</div><p class="note">'+
   (quantity?t('領用包含查看。各品項分別授權，帳號仍須具備領用資格。','Sign-out includes viewing. Access is independent for each item and account eligibility still applies.'):t('領用包含查看。指定的領用範圍會取代原格位授權，帳號仍須具備領用資格。','Sign-out includes viewing. A selected scope replaces the position grants. Account eligibility still applies.'))+'</p>';
}

export function bindAccessFields({d,t,esc},record){
 const form=document.querySelector('#dialog form');
 if(form?.elements?.view_access?.tagName!=='SELECT')return;
 const choices={
  labs:d.labs.map(l=>[l.id,l.name,'']),
  users:d.users.filter(u=>u.lab_id&&u.status==='approved'&&!u.blacklisted_at).map(u=>[u.id,u.name,d.labs.find(l=>l.id===u.lab_id)?.name||''])
 };
 for(const key of keys){
  const mode=form.elements[key],picker=form.querySelector('[data-pick="'+key+'"]');
  const search=picker.querySelector('input'),status=picker.querySelector('small'),list=picker.querySelector('.box-members');
  const selected={users:new Set(),labs:new Set()};
  const old=record?.[key];
  if(selected[old?.mode])selected[old.mode]=new Set(old.ids);
  function filter(){
   const query=search.value.trim().toLowerCase();
   for(const label of list.querySelectorAll('label'))label.hidden=!label.textContent.toLowerCase().includes(query);
   const count=selected[mode.value].size;
   status.textContent=count?t('已選 '+count+' 項',count+' selected'):t('請至少勾選一項。','Choose at least one.');
  }
  function render(){
   const type=mode.value,legacy=form.querySelector('[data-legacy-grants]');
   if(key==='take_access'&&legacy)legacy.hidden=type!=='original'||legacy.hasAttribute('data-inherited-policy');
   picker.hidden=!choices[type];
   list.replaceChildren();search.value='';
   if(picker.hidden)return;
   search.placeholder=type==='labs'?t('搜尋實驗室或單位','Find a lab or unit'):t('搜尋姓名或單位','Find a user or unit');
   const rows=choices[type].slice();
   for(const id of selected[type])if(!rows.some(x=>x[0]===id))rows.push([id,t('原指定對象（目前不在清單中）','Previously selected, currently unavailable'),'']);
   list.innerHTML=rows.map(([id,name,lab])=>'<label class="check-row"><input type="checkbox" name="'+key+'_'+type+'" value="'+esc(id)+'" '+(selected[type].has(id)?'checked':'')+'><span>'+esc(name)+(lab?'<small>'+esc(lab)+'</small>':'')+'</span></label>').join('');
   filter();
  }
  list.onchange=event=>{
   const entry=event.target,ids=selected[mode.value];
   if(entry.checked)ids.add(entry.value);else ids.delete(entry.value);
   filter();
  };
  mode.onchange=render;search.oninput=filter;render();
 }
}

export function accessArgs(form,record){
 const args={};
 for(const key of keys){
  const mode=form.get(key);
  if(mode===null)continue;
  if(mode==='original'){
   if(record?.[key])args[key]=null;
   continue;
  }
  const ids=form.getAll(key+'_'+mode);
  if((mode==='labs'||mode==='users')&&!ids.length)throw Error('invalid_box_access');
  args[key]={mode,ids};
 }
 return args;
}
