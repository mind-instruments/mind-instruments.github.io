import {setBoxAccess,validBoxAccess} from './box-access.js';
import {validTimestamp} from './dates.js';

const need=(value,error='invalid_input')=>{if(!value)throw Error(error);};
const key=name=>name.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();
const clean=(s,n,code='invalid_input')=>{
 need(typeof s==='string'&&s.trim().length>0&&s.trim().length<=n&&!/[\u0000-\u001f\u007f]/.test(s),code);
 return s.trim();
};
const note=s=>{if(s==null)return '';need(typeof s==='string'&&s.length<=1000);return s.trim();};
const quantity=(n,min=0)=>{need(Number.isSafeInteger(n)&&n>=min&&n<=1e9,'invalid_quantity');return n;};
const active=(u,now)=>!!u&&u.status==='approved'&&!u.blacklisted_at&&(!u.suspended_until||Date.parse(u.suspended_until)<=now);
const manager=u=>['system_admin','lab_manager'].includes(u.role);
const manages=(u,item)=>u.role==='system_admin'||u.role==='lab_manager'&&!!u.lab_id&&u.lab_id===item.lab_id;
const findInstrument=(d,id)=>d.instruments.find(i=>i.id===id);

// Existing records keep their original bytes until explicitly edited.
// Stable IDs are scoped to an instrument and independent of its display name and schedule.
export function categoriesFor(i){
 if(!i)return [];
 if(i.consumable_categories!==undefined)return i.consumable_categories;
 return i.id==='pld'?[{id:'target',name:'靶材',kind:'quantity'},{id:'substrate',name:'基板',kind:'quantity'}]:
  [{id:'box',name:'針盒',kind:'box'}];
}
function checkCategories(rows,weekly){
 need(Array.isArray(rows)&&rows.length<=40,'invalid_category');
 const names=new Set(),ids=new Set();
 let boxes=0;
 for(const row of rows){
  need(row&&['box','quantity'].includes(row.kind)&&typeof row.id==='string'&&/^[\w-]{1,80}$/.test(row.id),'invalid_category');
  const name=key(clean(row.name,60,'invalid_category'));
  need(!ids.has(row.id)&&!names.has(name),'invalid_category');
  if(row.kind==='box')need(!weekly&&++boxes===1,'invalid_category');
  ids.add(row.id);names.add(name);
 }
}
export function applyCategories(settings,existing,a){
 if(a.consumable_categories===undefined)return;
 need(!existing||a.mode_revision===existing.mode_revision,'stale_request');
 const prev=categoriesFor(existing);
 need(Array.isArray(a.consumable_categories)&&a.consumable_categories.length<=40,'invalid_category');
 const next=a.consumable_categories.map(row=>{
  need(row&&typeof row==='object'&&!Array.isArray(row),'invalid_category');
  const old=prev.find(r=>r.id===row.id);
  if(row.id)need(old&&old.kind===row.kind,'invalid_category');
  return {id:old?.id||crypto.randomUUID(),name:clean(row.name,60,'invalid_category'),kind:row.kind};
 });
 checkCategories(next,existing?.id==='pld');
 // No implicit deletion when a stale editor omits another category.
 need(prev.every(c=>next.some(r=>r.id===c.id)),'category_in_use');
 settings.consumable_categories=next;
}
function category(d,iid,id,kind='quantity'){
 const entry=categoriesFor(findInstrument(d,iid)).find(c=>c.id===id&&c.kind===kind);
 need(entry,'invalid_category');return entry;
}
export function setBoxCategory(d,table,args){
 const c=categoriesFor(findInstrument(d,table.instrument_id)).find(c=>c.kind==='box');
 need(c&&(!args.category_id||args.category_id===c.id),'invalid_category');
 table.category_id=c.id;
}

