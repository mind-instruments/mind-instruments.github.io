// A private in-memory channel per login, never a token or snapshot in shared
// storage. Other accounts and independently signed-in tabs cannot join it.
// A cold/resumed tab always checks the server before displaying a peer's data.
class TabViews {
 static async open(client,token){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('instrument-views-v1:'+token));
  const name='instrument-views-'+Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
  return new TabViews(client,name);
 }
 constructor(client,name){
  this.client=client;
  this.name=name;
  this.channel=new BroadcastChannel(name);
  this.channel.onmessage=event=>this.receive(event.data);
 }
 close(){this.channel.close();this.incoming=null;this.latest=null;this.resolve?.();}
 send(message){try{this.channel.postMessage(message);}catch{/* A normal server read remains available. */}}
 receive(msg){
  const {client}=this;
  if(client.views!==this||client.authChanging||!msg)return;
  if(msg.type==='need'){
   if(client.saved&&client.saved.sync.version>msg.after&&client.canReuseSnapshot())this.send({type:'seed',id:msg.id,view:this.pack(client.saved)});
   return;
  }
  if(msg.type==='seed'&&(!this.seedId||msg.id!==this.seedId))return;
  let view;
  if(msg.type==='checked'){
   view=[this.incoming,client.saved].find(x=>x&&x.sync.version===msg.version&&x.value.sessionContext===msg.context);
  }else if(msg.view?.value?.sessionContext&&Array.isArray(msg.view.sync?.parts)){
   const {sync,value,start,wall}=msg.view;
   view={sync,value,timing:{wall,monotonic:start-performance.timeOrigin}};
  }
  if(!view||!Number.isSafeInteger(view.sync.version)||!client.canReuseSnapshot(view))return;
  const version=view.sync.version;
  if(version<Math.max(client.saved?.sync.version||0,this.incoming?.sync.version||0))return;
  if(msg.type==='seed'){
   if(!this.incoming||this.incoming.sync.version<version)this.incoming=view;
   this.resolve?.();
   return;
  }
  if(!Number.isFinite(msg.started)||msg.started<(this.latest?.started||0))return;
  this.incoming=view;
  this.latest={started:msg.started,watch:msg.watch};
  this.resolve?.();
  if(client.saved&&view.value.sessionContext===client.sessionContext&&version>client.saved.sync.version){
   client.onSharedChange?.();
  }
 }
 pack(view){
  const {sync,value,timing}=view;
  return {sync,value,start:performance.timeOrigin+timing.monotonic,wall:timing.wall};
 }
 publish(changed,started,watch){
  const view=this.client.saved;
  if(!view||this.client.views!==this)return;
  if(!this.incoming||this.incoming.sync.version<=view.sync.version){
   this.incoming=null;
   this.latest=null;
  }
  const meta={started,watch};
  if(changed)this.send({...meta,type:'snapshot',view:this.pack(view)});
  else this.send({...meta,type:'checked',version:view.sync.version,context:view.value.sessionContext});
 }
 async prime(queued){
  const version=this.client.saved?.sync.version||0;
  if(version&&!queued||this.incoming?.sync.version>version)return;
  // A lock can be granted before the prior owner's message task runs.
  // Ask for newer data only. A seed is never trusted without a server check.
  this.seedId=crypto.randomUUID();
  await new Promise(resolve=>{
   const timer=setTimeout(resolve,85);
   this.resolve=()=>{clearTimeout(timer);resolve();};
   this.send({type:'need',id:this.seedId,after:version});
  });
  this.resolve=null;
  this.seedId=null;
 }
 async read(task){
  // If a tab is suspended or its renderer stalls, do not block the others.
  let entered=false;
  try{
   const run=async queued=>{
    entered=true;
    await this.prime(queued);
    return task(this);
   };
   const result=await navigator.locks.request(this.name,{ifAvailable:true},lock=>lock?run(false):null);
   if(entered)return result;
   return await navigator.locks.request(this.name,{signal:AbortSignal.timeout(8500)},async()=>{
    return run(true);
   });
  }catch(error){
   if(entered)throw error;
   return task(null);
  }
 }
}

