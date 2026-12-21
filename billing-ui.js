import {billingRule,billingDraft,billingQuote} from './billing.js';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cash=n=>'NT$ '+Number(n).toLocaleString('zh-TW',{maximumFractionDigits:2});
const opt=(id,title,selected)=>'<option value="'+esc(id)+'" '+(selected===id?'selected':'')+'>'+esc(title)+'</option>';
const num=(name,v,extra='')=>'<input type="number" name="'+name+'" min="0" step="0.01" value="'+esc(v)+'" '+extra+'>';
const methodName=(key,t)=>({hour:t('依小時','Hourly'),sample:t('依樣品數','By sample'),use:t('依次數','By session'),none:t('收費待確認','Rate pending')})[key];
const inputLabel=(s,el)=>'<label class="field">'+s+el+'</label>';
const btn=(action,label)=>'<button type="button" class="btn secondary small" data-rate-action="'+action+'">'+label+'</button>';
const rateRow=(v,t)=>'<div class="rate-row">'+inputLabel(t('身分名稱','Identity'),'<input name="rate_name" maxlength="80" value="'+esc(v.name)+'" required>')+
 inputLabel(t('單價（NT$）','Price (NT$)'),num('rate_price',v.price,'max="1000000000" placeholder="'+t('待確認','Pending')+'"'))+btn('remove',t('移除','Remove'))+'</div>';
