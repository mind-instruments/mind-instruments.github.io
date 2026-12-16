import {validTimestamp} from './dates.js';
import {canViewItem} from './box-access.js';

function canReadRecord(d,u,row,now){
 if(!row.probe_id)return true;
 const p=d.probes.find(p=>p.id===row.probe_id);
 const table=d.probe_tables.find(t=>t.id===p?.table_id);
 if(!p||!table||p.return_only)return false;
 return canViewItem(table,u,p,now);
}
import {csv as parseCsv} from './planning-import.js';
export const historyKeys=['source_id','type','lab_id','lab_label','user_id','user_label','instrument_id','instrument_label','box_id','box_label','probe_id','probe_label','start','end','amount','mode','condition','notes'];
export const canBackfill=u=>u?.role==='system_admin'||u?.can_backfill===true;
const assert=(ok,message)=>{if(!ok)throw Error(message);};
const esc=v=>'"'+String(v??'').replaceAll('"','""')+'"';
export function historyCsv(rows){return '\ufeff'+[historyKeys,...rows.map(r=>historyKeys.map(k=>{const v=String(r[k]??'');return /^[=+\-@\t\r']/.test(v)?"'"+v:v;}))].map(r=>r.map(esc).join(',')).join('\r\n');}
export function historyParse(text){assert(typeof text==='string'&&new TextEncoder().encode(text).length<=200000,'檔案限 200 KB');let rows;try{rows=parseCsv(text.replace(/^\uFEFF/,''));}catch{throw Error('CSV 格式錯誤，請保留範例欄名並另存 CSV UTF-8');}assert(rows.length>0&&rows.length<=200,'每次限 1–200 筆');for(const r of rows){assert(Object.keys(r).length===historyKeys.length&&historyKeys.every(k=>k in r),'欄位不符，請使用補登範例');for(const k of historyKeys)if(/^'[=+\-@\t\r']/.test(r[k]))r[k]=r[k].slice(1);}return rows;}
export function historyExport(d,u){return ['bookings','purchases','usages'].flatMap(k=>(d[k]||[]).filter(x=>x.historical_row&&canReadRecord(d,u,x,Date.now())&&(u.role==='system_admin'||x.lab_id===u.lab_id&&(u.role==='lab_manager'||x.user_id===u.id))).map(x=>x.historical_row));}
export function historyBatches(rows){const batches=[];let current=[];for(const row of rows){if(current.length&&(current.length>=200||new TextEncoder().encode(historyCsv([...current,row])).length>200000)){batches.push(current);current=[];}current.push(row);}if(current.length)batches.push(current);return batches;}
export function historyTemplate(d,u,now=Date.now(),selection={}){
 let sequence=0;const stamp=n=>new Date(n+8*3600000).toISOString().slice(0,19)+'+08:00';
 const people=d.users.filter(x=>u.role==='system_admin'||x.lab_id===u.lab_id&&(u.role==='lab_manager'||x.id===u.id)),rows=[];
 for(const person of people.filter(x=>!selection.user||x.id===selection.user).slice(0,30)){for(const i of d.instruments.filter(x=>!selection.instrument||x.id===selection.instrument).slice(0,10)){const baseTime=Math.floor((now-7*86400000)/3600000)*3600000-(sequence++)*3600000,start=stamp(baseTime),end=stamp(baseTime+3600000);const base={source_id:'example-'+crypto.randomUUID(),type:'booking',lab_id:person.lab_id,lab_label:d.labs.find(l=>l.id===person.lab_id)?.name,user_id:person.id,user_label:person.name,instrument_id:i.id,instrument_label:i.name,start,end,amount:0,mode:i.modes[0]?.id,condition:i.checkout_statuses[0]?.id,notes:'範例：請填真實歷史資料，並給每筆不同的 source_id'};rows.push(base);for(const p of d.probes.filter(p=>p.lab_id===person.lab_id&&p.instrument_id===i.id&&(!selection.box||p.table_id===selection.box)&&d.probe_tables.some(t=>t.id===p.table_id&&t.status==='published'&&canViewItem(t,u,p,now))).slice(Math.max(0,Number(selection.offset)||0),Math.max(0,Number(selection.offset)||0)+99)){const b=d.probe_tables.find(t=>t.id===p.table_id);rows.push({...base,source_id:'example-purchase-'+crypto.randomUUID(),type:'purchase',box_id:b.id,box_label:b.name,probe_id:p.id,probe_label:p.serial,end:'',amount:p.price,mode:'',condition:''},{...base,source_id:'example-usage-'+crypto.randomUUID(),type:'usage',box_id:b.id,box_label:b.name,probe_id:p.id,probe_label:p.serial,amount:'',mode:'',condition:'good'});}}}return rows.slice(0,200);
}
export function importHistory(d,u,rows,reason,now=Date.now()){
 assert(canBackfill(u),'沒有歷史補登權限');assert(typeof reason==='string'&&reason.trim().length>=2&&reason.length<=500,'請填寫補登原因');assert(Array.isArray(rows)&&rows.length>0&&rows.length<=200,'每次限 1–200 筆');
 const all=[...d.bookings,...d.purchases,...d.usages],errors=[],added=[];let skipped=0;
 for(let index=0;index<rows.length;index++){try{
 const raw=rows[index];assert(raw&&typeof raw==='object'&&Object.keys(raw).every(k=>historyKeys.includes(k))&&historyKeys.every(k=>raw[k]==null||typeof raw[k]==='string'||typeof raw[k]==='number'),'欄位格式錯誤');const r=Object.fromEntries(historyKeys.map(k=>[k,String(raw[k]??'')]));assert(historyKeys.every(k=>r[k].length<=(k==='notes'?2000:200)),'欄位過長（備註限 2000 字，其他欄位限 200 字）');
 assert(/^[A-Za-z0-9_-]{1,100}$/.test(r.source_id),'source_id 限 100 字元英數、底線或連字號');assert(['booking','purchase','usage'].includes(r.type),'type 必須為 booking、purchase 或 usage');
 const inScope=x=>u.role==='system_admin'||x.lab_id===u.lab_id&&(u.role==='lab_manager'||x.user_id===u.id);
 assert(inScope(r),'超出補登範圍');
 const old=all.find(x=>x.historical_row?.source_id===r.source_id);if(old){assert(inScope(old)&&canReadRecord(d,u,old,now),'超出補登範圍');assert(historyKeys.every(k=>String(old.historical_row[k]??'')===r[k]),'source_id 已存在且內容不同');skipped++;continue;}
 const person=d.users.find(x=>x.id===r.user_id),lab=d.labs.find(x=>x.id===r.lab_id),i=d.instruments.find(x=>x.id===r.instrument_id);assert(person&&lab&&i,'帳戶、實驗室或儀器不存在');assert(person.lab_id===lab.id,'帳戶不屬於指定實驗室');
 assert((!r.user_label||r.user_label===person.name)&&(!r.lab_label||r.lab_label===lab.name)&&(!r.instrument_label||r.instrument_label===i.name),'帳戶、實驗室或儀器標籤與 ID 不符，請重新下載範例');
 assert(validTimestamp(r.start)&&Date.parse(r.start)<now,'開始／購買日期須為過去時間，包含時區');const s=Date.parse(r.start),e=Date.parse(r.end);if(r.type!=='purchase')assert(validTimestamp(r.end)&&e>s&&e<=now&&(r.type!=='booking'||e-s<=86400000),'結束日期須晚於開始且不得超過現在，儀器單筆最多 24 小時');
 const stamp=new Date(now).toISOString(),meta={id:crypto.randomUUID(),lab_id:lab.id,user_id:person.id,instrument_id:i.id,historical_row:r,historical_reason:reason.trim(),recorded_at:stamp,recorded_by:u.id};let item;
 if(r.type==='booking'){
 assert(r.amount.trim()!==''&&Number.isFinite(Number(r.amount))&&Number(r.amount)>=0&&Number(r.amount)<=1000000000,'amount 請填每小時費率，且不得為負數');const mode=i.modes.find(x=>x.id===r.mode),condition=i.checkout_statuses.find(x=>x.id===r.condition);assert(mode&&condition,'使用模式或儀器狀態不存在');assert(!d.bookings.some(b=>b.instrument_id===i.id&&['booked','checked_in','completed','no_show'].includes(b.status)&&s<Date.parse(b.end)&&e>Date.parse(b.start)),'與既有儀器使用時段重疊');
 item={...meta,instrument_name:i.name,start:r.start,end:r.end,checked_in_at:r.start,checked_out_at:r.end,checked_in_by:u.id,checked_out_by:u.id,status:'completed',purpose:r.notes,notes:r.notes,hourly_rate:Number(r.amount),created_at:stamp,calendar_status:'not_required',instrument_status:{...condition},usage_mode:{...mode}};d.bookings.push(item);
 }else{
 const box=d.probe_tables.find(t=>t.id===r.box_id),p=d.probes.find(x=>x.id===r.probe_id);assert(box&&p&&canReadRecord(d,u,r,now),'針盒或探針不存在，請先建立；不會自動新增');assert((!r.box_label||r.box_label===box.name)&&(!r.probe_label||r.probe_label===p.serial),'針盒或探針標籤與 ID 不符，請重新下載範例');assert(box.status==='published','針盒尚未發佈');assert(p.table_id===box.id&&p.instrument_id===i.id&&p.lab_id===lab.id,'探針與針盒、儀器或實驗室不符');assert(r.type==='purchase'||!box.arrival_date||new Date(s+8*3600000).toISOString().slice(0,10)>=box.arrival_date,'日期早於針盒到貨日');
 if(r.type==='purchase'){assert(r.amount.trim()!==''&&Number.isFinite(Number(r.amount))&&Number(r.amount)>=0&&Number(r.amount)<=1000000000,'amount 請填購買金額，且不得為負數');assert(!d.purchases.some(x=>x.probe_id===p.id&&x.status==='approved'),'此探針已有核准購買紀錄');item={...meta,probe_id:p.id,status:'approved',price:Number(r.amount),created_at:r.start,approved_at:r.start,approved_by:u.id};d.purchases.push(item);
 }else{assert(['good','worn','contaminated','damaged'].includes(r.condition),'探針狀態須為 good、worn、contaminated 或 damaged');assert(!d.usages.some(x=>x.probe_id===p.id&&s<(x.returned_at?Date.parse(x.returned_at):Infinity)&&e>Date.parse(x.taken_at)),'與既有探針領用時間重疊');item={...meta,probe_id:p.id,actor_id:u.id,model:p.model,taken_at:r.start,returned_at:r.end,condition:r.condition,notes:r.notes};d.usages.push(item);}
 }all.push(item);added.push(item.id);
 }catch(err){errors.push({row:index+2,message:err.message});}}
 return {id:crypto.randomUUID(),added:added.length,skipped,errors};
}