function matches(access,u){
 if(!access)return false;
 return access.mode==='all'||access.mode==='managers'&&manager(u)||
  access.mode==='labs'&&access.ids.includes(u.lab_id)||access.mode==='users'&&access.ids.includes(u.id);
}
function permitted(item,u){
 if(!manager(u)&&!u.can_take)return false;
 if(item.take_access)return matches(item.take_access,u);
 if(item.legacy_signers&&!item.legacy_signers.includes(u.id))return false;
 return manages(u,item)||!!item.lab_id&&item.lab_id===u.lab_id&&item.legacy_grants?.includes(u.id)===true;
}
export function stockProjection(d,u,now=Date.now()){
 const stock_items=[],stock_events=[];
 if(active(u,now)){
  const visible=new Map();
  for(const item of d.stock_items||[]){
   const can_manage=manages(u,item),can_take=permitted(item,u);
   if(!can_manage&&!can_take&&!(item.view_access?matches(item.view_access,u):!item.lab_id||item.lab_id===u.lab_id))continue;
   const {view_access,take_access,legacy_signers,legacy_grants,source_table_id,created_by,...publicFields}=item;
   const row={...(can_manage?item:publicFields),can_manage,can_take};
   stock_items.push(row);visible.set(item.id,row);
  }
  for(const e of d.stock_events||[]){
   const row=visible.get(e.item_id);
   if(row&&(row.can_manage||e.user_id===u.id))stock_events.push(e);
  }
 }
 return {stock_items,stock_events};
}
function event(d,u,item,kind,before,amount,notes,stamp){
 const e={id:crypto.randomUUID(),item_id:item.id,instrument_id:item.instrument_id,category_id:item.category_id,
  user_id:u.id,actor_id:u.id,actor_name:u.name,lab_id:u.lab_id,name:item.name,unit:item.unit,revision:item.revision,
  kind,before,after:item.quantity,quantity:amount,notes,created_at:stamp};
 d.stock_events.push(e);
}
function uniqueItem(d,item){
 need(!d.stock_items.some(r=>r.id!==item.id&&r.instrument_id===item.instrument_id&&r.lab_id===item.lab_id&&
  r.category_id===item.category_id&&key(item.name)===key(r.name)),'duplicate_stock_item');
}
function create(d,u,args,stamp){
 need(manager(u),'forbidden');
 const lab_id=args.lab_id||null;
 need(manages(u,{lab_id}),'wrong_lab');
 need(!lab_id||d.labs.some(l=>l.id===lab_id&&!l.deleted_at),'lab_unavailable');
 category(d,args.instrument_id,args.category_id);
 const item={id:crypto.randomUUID(),instrument_id:args.instrument_id,category_id:args.category_id,lab_id,
  name:clean(args.name,100),unit:clean(args.unit,20),quantity:quantity(args.quantity),notes:note(args.notes),
  created_by:u.id,created_at:stamp,revision:1};
 uniqueItem(d,item);setBoxAccess(d,u,item,args);
 d.stock_items.push(item);
 return item;
}

// Only a manager can convert a previous PLD sheet. Keep the sheet, identifiers,
// attachments, usage and individual provenance. Retire the source positions
// in the same transaction so stock analytics and old dialogs cannot count them twice.
function classify(d,u,a,stamp){
 const t=d.probe_tables.find(t=>t.id===a.id);
 need(t&&manages(u,t),'forbidden');
 need(t.instrument_id==='pld'&&t.instrument_id===a.instrument_id,'invalid_category');
 need(!t.stock_item_id&&!t.category_id&&t.revision===a.revision,'stale_request');
 const members=d.probes.filter(p=>p.table_id===t.id&&p.status!=='retired');
 const ids=new Set(members.map(p=>p.id));
 need(t.status==='published'&&!(t.ordered_quantity>t.received_quantity)&&
  members.every(p=>p.status==='available'&&!p.holder&&(!p.condition||p.condition==='good')&&p.lab_id===t.lab_id&&!p.view_access&&!p.take_access)&&
  !d.purchases.some(p=>ids.has(p.probe_id)&&p.status==='pending'),'stock_classification_locked');
 const item=create(d,u,{instrument_id:t.instrument_id,category_id:a.category_id,lab_id:t.lab_id,name:t.name,unit:a.unit,
  quantity:members.length},stamp);
 item.source_table_id=t.id;
 for(const part of ['view_access','take_access'])if(t[part])item[part]=structuredClone(t[part]);
 if(t.allowed_signers)item.legacy_signers=t.allowed_signers.slice();
 if(members.length)item.legacy_grants=members[0].grants.filter(id=>members.every(p=>p.grants.includes(id)));
 for(const p of members){
  const before=structuredClone(p);
  p.status='retired';p.stock_item_id=item.id;
  d.stock_movements.push({id:crypto.randomUUID(),probe_id:p.id,table_id:t.id,instrument_id:t.instrument_id,
   type:'classification',reason:'',actor_id:u.id,lab_id:t.lab_id,created_at:stamp,before,after:structuredClone(p)});
 }
 t.stock_item_id=item.id;t.category_id=a.category_id;t.revision++;
 return item;
}
export function stockCommand(d,u,op,a,stamp){
 need((a.expected_unit_revision??0)===(u.unit_revision??0),'unit_changed');
 d.stock_items??=[];d.stock_events??=[];
 let item;
 if(op==='classify_stock_table'||op==='save_stock_item'&&!a.id){
  const legacy=op==='classify_stock_table';
  item=legacy?classify(d,u,a,stamp):create(d,u,a,stamp);
  event(d,u,item,legacy?'classify':'create',0,item.quantity,item.notes,stamp);
 }else{
  item=d.stock_items.find(i=>i.id===a.id);
  const edit=op==='save_stock_item',take=!edit&&a.kind==='take';
  need(item&&(take?permitted(item,u):manages(u,item)),'forbidden');
  need(item.instrument_id===a.instrument_id&&item.category_id===a.category_id,'invalid_category');
  category(d,item.instrument_id,item.category_id);
  need(item.revision===a.revision,'stale_request');
  const before=item.quantity;
  if(edit){
   need(a.lab_id===undefined||item.lab_id===(a.lab_id||null),'wrong_lab');
   need(a.quantity===undefined,'invalid_quantity');
   item.name=clean(a.name,100);item.unit=clean(a.unit,20);
   if(a.notes!==undefined)item.notes=note(a.notes);
   uniqueItem(d,item);setBoxAccess(d,u,item,a);
  }else{
   need(['take','receive','count'].includes(a.kind));
   const amount=quantity(a.quantity,a.kind==='count'?0:1);
   if(take)need(before>=amount,'stock_shortage');
   item.quantity=quantity(a.kind==='count'?amount:before+(take?-amount:amount));
  }
  item.revision++;item.updated_at=stamp;
  event(d,u,item,edit?'edit':a.kind,before,edit?0:a.quantity,note(a.notes),stamp);
 }
 const result={id:item.id,instrument_id:item.instrument_id,category_id:item.category_id,quantity:item.quantity,revision:item.revision};
 // Receipts and generic audit rows must not cache names, notes or ACLs.
 d.audit.unshift({id:crypto.randomUUID(),action:op,instrument_id:item.instrument_id,entity_id:item.id,
  actor_id:u.id,user_id:u.id,lab_id:item.lab_id,created_at:stamp,detail:{kind:d.stock_events.at(-1).kind}});
 return result;
}

