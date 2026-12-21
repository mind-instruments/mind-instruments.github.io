import {categoriesFor} from './consumables.js';
import {accessFields,accessArgs,bindAccessFields} from './box-access-ui.js';

const pendingId='__unclassified__';
const unitFor=category=>category.id==='substrate'?'片':'個';
const nameFor=(category,t)=>{
 const label={靶材:'Targets',基板:'Substrates',針盒:'Boxes'}[category.name];
 return label&&typeof label==='string'?t(category.name,label):category.name;
};
function categoryRow(category,{t,options,esc}){
 const id=category?.id,kind=category?.kind||'quantity';
 const kindOptions=[['quantity',t('按數量管理','Quantity')],['box',t('針盒格位管理','Box positions')]];
 return '<div class="stock-category-row" data-category-id="'+esc(id||'')+'">'+
  '<input name="category_name" maxlength="60" value="'+esc(category?.name||'')+'" aria-label="'+t('類別名稱','Category name')+'" placeholder="'+t('類別名稱','Category name')+'" required>'+
  '<select name="category_kind" aria-label="'+t('管理方式','Tracking')+'" '+(id?'disabled':'')+'>'+options(kindOptions,kind)+'</select>'+
  '<div><button type="button" data-category-step="-1" aria-label="'+t('上移','Move up')+'">↑</button><button type="button" data-category-step="1" aria-label="'+t('下移','Move down')+'">↓</button>'+
  (id?'':'<button type="button" data-category-remove aria-label="'+t('移除此項','Remove row')+'">×</button>')+'</div></div>';
}
export function categoryEditor(current,c){
 const rows=current?categoriesFor(current):[],{t}=c;
 return '<section class="instrument-policy stock-editor"><div><h3>'+t('耗材類別','Consumable categories')+
  '</h3><button type="button" class="btn secondary small" data-category-add>'+t('＋ 新增類別','＋ New category')+'</button></div>'+
  '<div class="stock-category-list" data-quantity-only="'+(current?.id==='pld')+'">'+rows.map(r=>categoryRow(r,c)).join('')+'</div>'+
  '<p class="note">'+t('每台儀器可設一個針盒格位類別。重新命名會保留原有庫存、權限與紀錄。','One box-layout category per instrument. Renaming preserves inventory, permissions and history.')+'</p></section>';
}
export function bindCategoryEditor(form,c){
 const list=form.querySelector('.stock-category-list'),add=form.querySelector('[data-category-add]');
 function update(){
  const rows=[...list.children],hasBox=list.dataset.quantityOnly==='true'||rows.some(r=>r.querySelector('select').value==='box');
  for(const [i,r] of rows.entries()){
   const select=r.querySelector('select');
   select.querySelector('[value="box"]').disabled=hasBox&&select.value!=='box';
   r.querySelector('[data-category-step="-1"]').disabled=i===0;
   r.querySelector('[data-category-step="1"]').disabled=i===rows.length-1;
  }
  add.disabled=rows.length>=40;
 }
 add.onclick=()=>{
  list.insertAdjacentHTML('beforeend',categoryRow(null,c));update();
  list.lastElementChild.querySelector('input').focus();
 };
 list.onchange=update;
 list.onclick=e=>{
  const btn=e.target.closest('button');if(!btn)return;
  const row=btn.closest('.stock-category-row');
  if(btn.hasAttribute('data-category-remove')){row.remove();add.focus();}
  else if(btn.dataset.categoryStep==='-1')row.previousElementSibling?.before(row);
  else row.nextElementSibling?.after(row);
  update();
  if(row.isConnected)row.querySelector('input').focus();
 };
 update();
}
export function categoryArgs(form){
 const rows=[...form.querySelectorAll('.stock-category-row')].map(r=>({
  ...(r.dataset.categoryId?{id:r.dataset.categoryId}:{}),
  name:r.querySelector('input').value.trim(),kind:r.querySelector('select').value
 }));
 if(rows.some(r=>!r.name)||new Set(rows.map(r=>r.name.toLowerCase())).size!==rows.length)throw Error('invalid_category');
 return {consumable_categories:rows};
}
export function categoryNames(instrument,{t,esc}){
 return categoriesFor(instrument).map(category=>esc(nameFor(category,t))).join(' · ')||'—';
}
const categories=c=>categoriesFor(c.d.instruments.find(i=>i.id===c.state.instrument));
const scope=(c,category)=>({instrument_id:c.state.instrument,category_id:category.id,expected_unit_revision:c.me().unit_revision??0});
const inScope=(row,context)=>row.instrument_id===context.instrument_id&&row.category_id===context.category_id;
function inventory(c){
 const list=categories(c);
 const unclassified=c.management()&&!list.some(r=>r.kind==='box')?c.d.probe_tables.filter(r=>r.instrument_id===c.state.instrument&&!r.stock_item_id&&!r.category_id&&c.labAccess(c.me(),r.lab_id)):[];
 const visible=unclassified.length?[...list,{id:pendingId,name:c.t('待歸類','Unclassified'),kind:'legacy'}]:list;
 if(c.state.stockInstrument!==c.state.instrument){c.state.stockInstrument=c.state.instrument;c.state.stockCategory=null;}
 const active=visible.find(r=>r.id===c.state.stockCategory)||visible[0];
 c.state.stockCategory=active?.id;
 return {visible,active,unclassified};
}
function categoryTabs(c,visible,active){
 const {esc,t}=c;
 if(visible.length===1&&active.kind==='box'&&active.name==='針盒')return '';
 return '<nav class="stock-tabs" aria-label="'+t('耗材類別','Consumable categories')+'">'+visible.map(cat=>
  '<button data-action="stock-category" data-id="'+esc(cat.id)+'" aria-pressed="'+(cat.id===active.id)+'">'+esc(nameFor(cat,t))+'</button>').join('')+'</nav>';
}
function actions(c,category){
 const {t,esc}=c,n=esc(nameFor(category,t));
 return {
  create:t('新增'+n,'Add '+n),edit:t('編輯'+n,'Edit '+n),
  receive:t('入庫','Receive'),take:t('領用'+n,'Take '+n),count:t('盤點','Stocktake'),
  classify:t('歸類','Classify'),title:t(n+'庫存',n+' inventory'),log:t(n+'領用紀錄',n+' withdrawals')
 };
}
const itemLab=(c,id)=>id?c.esc(c.labname(id)):c.t('中心共用','Center stock');
function stockCard(c,category,item){
 const {button,management,esc,t}=c,a=actions(c,category),edit=management()&&item.can_manage;
 const moves=edit?button(a.edit,'stock-edit',item.id)+button(a.receive,'stock-receive',item.id)+button(a.count,'stock-count',item.id):'';
 return '<article class="stock-item" data-item="'+esc(item.id)+'">'+
  '<div class="stock-item-head"><div><h3>'+esc(item.name)+'</h3><small>'+itemLab(c,item.lab_id)+'</small></div>'+
  '<strong class="stock-quantity" data-qty="'+item.quantity+'">'+item.quantity.toLocaleString()+' <small>'+esc(item.unit)+'</small></strong></div>'+
  (item.notes?'<p>'+esc(item.notes)+'</p>':'')+
  '<div class="card-actions">'+moves+(item.can_take?button(item.quantity?a.take:t('已用罄','Out of stock'),'stock-take',item.id,'small',item.quantity?'':'disabled'):edit?'':'<small>'+t('僅可查看','View only')+'</small>')+'</div></article>';
}
function ledger(c,items,events,category){
 const {t,esc,fmt,username}=c,a=actions(c,category);
 const catalog=new Map(items.map(i=>[i.id,i]));
 const names={...a,create:t('建立','Created'),edit:t('編輯','Edited'),take:t('領用','Withdrawn')};
 const rows=events.map(x=>{
  const item=catalog.get(x.item_id),unit=esc(x.unit||item?.unit||'');
  const who=x.actor_name||username(x.user_id);
  return '<li><div><strong>'+esc(x.name||item?.name||'—')+'</strong><small>'+esc(who)+' · '+esc(fmt(x.created_at))+'</small>'+
   (x.notes?'<small>'+esc(x.notes)+'</small>':'')+'</div><div><span>'+names[x.kind]+(x.kind==='edit'?'':' '+x.quantity+' '+unit)+'</span>'+
   '<small>'+x.before+' → '+x.after+' '+unit+'</small></div></li>';
 });
 return rows.length?'<ul class="stock-history">'+rows.join('')+'</ul>':c.empty();
}
function quantityView(c,category){
 const {panel,t,d}=c,context=scope(c,category),a=actions(c,category);
 const items=(d.stock_items||[]).filter(row=>inScope(row,context));
 const events=(d.stock_events||[]).filter(row=>inScope(row,context)).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));
 const taken=events.filter(x=>x.kind==='take');
 return '<div class="stock-body">'+panel(a.title,items.length?'<div class="stock-cards">'+items.map(item=>stockCard(c,category,item)).join('')+'</div>':c.empty())+
  panel(a.log,ledger(c,items,taken,category))+(c.management()?panel(t('庫存異動','Stock movements'),ledger(c,items,events.filter(x=>x.kind!=='take'),category)):'')+'</div>';
}
function unclassifiedView(c,tables){
 const {t,d,esc,panel,button}=c;
 const content=tables.map(sheet=>{
  const rows=d.probes.filter(p=>p.table_id===sheet.id);
  const n=rows.filter(p=>p.status==='available'&&(!p.condition||p.condition==='good')).length;
  const controls=sheet.status==='draft'?button(t('預覽並發佈','Review & publish'),'publish-sheet',sheet.id):
    button(t('確認歸類','Assign category'),'stock-classify',sheet.id,'small');
  const pending=rows.filter(p=>p.status==='inspection'&&c.labAccess(c.me(),p.lab_id)).map(p=>button(t('檢查','Inspect')+' '+esc(p.serial),'review',p.id)).join('');
  return '<article class="stock-item"><h3>'+esc(sheet.name)+'</h3><small>'+itemLab(c,sheet.lab_id)+' · '+t('在庫','In stock')+' '+n+'</small><div class="card-actions">'+pending+controls+'</div></article>';
 }).join('');
 return panel(t('待歸類','Unclassified'),'<div class="stock-cards">'+content+'</div>',t('原有品項保留於此，確認後只計入所選類別。','Existing items will count only toward the category you choose.'));
}
function showEditor(c,category,item){
 const {t,esc,field,options,d,me,system,modal,run}=c,context=scope(c,category),a=actions(c,category);
 const name=esc(nameFor(category,t));
 const owner=!item&&system(me())?field(t('所屬單位','Owning unit'),'<select name="lab_id">'+options([['',t('中心共用','Center stock')],...d.labs.map(l=>[l.id,l.name])],'')+'</select>'):'';
 const unit=field(t('單位','Unit'),'<input name="unit" maxlength="20" required value="'+esc(item?.unit||unitFor(category))+'">');
 const number=item?'<div class="field">'+t('在庫數量','In stock')+'<strong>'+item.quantity+'</strong></div>':
  field(t('初始數量','Opening quantity'),'<input type="number" inputmode="numeric" name="quantity" min="0" step="1" max="1000000000" required value="0">');
 modal(item?a.edit:a.create,
  field(t(name+'名稱',name+' name'),'<input name="name" maxlength="100" required value="'+esc(item?.name||'')+'">')+
  '<div class="form-grid">'+unit+number+'</div>'+owner+
  field(t('備註','Notes'),'<textarea name="notes" maxlength="1000">'+esc(item?.notes||'')+'</textarea>')+
  accessFields(c,item,false,true),f=>run('save_stock_item',{
   ...context,...(item?{id:item.id,revision:item.revision}:{quantity:Number(f.get('quantity'))}),
   lab_id:item?item.lab_id:system(me())?f.get('lab_id')||null:me().lab_id,
   name:f.get('name').trim(),unit:f.get('unit').trim(),notes:f.get('notes'),...accessArgs(f,item)
  }));
 bindAccessFields(c,item);
}
function showMovement(c,category,item,kind){
 const {modal,t,esc,field,run}=c,a=actions(c,category),context=scope(c,category);
 const count=kind==='count',take=kind==='take';
 const prompt=count?t('實際庫存總數','Counted total'):take?t('本次領用數量','Quantity to take'):t('本次入庫數量','Incoming quantity');
 const max=take?item.quantity:count?1000000000:1000000000-item.quantity;
 modal(a[kind],'<p class="stock-dialog-item">'+esc(item.name)+' · '+t('在庫','In stock')+' '+item.quantity+' '+esc(item.unit)+'</p>'+
  field(prompt,'<input name="quantity" type="number" inputmode="numeric" max="'+max+'" min="'+(count?0:1)+'" step="1" required value="'+(count?item.quantity:1)+'">')+
  '<p class="note" data-balance role="status"></p>'+field(t('備註','Notes'),'<textarea name="notes" maxlength="1000"></textarea>'),
  f=>run('move_stock_item',{...context,id:item.id,revision:item.revision,kind,quantity:Number(f.get('quantity')),notes:f.get('notes')}));
 const form=document.querySelector('#dialog form'),qty=form.elements.quantity;
 function update(){
  const n=qty.valueAsNumber,now=count?n:take?item.quantity-n:item.quantity+n;
  form.querySelector('[data-balance]').textContent=qty.validity.valid?t('確認後庫存','Balance after confirmation')+' '+now+' '+item.unit:'';
 }
 qty.oninput=update;update();
}
function showClassification(c,sheet){
 const {d,t,esc,options,field,modal,run}=c;
 const choices=categories(c).filter(cat=>cat.kind==='quantity');
 if(!choices.length)throw Error('invalid_category');
 const context=scope(c,choices[0]);
 modal(t('確認歸類','Assign category'),'<p class="stock-dialog-item">'+esc(sheet.name)+'</p>'+
  field(t('耗材類別','Consumable category'),'<select name="category_id" required>'+options([['',t('請選擇','Select')],...choices.map(cat=>[cat.id,nameFor(cat,t)])],'')+'</select>')+
  field(t('單位','Unit'),'<input name="unit" maxlength="20" required>')+
  '<p class="note">'+t('保留原紀錄，現有可用數量只計入所選類別。確認後無法重複歸類。','History is retained. Available stock will count once toward the chosen category. This cannot be repeated.')+'</p>',
  async f=>{
   const category_id=f.get('category_id');
   await run('classify_stock_table',{...context,id:sheet.id,revision:sheet.revision,category_id,unit:f.get('unit').trim()});
   c.state.stockCategory=category_id;
  });
 const form=document.querySelector('#dialog form');
 form.elements.category_id.onchange=()=>{
  const item=choices.find(cat=>cat.id===form.elements.category_id.value);
  if(item)form.elements.unit.value=unitFor(item);
 };
}
export function createConsumablesUI(context){
 function view(wf){
  const c=context(),{head,instrumentBar,button,management,t,state}=c;
  const {visible,active,unclassified}=inventory(c);
  const tabs=categoryTabs(c,visible,active);
  if(active?.kind==='box')return wf.sheetView(tabs);
  state.probeTable=null;
  const add=management()&&active?.kind==='quantity'?button('＋ '+actions(c,active).create,'stock-new',active.id,'stock-new'):'';
  const header=head(t('耗材','Consumables'),'',add)+instrumentBar()+tabs;
  if(!active)return header+c.empty(t('這台儀器尚未設定耗材類別。','No consumable categories have been configured.'));
  return header+(active.kind==='legacy'?unclassifiedView(c,unclassified):quantityView(c,active));
 }
 function action(action,id){
  if(!['stock-category','stock-new','stock-edit','stock-count','stock-receive','stock-take','stock-classify'].includes(action))return false;
  const c=context(),{state,d}=c;
  const {active,visible,unclassified}=inventory(c);
  if(action==='stock-category'){
   if(!visible.some(category=>category.id===id))throw Error('stale_request');
   state.stockCategory=id;state.probeTable=null;c.render();return true;
  }
  if(action==='stock-classify'){
   const sheet=unclassified.find(s=>s.id===id);
   if(!sheet||active?.kind!=='legacy')throw Error('stale_request');
   showClassification(c,sheet);return true;
  }
  if(active?.kind!=='quantity')throw Error('stale_request');
  if(action==='stock-new'&&active.id===id&&c.management()){showEditor(c,active);return true;}
  const entry=d.stock_items?.find(r=>r.id===id&&inScope(r,scope(c,active)));
  if(!entry)throw Error('stale_request');
  if(action==='stock-take'?!entry.can_take:!c.management()||!entry.can_manage)throw Error('forbidden');
  if(action==='stock-edit')showEditor(c,active,entry);
  else showMovement(c,active,entry,action.slice(6));
  return true;
 }
 return {view,action};
}

// Keep the AFM editor, photo and position workflow even when a box is renamed.
export function boxTranslator(instrument,t,esc){
 const box=instrument&&categoriesFor(instrument).find(c=>c.kind==='box');
 if(!box||box.name==='針盒')return t;
 const name=esc(box.name);
 return (zh,en)=>t(zh.replaceAll('針盒',()=>name),en?.replace(/\bbox(?:es)?\b/gi,()=>name));
}
