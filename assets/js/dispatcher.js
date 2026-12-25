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
    if(data.podEnabled&&['Pending','Assigned'].includes(d.status)){
     const c=el(card,'button','Authorize contactless delivery');c.onclick=async()=>{
      if(busy)return;const reference=prompt('Record the customer’s explicit contactless delivery authorization (email or agreement reference). Signature-required jobs cannot use contactless authorization.');
      if(!reference||reference.trim().length<8||!confirm('Confirm customer specifically authorized contactless delivery?'))return;
      lock(true);try{await api({action:'pod_contactless',deliveryId:d.id,reference,confirmed:true});msg.textContent='Contactless delivery authorized.';}catch(e){msg.textContent=e.message;}finally{lock(false);}
     };
    }
    if(data.podEnabled&&d.status==='Out for Delivery'){
     const review=el(card,'button','Review delivery evidence');
     review.onclick=async()=>{
      if(busy)return;const turn=++generation;lock(true);clearTimeout(expiryTimer);msg.textContent='Loading private evidence…';
      try{
       const evidence=await api({action:'pod_review',deliveryId:d.id});if(turn!==generation)return;
       const old=card.querySelector('.evidence');if(old)old.remove();
       const panel=el(card,'section','');panel.className='evidence';el(panel,'h3','Submitted evidence');el(panel,'p','Recipient: '+evidence.recipient);el(panel,'p','Submitted: '+evidence.submittedAt);
       if(evidence.contactless)el(panel,'p','Customer contactless authorization: '+evidence.contactless);
       for(const [label,value] of [['Delivery photo',evidence.photo],['Recipient signature',evidence.signature]]){
        if(!value)continue;el(panel,'p',label);const img=el(panel,'img','');img.className='proof';img.alt=label;img.src='data:image/jpeg;base64,'+value;
       }
       for(const action of ['verify','reject']){
        const b=el(panel,'button',action==='verify'?'Verify completed delivery':'Reject evidence');
        b.onclick=async()=>{
         if(busy||turn!==generation)return;let reference='';
         if(action==='verify'&&(!evidence.photo||Array.from(panel.querySelectorAll('img')).some(img=>!img.complete||!img.naturalWidth))){msg.textContent='Evidence image has not loaded. Do not verify; reject or refresh.';return;}
         if(action==='reject'){reference=prompt('Reason for rejecting evidence (8–500 characters).');if(!reference||reference.trim().length<8)return;}
         if(!confirm(action==='verify'?'Confirm you reviewed the evidence and actual delivery occurred? This enables invoicing separately; it does not send an invoice.':'Reject this evidence and permit a corrected submission?'))return;
         lock(true);let outcome;
         try{await api({action:'pod_'+action,deliveryId:d.id,proofId:evidence.id,reference,confirmed:true});outcome=action==='verify'?'Delivery verified. Invoice can be issued separately.':'Evidence rejected.';}
         catch(e){outcome=e.message;}finally{lock(false);}
         if(turn===generation)await load(outcome);
        };
       }
       msg.textContent='Review the photo, signature or contactless authorization before verifying.';
      }catch(e){if(turn===generation)msg.textContent=e.message;}
      finally{lock(false);if(turn===generation)expiryTimer=setTimeout(()=>hideSession('Private view cleared. Refresh to continue.'),10*60*1000);}
     };
    }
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