// Defend the older probe commands after a manager converts a legacy sheet.
// IDs in a request never become the source of ownership or availability.
export function guardConvertedStock(d,op,a){
 if(!d.stock_items?.length)return;
 if(['edit_probe_table','publish_probe_table','receive_probe_table','table_permissions'].includes(op)){
  need(!d.probe_tables.some(t=>t.id===a.id&&t.stock_item_id),'stock_classification_locked');
 }
 if(['add_probe','stock_adjustment'].includes(op))
  need(!d.probe_tables.some(t=>t.id===a.table_id&&t.stock_item_id),'stock_classification_locked');
 if(['sign_probe','purchase_probe','stock_adjustment','correct_probe','review_probe','probe_permissions'].includes(op)){
  const ids=new Set([a.id,a.probe_id,a.target_id].filter(Boolean));
  need(!d.probes.some(p=>ids.has(p.id)&&p.stock_item_id),'stock_classification_locked');
 }
}
export function validateStock(d){
 try{
  const items=d.stock_items===undefined?[]:d.stock_items,events=d.stock_events===undefined?[]:d.stock_events;
  need(Array.isArray(items)&&Array.isArray(events));
  for(const i of d.instruments||[])if(i.consumable_categories!==undefined)checkCategories(i.consumable_categories,i.id==='pld');
  const users=new Set(d.users.map(u=>u.id)),labs=new Set(d.labs.map(l=>l.id)),state=new Map(),names=new Set();
  for(const item of items){
   need(typeof item.id==='string'&&item.id&&users.has(item.created_by)&&validTimestamp(item.created_at));
   need(item.lab_id===null||labs.has(item.lab_id));
   category(d,item.instrument_id,item.category_id);
   clean(item.name,100);clean(item.unit,20);note(item.notes);quantity(item.quantity);
   const name=JSON.stringify([item.instrument_id,item.category_id,item.lab_id,key(item.name)]);
   need(!names.has(name));names.add(name);
   for(const k of ['view_access','take_access'])if(k in item)need(validBoxAccess(d,item[k]));
   for(const k of ['legacy_grants','legacy_signers'])if(k in item)need(Array.isArray(item[k])&&item[k].every(id=>users.has(id)));
   if(item.source_table_id)need(d.probe_tables.some(t=>t.id===item.source_table_id&&t.stock_item_id===item.id));
   state.set(item.id,{item,revision:0,value:0});
  }
  for(const t of d.probe_tables||[]){
   if(t.stock_item_id){
    const item=state.get(t.stock_item_id)?.item;
    need(!!item&&t.id===item.source_table_id&&t.instrument_id===item.instrument_id&&item.category_id===t.category_id&&item.lab_id===t.lab_id);
    need(!d.probes.some(p=>p.table_id===t.id&&p.status!=='retired'));
   }else if(t.category_id!==undefined)category(d,t.instrument_id,t.category_id,'box');
  }
  for(const p of d.probes)if(p.stock_item_id)need(state.get(p.stock_item_id)?.item.source_table_id===p.table_id&&p.status==='retired');
  for(const e of events){
   const s=state.get(e.item_id);need(s&&s.item.instrument_id===e.instrument_id&&s.item.category_id===e.category_id);
   need(e.id&&users.has(e.user_id)&&e.actor_id===e.user_id&&(!e.lab_id||labs.has(e.lab_id))&&validTimestamp(e.created_at));
   need(e.revision===s.revision+1&&e.before===s.value);quantity(e.quantity);quantity(e.after);
   if(s.revision===0)need(e.kind===(s.item.source_table_id?'classify':'create')&&e.after===e.quantity);
   else if(e.kind==='edit')need(e.before===e.after&&e.quantity===0);
   else if(e.kind==='count')need(e.after===e.quantity);
   else if(e.kind==='take'||e.kind==='receive')need(e.quantity>0&&e.after===s.value+(e.kind==='take'?-e.quantity:e.quantity));
   else need(false);
   s.revision++;s.value=e.after;
  }
  for(const {item,revision,value} of state.values())need(revision>0&&item.revision===revision&&item.quantity===value);
 }catch{throw Error('database_corrupt');}
}
