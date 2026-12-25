(() => {
  const form=document.getElementById('bookingForm'),msg=document.getElementById('msg'),btn=form.querySelector('button[type=submit]'),result=document.getElementById('result'),miles=document.getElementById('milesText');
  const controls=[...form.querySelectorAll('input,select,textarea')];
  let challenge=null, busy=false;
  // Native address fields remain editable and are the only fields submitted.
  // Google credentials are separate from the server-side Routes credential.
  const searchPanels=[];
  const syncSearch=()=>searchPanels.forEach(({panel,widget})=>{
    panel.hidden=busy||!!challenge;
    widget.disabled=busy||!!challenge;
  });
  async function enableAddressSearch(){
    const status=document.createElement('p');
    status.setAttribute('role','status');status.textContent='You can type complete addresses manually.';
    const pickup=document.getElementById('pickup_address');pickup.before(status);
    try{
      const r=await fetch('/.netlify/functions/public-maps-config',{cache:'no-store'});
      if(!r.ok) return;
      const cfg=await r.json();
      if(!cfg.enabled||typeof cfg.browserKey!=='string') return;
      await new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>reject(Error('Maps timeout')),12000);
        window.caqMapsReady=()=>{clearTimeout(timeout);resolve();};
        window.gm_authFailure=()=>{clearTimeout(timeout);searchPanels.forEach(({panel})=>panel.remove());status.textContent='Address search unavailable. Enter full addresses manually.';reject(Error('Maps authorization'));};
        const script=document.createElement('script');
        const url=new URL('https://maps.googleapis.com/maps/api/js');
        url.search=new URLSearchParams({key:cfg.browserKey,v:'weekly',loading:'async',callback:'caqMapsReady',auth_referrer_policy:'origin'});
        script.src=url.href;script.async=true;script.referrerPolicy='strict-origin-when-cross-origin';
        script.onerror=()=>{clearTimeout(timeout);reject(Error('Maps unavailable'));};
        document.head.append(script);
      });
      const {PlaceAutocompleteElement}=await google.maps.importLibrary('places');
      for(const [id,label] of [['pickup_address','Find pickup address'],['dropoff_address','Find drop-off address']]){
        const input=document.getElementById(id),panel=document.createElement('div');
        panel.style.margin='8px 0';
        const widget=new PlaceAutocompleteElement({includedRegionCodes:['us']});
        widget.placeholder=label;widget.description=label+'; select a suggestion to fill the address below';
        widget.style.width='100%';
        const hint=document.createElement('small');hint.textContent='Select a suggestion, then check the complete address below (include unit or suite if needed).';
        panel.append(widget,hint);input.before(panel);searchPanels.push({panel,widget});
        let revision=0;
        input.addEventListener('input',()=>revision++);
        widget.addEventListener('gmp-select',async ({placePrediction})=>{
          if(busy||challenge||!placePrediction)return;
          const ticket=++revision;input.value='';
          try{
            const place=placePrediction.toPlace();await place.fetchFields({fields:['formattedAddress']});
            if(ticket!==revision||busy||challenge)return;
            if(!place.formattedAddress)throw Error('No address');
            input.value=place.formattedAddress;input.dispatchEvent(new Event('input',{bubbles:true}));
          }catch{if(ticket===revision&&!busy&&!challenge)status.textContent='Could not retrieve the selected address. Enter the full address manually.';}
        });
        widget.addEventListener('gmp-error',()=>{panel.remove();status.textContent='Address search unavailable. Enter full addresses manually.';});
      }
      status.textContent='Search for an address or enter it manually.';syncSearch();
    }catch{status.textContent='Address search unavailable. Enter full addresses manually.';}
  }
  void enableAddressSearch();
  const verification=document.createElement('section');
  verification.hidden=true;
  verification.innerHTML='<label for="verificationCode">Email verification code (6 digits)</label><input id="verificationCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}"><label style="display:flex;align-items:center;gap:10px;margin-top:12px"><input id="acceptQuote" type="checkbox" style="width:auto;min-height:0"> I accept the displayed estimate or request a manual quote. No payment today.</label><button type="button" id="editBooking">Edit details / request new code</button>';
  btn.before(verification);
  const code=document.getElementById('verificationCode'),accept=document.getElementById('acceptQuote');
  msg.setAttribute('role','status');result.textContent='Get your estimate before booking';btn.textContent='Get estimate & verification code';
  document.getElementById('editBooking').onclick=()=>{if(busy)return; challenge=null;controls.forEach(x=>x.disabled=false);syncSearch();verification.hidden=true;code.required=false;accept.required=false;code.value='';accept.checked=false;result.textContent='Get your estimate before booking';miles.textContent='Estimated miles: —';btn.textContent='Get estimate & verification code';msg.textContent='';};
  function val(id){return document.getElementById(id).value.trim();}
  form.addEventListener('submit',async e=>{
    e.preventDefault();if(busy)return;busy=true;btn.disabled=true;controls.forEach(x=>x.disabled=true);syncSearch();msg.textContent='Please wait…';
    try{
      const payload=challenge?{action:'confirm',challengeId:challenge,code:code.value.trim(),accepted:accept.checked}:{action:'quote',customerName:val('customerName'),customerPhone:val('customerPhone'),email:val('customerEmail'),serviceType:val('serviceType'),pickup:val('pickup_address'),dropoff:val('dropoff_address'),pickupDate:val('pickupDate'),instructions:val('instructions')};
      const r=await fetch('/.netlify/functions/create-booking',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),d=await r.json();
      if(!r.ok)throw Error(d.error||'Unable to proceed.');
      if(!challenge){
        challenge=d.challengeId;controls.forEach(x=>x.disabled=true);verification.hidden=false;code.required=true;accept.required=true;
        result.textContent=d.manualQuote?'Manual quote — no price confirmed': 'Estimated total: $'+(d.amountCents/100).toFixed(2);
        miles.textContent=d.miles===null?'Mileage will be reviewed by our team.':'Estimated miles: '+d.miles;
        msg.textContent='Check your email for a 6-digit code. No card details are needed.';btn.textContent=d.manualQuote?'Confirm quote request':'Confirm booking — pay after delivery';code.focus();
      } else {
        verification.hidden=true;msg.textContent='Request received. Reference: '+d.trackingNumber+'. '+(d.manualQuote?'We will contact you to agree pricing.':'No upfront payment required.');btn.textContent='Request received';return;
      }
    }catch(e){msg.textContent=e.message||'Unable to proceed. Please try again.';}
    finally{busy=false;if(!challenge)controls.forEach(x=>x.disabled=false);syncSearch();if(btn.textContent!=='Request received')btn.disabled=false;}
  });
})();
