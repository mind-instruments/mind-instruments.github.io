// Unconfigured boxes keep their pre-existing visibility and position grants.
// A member's pending unit request is never used for an access check.
const manager = user => ['system_admin','lab_manager'].includes(user?.role);
const active = (user,now) => user?.status==='approved'&&!user.blacklisted_at&&(!user.suspended_until||Date.parse(user.suspended_until)<=now);
const owner = (table,user) => user.role==='system_admin'||user.role==='lab_manager'&&user.lab_id===table.lab_id;
const configured = table => !!(table?.view_access||table?.take_access);

export function validBoxAccess(d,policy){
 if(!policy||typeof policy!=='object'||Array.isArray(policy)||!Array.isArray(policy.ids))return false;
 const {mode,ids}=policy;
 if(mode==='all'||mode==='managers')return ids.length===0;
 if(!['users','labs'].includes(mode)||!ids.length||new Set(ids).size!==ids.length)return false;
 const existing=new Set(d[mode].map(x=>x.id));
 return ids.every(id=>typeof id==='string'&&existing.has(id));
}

export function setBoxAccess(d,actor,table,args){
 for(const key of ['view_access','take_access']){
  const access=args[key];
  if(access===undefined)continue;
  if(access===null){delete table[key];continue;}
  if(!validBoxAccess(d,access))throw Error('invalid_box_access');
  const existing=table[key];
  for(const id of access.ids){
   // Preserve existing selections when an account is temporarily disabled.
   if(existing?.mode===access.mode&&existing.ids.includes(id))continue;
   const target=d[access.mode].find(x=>x.id===id);
   if(target.deleted_at||access.mode==='users'&&(!target.lab_id||target.status!=='approved'||target.blacklisted_at))
    throw Error('invalid_box_access');
   if(access.mode==='users'&&actor.role==='lab_manager'&&target.lab_id!==actor.lab_id)throw Error('wrong_lab');
  }
  table[key]={mode:access.mode,ids:[...access.ids]};
  // Retain dormant legacy allowlists. Returning to the previous mode
  // must never silently grant broader access than the old rules did.
 }
}

function matches(policy,user){
 switch(policy?.mode){
  case 'all':return true;
  case 'labs':return policy.ids.includes(user.lab_id);
  case 'users':return policy.ids.includes(user.id);
  case 'managers':return manager(user);
  default:return false;
 }
}

export function listedForBox(table,id,user,p){
 // The purchase changes ownership of the item, not the box it sits in.
 // A center's current sharing policy applies only to its own inventory.
 const sold=p?.lab_id&&p.lab_id!==table?.lab_id;
 const policy=p?.take_access??(!sold&&table?.take_access);
 if(policy)return !!user&&id===user.id&&(manager(user)||user.can_take)&&matches(policy,user);
 return table?.allowed_signers===undefined||table.allowed_signers.includes(id);
}

export function canTakeItem(table,user,p,now=Date.now()){
 if(!table||table.status==='draft'||!active(user,now)||!p.lab_id||!listedForBox(table,user.id,user,p))return false;
 if(!(manager(user)||user.can_take))return false;
 // A sold item belongs to its purchasing unit. Only that unit can
 // explicitly share it, not the manager of the original center box.
 if(p.take_access||table.take_access&&p.lab_id===table.lab_id)return true;
 return user.role==='system_admin'||user.lab_id===p.lab_id&&(manager(user)||p.grants.includes(user.id));
}

function viewBoxDirect(table,user,now){
 if(!table||!active(user,now))return false;
 if(owner(table,user))return true;
 if(table.status==='draft')return false;
 return (table.view_access?matches(table.view_access,user):!table.lab_id||table.lab_id===user.lab_id)||
  !!table.take_access&&listedForBox(table,user.id,user);
}

export function canViewItem(table,user,p,now=Date.now()){
 if(!table||!p||!user)return false;
 if(active(user,now)&&owner(table,user))return true;
 if(table.status==='draft')return false;
 if(!configured(table)&&!configured(p))return p.holder===user.id||active(user,now)&&
  (!table.lab_id||table.lab_id===user.lab_id)&&(!p.lab_id||p.lab_id===user.lab_id);
 if(!active(user,now))return false;
 if(owner(p,user))return true;
 if(p.take_access&&listedForBox(table,user.id,user,p))return true;
 if(table.take_access&&!p.take_access&&p.lab_id===table.lab_id&&listedForBox(table,user.id,user,p))return true;
 if(canTakeItem(table,user,p,now))return true;
 if(p.view_access)return matches(p.view_access,user);
 if(p.lab_id!==table.lab_id)return p.lab_id===user.lab_id;
 return table.view_access?matches(table.view_access,user):!table.lab_id||table.lab_id===user.lab_id;
}

export function purchaseAllowed(d,table,user,now=Date.now(),p){
 if(!configured(table)&&!configured(p))return true;
 return active(user,now)&&(manager(user)||user.can_take)&&listedForBox(table,user.id,user,p)&&canViewItem(table,user,p,now);
}

function personalPolicies(row,user){
 const safe={...row};
 for(const key of ['view_access','take_access'])if(row[key]){
  const {mode,ids}=row[key];
  safe[key]={mode,ids:ids.filter(id=>id===(mode==='labs'?user.lab_id:user.id))};
 }
 return safe;
}

