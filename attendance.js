// Taipei has no daylight saving transitions. Keep the exact same intervals for
// server decisions, the final booking preview, personal cards and mail.
const minute=60000;
// Opening priorities have separate live validation, so a priority change
// must not mask a precise "not open yet" error with a generic stale form.
export function attendanceRevision(i){
 return JSON.stringify([i?.checkin_minutes??null,i?.checkout_minutes??null,!!i?.review_required,i?.billing_revision??0]);
}
export function attendanceSettings(args,previous){
 const {checkin_minutes:ci,checkout_minutes:co}=args;
 if(ci===undefined&&co===undefined)return savedMinutes(previous);
 if(![ci,co].every(n=>Number.isInteger(n)&&n>=1&&n<=1440))throw Error('attendance_minutes');
 return {checkin_minutes:ci,checkout_minutes:co};
}
export function savedMinutes(item){
 return item?.checkin_minutes==null?{}:{checkin_minutes:item.checkin_minutes,checkout_minutes:item.checkout_minutes};
}
export function attendanceTimes(d,b){
 const start=Date.parse(b.start),end=Date.parse(b.end);
 const custom=b.checkin_minutes!=null;
 const r=d.notification_rules||{};
 return {inFrom:custom?start:start-(r.checkin_before??15)*minute,
  inUntil:custom?Math.min(end,start+b.checkin_minutes*minute):start+(r.checkin_close??10)*minute,
  outFrom:custom?end:-Infinity,outUntil:custom?end+b.checkout_minutes*minute:Infinity};
}
function local(n){return new Date(n+480*minute).toISOString().slice(0,16).replace('T',' ');}
export function attendanceLabels(d,b,t,full=false){
 const {inFrom,inUntil,outFrom,outUntil}=attendanceTimes(d,b);
 if(!Number.isFinite(inFrom)||!Number.isFinite(inUntil))return [];
 const date=local(Date.parse(b.start)).slice(0,10);
 const label=n=>full||local(n).slice(0,10)!==date?local(n):local(n).slice(-5);
 return [t('簽到','Check-in')+' '+label(inFrom)+'–'+label(inUntil),
  t('簽退','Check-out')+' '+(Number.isFinite(outUntil)?label(outFrom)+'–'+label(outUntil):t('簽到後可辦理，未設截止時間','After check-in, no fixed deadline'))];
}
export function attendanceSummary(d,slot,i,t){
 const b={...slot,...savedMinutes(i)},labels=attendanceLabels(d,b,t);
 if(!labels.length)return '';
 return '<span class="attendance-times">'+labels.map(s=>'<span>'+s+'</span>').join('')+'</span>';
}
