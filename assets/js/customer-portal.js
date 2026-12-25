'use strict';
const $=id=>document.getElementById(id);
let challenge=null,sequence=0,expiry=null,timer=null;
function clear(note=''){
 sequence++;challenge=null;expiry=null;clearTimeout(timer);
 $('email').value='';$('code').value='';$('bookings').replaceChildren();
 $('dashboard').hidden=true;$('table-wrap').hidden=true;$('empty').hidden=true;
 $('sign-in').hidden=false;$('email-form').hidden=false;$('code-form').hidden=true;
 $('message').textContent=note;
 for(const b of document.querySelectorAll('button'))b.disabled=false;
}
async function call(body){
 const response=await fetch('/.netlify/functions/customer-portal-data',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',credentials:'omit',body:JSON.stringify(body),signal:AbortSignal.timeout(18000)});
 const data=await response.json();
 if(!response.ok)throw Error(typeof data.error==='string'?data.error:'Unable to complete your request.');
 return data;
}
function render(rows){
 $('bookings').replaceChildren();
 const fmt=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
 for(const row of rows){
  const tr=document.createElement('tr');
  for(const value of [row.reference,row.service,row.pickupDate||'Not scheduled',row.bookingStatus,row.amount===null?'Quote pending':fmt.format(row.amount),row.invoiceStatus]){
   const td=document.createElement('td');td.textContent=String(value);tr.append(td);
  }
  $('bookings').append(tr);
 }
 $('empty').hidden=rows.length!==0;$('table-wrap').hidden=rows.length===0;$('sign-in').hidden=true;$('dashboard').hidden=false;
 $('code').value='';$('email').value='';challenge=null;
 expiry=Date.now()+600000;timer=setTimeout(()=>clear('Your private view expired. Please request another code.'),600000);
 $('sign-out').focus();
}
$('email-form').addEventListener('submit',async e=>{
 e.preventDefault();const stamp=++sequence,button=e.currentTarget.querySelector('button');
 button.disabled=true;$('message').textContent='Sending verification code…';
 try{
  const data=await call({action:'request',email:$('email').value});
  if(stamp!==sequence)return;
  challenge=data.challengeId;$('email-form').hidden=true;$('code-form').hidden=false;$('message').textContent='';$('code').focus();
 }catch(err){if(stamp===sequence)$('message').textContent=err.message;}
 finally{if(stamp===sequence)button.disabled=false;}
});
$('code-form').addEventListener('submit',async e=>{
 e.preventDefault();if(!challenge)return;
 const stamp=++sequence,button=e.currentTarget.querySelector('button');
 button.disabled=true;$('message').textContent='Verifying…';
 try{const data=await call({action:'verify',challengeId:challenge,code:$('code').value});
  if(stamp===sequence)render(data.rows);
 }catch(err){if(stamp===sequence){$('message').textContent=err.message;$('code').value='';}}
 finally{if(stamp===sequence)button.disabled=false;}
});
$('restart').addEventListener('click',()=>clear());
$('sign-out').addEventListener('click',()=>clear('Signed out. Request a new code to refresh.'));
window.addEventListener('pagehide',()=>clear());
window.addEventListener('pageshow',e=>{if(e.persisted)clear();});
document.addEventListener('visibilitychange',()=>{if(expiry&&Date.now()>=expiry)clear('Your private view expired.');});
