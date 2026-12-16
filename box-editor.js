import {boxSlots,occupiedProbes,stockStamp} from './box-inventory.js';
import {layoutFor} from './workflows.js';
import {accessFields,bindAccessFields,accessArgs} from './box-access-ui.js';

export const modelPhotoInput='<input type="file" name="model_image" accept="image/jpeg,image/png,image/webp">';
export async function modelImage(file) {
 if(!file?.size)return undefined;
 if(file.size>3*1024*1024||!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error('invalid_photo');
 const image=await createImageBitmap(file);
 try {
  const scale=Math.min(1,320/Math.max(image.width,image.height)),canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
  const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
  const result=canvas.toDataURL('image/jpeg',0.7);if(result.length>90000)throw Error('invalid_photo');return result;
 }finally{image.close();}
}

export function boxEditor(c,box,{models,specFields,metadataFields,finishPhoto}) {
 const {t,esc,field,options,modal}=c;
 const current=box?occupiedProbes(c.d,box):[], initial=box?.capacity??(box?box.rows*box.columns:50);
 const number=(key,label,value,min,max)=>field(label,`<input name="${key}" type="number" min="${min}" max="${max}" value="${value}" required>`);
 const choices=[['',t('未綁定型號','No linked model')],...models.map(m=>[m.id,m.name+' · '+(c.d.labs.find(l=>l.id===m.lab_id)?.name||t('中心','Center'))]),['+new',t('＋ 新增型號','＋ New model')]];
 const gridState=new Set(current.map(p=>p.slot));
 const shapeInitial=box||layoutFor(initial);
 const modelBlock=field(t('探針型號','Probe model'),`<select name="model_id">${options(choices,box?.model_id||'')}</select>`)+
   `<div data-new-model hidden>${field(t('型號名稱','Model name'),'<input name="new_name" maxlength="100">')}${field(t('型號照片','Model photo'),modelPhotoInput)}</div>`;
 const procurement=field(t('新入庫單價 NT$','New item price NT$'),`<input type="number" name="price" step="0.01" min="0" value="${box?.unit_price??''}">`)+metadataFields(c,box||{})+
   field(t('針盒照片','Box photo'),'<input type="file" name="photo" accept="image/jpeg,image/png,image/webp">');
 const title=box?t('編輯針盒','Edit box'):t('建立並發佈針盒','Create and publish box');
 const body=field(t('針盒名稱','Box name'),`<input name="name" required maxlength="100" value="${esc(box?.name||'')}">`)+
   '<div class="form-grid">'+number('capacity',t('總格數','Total positions'),initial,1,520)+number('quantity',t('目前探針數量','Current probe count'),box?current.length:0,0,520)+'</div>'+
   accessFields(c,box)+
   '<details><summary>'+t('排列與逐格設定','Layout and positions')+'</summary><div class="form-grid">'+
   number('rows',t('行數','Rows'),shapeInitial.rows,1,26)+number('columns',t('列數','Columns'),shapeInitial.columns,1,20)+'</div><div data-slot-grid class="inventory-grid"></div></details>'+
   '<div data-removal></div>'+modelBlock+'<details data-specs><summary>'+t('探針規格','Probe specifications')+'</summary><div class="form-grid">'+specFields(c,box||{})+'</div></details>'+
   '<details><summary>'+t('採購資料與照片','Procurement and photo')+'</summary><div class="form-grid">'+procurement+'</div></details>'+
   (!box&&c.system(c.me())?field(t('所屬單位','Owning lab'),`<select name="lab">${options([['',t('中心庫存','Center stock')],...c.d.labs.map(l=>[l.id,l.name])],'')}</select>`):'');
 let manualLayout=false,removed=[];
 modal(title,body,async f=>{
  const args=Object.fromEntries([...f].filter(([key])=>!/^(view|take)_access/.test(key)));
  Object.assign(args,accessArgs(f,box));for(const k of ['photo','model_image','new_name','confirm','lab'])delete args[k];
  for(const k of ['capacity','quantity','rows','columns'])args[k]=Number(args[k]);
  if(args.price==='')delete args.price;else args.price=Number(args.price);
  args.occupied_slots=[...gridState];args.instrument_id=c.state.instrument;
  if(args.model_id==='+new'){
   args.new_model={name:f.get('new_name'),...Object.fromEntries(['tip','tip_radius','coating','resonance_frequency','force_constant','vendor','supplier_phone'].map(k=>[k,f.get(k)||''])),model_photo:await modelImage(f.get('model_image'))};delete args.model_id;
  }else args.model_revision=models.find(m=>m.id===args.model_id)?.revision;
  if(box){Object.assign(args,{id:box.id,revision:box.revision,stock_stamp:stockStamp(current),confirm_removals:f.has('confirm')?removed.map(p=>p.id):[]});}
  else args.lab_id=f.get('lab');
  const saved=await c.run(box?'edit_probe_table':'add_probe_table',args);c.state.probeTable=saved.id;await finishPhoto(c,f.get('photo'),saved);
 });
 bindAccessFields(c,box);
 const form=document.querySelector('#dialog form'),e=form.elements;
 const shape=()=>({rows:Number(e.rows.value),columns:Number(e.columns.value),capacity:Number(e.capacity.value)});
 function draw(){
  const s=shape(),grid=form.querySelector('[data-slot-grid]');
  if(s.rows<1||s.rows>26||s.columns<1||s.columns>20||s.capacity<1||s.capacity>520)return;
  grid.style.gridTemplateColumns='repeat('+s.columns+',minmax(2.4em,1fr))';
  grid.innerHTML=boxSlots(s).map(slot=>`<button type="button" data-position="${slot}" aria-pressed="${gridState.has(slot)}">${slot}</button>`).join('');
  removed=current.filter(p=>!gridState.has(p.slot));
  form.querySelector('[data-removal]').innerHTML=removed.length?`<label><input type="checkbox" name="confirm" required> ${t('確認移除以下位置的探針','Confirm removal of probes at')} ${removed.map(p=>p.slot).join(', ')}</label>`:'';
 }
 form.querySelector('[data-slot-grid]').onclick=event=>{
  const slot=event.target.closest('[data-position]')?.dataset.position;if(!slot)return;
  if(gridState.has(slot))gridState.delete(slot);else gridState.add(slot);
  e.quantity.setCustomValidity('');e.quantity.value=gridState.size;draw();
 };
 form.oninput=event=>{
  const key=event.target.name;if(!['capacity','quantity','rows','columns'].includes(key)||event.target.value==='')return;
  if(key==='rows'||key==='columns')manualLayout=true;
  if(key==='capacity'&&!manualLayout){const n=Number(e.capacity.value);if(n<1||n>520)return;const v=box?{columns:Math.max(box.columns,Math.ceil(n/26)),rows:Math.ceil(n/Math.max(box.columns,Math.ceil(n/26)))}:layoutFor(n);e.rows.value=v.rows;e.columns.value=v.columns;}
  const s=shape();if(s.rows>26||s.columns>20||s.capacity>520)return;
  const allowed=boxSlots(s);for(const slot of gridState)if(!allowed.includes(slot))gridState.delete(slot);
  if(key==='quantity'){
   const n=Number(e.quantity.value);if(n<0||n>allowed.length){e.quantity.setCustomValidity(t('數量超出格位容量','Count exceeds capacity'));return;}
   for(const slot of [...allowed].reverse())if(gridState.size>n)gridState.delete(slot);
   for(const slot of allowed)if(gridState.size<n)gridState.add(slot);
  }
  e.quantity.setCustomValidity('');e.quantity.value=gridState.size;draw();
 };
 function chooseModel(change){
  const model=models.find(m=>m.id===e.model_id.value),newModel=e.model_id.value==='+new';
  form.querySelector('[data-new-model]').hidden=!newModel;e.new_name.required=newModel;
  for(const k of ['tip','tip_radius','coating','resonance_frequency','force_constant']){
   e[k].readOnly=!!model;if(change||model)e[k].value=model?.[k]||'';
  }
  if(change&&model)for(const k of ['vendor','supplier_phone'])if(!e[k].value)e[k].value=model[k]||'';
 }
 e.model_id.onchange=()=>chooseModel(true);chooseModel(false);draw();
}