// Materialize the same filtered projection for local/hosted lists, details
// and the photo endpoint. Never expose other people's access lists.
export function boxInventory(d,user,now=Date.now()){
 const originals=new Map((d.probe_tables||[]).map(t=>[t.id,t]));
 const disclosed=new Set(), probes=[],probe_tables=[];
 for(const p of d.probes){
  const table=originals.get(p.table_id);
  if(!canViewItem(table,user,p,now)){
   if(p.holder===user.id){
    // Keep just enough to return this item. It is not part of a box listing.
    const {id,slot,serial,holder,instrument_id,status,condition}=p;
    probes.push({id,slot,serial,holder,instrument_id,status,condition,grants:[],return_only:true});
   }
   continue;
  }
  disclosed.add(p.table_id);
  const editable=active(user,now)&&owner(p,user);
  const row=editable?{...p}:personalPolicies(p,user);
  if(!editable)row.grants=p.grants.filter(id=>id===user.id);
  if((configured(p)||configured(table))&&p.holder!==user.id&&!editable&&user.lab_id!==p.lab_id)row.holder=null;
  probes.push(row);
 }
 for(const t of originals.values()){
  if(active(user,now)&&owner(t,user)){probe_tables.push(t);continue;}
  if(!viewBoxDirect(t,user,now)){
   if(!disclosed.has(t.id))continue;
   if(configured(t)||!active(user,now)||user.lab_id!==t.lab_id){
    const {id,name,lab_id,instrument_id,rows,columns,capacity,status,revision,view_access,take_access}=personalPolicies(t,user);
    const shell={id,name,lab_id,instrument_id,rows,columns,capacity,status,revision,partial:true};
    if(view_access)shell.view_access=view_access;
    if(take_access)shell.take_access=take_access;
    if(t.allowed_signers)shell.allowed_signers=t.allowed_signers.filter(id=>id===user.id);
    probe_tables.push(shell);continue;
   }
  }
  const safe=personalPolicies(t,user);
  safe.default_grants=(t.default_grants||[]).filter(id=>id===user.id);
  if(t.allowed_signers)safe.allowed_signers=t.allowed_signers.filter(id=>id===user.id);
  probe_tables.push(safe);
 }
 return {probe_tables,probes};
}

// Restrict historical copies in a response without changing the source records.
// A new grant for a box must not give the recipient access to older ACLs.
export function filterBoxHistory(d,result,user){
 if(user.role==='system_admin')return;
 const exposed=new Set(result.probe_tables.filter(t=>!t.partial).map(t=>t.id));
 const hidden=new Set(d.probe_tables.filter(t=>configured(t)&&!exposed.has(t.id)).map(t=>t.id));
 const shown=new Set(result.probes.filter(p=>!p.return_only).map(p=>p.id));
 const probes=new Set(d.probes.filter(p=>!shown.has(p.id)&&(configured(p)||hidden.has(p.table_id))).map(p=>p.id));
 const showRecord=x=>!probes.has(x.probe_id)&&!hidden.has(x.historical_row?.box_id);
 const showMovement=x=>!hidden.has(x.table_id)&&!hidden.has(x.before?.table_id)&&!hidden.has(x.after?.table_id)&&showRecord(x);
 const restricted=new Set(d.probe_tables.filter(t=>configured(t)&&!owner(t,user)).map(t=>t.id));
 for(const p of d.probes)if(configured(p)&&!owner(p,user))restricted.add(p.id);
 // Preserve an individual's closed transactions after a unit change,
 // without revealing details from boxes that are now out of scope.
 const readable=x=>showRecord(x)&&(x.user_id!==user.id||shown.has(x.probe_id));
 result.purchases=result.purchases.flatMap(x=>{
  if(readable(x))return [x];
  if(x.user_id!==user.id||x.status==='pending')return [];
  const {id,probe_id,user_id,lab_id,instrument_id,status,price,created_at,approved_at,reviewed_at}=x;
  return [{id,probe_id,user_id,lab_id,instrument_id,status,price,created_at,approved_at,reviewed_at}];
 });
 const showAudit=x=>!restricted.has(x.entity_id)&&!probes.has(x.entity_id)&&!hidden.has(x.detail?.args?.table_id)&&!probes.has(x.detail?.args?.probe_id);
 // Historical actions remain attributable after a transfer. A saved editor
 // payload may contain private suppliers, member IDs or per-item grants.
 const privateArguments=new Set();
 for(const rows of [d.probe_tables,d.probes,d.probe_models||[]]){
  for(const row of rows)if(!owner(row,user))privateArguments.add(row.id);
 }
 const auditRows=rows=>rows.filter(showAudit).map(x=>
  privateArguments.has(x.entity_id)||privateArguments.has(x.detail?.args?.table_id)?
   {...x,detail:{}}:x);
 result.audit=auditRows(result.audit);
 result.stock_movements=result.stock_movements.filter(showMovement);
 // Keep only the dates and condition for hidden usage rows.
 result.usages=result.usages.map(x=>{
  if(readable(x))return x;
  const {id,probe_id,user_id,actor_id,lab_id,instrument_id,taken_at,returned_at,condition}=x;
  return {id,probe_id,user_id,actor_id,lab_id,instrument_id,taken_at,returned_at,condition};
 });
 if(!restricted.size&&!hidden.size&&!probes.size&&!privateArguments.size)return;
 for(const h of [...result.handovers,...result.lab_accounts]){
  if(h.probe_changes)h.probe_changes=h.probe_changes.filter(c=>!probes.has(c.id)&&!hidden.has(c.before?.table_id));
  const archive=h.history_archive;
  if(!archive)continue;
  if(archive.probe_tables)archive.probe_tables=archive.probe_tables.filter(t=>!restricted.has(t.id)&&!hidden.has(t.id));
  if(archive.stock_movements)archive.stock_movements=archive.stock_movements.filter(showMovement);
  if(archive.audit)archive.audit=auditRows(archive.audit);
  for(const k of ['purchases','usages'])if(archive[k])archive[k]=archive[k].filter(showRecord);
 }

}
