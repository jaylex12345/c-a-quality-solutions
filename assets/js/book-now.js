(() => {
  const form=document.getElementById('bookingForm'),msg=document.getElementById('msg'),btn=form.querySelector('button[type=submit]'),result=document.getElementById('result'),miles=document.getElementById('milesText');
  const controls=[...form.querySelectorAll('input,select,textarea')];
  let challenge=null, busy=false;
  const verification=document.createElement('section');
  verification.hidden=true;
  verification.innerHTML='<label for="verificationCode">Email verification code (6 digits)</label><input id="verificationCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}"><label style="display:flex;align-items:center;gap:10px;margin-top:12px"><input id="acceptQuote" type="checkbox" style="width:auto;min-height:0"> I accept the displayed estimate or request a manual quote. No payment today.</label><button type="button" id="editBooking">Edit details / request new code</button>';
  btn.before(verification);
  const code=document.getElementById('verificationCode'),accept=document.getElementById('acceptQuote');
  msg.setAttribute('role','status');result.textContent='Get your estimate before booking';btn.textContent='Get estimate & verification code';
  document.getElementById('editBooking').onclick=()=>{if(busy)return; challenge=null;controls.forEach(x=>x.disabled=false);verification.hidden=true;code.required=false;accept.required=false;code.value='';accept.checked=false;result.textContent='Get your estimate before booking';miles.textContent='Estimated miles: —';btn.textContent='Get estimate & verification code';msg.textContent='';};
  function val(id){return document.getElementById(id).value.trim();}
  form.addEventListener('submit',async e=>{
    e.preventDefault();if(busy)return;busy=true;btn.disabled=true;msg.textContent='Please wait…';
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
    finally{busy=false;if(btn.textContent!=='Request received')btn.disabled=false;}
  });
})();
