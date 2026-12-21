import {billingDraft,billingRule} from './billing.js';
import {feeEditor,bindFeeEditor} from './billing-ui.js';
import {feeCategories} from './pricing.js';
import {statementView} from './analytics-ui.js';

const cash=(n,t)=>n==null?t('待核對','Pending'):'NT$ '+n.toLocaleString('zh-TW',{maximumFractionDigits:2});
const fmt=n=>n==null?'—':Number(n).toLocaleString('zh-TW',{maximumFractionDigits:3});
export function settlementCsv(rows){
 const fields=['id','day','lab','user','instrument','identity','source','booked','actual','quantity','unit','price','amount','reason','serial'];
 const cell=v=>{let s=String(v??'');if(/^[\s]*[=+@\-]|^[\r\t\n]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
 return '\ufeff'+['預約編號／領用編號,使用日期,實驗室,使用者,儀器,收費身分,身分來源,預約時數,實際時數,計費量,單位,單價,單筆費用,計費狀態／待核對原因,耗材編號',...rows.map(r=>fields.map(f=>cell(f==='reason'?r.reason||'已計價':f==='amount'&&r.amount==null?'待核對':r[f])).join(','))].join('\r\n');
}
export function createSettlement(get){
 const named=rows=>rows.map(x=>[x.id,x.name]);
 const people=d=>d.users.filter(x=>x.status==='approved'&&!x.blacklisted_at);
 function view(){
  const {d,state,t,esc,options,head,panel,field,button,system,me,legacy,labname}=get();
  const admin=system(me()),f=state.analysis,i=d.instruments.find(x=>x.id===f.instrument),draft=i?billingDraft(i):null;
  const s=state.analyticsResult?.statement,loading=state.analyticsLoading;
  const pick=(key,label,rows,value,disabled=false)=>field(label,'<select id="analytics-'+key+'" '+(disabled?'disabled':'')+'>'+options(rows,value)+'</select>');
  const all=t('全部機台','All instruments');
  const selector=pick('instrument',t('儀器','Instrument'),[['',all],...named(d.instruments)],f.instrument);
  const title=head(t('收費與結算','Rates and settlement'),t('核准時鎖定單價，結算依實際用量計算。','Prices are locked on approval. Charges use actual usage.'),selector);
  const rule=draft?.method!=='none'?draft:null;
  const card=(n,v)=>'<div class="stat"><div class="stat-label">'+esc(n)+'</div><strong>'+esc(v)+'</strong></div>';
  let editor='';
  if(admin&&i){
   const method={hour:t('按小時','Hourly'),sample:t('按樣品數','Per sample'),use:t('按次','Per session')}[draft.method]||t('收費待確認','Rate pending');
   const info=rule?[method,rule.self_only?t('自行操作','Self-operation'):'',t('最低 ','Min ')+rule.minimum+rule.unit,t('每 ','Every ')+rule.step+rule.unit+t('進位',''),rule.discount?t('折減 ','Discount ')+rule.discount+'%':''].filter(Boolean).join(' · '):'';
   const fees=rule?'<div class="settle-prices">'+rule.rates.map(x=>card(x.name+' / '+rule.unit,cash(x.price,t))).join('')+'</div>':'<p>'+method+'</p>';
   const original=i.billing_versions?.at(-1)?.effective;
   editor=panel(t('1　機台費率','1　Rates')+' · '+esc(i.name),fees,esc([info,original?t('最近設定的生效日 ','Latest effective date ')+original:''].filter(Boolean).join(' · ')),button(t('編輯費率','Edit rates'),'settle-rates',i.id));
   const chosen=state.settleLab&&d.labs.some(l=>l.id===state.settleLab)?state.settleLab:f.lab||d.labs[0]?.id;
   const active=rule&&!rule.uniform;
   const labDefault=draft.labs[chosen]||t('未指定','Unassigned');
   const personLabel=(p)=>p.name+' · '+labname(p.lab_id);
   const summary=active?'<div class="settle-assignment">'+field(t('實驗室','Lab'),'<select id="settle-lab">'+options(named(d.labs),chosen)+'</select>')+
    '<div class="settle-current"><small>'+t('預設身分','Default')+'</small><strong id="settle-lab-name">'+esc(labDefault)+'</strong></div>'+button(t('設定預設','Assign default'),'settle-assign-lab',i.id)+
    field(t('個人例外','Personal override'),'<input id="settle-search" type="search" placeholder="'+t('搜尋姓名或實驗室','Search people or labs')+'">')+
    field(t('使用者','User'),'<select id="settle-person">'+options(people(d).map(p=>[p.id,personLabel(p)]),state.settlePerson)+'</select>')+button(t('設定例外','Set override'),'settle-assign-user',i.id)+'</div><p id="settle-current-person" class="note" aria-live="polite"></p>':
    '<p class="note">'+t('請先在機台費率選擇「依收費身分」，即可分別設定。','Choose pricing by identity before assigning rates.')+'</p>';
   editor+=panel(t('2　實驗室預設與個人例外','2　Lab defaults and overrides'),summary,t('個人例外優先。兩者都未指定會列為待核對。','Personal overrides take priority. Unassigned rates require review.'),active?button(t('預覽舊分類對照','Preview legacy mapping'),'settle-migration',i.id):'');
  }else if(admin)editor='<p class="note">'+t('正在彙總全部機台。選擇單一儀器後即可編輯該台費率。','Viewing all instruments. Choose one to edit its rates.')+'</p>';
  const dates=['from','to'].map((key,j)=>field(j?t('結束日期','To'):t('開始日期','From'),'<input type="date" id="analytics-'+key+'" value="'+esc(f[key])+'" max="'+esc(f.today)+'">')).join('');
  const labs=admin?[['',t('全部實驗室','All labs')],...named(d.labs)]:[[me().lab_id,labname(me().lab_id)]];
  const bar='<div class="settle-filters">'+pick('period',t('期間','Period'),[['7',t('近 7 天','7 days')],['30',t('近 30 天','30 days')],['90',t('近 90 天','90 days')],['custom',t('自訂','Custom')]],String(f.period))+dates+pick('lab',t('實驗室','Lab'),labs,f.lab,!admin)+button(t('更新分析','Update'),'load-analytics','','')+'</div>';
  const total=s?.totals;
  const values=loading?t('更新中…','Loading…'):state.analyticsError?esc(state.analyticsError):!total?'':'<div class="settle-prices">'+
   card(t('預約時數','Booked hours'),fmt(total.booked))+card(t('實際時數','Actual hours'),fmt(total.actual))+
   card(t('適用身分','Identities'),s.identities?.join('、')||'—')+
   card(t('應付金額','Amount due'),s.byLab.length?cash(total.payable,t):'—')+'</div><div class="card-actions">'+
   button(t('查看計費明細','View charges'),'settle-details')+button(t('匯出預約明細 CSV','Export CSV'),'export-analytics')+button(t('匯出實驗室用量與應付金額 Excel','Export Excel'),'export-payables','','')+'</div>';
  const results=panel((editor&&i?'3　':'')+t('各實驗室用量與應付金額','Lab usage and charges'),bar+values,t('依台北使用日篩選。領用費與儀器費分列，曾核准購買的探針只計一次。','Taipei usage dates. Each probe is counted once, separately from equipment usage.'));
  return '<div class="settlement">'+title+editor+results+(!loading&&!state.analyticsError?statementView(s,t):'')+
   (admin?'<details class="legacy-rates" '+(state.legacyOpen?'open':'')+'><summary>'+t('探針倍率與舊分類','Probe multipliers and legacy groups')+'</summary>'+legacy()+'</details>':'')+'</div>';
 }
 function bind(){
  const {d,state,t,labname,options}=get(),one=q=>document.querySelector(q);
  const legacy=one('.legacy-rates');if(legacy)legacy.ontoggle=()=>{state.legacyOpen=legacy.open;};
  const labs=one('#settle-lab');if(!labs)return;
  const r=billingDraft(d.instruments.find(i=>i.id===state.analysis.instrument));
  labs.onchange=()=>{state.settleLab=labs.value;one('#settle-lab-name').textContent=r.labs[labs.value]||t('未指定','Unassigned');};
  const user=one('#settle-person'),search=one('#settle-search');
  user.onchange=()=>{
   state.settlePerson=user.value;const u=people(d).find(x=>x.id===user.value);
   one('#settle-current-person').textContent=!u?t('沒有符合的使用者','No matching users'):r.users[u.id]?t('個人例外 · ','Override · ')+r.users[u.id]:t('沿用實驗室預設 · ','Lab default · ')+(r.labs[u.lab_id]||t('未指定','Unassigned'));
   one('[data-action="settle-assign-user"]').disabled=!u;
  };
  search.oninput=()=>{const q=search.value.trim().toLowerCase();user.innerHTML=options(people(d).map(p=>[p.id,p.name+' · '+labname(p.lab_id)]).filter(([,n])=>n.toLowerCase().includes(q)),user.value);user.onchange();};
  user.onchange();
 }
 function details(report){
  const {t,modal,esc}=get(),rows=report.rows;
  const headers=[t('日期','Date'),t('預約／領用編號','Reference'),t('實驗室','Lab'),t('使用者','User'),t('儀器／耗材','Item'),t('收費身分','Identity'),t('身分來源','Source'),t('單價','Rate'),t('計費量','Quantity'),t('金額','Amount'),t('核對結果','Status')];
  modal(t('計費明細','Charges'),'<p>'+esc(report.from)+' – '+esc(report.to)+'</p><div class="table-scroll"><table class="table"><thead><tr>'+headers.map(v=>'<th>'+v+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+[r.day,r.id,r.lab,r.user,[r.instrument,r.serial].filter(Boolean).join(' · '),r.identity,r.source, cash(r.price,t),fmt(r.quantity)+' '+r.unit,cash(r.amount,t),r.reason||t('已計價','Priced')].map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>');
  document.querySelector('#dialog').classList.add('wide-dialog');
 }
 async function action(key,id){
  if(!['settle-rates','settle-assign-lab','settle-assign-user','settle-migration'].includes(key))return false;
  const {d,state,t,options,run,field,modal,esc,system,me}=get();
  const i=d.instruments.find(i=>i.id===id);if(!system(me())||!i||id!==state.analysis.instrument)throw Error('forbidden');
  const draft=billingDraft(i);
  const save=billing=>run('save_instrument_billing',{instrument_id:i.id,billing_revision:i.billing_revision||0,mode_revision:i.mode_revision,billing});
  const date=field(t('生效日期','Effective date'),'<input name="effective" type="date" value="'+draft.effective+'" required>');
  if(key==='settle-rates'){
   modal(t('編輯機台費率','Edit rates')+' · '+esc(i.name),feeEditor(i,t),async()=>{
    const form=document.querySelector('#dialog form');const args=form.querySelector('[data-fees]').readBilling();
    if(args.billing)await save(args.billing);
   });
   const form=document.querySelector('#dialog form');form.closest('dialog').classList.add('wide-dialog');bindFeeEditor(form,i,d,t);
   form.querySelector('[data-fees]').open=true;
   return true;
  }
  if(draft.uniform||draft.method==='none')throw Error('invalid_price');
  const rateNames=draft.rates.map(x=>[x.name,x.name+' · '+cash(x.price,t)]);
  const change=(kind,k,v)=>{if(v)draft[kind][k]=v;else delete draft[kind][k];};
  if(key==='settle-migration'){
   const categories=feeCategories(d);
   const items=[...d.labs.map(x=>['labs',x]),...people(d).filter(x=>x.fee_category_id).map(x=>['users',x])];
   const intro='<p class="note">'+t('只套用逐列選定的項目。舊分類及探針倍率保持不變，未指定身分不會自動轉為清大或免費。','Only selected rows change. Existing categories and probe multipliers are preserved.')+'</p>';
   const table='<div class="table-scroll"><table class="table"><thead><tr>'+[t('對象','Subject'),t('舊分類','Legacy group'),t('目前身分','Current'),t('新身分','New')].map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+
    items.map(([kind,x],j)=>'<tr><td>'+esc((kind==='users'?t('個人 · ','User · '):'')+x.name)+'</td><td>'+esc(categories.find(c=>c.id===(x.fee_category_id||'standard'))?.name||'—')+'</td><td>'+esc(draft[kind][x.id]||t('未指定 · 待核對','Unassigned'))+'</td><td><select aria-label="'+esc(x.name)+'" name="map_'+j+'">'+options([['',t('保留現況','No change')],...rateNames],'')+'</select></td></tr>').join('')+'</tbody></table></div>';
   modal(t('預覽舊分類對照','Preview legacy mapping')+' · '+esc(i.name),intro+date+table,async f=>{
    let changed=false;items.forEach(([kind,x],j)=>{const v=f.get('map_'+j);if(v){change(kind,x.id,v);changed=true;}});
    if(changed){draft.effective=f.get('effective');await save(draft);}
   });
   document.querySelector('#dialog').classList.add('wide-dialog');return true;
  }
  const lab=key==='settle-assign-lab',kind=lab?'labs':'users',target=document.querySelector(lab?'#settle-lab':'#settle-person').value;
  const person=d[kind].find(x=>x.id===target);if(!person)throw Error('stale_request');
  const unset=lab?t('未指定，待核對','Unassigned'):t('沿用實驗室預設','Use lab default');
  modal(lab?t('設定實驗室預設','Assign lab rate'):t('設定個人例外','Assign override'),
    '<p>'+esc(i.name)+' · '+esc(person.name)+'</p>'+date+
    field(t('收費身分','Rate'),'<select name="identity">'+options([['',unset],...rateNames],draft[kind][target]||'')+'</select>')+
    '<p class="note">'+t('已成立的預約與探針倍率維持原設定。','Confirmed bookings and probe multipliers remain unchanged.')+'</p>',
    async f=>{draft.effective=f.get('effective');change(kind,target,f.get('identity'));await save(draft);});
  return true;
 }
 return {view,bind,details,action};
}
