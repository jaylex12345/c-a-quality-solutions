'use strict';
(()=>{
 const $=id=>document.getElementById(id),msg=$('message'),positions=$('positions');
 let client,ownerId=null,sequence=0,active=false,expiry=0,poll,tick,rows=[],mapKey=null,mapOn=false,frame=null,frameReady=false,frameTimer;
 const el=(parent,tag,text)=>{const n=document.createElement(tag);n.textContent=text;parent.append(n);return n;};
 const fresh=()=>rows.filter(r=>r.expires>Date.now());
 const eligible=()=>fresh().filter(r=>r.map_consented===true);
 function destroyFrame(){clearTimeout(frameTimer);if(frame)frame.remove();frame=null;frameReady=false;$('map-shell').hidden=true;$('map-fit').disabled=true;}
 function mapOff(message='Map is off.'){mapOn=false;destroyFrame();$('map-toggle').textContent='Enable Google Maps';$('map-status').textContent=message;}
 function syncMap(){
  const pins=eligible().map(r=>({number:r.number,lat:r.latitude,lng:r.longitude,accuracy:r.accuracy_m}));
  $('map-toggle').disabled=!active||!mapKey||(!pins.length&&!mapOn);
  if(!active||!mapOn||!mapKey||!pins.length){destroyFrame();if(active&&mapOn&&!pins.length)$('map-status').textContent='Waiting for a fresh driver location with map consent.';return;}
  if(!frame){
   frame=document.createElement('iframe');frame.title='Google Maps — consented driver locations';frame.setAttribute('sandbox','allow-scripts');frame.referrerPolicy='strict-origin';
   frame.src='/admin/live-dispatch-map.html';$('map-shell').hidden=false;$('map-shell').append(frame);
   $('map-status').textContent='Loading Google Maps…';
   frameTimer=setTimeout(()=>mapOff('Google Maps could not load. The private list remains available.'),25000);
  }
  if(frameReady){
   frame.contentWindow.postMessage({type:'caq-map-pins',pins},'*');
   $('map-status').textContent=pins.length+' driver(s) with map consent. Match pin numbers to the cards below.';
  }
 }
 window.addEventListener('message',e=>{
  if(!frame||e.source!==frame.contentWindow||e.origin!=='null'||!active||!mapOn||!e.data)return;
  if(e.data.type==='caq-map-init'){frame.contentWindow.postMessage({type:'caq-map-key',key:mapKey},'*');}
  if(e.data.type==='caq-map-ready'){clearTimeout(frameTimer);frameReady=true;$('map-fit').disabled=false;syncMap();}
  if(e.data.type==='caq-map-error')mapOff('Google Maps unavailable. The private coordinate list remains available.');
 });
 $('map-toggle').onclick=()=>{
  if(mapOn){mapOff();return;}
  if(!active||!mapKey||!eligible().length)return;
  if(!confirm('Open Google Maps? Google may receive map viewport and usage information. Only locations with driver map consent are shown.'))return;
  mapOn=true;$('map-toggle').textContent='Disable Google Maps';syncMap();
 };
 $('map-fit').onclick=()=>{if(frameReady&&active&&mapOn)frame.contentWindow.postMessage({type:'caq-map-fit'},'*');};
 function stop(message){sequence++;active=false;clearTimeout(poll);clearInterval(tick);rows=[];positions.replaceChildren();mapKey=null;mapOff();$('map-panel').hidden=true;$('map-toggle').disabled=true;msg.textContent=message;$('refresh').disabled=false;}
 function render(){
  positions.replaceChildren();
  for(const r of fresh()){
   const card=el(positions,'article','');const heading=el(card,'h2','');
   if(r.map_consented===true){const badge=el(heading,'span',String(r.number));badge.className='pin-number';heading.append(document.createTextNode(' '));}
   heading.append(document.createTextNode(r.driver_name||'Driver'));
   el(card,'p','Delivery: '+r.reference);
   el(card,'p','Latitude: '+r.latitude.toFixed(5)+' · Longitude: '+r.longitude.toFixed(5));
   el(card,'p','Estimated accuracy: '+Math.round(r.accuracy_m)+' m');
   el(card,'p','Updated: '+new Date(r.updated_at).toLocaleString());
   el(card,'p',r.map_consented===true?'Optional map consent granted for this session.':'Private coordinate list only.');
  }
  msg.textContent=positions.children.length?'Currently sharing: '+positions.children.length:'No drivers currently sharing a fresh location.';
  syncMap();
 }
 function prune(){const next=fresh();if(next.length!==rows.length){rows=next;render();}}
 async function load(){
  if(!active||document.hidden)return;
  if(Date.now()>=expiry){stop('Private view expired. Refresh to continue.');return;}
  const turn=++sequence;$('refresh').disabled=true;
  try{
   const {data,error}=await client.auth.getSession();if(error||!data.session)throw Error('Sign in as an authorized owner.');
   ownerId=data.session.user?.id||null;
   const response=await fetch('/.netlify/functions/dispatcher-operations',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+data.session.access_token},cache:'no-store',body:JSON.stringify({action:'gps_list'}),signal:AbortSignal.timeout(15000)});
   const result=await response.json();if(!response.ok)throw Error(result.error||'Location request failed');
   if(turn!==sequence||!active||document.hidden)return;
   if(!Array.isArray(result.rows))throw Error('Unexpected location response.');
   rows=[];for(const r of result.rows){
    const updated=Date.parse(r.updated_at),started=Date.parse(r.started_at),now=Date.now();
    if(!Number.isFinite(updated)||updated>now+30000||now-updated>=90000)continue;
    if(!Number.isFinite(r.latitude)||Math.abs(r.latitude)>90||!Number.isFinite(r.longitude)||Math.abs(r.longitude)>180||!Number.isFinite(r.accuracy_m)||r.accuracy_m<0||r.accuracy_m>10000)continue;
    const expires=Math.min(updated+90000,Number.isFinite(started)?started+600000:Infinity);
    if(expires<=now)continue;
    rows.push({...r,number:rows.length+1,expires,map_consented:r.map_consented===true&&Number.isFinite(started)});
   }
   render();
   try{
    const config=await fetch('/.netlify/functions/public-maps-config?feature=dispatch',{cache:'no-store',signal:AbortSignal.timeout(5000)}).then(r=>r.json());
    if(turn!==sequence||!active||document.hidden)return;
    mapKey=config.enabled===true&&typeof config.browserKey==='string'&&/^AIza[\w-]{35}$/.test(config.browserKey)?config.browserKey:null;
   }catch{if(turn!==sequence||!active)return;mapKey=null;}
   $('map-panel').hidden=!mapKey;
   if(!mapKey)mapOff();
   syncMap();poll=setTimeout(load,30000);
  }catch(e){if(turn===sequence)stop(e.message);}
  finally{if(turn===sequence)$('refresh').disabled=false;}
 }
 function start(){stop('Loading locations…');active=true;expiry=Date.now()+600000;tick=setInterval(()=>{if(Date.now()>=expiry)stop('Private view expired. Refresh to continue.');else prune();},1000);load();}
 try{
  client=supabase.createClient(window.CAQ_SUPABASE_URL,'sb_publishable_2PBI8u5Ja8mptMnFndFgNg_OCdabfqR');
  client.auth.onAuthStateChange((e,session)=>{if(e==='SIGNED_OUT'||e==='USER_UPDATED'||e==='SIGNED_IN'&&ownerId&&session?.user?.id!==ownerId)stop('Session changed. Refresh to continue.');});
  $('refresh').onclick=start;$('stop').onclick=()=>stop('Viewing paused.');$('logout').onclick=async()=>{stop('Signing out…');try{await client.auth.signOut();}finally{location.replace('/login.html');}};
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop('Viewing paused while page is hidden. Refresh to continue.');});
  window.addEventListener('pagehide',()=>stop('Viewing paused.'));window.addEventListener('pageshow',e=>{if(e.persisted)stop('Refresh to continue.');});
  start();
 }catch{stop('Owner sign-in unavailable.');$('refresh').disabled=true;}
})();