export function feeEditor(current,t){
 const r=billingDraft(current),afm=current?.id==='vero-afm',lock=afm?'disabled':'';
 const field=(name,label,value,extra='')=>inputLabel(label,num(name,value,'required '+extra));
 return '<details class="fee-editor" data-fees><summary>'+t('收費設定','Billing settings')+' · '+methodName(r.method,t)+'</summary>'+
 '<p class="note">'+t('各台儀器分開計價。變更只套用在生效日以後的時段，已確認的預約保留原費率。','Rates apply by session date. Confirmed bookings keep the original terms.')+'</p>'+
 '<div class="form-grid">'+inputLabel(t('計費方式','Charge by'),'<select name="fee_method">'+(afm?['hour','none']:['none','hour','use','sample']).map(k=>opt(k,methodName(k,t),r.method)).join('')+'</select>')+
 inputLabel(t('生效日期','Effective date'),'<input name="fee_effective" type="date" value="'+esc(r.effective)+'" required>')+'</div>'+
 '<div data-fee-fields><div class="form-grid">'+inputLabel(t('計費單位','Billing unit'),'<input name="fee_unit" maxlength="24" value="'+esc(r.unit)+'" required '+lock+'>')+
 field('fee_min',t('最低計費量','Minimum quantity'),r.minimum,lock)+field('fee_step',t('計費間隔','Billing increment'),r.step,lock)+
 field('fee_discount',t('優惠（折減 %）','Discount (%)'),r.discount,lock+' max="100"')+'</div>'+
 (afm?'<p class="note">'+t('限 AFM 自行操作。每筆依實際時數進位至整小時，最低 1 小時，不適用會員優惠。','AFM self-operation only. Round each session up to a full hour, minimum one hour. No membership discount.')+'</p>':'')+
 inputLabel(t('定價方式','Pricing'),'<select name="fee_kind" '+lock+'>'+opt('uniform',t('統一價格','Uniform price'),r.uniform?'uniform':'')+opt('group',t('依收費身分','By identity'),!r.uniform?'group':'')+'</select>')+
 '<div data-single>'+inputLabel(t('單價（NT$）','Price (NT$)'),num('fee_price',r.uniform?r.rates[0].price:null,'placeholder="'+t('待確認','Pending')+'"'))+'</div>'+
 '<div data-multi><div data-rates>'+(r.uniform?(afm?billingDraft({id:'vero-afm'}).rates:[{name:'',price:null}]):r.rates).map(row=>rateRow(row,t)).join('')+'</div>'+
 btn('add',t('新增收費身分','Add rate'))+
 '<details class="fee-assign"><summary>'+t('指定收費身分','Assign billing identities')+'</summary>'+
 '<p class="note">'+t('個人設定優先。未指定且無實驗室設定時，費用待核對。','Individual overrides take precedence. Unassigned accounts without a lab rate require review.')+'</p>'+
 '<input type="search" name="fee_search" placeholder="'+t('搜尋實驗室或姓名','Find a lab or a person')+'" aria-label="'+t('搜尋收費對象','Find a billing subject')+'">'+
 '<div data-assign-list></div></details></div></div></details>';
}
export function bindFeeEditor(form,current,d,t){
 const root=form.querySelector('[data-fees]'),one=s=>root.querySelector(s),all=s=>[...root.querySelectorAll(s)],el=form.elements;
 const draft=billingDraft(current),terms=one('[data-fee-fields]'),multi=one('[data-multi]'),single=one('[data-single]');
 const labels=()=>all('[name=rate_name]').map(x=>x.value.trim());
 const source={labs:(d.labs||[]).filter(l=>!l.deleted_at),users:d.priority_members||d.users};
 // Keep mappings for inactive people while allowing an authorized editor to rename a class.
 const choices={users:new Map(),labs:new Map()};
 for(const kind of ['users','labs'])for(const [id,name] of Object.entries(draft[kind]||{})){
  const row=all('.rate-row')[labels().indexOf(name)];if(row)choices[kind].set(id,row);
 }
 const panel=one('[data-assign-list]');
 function assignments(){
  const needle=el.fee_search.value.trim().toLowerCase(),rows=all('.rate-row');
  const names=labels(),frag=document.createDocumentFragment();
  for(const kind of ['labs','users']){
   const h=document.createElement('h4');h.textContent=kind==='labs'?t('實驗室','Labs'):t('個人','People');frag.append(h);
   for(const p of source[kind]){
    const extra=kind==='users'?source.labs.find(l=>l.id===p.lab_id)?.name:'';
    const title=p.name+(extra?' · '+extra:'');
    if(needle&&!title.toLowerCase().includes(needle))continue;
    const line=document.createElement('label');line.textContent=title;
    const select=document.createElement('select');select.name='fee_'+kind+'_'+p.id;
    select.innerHTML=opt('',kind==='users'?t('依實驗室','Use lab rate'):t('未指定','Unassigned'),'')+
      names.map((name,j)=>opt(String(j),name||'—',choices[kind].get(p.id)===rows[j]?String(j):null)).join('');
    select.onchange=()=>{if(select.value==='')choices[kind].delete(p.id);else choices[kind].set(p.id,rows[Number(select.value)]);};
    line.append(select);frag.append(line);
   }
  }
  panel.replaceChildren(frag);
 }
 function sync(){
  terms.hidden=el.fee_method.value==='none';multi.hidden=el.fee_kind.value==='uniform';single.hidden=!multi.hidden;
  for(const control of all('[name]'))control.disabled=!!control.closest('[hidden]')||
    current?.id==='vero-afm'&&['fee_min','fee_step','fee_unit','fee_discount'].includes(control.name);
  if(current?.id==='vero-afm'){
   el.fee_kind.value='group';el.fee_kind.disabled=true;
   for(const row of all('.rate-row'))if(row.querySelector('[name=rate_name]').value==='免費'&&row.querySelector('[name=rate_price]').value==='0'){
    for(const control of row.querySelectorAll('input,button'))control.disabled=true;
   }
  }
  for(const n of [el.fee_step,el.fee_min])n.step=el.fee_method.value==='hour'?'0.01':'1';
  el.fee_step.min=el.fee_step.step;
  one('summary').textContent=t('收費設定','Billing settings')+' · '+methodName(el.fee_method.value,t);
  if(one('.fee-assign').open)assignments();
 }
 root.addEventListener('input',e=>{if(e.target.name==='fee_search')assignments();else root.dataset.edited='1';});
 root.addEventListener('change',e=>{
  if(e.target.name!=='fee_search')root.dataset.edited='1';
  if(e.target===el.fee_method){
   el.fee_unit.value={hour:'小時',sample:'件',use:'次'}[el.fee_method.value]||'小時';
   if(current?.id==='vero-afm'&&draft.method==='none')el.fee_kind.value='group';
  }
  if(['fee_method','fee_kind','rate_name'].includes(e.target.name))sync();
 });
 one('.fee-assign').addEventListener('toggle',()=>{if(one('.fee-assign').open)assignments();});
 root.addEventListener('click',e=>{
  const action=e.target.closest('[data-rate-action]')?.dataset.rateAction;if(!action)return;
  if(action==='add')one('[data-rates]').insertAdjacentHTML('beforeend',rateRow({name:'',price:null},t));
  if(action==='remove'){if(all('.rate-row').length<2)return;e.target.closest('.rate-row').remove();}
  root.dataset.edited='1';sync();
 });
 root.readBilling=()=>{
  if(!root.dataset.edited)return {};
  const number=x=>x.value.trim()===''?null:Number(x.value);
  const uniform=el.fee_kind.value==='uniform',list=all('.rate-row');
  const rates=uniform?[{name:'統一',price:number(el.fee_price)}]:list.map(row=>({name:row.querySelector('[name=rate_name]').value.trim(),price:number(row.querySelector('[name=rate_price]'))}));
  const map=k=>uniform?{}:Object.fromEntries([...choices[k]].filter(([,row])=>list.includes(row)).map(([id,row])=>[id,rates[list.indexOf(row)].name]));
  return {billing:{method:el.fee_method.value,unit:el.fee_unit.value.trim(),effective:el.fee_effective.value,minimum:number(el.fee_min),step:number(el.fee_step),discount:number(el.fee_discount),self_only:current?.id==='vero-afm',uniform,rates,labs:map('labs'),users:map('users')}};
 };
 sync();
}

