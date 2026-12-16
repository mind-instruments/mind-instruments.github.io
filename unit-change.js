// The effective lab remains the old one until a system administrator confirms.
// Historical rows and instrument certifications are never rewritten by a transfer.
function need(ok,code='forbidden'){if(!ok)throw Error(code);}
function clearRequest(user){
 delete user.requested_lab_id;delete user.lab_change_id;delete user.lab_change_at;
}
export function moveUnit(d,user,labId){
 if(!labId||labId===user.lab_id)return;
 need(d.labs.some(l=>l.id===labId&&!l.deleted_at),'lab_unavailable');
 need(!d.probes.some(p=>p.holder===user.id)&&
  !d.bookings.some(b=>b.user_id===user.id&&['pending','booked','checked_in'].includes(b.status))&&
  !d.purchases.some(p=>p.user_id===user.id&&p.status==='pending')&&
  !d.lab_accounts.some(x=>x.custodian_id===user.id&&x.status==='active')&&
  !d.handovers.some(h=>[h.from_id,h.to_id].includes(user.id)&&!['completed','cancelled'].includes(h.status)),'open_assignments');
 // A return to a previous unit must not revive old dialogs, receipts or retries.
 if(user.lab_id){
  user.unit_revision=(user.unit_revision??0)+1;
  for(const row of d.waitlist||[]){
   if(row.user_id!==user.id||!['waiting','offered'].includes(row.status))continue;
   row.original_lab_id??=row.lab_id;
   row.lab_id=labId;
  }
 }
 user.lab_id=labId;
 clearRequest(user);
}
export function unitChange(d,actor,action,a,stamp){
 const review=action==='review_lab_change',request=action==='request_lab_change';
 need(review?actor.role==='system_admin':a.id===undefined||a.id===actor.id);
 const user=review?d.users.find(x=>x.id===a.id):actor;
 need(user&&user.lab_id&&!user.requested_lab_name,'lab_unavailable');
 const before=user.lab_id;
 if(request){
  need(!user.requested_lab_id&&a.expected_lab_id===before,'stale_request');
  need(a.lab_id!==before&&d.labs.some(l=>l.id===a.lab_id&&!l.deleted_at),'lab_unavailable');
  user.requested_lab_id=a.lab_id;
  user.lab_change_id=crypto.randomUUID();user.lab_change_at=stamp;
 }else{
  need(user.requested_lab_id&&user.lab_change_id===a.lab_change_id&&a.lab_id===user.requested_lab_id&&before===a.expected_lab_id,'stale_request');
  if(review){
   need(['approve','reject'].includes(a.decision),'invalid_input');
   if(a.decision==='approve'){
    need(user.status==='approved'&&!user.blacklisted_at,'inactive');
    need(user.role===a.expected_role,'stale_request');
    moveUnit(d,user,a.lab_id);
   }
  }
  clearRequest(user);
 }
 return {subject:user,entity:{id:user.id,lab_id:user.lab_id,requested_lab_id:user.requested_lab_id||null},
  detail:{before,after:user.lab_id,requested:a.lab_id,decision:review?a.decision:request?'submitted':'withdrawn'}};
}
