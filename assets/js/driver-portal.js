'use strict';
// Remove implicit-flow credentials from the address bar immediately; never persist them.
let token=null;
{
 const hash=new URLSearchParams(location.hash.slice(1));
 const candidate=hash.get('access_token');
 if(candidate&&candidate.length<=4096&&/^[A-Za-z0-9_.-]+$/.test(candidate))token=candidate;
 if(location.hash||location.search)history.replaceState(null,'',location.pathname);
}
document.addEventListener('DOMContentLoaded',()=>{
 const $=id=>document.getElementById(id);
 let sequence=0,expiry=null,timer,busy=false;
 async function call(body,bearer){
  const r=await fetch('/.netlify/functions/driver-portal',{method:'POST',headers:{'Content-Type':'application/json',...(bearer?{Authorization:'Bearer '+bearer}:{})},cache:'no-store',credentials:'omit',body:JSON.stringify(body),signal:AbortSignal.timeout(25000)});
  const data=await r.json();if(!r.ok)throw Error(data.error||'Driver portal request failed');return data;
 }
 let sharing=null,gpsTimer;
 const gpsMessage=message=>{$('gps-status').textContent=message;$('gps-stop').hidden=!sharing;};
 async function remoteStop(s){
  try{
   const response=await fetch('/.netlify/functions/driver-portal',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+s.bearer},body:JSON.stringify({action:'gps',mode:'stop',deliveryId:s.deliveryId,sessionId:s.id}),cache:'no-store',keepalive:true,credentials:'omit'});
   return response.ok;
  }catch{return false;}
 }
 function stopGps(message='Location sharing stopped.'){
  const s=sharing;sharing=null;clearTimeout(gpsTimer);gpsMessage(message);
  if(s){
   // Stop immediately and once more after any in-flight start has settled.
   remoteStop(s);if(s.pending)s.pending.finally(()=>remoteStop(s)).catch(()=>{});
  }
 }
 function locate(){return new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,reject,{enableHighAccuracy:true,maximumAge:0,timeout:12000}));}
 async function sendLocation(s,mode){
  if(sharing!==s||!token||document.hidden){if(sharing===s)stopGps('Sharing stopped because the page is not active.');return;}
  try{
   const pos=await locate();if(sharing!==s||document.hidden||!token)return;
   if(Date.now()-pos.timestamp>20000)throw Error('Position is stale.');
   const c=pos.coords;
   s.pending=call({action:'gps',mode,deliveryId:s.deliveryId,sessionId:s.id,lat:c.latitude,lon:c.longitude,accuracy:c.accuracy,consented:mode==='start',mapConsented:mode==='start'&&s.mapConsented===true},s.bearer);
   await s.pending;s.pending=null;
   if(sharing!==s)return;
   gpsMessage('Sharing location for '+s.reference+' — last update '+new Date().toLocaleTimeString()+'. Keep this page open. Stop sharing at any time.');
   gpsTimer=setTimeout(()=>sendLocation(s,'update'),30000);
  }catch(e){if(sharing===s)stopGps('Location sharing stopped: '+(e.code?'location permission or position unavailable.':e.message));}
 }
 function startGps(job){
  if(!token||busy||sharing||document.hidden)return;
  if(!navigator.geolocation||!globalThis.isSecureContext){gpsMessage('Location is not available on this browser.');return;}
  if(!confirm('Share your current location with authorized C&A owners for this delivery only? Sharing stops when this page is hidden, proof is submitted, you sign out, or the session expires. You can stop at any time.'))return;
  // The second choice is optional; cancelling it keeps the owner's coordinate list only.
  const mapConsented=job.canMapGps===true&&confirm('Optional Google Maps display: allow C&A owners to display this delivery location on Google Maps? Google may receive location-related map viewport and usage information. Only numbered pins are shown in the map; no customer details or account credentials are sent to the map. Select Cancel to share with the private coordinate list only.');
  sharing={mapConsented,deliveryId:job.deliveryId,reference:job.reference,bearer:token,id:crypto.randomUUID(),pending:null};
  gpsMessage('Requesting location permission…');sendLocation(sharing,'start');
 }
 function clear(message=''){
  stopGps();sequence++;busy=false;token=null;expiry=null;clearTimeout(timer);$('jobs').replaceChildren();$('status').textContent='';$('dashboard').hidden=true;$('login').hidden=false;$('email').value='';$('login-message').textContent=message;
  for(const b of document.querySelectorAll('button'))b.disabled=false;
 }
 const make=(parent,tag,text)=>{const n=document.createElement(tag);n.textContent=text||'';parent.append(n);return n;};
 async function encodePhoto(file){
  if(!file||file.size>15000000||!file.type.startsWith('image/'))throw Error('Choose an image under 15 MB.');
  const bitmap=await createImageBitmap(file);
  try{
   const c=document.createElement('canvas');const scale=Math.min(1,1000/Math.max(bitmap.width,bitmap.height));
   c.width=Math.max(1,Math.round(bitmap.width*scale));c.height=Math.max(1,Math.round(bitmap.height*scale));
   const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(bitmap,0,0,c.width,c.height);
   for(const q of [.8,.65,.45,.3]){const out=c.toDataURL('image/jpeg',q).split(',')[1];if(out.length<=666668)return out;}
   throw Error('Photo too large. Choose a smaller image.');
  }finally{bitmap.close();}
 }
 function podForm(a,job){
  if(job.podState)make(a,'p','Proof status: '+job.podState+(job.podState==='Rejected'?' — contact dispatch for the reason.':''));
  if(!job.canSubmitPod||!job.deliveryId)return;
  const field=make(a,'fieldset');make(field,'legend','Submit proof of delivery');
  const recipientLabel=make(field,'label',job.signatureRequired?'Recipient name':'Recipient name or authorized contactless drop-off');
  const recipient=make(recipientLabel,'input');recipient.type='text';recipient.maxLength=120;recipient.required=true;
  const photoLabel=make(field,'label','Delivery photo (required)');const photo=make(photoLabel,'input');photo.type='file';photo.accept='image/*';photo.setAttribute('capture','environment');
  make(field,'p',job.signatureRequired?'Recipient signature required.':'Signature optional only for authorized contactless delivery.');
  const canvas=make(field,'canvas');canvas.width=600;canvas.height=220;canvas.setAttribute('aria-label','Recipient signature drawing area');
  const ctx=canvas.getContext('2d');ctx.lineWidth=3;ctx.lineCap='round';ctx.strokeStyle='#111';let drawing=false,signed=false;
  const reset=()=>{ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);signed=false;};reset();
  const point=e=>{const r=canvas.getBoundingClientRect();return [(e.clientX-r.left)*canvas.width/r.width,(e.clientY-r.top)*canvas.height/r.height];};
  canvas.addEventListener('pointerdown',e=>{drawing=true;canvas.setPointerCapture(e.pointerId);ctx.beginPath();ctx.moveTo(...point(e));});
  canvas.addEventListener('pointermove',e=>{if(!drawing)return;ctx.lineTo(...point(e));ctx.stroke();signed=true;});
  for(const name of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(name,()=>drawing=false);
  const erase=make(field,'button','Clear signature');erase.type='button';erase.onclick=reset;
  const confirmLabel=make(field,'label','');const consent=make(confirmLabel,'input');consent.type='checkbox';confirmLabel.append(document.createTextNode(' I confirm delivery occurred and any signature was provided by the recipient.'));
  const submit=make(field,'button','Submit for owner review');submit.type='button';
  submit.onclick=async()=>{
   if(busy||!token)return;
   if(!recipient.value.trim()||!photo.files[0]||!consent.checked||(job.signatureRequired&&!signed)){$('status').textContent='Enter recipient, photo, required signature and confirmation.';return;}
   const stamp=++sequence;busy=true;for(const b of $('jobs').querySelectorAll('button,input'))b.disabled=true;$('refresh').disabled=true;
   $('status').textContent='Preparing private delivery evidence…';let message;
   try{
    const signature=signed?canvas.toDataURL('image/jpeg',.7).split(',')[1]:null;
    const image=await encodePhoto(photo.files[0]);if(stamp!==sequence||!token)return;
    if(signature&&signature.length>133336)throw Error('Signature image too large. Clear and sign again.');
    if(sharing?.deliveryId===job.deliveryId)stopGps('Location sharing stopped for proof submission.');
    await call({action:'pod',deliveryId:job.deliveryId,recipient:recipient.value.trim(),photo:image,signature,confirmed:true},token);message='Proof submitted for owner review. Delivery is not yet verified.';
   }catch(e){message=e.message;}
   finally{if(stamp===sequence){busy=false;await load(message);}}
  };
 }
 function render(rows){
  $('jobs').replaceChildren();
  if(sharing&&!rows.some(j=>j.deliveryId===sharing.deliveryId&&j.canShareGps))stopGps('Sharing stopped: delivery no longer eligible.');
  if(!rows.length){$('status').textContent='No deliveries assigned to you.';return;}
  $('status').textContent='Showing up to 100 assigned deliveries.';
  for(const job of rows){
   const a=document.createElement('article');
   for(const [label,value] of [['Reference',job.reference],['Status',job.status],['Date',job.date],['Service',job.service],['Pickup',job.pickup],['Drop-off',job.dropoff]]){
    if(!value)continue;const p=document.createElement('p');p.textContent=label+': '+value;a.append(p);
   }
   if(job.next&&job.deliveryId){
    const btn=document.createElement('button');btn.type='button';btn.textContent='Report '+job.next;
    btn.onclick=async()=>{
     if(busy||!token)return;
     if(!confirm('Confirm '+job.reference+' is now '+job.next+'? Only report a step that has actually occurred.'))return;
     const stamp=++sequence;busy=true;for(const b of $('jobs').querySelectorAll('button'))b.disabled=true;$('refresh').disabled=true;
     $('status').textContent='Updating progress…';let message;
     try{await call({action:'progress',deliveryId:job.deliveryId,expected:job.status,next:job.next,confirmed:true},token);message='Progress updated.';}
     catch(e){message=e.message;}
     finally{if(stamp===sequence){busy=false;await load(message);}}
    };a.append(btn);
   }
   if(job.canShareGps&&job.deliveryId){
    const gpsBtn=make(a,'button','Start location sharing');gpsBtn.type='button';gpsBtn.onclick=()=>{if(sharing)gpsMessage('Stop the current sharing session before starting another.');else startGps(job);};
   }
   podForm(a,job);
   $('jobs').append(a);
  }
 }
 async function load(message){
  if(!token||busy)return;const stamp=++sequence;
  $('refresh').disabled=true;for(const b of $('jobs').querySelectorAll('button'))b.disabled=true;
  try{const data=await call({action:'list'},token);if(stamp!==sequence)return;$('login').hidden=true;$('dashboard').hidden=false;render(data.rows);if(typeof message==='string')$('status').textContent=message+' '+$('status').textContent;
   if(!expiry){expiry=Date.now()+600000;timer=setTimeout(()=>clear('Session view expired. Request another sign-in link.'),600000);}
  }catch(e){if(stamp===sequence)clear(e.message);}
  finally{if(stamp===sequence)$('refresh').disabled=false;}
 }
 $('form').addEventListener('submit',async e=>{
  e.preventDefault();const stamp=++sequence,b=e.currentTarget.querySelector('button');b.disabled=true;
  try{const result=await call({action:'request',email:$('email').value});if(stamp===sequence)$('login-message').textContent=result.message;}
  catch(e){if(stamp===sequence)$('login-message').textContent=e.message;}
  finally{if(stamp===sequence)b.disabled=false;}
 });
 $('refresh').addEventListener('click',load);
 $('gps-stop').addEventListener('click',()=>stopGps());
 $('logout').addEventListener('click',async()=>{const previous=token;clear('Signed out on this device.');try{if(previous)await call({action:'logout'},previous);}catch{$('login-message').textContent='Private view cleared; server sign-out could not be confirmed.';}});
 window.addEventListener('pagehide',()=>clear());
 window.addEventListener('pageshow',e=>{if(e.persisted)clear();});
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&sharing)stopGps('Location sharing stopped when the page was hidden.');if(expiry&&Date.now()>=expiry)clear('Session view expired.');});
 if(token)load();
});
