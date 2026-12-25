'use strict';
(()=>{
 const msg=document.getElementById('message'),jobs=document.getElementById('jobs'),counts=document.getElementById('counts'),refresh=document.getElementById('refresh'),logout=document.getElementById('logout');
 let client, generation=0, busy=false, expiryTimer;
 const clear=()=>{jobs.replaceChildren();counts.textContent='';};
 const el=(parent,tag,value)=>{const node=document.createElement(tag);node.textContent=value??'';parent.append(node);return node;};
 const api=async payload=>{
  const {data,error}=await client.auth.getSession();
  if(error||!data.session)throw Error('Sign in with your authorized owner account.');
  const response=await fetch('/.netlify/functions/dispatcher-operations',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+data.session.access_token},cache:'no-store',body:JSON.stringify(payload)});
  const result=await response.json();if(!response.ok)throw Error(result.error||'Request failed');return result;
 };
 const lock=state=>{busy=state;refresh.disabled=state;logout.disabled=state;for(const n of jobs.querySelectorAll('button,select'))n.disabled=state;};
 function hideSession(message){generation++;clearTimeout(expiryTimer);clear();msg.textContent=message;}
 async function load(successMessage){
  if(busy)return;
  const turn=++generation;clearTimeout(expiryTimer);clear();lock(true);msg.textContent='Loading dispatch…';
  try{
   const data=await api({action:'list'});if(turn!==generation)return;
   counts.textContent=data.drivers.length+' eligible driver account(s) · '+data.deliveries.length+' active deliveries shown';
   for(const d of data.deliveries){
    const card=el(jobs,'article','');el(card,'h3',d.tracking_number||'Delivery');
    el(card,'p',(d.status||'Unknown')+' · '+(d.package_type||'Courier')+' · '+(d.delivery_date||'Date not specified')).className='tag';
    el(card,'p','Pickup: '+(d.pickup_address||'Not provided'));
    el(card,'p','Drop-off: '+(d.dropoff||'Not provided'));
    el(card,'p','Driver: '+(d.driver_id?(d.driver_name||'Assigned driver'):'Unassigned'));
    if(!d.assignable||d.driver_id||!data.drivers.length)continue;
    const controls=el(card,'div','');controls.className='assignment';
    const select=el(controls,'select','');select.setAttribute('aria-label','Approved driver for '+d.tracking_number);
    const placeholder=el(select,'option','Select eligible driver');placeholder.value='';placeholder.disabled=true;placeholder.selected=true;
    for(const driver of data.drivers){const option=el(select,'option',driver.name||'Unnamed driver');option.value=driver.id;}
    const btn=el(controls,'button','Assign driver');
    btn.onclick=async()=>{
     if(busy||!select.value){msg.textContent='Select a driver first.';return;}
     if(!confirm('Assign '+d.tracking_number+' to '+select.selectedOptions[0].textContent+'? Confirm driver availability directly before assigning.'))return;
     const driverId=select.value;lock(true);const assigning=++generation;clearTimeout(expiryTimer);msg.textContent='Assigning delivery…';
     let outcome;
     try{await api({action:'assign',bookingId:d.booking_id,deliveryId:d.id,driverId,confirmed:true});outcome='Driver assigned.';}
     catch(e){outcome=e.message;}
     finally{lock(false);}
     if(assigning===generation)await load(outcome);
    };
   }
   msg.textContent=(successMessage?successMessage+' ':'')+(data.deliveries.length?'Dispatch loaded.':'No active deliveries found.');
   expiryTimer=setTimeout(()=>hideSession('Private view cleared. Refresh to continue.'),10*60*1000);
  }catch(e){if(turn===generation){clear();msg.textContent=e.message;}}
  finally{lock(false);}
 }
 try{
  client=supabase.createClient(window.CAQ_SUPABASE_URL,'sb_publishable_2PBI8u5Ja8mptMnFndFgNg_OCdabfqR');
  client.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT'||event==='USER_UPDATED')hideSession('Session changed. Sign in again or refresh.');});
  refresh.onclick=()=>load();
  logout.onclick=async()=>{hideSession('Signing out…');lock(true);try{await client.auth.signOut();}finally{location.replace('/login.html');}};
  window.addEventListener('pagehide',()=>hideSession('Refresh dispatch.'));
  window.addEventListener('pageshow',event=>{if(event.persisted)hideSession('Refresh dispatch.');});
  load();
 }catch{clear();msg.textContent='Owner sign-in is unavailable. Contact the administrator.';refresh.disabled=true;logout.disabled=true;}
})();
