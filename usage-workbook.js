import {statementKey,summarizeStatement} from './payables.js';
// Browser-side OOXML export. No external service or worksheet data in local storage.
const utf8=new TextEncoder();
const xml=s=>String(s??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const table=new Uint32Array(256);
for(let i=0;i<256;i++){let n=i;for(let j=0;j<8;j++)n=n&1?0xedb88320^(n>>>1):n>>>1;table[i]=n;}
function crc(bytes){let c=0xffffffff;for(const b of bytes)c=table[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function zip(parts){
 const bytes=(...xs)=>new Uint8Array(xs.flat()),short=n=>[n&255,(n>>>8)&255],int=n=>[...short(n),...short(n>>>16)];
 const files=[],directory=[];let offset=0,size=0;
 for(const [name,text] of Object.entries(parts)){
  const key=utf8.encode(name),value=utf8.encode(text);
  const common=[short(20),short(2048),short(0),short(0),short(33),int(crc(value)),int(value.length),int(value.length),short(key.length),short(0)];
  const local=bytes(int(0x04034b50),...common),header=bytes(int(0x02014b50),short(20),...common,short(0),short(0),short(0),int(0),int(offset));
  files.push(local,key,value);directory.push(header,key);
  offset+=local.length+key.length+value.length;size+=header.length+key.length;
 }
 const count=directory.length/2;
 return new Blob([...files,...directory,bytes(int(0x06054b50),int(0),int(count*65537),int(size),int(offset),short(0))],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
const prolog='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main',rels='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const font=(size,color,bold)=>'<font>'+(bold?'<b/>':'')+'<sz val="'+size+'"/><color rgb="FF'+color+'"/><name val="Microsoft JhengHei"/></font>';
const fill=c=>'<fill><patternFill patternType="solid"><fgColor rgb="FF'+c+'"/><bgColor indexed="64"/></patternFill></fill>';
const style=(f=0,b=0,n=0)=>'<xf numFmtId="'+n+'" fontId="'+f+'" fillId="'+b+'" borderId="0" xfId="0" applyFill="1" applyFont="1" applyAlignment="1" applyNumberFormat="1"><alignment vertical="center" wrapText="1"/></xf>';
const styles=prolog+'<styleSheet xmlns="'+ns+'"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>'+
 '<fonts count="5">'+font(11,'203848')+font(15,'174F47',true)+font(11,'FFFFFF',true)+font(11,'85500D',true)+font(11,'1E6257',true)+'</fonts>'+
 '<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'+fill('223E52')+fill('E3F3EF')+fill('FFF3D1')+'</fills>'+
 '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'+
 '<cellXfs count="9">'+[style(),style(1,3),style(2,2),style(0,0,164),style(3,4),style(4,3),style(4,3,164),style(0,0,14),style(0,0,3)].join('')+'</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
const col=i=>String.fromCharCode(66+i);
function cell(ref,{v,s,f}){
 const a='<c r="'+ref+'" s="'+(s||0)+'"';
 if(v==null)return a+'/>';
 if(f)return a+(typeof v==='string'?' t="str"':'')+'><f>'+xml(f)+'</f><v>'+xml(v)+'</v></c>';
 return typeof v==='number'?a+'><v>'+v+'</v></c>':a+' t="inlineStr"><is><t xml:space="preserve">'+xml(v)+'</t></is></c>';
}
function sheet(widths,hidden=99){
 const rows=[],merges=[];
 const row=(i,values,height=25)=>rows.push('<row r="'+i+'" ht="'+height+'" customHeight="1">'+values.map((v,j)=>cell(col(j)+i,typeof v==='object'&&v!==null?v:{v})).join('')+'</row>');
 const banner=(i,text,s=1)=>{row(i,[{v:text,s}],s===1?34:31);merges.push('B'+i+':'+col(Math.min(hidden,widths.length)-1)+i);};
 const headers=(i,labels)=>row(i,labels.map(v=>({v,s:2})),32);
 const finish=(filter='')=>prolog+'<worksheet xmlns="'+ns+'"><sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="7" topLeftCell="A8" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="3" customWidth="1"/>'+
  widths.map((n,j)=>'<col min="'+(j+2)+'" max="'+(j+2)+'" width="'+n+'" customWidth="1"'+(j>=hidden&&j<hidden+2?' hidden="1"':'')+'/>').join('')+'</cols><sheetData>'+rows.join('')+'</sheetData>'+
  (filter?'<autoFilter ref="'+filter+'"/>':'')+'<mergeCells count="'+merges.length+'">'+merges.map(m=>'<mergeCell ref="'+m+'"/>').join('')+'</mergeCells><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>';
 return {row,banner,headers,finish};
}
const decimal=(v,f,s=3)=>({v,f,s});
const review='待核對';
const amount=(v,f,s=3)=>v==null?{v:review,s:4,f}:{v,s,f};
export function usageWorkbook(report,scope=''){
 const {rows,byLab,breakdown,totals}=report;
 if(!Array.isArray(rows)||rows.length>1048568||byLab.length+breakdown.length>1048555)throw Error('invalid_analysis_range');
 // A grand total alone cannot catch amounts assigned to the wrong lab. Reconcile
 // each cached value with its own detail group, including missing-charge states.
 const expected=summarizeStatement(rows);
 const matches=(item,reference)=>item&&Object.keys(reference).every(field=>item[field]===reference[field]);
 const groupMatches=(list,refs)=>list.length===refs.length&&refs.every((ref,i)=>matches(list[i],ref));
 if(new Set(rows.map(x=>x.id)).size!==rows.length||rows.some(r=>!r.id||(r.reason?r.amount!==null:!Number.isFinite(r.amount)))||
  !matches(totals,expected.totals)||!groupMatches(byLab,expected.byLab)||!groupMatches(breakdown,expected.breakdown))throw Error('billing_check');
 const labID=new Map(byLab.map((x,j)=>[x.lab_id,j+1]));
 const groupID=new Map(breakdown.map((x,j)=>[statementKey(x),j+1]));
 const title=report.from+' 至 '+report.to+'　'+scope+'　金額單位為新臺幣';
 const d=sheet([44,16,26,22,24,20,15,15,15,12,16,17,35,12,12,21,29],13);
 d.banner(2,'使用明細');d.banner(3,title,0);d.banner(5,'按預約及首次領用編號核對。儀器依核准時的費率與實際用量計算，探針只計一次，待核對金額不列入已計價小計。',5);
 d.headers(7,['預約編號／領用編號','使用日期','實驗室','使用者','儀器','收費身分','預約時數','實際時數','計費量','單位','單價','單筆費用','計費狀態／待核對原因','實驗室組','計價組','身分來源','耗材編號']);
 rows.forEach((r,j)=>{
  const i=8+j;
  d.row(i,[r.id,{v:Date.parse(r.day+'T00:00:00Z')/86400000+25569,s:7},r.lab,r.user,r.instrument,r.identity,decimal(r.booked),decimal(r.actual),decimal(r.quantity),r.unit,decimal(r.price),
   amount(r.amount),{v:r.reason||'已計價',s:r.reason?4:0},labID.get(r.lab_id),groupID.get(statementKey(r)),r.source||'歷史未記錄',r.serial||''],35);
 });
 const end=rows.length+7;
 const s=sheet([30,17,16,16,19,16,19,19,20]);
 s.banner(2,'各實驗室儀器用量與應付金額');s.banner(3,'實驗室總表',5);s.banner(5,title,0);
 s.headers(7,['實驗室','使用次數','預約時數','實際時數','已計價小計','待核對筆數','應付金額']);
 // Numeric group keys keep equal names, wildcards and renamed instruments apart.
 const range=c=>"'使用明細'!$"+c+"$8:$"+c+"$"+end;
 function metrics(x,i,summary){
  const where=range(summary?'O':'P')+','+(summary?labID.get(x.lab_id):groupID.get(statementKey(x)));
  const sum=c=>'SUMIFS('+range(c)+','+where+')';
  const price='IF(COUNTIFS('+where+','+range('N')+',"已計價")=0,"待核對",ROUND('+sum('M')+',2))';
  const check=decimal(x.pending,'COUNTIFS('+where+','+range('N')+',"<>已計價")',0);
  const count=decimal(x.count,'COUNTIFS('+where+','+range('I')+',">0")',0);
  const actual=decimal(x.actual,x.actual==null?undefined:sum('I'));
  return summary?[x.lab,count,decimal(x.booked,sum('H')),actual,amount(x.subtotal,price),check,amount(x.payable,'IF(G'+i+'>0,"待核對",F'+i+')')]:
   [x.lab,x.instrument,count,actual,amount(x.quantity,x.quantity==null?undefined:sum('J')),x.unit,amount(x.subtotal,price),check,amount(x.payable,'IF(I'+i+'>0,"待核對",H'+i+')')];
 }
 byLab.forEach((x,j)=>s.row(8+j,metrics(x,8+j,true),32));
 const n=8+byLab.length,groupRow=n+4;
 if(byLab.length){
  const sum=c=>'SUM('+c+'8:'+c+(n-1)+')';
  s.row(n,[{v:'合計',s:5},decimal(totals.count,sum('C'),5),decimal(totals.booked,sum('D'),6),decimal(totals.actual,sum('E'),6),amount(totals.subtotal,totals.subtotal==null?undefined:sum('F'),6),decimal(totals.pending,sum('G'),5),amount(totals.payable,'IF(G'+n+'>0,"待核對",F'+n+')',6)],31);
 }else s.banner(n,'篩選範圍內沒有應計或待核對的使用紀錄。',5);
 s.banner(n+2,'各實驗室按儀器與計費單位拆分');
 s.headers(groupRow,['實驗室','儀器','使用次數','實際時數','計費量','單位','已計價小計','待核對筆數','應付金額']);
 breakdown.forEach((x,j)=>s.row(groupRow+1+j,metrics(x,groupRow+1+j,false),38));
 s.banner(groupRow+breakdown.length+2,'如有待核對項目，請查看「使用明細」後再結算。應付金額與估算收益、實際收款分開。',5);
 const links=items=>prolog+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+items.map(([type,path],i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+rels+'/'+type+'" Target="'+path+'"/>').join('')+'</Relationships>';
 const mime='application/vnd.openxmlformats-officedocument.spreadsheetml.';
 const files=['workbook.xml','worksheets/sheet1.xml','worksheets/sheet2.xml','styles.xml'];
 return zip({
 '[Content_Types].xml':prolog+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+files.map((file,j)=>'<Override PartName="/xl/'+file+'" ContentType="'+mime+['sheet.main','worksheet','worksheet','styles'][j]+'+xml"/>').join('')+'</Types>',
 '_rels/.rels':links([['officeDocument','xl/workbook.xml']]),
 'xl/workbook.xml':prolog+'<workbook xmlns="'+ns+'" xmlns:r="'+rels+'"><bookViews><workbookView activeTab="0"/></bookViews><sheets><sheet name="實驗室總表" sheetId="1" r:id="rId1"/><sheet name="使用明細" sheetId="2" r:id="rId2"/></sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>',
 'xl/_rels/workbook.xml.rels':links([['worksheet',files[1]],['worksheet',files[2]],['styles',files[3]]]),
 'xl/styles.xml':styles,'xl/worksheets/sheet1.xml':s.finish(),'xl/worksheets/sheet2.xml':d.finish(rows.length?'B7:R'+end:'')
 });
}
