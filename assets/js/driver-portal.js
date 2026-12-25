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
  const r=await fetch('/.netlify/functions/driver-portal',{method:'POST',headers:{'Content-Type':'application/json',...(bearer?{Authorization:'Bearer '+bearer}:{})},cache:'no-store',credentials:'omit',body:JSON.stringify(body),signal:AbortSignal.timeout(18000)});
  const data=await r.json();if(!r.ok)throw Error(data.error||'Driver portal request failed');return data;
 }
 function clear(message=''){
  sequence++;busy=false;token=null;expiry=null;clearTimeout(timer);$('jobs').replaceChildren();$('status').textContent='';$('dashboard').hidden=true;$('login').hidden=false;$('email').value='';$('login-message').textContent=message;
  for(const b of document.querySelectorAll('button'))b.disabled=false;
 }
 function render(rows){
  $('jobs').replaceChildren();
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
 $('logout').addEventListener('click',async()=>{const previous=token;clear('Signed out on this device.');try{if(previous)await call({action:'logout'},previous);}catch{$('login-message').textContent='Private view cleared; server sign-out could not be confirmed.';}});
 window.addEventListener('pagehide',()=>clear());
 window.addEventListener('pageshow',e=>{if(e.persisted)clear();});
 document.addEventListener('visibilitychange',()=>{if(expiry&&Date.now()>=expiry)clear('Session view expired.');});
 if(token)load();
});
