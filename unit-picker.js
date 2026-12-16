// Filtering leaves the actual unit selection explicit, even for matching prefixes.
export function unitPicker(labs,selected,t,esc,options,field,proposal){
 const items=labs.filter(l=>!l.deleted_at).map(l=>[l.id,l.name]);
 if(proposal)items.unshift(['+new',t('核准新增「','Create “')+proposal+t('」','”')]);
 if(!selected)items.unshift(['',t('請選擇所屬單位','Select a unit')]);
 const title=proposal?t('實驗室申請','Proposed lab'):t('所屬單位','Affiliation');
 return '<div class="unit-picker">'+field(title,'<select name="lab" required>'+options(items,selected)+'</select>')+
  '<input type="search" data-unit-search autocomplete="off" aria-label="'+t('搜尋單位','Search units')+'" placeholder="'+t('搜尋實驗室或單位','Search labs or units')+'">'+
  '<small class="unit-not-found" role="status" hidden>'+t('查無符合的單位','No matching units')+'</small></div>';
}
export function bindUnitPicker(dialog){
 const input=dialog.querySelector('[data-unit-search]');
 if(!input)return;
 const select=dialog.querySelector('select[name=lab]'),items=[...select.options],empty=dialog.querySelector('.unit-not-found');
 let chosen=select.value;
 select.onchange=()=>{chosen=select.value;};
 input.oninput=()=>{
  const query=input.value.trim().toLocaleLowerCase();
  const filtered=items.filter(o=>!query||o.value&&o.textContent.toLocaleLowerCase().includes(query));
  empty.hidden=filtered.length>0;
  select.replaceChildren(...filtered);
  if(filtered.some(o=>o.value===chosen))select.value=chosen;
  else select.selectedIndex=-1;
 };
}
