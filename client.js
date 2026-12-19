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
 invalidateSession(phase='changed'){this.saved=null;this.sessionEpoch++;this.sessionScope=null;this.sessionContext=null;this.identityKey=null;this.onSessionChange?.(phase);}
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
  this.saved=null;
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
 canReuseSnapshot(){
  const {sync,timing}=this.saved||{};
  if(!sync)return false;
  if(!Number.isFinite(sync.serverNow)||!timing)return Date.now()<sync.until;
  // Start at request time so a slow response never extends the server deadline.
  // The monotonic timer survives clock corrections. Wall elapsed covers sleep
  // on devices where performance.now() stops while suspended.
  const elapsed=Math.max(performance.now()-timing.monotonic,Date.now()-timing.wall);
  return elapsed<sync.until-sync.serverNow;
 }
 async snapshot(watch=false){
  if(this.authChanging)throw Error('session_changed');
  const epoch=this.sessionEpoch,sequence=++this.snapshotSequence;
  const previous=this.saved;
  const timing={monotonic:performance.now(),wall:Date.now()};
  let path='snapshot';
  if(this.info?.sync){
   const query=new URLSearchParams({sync:'1'});
   if(previous){
    if(this.canReuseSnapshot())query.set('since',String(previous.sync.version));
    query.set('parts',previous.sync.parts.map(([,digest])=>digest).join('.'));
    if(watch&&previous.value.integrations)query.set('watch','1');
   }
   path+='?'+query;
  }
  try{
   const d=await this.request(path);
   if(epoch!==this.sessionEpoch||sequence!==this.snapshotSequence)throw Error('session_changed');
   if(d.unchanged&&previous){
    if(d.checked&&previous.value.integrations)previous.value.integrations.last_tick=new Date(d.checked).toISOString();
    return previous.value;
   }
   if(d.sync){
    const sync=d.sync;
    delete d.sync;
    for(const [name,digest] of sync.parts){
     if(Object.hasOwn(d,name))continue;
     if(!previous?.sync.parts.some(([field,hash])=>field===name&&hash===digest))throw Error('session_changed');
     d[name]=previous.value[name];
    }
    this.saved={sync,value:d,timing};
   }else this.saved=null;
   this.sessionScope=(d.access?.testing?'test:':'real:')+d.me.id;this.identityKey=[this.sessionScope,d.me.role,d.me.lab_id,...(d.me.unit_revision?[d.me.unit_revision]:[]),...(d.me.role==='instrument_manager'?[JSON.stringify(d.me.managed_instrument_ids)]:[])].join('|');this.sessionContext=d.sessionContext||null;return d;}catch(e){if(epoch!==this.sessionEpoch||sequence!==this.snapshotSequence)throw Error('session_changed');throw e;}}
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