export class Client {
 mode='server';sessionEpoch=0;snapshotSequence=0;authChanging=false;sessionContext=null;sessionScope=null;identityKey=null;
 constructor(){
  this.external=typeof location!=='undefined'&&location.hostname==='mind-instruments.github.io';
  this.tokenKey='cnmm-github-session';
  this.token=this.external?sessionStorage.getItem(this.tokenKey):null;
  this.sessionGroup=this.token&&sessionStorage.getItem(this.tokenKey+':group');
  if(typeof window!=='undefined'&&typeof BroadcastChannel==='function'){
   this.channel=new BroadcastChannel('cnmm-session');
   this.channel.onmessage=e=>{
    const {type,group}=e.data||{};
    if(!['changing','changed'].includes(type))return;
    if(this.external){
     // Duplicating a tab copies its sessionStorage. Independent sign-ins do
     // not share a session. Pre-upgrade tabs can use the original context.
     if(!group||group!==(this.sessionGroup||this.sessionContext))return;
     this.sessionGroup=group;
    }
    this.invalidateSession(type);
   };
  }
 }
 setToken(token){
  this.closeViews();
  this.token=token;
  if(!this.external)return;
  this.sessionGroup=token?crypto.randomUUID():null;
  if(token){
   sessionStorage.setItem(this.tokenKey,token);
   sessionStorage.setItem(this.tokenKey+':group',this.sessionGroup);
  }else{
   sessionStorage.removeItem(this.tokenKey);
   sessionStorage.removeItem(this.tokenKey+':group');
  }
 }
 endpoint(path){return this.external?'https://xnjjptqxzimrfprsyxmb.supabase.co/functions/v1/cnmm-api/api/'+path:'./api/'+path;}
 headers(){return {'Content-Type':'application/json','X-AFM-Request':'1',...(this.sessionContext?{'X-AFM-Context':this.sessionContext}:{}),...(this.external&&this.token?{'X-CNMM-Session':this.token}:{})};}
 async resource(path){return fetch(this.endpoint(path),{credentials:this.external?'omit':'same-origin',headers:this.external&&this.token?{'X-CNMM-Session':this.token}:undefined,signal:AbortSignal.timeout(20000)});}
 invalidateSession(phase='changed'){this.closeViews();this.saved=null;this.sessionEpoch++;this.sessionScope=null;this.sessionContext=null;this.identityKey=null;this.onSessionChange?.(phase);}
 async init(){this.info=await this.request('info');if(this.info.version!==3||this.info.revision!==17)throw Error('server_upgrade_required');}
 async request(path,body){
  let r;try{r=await fetch(this.endpoint(path),{method:body?'POST':'GET',credentials:this.external?'omit':'same-origin',headers:this.headers(),...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000)});}catch{throw Error('server_error');}
  if(r.status===204&&path.startsWith('snapshot?'))return {unchanged:true,checked:Number(r.headers.get('X-CNMM-Checked'))};
  let data;try{data=await r.json();}catch{throw Error('server_error');}
  // A timeout or a gateway error is not proof that a write was rejected.
  if((r.status>=500||r.status===408||r.status===429&&path==='command')&&data?.error!=='storage_unavailable')throw Error('server_error');
  if(!r.ok&&!data)throw Error('server_error');
  if(r.ok&&path.startsWith('command-status?')&&!['unknown','completed','abandoned'].includes(data?.status))throw Error('server_error');
  if(r.ok&&path==='abandon-command'&&!['completed','abandoned'].includes(data?.status))throw Error('server_error');
  if(!r.ok){if(data.error==='session_changed'||data.error==='login_required'&&this.sessionContext)this.invalidateSession();if(data.error==='login_required'&&this.external)this.setToken(null);const failure=Error(data.error||'server_error');
   failure.rejectedContext=path==='command'&&r.status===409&&data.error==='session_changed';
   throw failure;}if(this.external&&data.session_token){this.setToken(data.session_token);delete data.session_token;}return data;
 }
 async transition(path,body){
  if(this.authChanging)throw Error('session_changed');
  this.closeViews();this.saved=null;
  const epoch=++this.sessionEpoch;
  this.sessionScope=null;this.identityKey=null;this.authChanging=true;
  const signingIn=['login','register','setup'].includes(path);
  if(signingIn)this.setToken(null);
  if(this.external&&!signingIn)this.sessionGroup||=this.sessionContext;
  const group=this.sessionGroup;
  const signal=type=>{if(!this.external||group)this.channel?.postMessage({type,group});};
  signal('changing');
  try{
   const out=await this.request(path,body);
   if(epoch!==this.sessionEpoch)throw Error('session_changed');
   return out;
  }finally{
   if(path==='logout')this.setToken(null);
   this.sessionContext=null;this.authChanging=false;if(epoch===this.sessionEpoch)this.sessionEpoch++;
   signal('changed');
  }
 }
 async login(email,password){return this.transition('login',{email,password});}
 async register(body){return this.transition('register',body);}
 async setup(body){return this.transition('setup',body);}
 async logout(){return this.transition('logout',{});}
 async switchUser(id){return this.transition('test/switch',{user_id:id});}
 async exitTest(){return this.transition('test/exit',{});}
 canReuseSnapshot(view=this.saved){
  const {sync,timing}=view||{};
  if(!sync)return false;
  if(!Number.isFinite(sync.serverNow)||!timing)return Date.now()<sync.until;
  // Start at request time so a slow response never extends the server deadline.
  // The monotonic timer survives clock corrections. Wall elapsed covers sleep
  // on devices where performance.now() stops while suspended.
  const elapsed=Math.max(performance.now()-timing.monotonic,Date.now()-timing.wall);
  return elapsed<sync.until-sync.serverNow;
 }
 closeViews(){
  this.views?.close();
  this.views=null;
  this.openingViews=null;
 }
 async sharedViews(){
  if(!this.external||!this.token||!this.info?.sync||!this.channel||!globalThis.navigator?.locks?.request||!globalThis.crypto?.subtle)return null;
  if(this.views)return this.views;
  const token=this.token,epoch=this.sessionEpoch;
  this.openingViews??=TabViews.open(this,token).then(views=>{
   if(epoch!==this.sessionEpoch||token!==this.token){views.close();return null;}
   return this.views=views;
  }).catch(()=>null);
  return this.openingViews;
 }
 async snapshot(watch=false,periodic=false){
  if(this.authChanging)throw Error('session_changed');
  const epoch=this.sessionEpoch,sequence=++this.snapshotSequence;
  const check=()=>{if(epoch!==this.sessionEpoch||sequence!==this.snapshotSequence)throw Error('session_changed');};
  const views=await this.sharedViews();
  const run=async shared=>{
   check();
   let previous=this.saved;
   const incoming=shared?.incoming;
   if(incoming&&(!previous||previous.value.sessionContext===incoming.value.sessionContext&&incoming.sync.version>=previous.sync.version)&&this.canReuseSnapshot(incoming)){
    previous=incoming;
    const age=performance.timeOrigin+performance.now()-shared.latest?.started;
    // Only periodic checks may consume a recent, already verified reply.
    // Manual refresh, resume, boot and post-command reads always revalidate.
    if(periodic&&this.saved&&age>=0&&age<8700&&(!watch||shared.latest?.watch)){
     this.saved=incoming;
     return incoming.value;
    }
   }
   for(let attempt=0;;attempt++){
    const timing={monotonic:performance.now(),wall:Date.now()};
    let path='snapshot';
    if(this.info?.sync){
     const query=new URLSearchParams({sync:'1'});
     if(previous){
      if(this.canReuseSnapshot(previous))query.set('since',String(previous.sync.version));
      query.set('parts',previous.sync.parts.map(([,digest])=>digest).join('.'));
      if(watch&&previous.value.integrations)query.set('watch','1');
     }
     path+='?'+query;
    }
    let d;
    try{d=await this.request(path);}
    catch(error){
     check();
     if(attempt||error.message!=='snapshot_busy')throw error;
     await new Promise(resolve=>setTimeout(resolve,300+Math.random()*250));
     check();continue;
    }
    check();
    const changed=!d.unchanged;
    if(!changed&&previous){
     if(d.checked&&previous.value.integrations)previous.value.integrations.last_tick=new Date(d.checked).toISOString();
     this.saved=previous;d=previous.value;
    }else if(d.sync){
     const sync=d.sync;
     delete d.sync;
     for(const [name,digest] of sync.parts){
      if(Object.hasOwn(d,name))continue;
      if(!previous?.sync.parts.some(([field,hash])=>field===name&&hash===digest))throw Error('session_changed');
      d[name]=previous.value[name];
     }
     this.saved={sync,value:d,timing};
    }else this.saved=null;
    this.sessionScope=(d.access?.testing?'test:':'real:')+d.me.id;
    this.identityKey=[this.sessionScope,d.me.role,d.me.lab_id,...(d.me.unit_revision?[d.me.unit_revision]:[]),...(d.me.role==='instrument_manager'?[JSON.stringify(d.me.managed_instrument_ids)]:[])].join('|');
    this.sessionContext=d.sessionContext||null;
    shared?.publish(changed,performance.timeOrigin+timing.monotonic,watch);
    return d;
   }
  };
  return views?views.read(run):run(null);
 }
 pending(){if(!this.sessionScope)return null;try{return JSON.parse(sessionStorage.getItem('afm-pending-command:'+this.sessionScope)||'null');}catch{return null;}}
 clearPending(key){sessionStorage.removeItem(key);this.onPendingChange?.();}
 async mutate(action,args){
  if(this.authChanging||!this.sessionScope)throw Error('session_changed');const epoch=this.sessionEpoch,scope=this.sessionScope,identity=this.identityKey||scope,key='afm-pending-command:'+scope,payload={action,args},encoded=JSON.stringify(payload);let pending=this.pending();
  if(pending&&pending.encoded!==encoded){const prior=await this.request('command-status?request_id='+encodeURIComponent(pending.id));if(epoch!==this.sessionEpoch)throw Error('session_changed');if(!['completed','abandoned'].includes(prior.status))throw Error('pending_submission');pending=null;}
  if(pending&&pending.identity!==identity)throw Error('pending_context_changed');
  const firstAttempt=!pending;
  if(!pending)pending={id:crypto.randomUUID(),encoded,identity};
  const stored=JSON.stringify(pending);sessionStorage.setItem(key,stored);this.onPendingChange?.();
  try{const out=await this.request('command',{...payload,request_id:pending.id});if(epoch!==this.sessionEpoch)throw Error('session_changed');this.clearPending(key);return out;}
  catch(e){
   // A server rejection settles only a fresh request. Never discard a timed-out retry.
   if(firstAttempt&&e.rejectedContext&&sessionStorage.getItem(key)===stored)this.clearPending(key);
   if(epoch!==this.sessionEpoch)throw Error('session_changed');if(!['server_error','storage_unavailable','login_required','session_changed'].includes(e.message))this.clearPending(key);throw e.message==='server_error'?Error('submission_unconfirmed'):e;}
 }
 async recoverPending(){
  if(this.authChanging||!this.sessionScope)throw Error('session_changed');const epoch=this.sessionEpoch,pending=this.pending(),key='afm-pending-command:'+this.sessionScope;if(!pending)return {status:'none'};
  const status=await this.request('command-status?request_id='+encodeURIComponent(pending.id));if(epoch!==this.sessionEpoch)throw Error('session_changed');if(['completed','abandoned'].includes(status.status)){this.clearPending(key);return status;}
  if(pending.identity!==(this.identityKey||this.sessionScope))throw Error('pending_context_changed');const payload=JSON.parse(pending.encoded);return {status:'completed',result:await this.mutate(payload.action,payload.args)};
 }
 async abandonPending(){
  if(this.authChanging||!this.sessionScope)throw Error('session_changed');const epoch=this.sessionEpoch,pending=this.pending(),key='afm-pending-command:'+this.sessionScope;if(!pending)return {status:'none'};
  const result=await this.request('abandon-command',{request_id:pending.id});if(epoch!==this.sessionEpoch)throw Error('session_changed');this.clearPending(key);return result;
 }
}
