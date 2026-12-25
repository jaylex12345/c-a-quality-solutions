'use strict';
(()=>{
 const $=id=>document.getElementById(id),msg=$('message'),positions=$('positions');
 let client,sequence=0,active=false,expiry=0,poll,tick;
 const clear=()=>{positions.replaceChildren();};
 function stop(message){sequence++;active=false;clearTimeout(poll);clearInterval(tick);clear();msg.textContent=message;$('refresh').disabled=false;}
 function prune(){const now=Date.now();for(const row of positions.querySelectorAll('article'))if(Number(row.dataset.expires)<=now)row.remove();if(!positions.children.length&&active)msg.textContent='No drivers currently sharing a fresh location.';}
 const el=(parent,tag,text)=>{const n=document.createElement(tag);n.textContent=text;parent.append(n);return n;};
 async function load(){
  if(!active||document.hidden)return;
  if(Date.now()>=expiry){stop('Private view expired. Refresh to continue.');return;}
  const turn=++sequence;$('refresh').disabled=true;
  try{
   const {data,error}=await client.auth.getSession();if(error||!data.session)throw Error('Sign in as an authorized owner.');
   const response=await fetch('/.netlify/functions/dispatcher-operations',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+data.session.access_token},cache:'no-store',body:JSON.stringify({action:'gps_list'}),signal:AbortSignal.timeout(15000)});
   const result=await response.json();if(!response.ok)throw Error(result.error||'Location request failed');
   if(turn!==sequence||!active||document.hidden)return;
   clear();
   for(const r of result.rows){
    const time=Date.parse(r.updated_at);if(!Number.isFinite(time)||Date.now()-time>=90000)continue;
    if(!Number.isFinite(r.latitude)||!Number.isFinite(r.longitude)||!Number.isFinite(r.accuracy_m))continue;
    const card=el(positions,'article','');card.dataset.expires=String(time+90000);
    el(card,'h2',r.driver_name||'Driver');el(card,'p','Delivery: '+r.reference);
    el(card,'p','Latitude: '+r.latitude.toFixed(5)+' · Longitude: '+r.longitude.toFixed(5));
    el(card,'p','Estimated accuracy: '+Math.round(r.accuracy_m)+' m');
    el(card,'p','Updated: '+new Date(time).toLocaleString());
   }
   msg.textContent=positions.children.length?'Currently sharing: '+positions.children.length:'No drivers currently sharing a fresh location.';
   poll=setTimeout(load,30000);
  }catch(e){if(turn===sequence)stop(e.message);}
  finally{if(turn===sequence)$('refresh').disabled=false;}
 }
 function start(){stop('Loading locations…');active=true;expiry=Date.now()+600000;tick=setInterval(()=>{if(Date.now()>=expiry)stop('Private view expired. Refresh to continue.');else prune();},1000);load();}
 try{
  client=supabase.createClient(window.CAQ_SUPABASE_URL,'sb_publishable_2PBI8u5Ja8mptMnFndFgNg_OCdabfqR');
  client.auth.onAuthStateChange(e=>{if(e==='SIGNED_OUT'||e==='USER_UPDATED')stop('Session changed. Sign in or refresh.');});
  $('refresh').onclick=start;$('stop').onclick=()=>stop('Viewing paused.');$('logout').onclick=async()=>{stop('Signing out…');try{await client.auth.signOut();}finally{location.replace('/login.html');}};
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop('Viewing paused while page is hidden. Refresh to continue.');});
  window.addEventListener('pagehide',()=>stop('Viewing paused.'));window.addEventListener('pageshow',e=>{if(e.persisted)stop('Refresh to continue.');});
  start();
 }catch{stop('Owner sign-in unavailable.');$('refresh').disabled=true;}
})();