const pending=t=>t('收費待確認','Rate pending');
export function tariff(d,i,t,days=Date.now()){
 // Render only versions that apply to slot starts in the visible Taipei calendar.
 const groups=[];
 for(const day of Array.isArray(days)?days:[days]){
  const r=billingRule(i,day),prev=groups.at(-1);
  if(prev&&prev.r?.effective===r?.effective)prev.last=day;
  else groups.push({r,first:day,last:day});
 }
 return groups.map(({r,first,last})=>{
  const date=typeof first==='string'?first+(first!==last?' – '+last:''):'';
  return tariffGroup(d,i,t,r,date);
 }).join('');
}
function tariffGroup(d,i,t,r,date){
 const assisted=d.certifications?.some(c=>c.user_id===d.me.id&&c.instrument_id===i.id&&c.level==='assisted');
 const title='<b>'+t('收費標準','Rates')+(date?' · '+esc(date):'')+'</b>';
 if(!r||r.method==='none'||r.self_only&&assisted)return '<div class="rate-info">'+title+'<span>'+pending(t)+'</span></div>';
 const identity=r.uniform?r.rates[0].name:r.users[d.me.id]||r.labs[d.me.lab_id];
 const list=r.rates.map(row=>'<span class="'+(row.name===identity?'my-rate':'')+'">'+(r.uniform?'':esc(row.name)+' ')+(row.price==null?pending(t):cash(row.price)+' / '+esc(r.unit))+'</span>').join('');
 return '<div class="rate-info">'+title+list+(!identity?'<span>'+pending(t)+'</span>':'')+
 '<small>'+methodName(r.method,t)+' · '+t('最低 ','Min ')+r.minimum+esc(r.unit)+' · '+t('每 ','Round up by ')+r.step+esc(r.unit)+t(' 進位','')+
 (r.self_only?t(' · 限自行操作，無會員優惠',' · Self-operation only, no member discount'):'')+(r.discount?' · '+t('優惠 ','Discount ')+r.discount+'%':'')+'</small></div>';
}
export function quote(d,id,b,t){
 const i=d.instruments.find(x=>x.id===id);
 if(!i||!d.me||!(Date.parse(b.end)>Date.parse(b.start)))return '';
 const r=billingQuote(d,d.me,i,b),text=r.amount==null?pending(t):[r.identity,cash(r.price)+' × '+r.quantity+r.unit+' = '+cash(r.amount)].filter(Boolean).join(' · ');
 return '<span class="fee-estimate">'+t('試算','Estimate')+'　'+esc(text)+'</span>';
}
export function lockedPrice(b,t){
 const r=b.billing;
 if(!Object.hasOwn(r,'price'))return '';
 const prefix=b.status==='pending'?t('送審試算，核准時確認','Estimate at submission, confirmed on approval')+' · ':'';
 return '<span>'+prefix+(r.price==null?pending(t):esc(r.identity)+' · '+cash(r.price)+' / '+esc(r.unit))+'</span>';
}
export function sampleField(b,t,actual=false,n){
 if(b?.method!=='sample')return '';
 return inputLabel(actual?t('實際樣品數','Actual samples'):t('預計樣品數','Estimated samples'),'<input name="sample_count" type="number" min="1" max="1000000" step="1" value="'+esc(n)+'" placeholder="'+t('未填將列待核對','Pending if blank')+'">');
}
export const sampleArg=f=>f.get('sample_count')?{sample_count:Number(f.get('sample_count'))}:{};
