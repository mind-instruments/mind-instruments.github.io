// The installed Vero AFM has its own policy. Other instruments retain their
// existing per-instrument or legacy windows regardless of their booking mode.
import {DEFAULT_INSTRUMENT} from './resources.js';
const minute=60000;
export const isAfmAttendance=x=>(x?.instrument_id??x?.id)===DEFAULT_INSTRUMENT;
const valid=(n,min=1)=>Number.isSafeInteger(n)&&n>=min&&n<=1440;
export function savedMinutes(item){
 if(isAfmAttendance(item))return {
  checkin_before_minutes:item.checkin_before_minutes??20,
  checkin_minutes:item.checkin_minutes??20,
  checkout_minutes:item.checkout_minutes??20
 };
 return item?.checkin_minutes==null?{}:{checkin_minutes:item.checkin_minutes,checkout_minutes:item.checkout_minutes};
}
export function attendanceRevision(i){
 const settings=savedMinutes(i);
 const v=[settings.checkin_minutes??null,settings.checkout_minutes??null,!!i?.review_required,i?.billing_revision??0];
 if(isAfmAttendance(i))v.push(settings.checkin_before_minutes);
 return JSON.stringify(v);
}
export function attendanceSettings(args,previous,canSetAfm=false){
 const {checkin_minutes:ci,checkout_minutes:co,checkin_before_minutes:before}=args;
 const saved=savedMinutes(previous),afm=isAfmAttendance(previous);
 if(before!==undefined&&(!afm||!valid(before,0)))throw Error('attendance_minutes');
 if(ci===undefined&&co===undefined&&before===undefined)return saved;
 if((ci!==undefined||co!==undefined)&&(!valid(ci)||!valid(co)))throw Error('attendance_minutes');
 const next={checkin_minutes:ci??saved.checkin_minutes,checkout_minutes:co??saved.checkout_minutes};
 if(afm){
  next.checkin_before_minutes=before??saved.checkin_before_minutes;
  if(!canSetAfm&&Object.keys(next).some(k=>next[k]!==saved[k]))throw Error('forbidden');
 }
 return next;
}
// All callers use half-open windows. Preserve the AFM deadline itself down
// to the last millisecond, without granting another minute or extending use.
export function attendanceTimes(d,b){
 const start=Date.parse(b.start),end=Date.parse(b.end);
 if(isAfmAttendance(b)){
  const w=savedMinutes(b),inFrom=start-w.checkin_before_minutes*minute;
  return {inFrom,inUntil:Math.min(end,start+w.checkin_minutes*minute+1),
   outFrom:b.checked_in_at?Date.parse(b.checked_in_at):inFrom,outUntil:end+w.checkout_minutes*minute+1};
 }
 const custom=b.checkin_minutes!=null,r=d.notification_rules||{};
 return {inFrom:custom?start:start-(r.checkin_before??15)*minute,
  inUntil:custom?Math.min(end,start+b.checkin_minutes*minute):start+(r.checkin_close??10)*minute,
  outFrom:custom?end:-Infinity,outUntil:custom?end+b.checkout_minutes*minute:Infinity};
}
export function autoReleaseAt(b,rules,minutes){
 const start=Date.parse(b.start);
 return Math.max(start+minutes*minute,attendanceTimes({notification_rules:rules},b).inUntil);
}
function local(n){return new Date(n+480*minute).toISOString().slice(0,16).replace('T',' ');}
export function attendanceLabels(d,b,t,full=false){
 const {inFrom,inUntil,outFrom,outUntil}=attendanceTimes(d,b);
 if(!Number.isFinite(inFrom)||!Number.isFinite(inUntil))return [];
 const date=local(Date.parse(b.start)).slice(0,10);
 const label=n=>full||local(n).slice(0,10)!==date?local(n):local(n).slice(-5);
 const checkout=isAfmAttendance(b)
  ?t('簽到後即可簽退，最晚 '+label(outUntil),'Check out any time after check-in, by '+label(outUntil))
  :t('簽退','Check-out')+' '+(Number.isFinite(outUntil)?label(outFrom)+'–'+label(outUntil):t('簽到後可辦理，未設截止時間','After check-in, no fixed deadline'));
 return [t('簽到','Check-in')+' '+label(inFrom)+'–'+label(inUntil),checkout];
}
export function attendanceSummary(d,slot,i,t){
 const b=i?{...slot,instrument_id:i.id,...savedMinutes(i)}:slot,labels=attendanceLabels(d,b,t);
 if(!labels.length)return '';
 return '<span class="attendance-times">'+labels.map(s=>'<span>'+s+'</span>').join('')+'</span>';
}
