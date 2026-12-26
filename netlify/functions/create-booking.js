const crypto = require('node:crypto');
const RATES = Object.freeze({
  'Standard Courier': [6000,225], 'Priority / Same-Day Delivery': [9000,250],
  'Medical Courier': [10000,250], 'Legal Courier': [8500,225], 'Property Services': [8500,225]
});
const CUSTOM = 'Dedicated Route / Monthly Contract';
const json = (statusCode, body) => ({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify(body)});
const fail = (status,message) => {throw Object.assign(new Error(message),{status});};
async function db(path, method='GET', body) {
  const url=process.env.SUPABASE_URL, key=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!url||!key) throw Error('Database configuration');
  const r=await fetch(url+'/rest/v1/'+path,{method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'return=representation'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
  if(!r.ok){const d=await r.json().catch(()=>({}));throw Object.assign(Error('Database request failed'),{code:d.code});}
  const t=await r.text();return t?JSON.parse(t):[];
}
function validated(body){
  const out={};
  for(const [k,max] of Object.entries({customerName:120,customerPhone:40,email:254,serviceType:80,pickup:300,dropoff:300,pickupDate:10,instructions:500})){
    const v=body[k]??'';if(typeof v!=='string'||v.length>max||(!v.trim()&&k!=='instructions'))fail(400,'Please check '+k+'.');out[k]=v.trim();
  }
  out.email=out.email.toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email))fail(400,'Enter a valid email.');
  if(!Object.hasOwn(RATES,out.serviceType)&&out.serviceType!==CUSTOM)fail(400,'Choose a valid service.');
  const parsed=new Date(out.pickupDate+'T00:00:00Z');
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));
  const today=parts.year+'-'+parts.month+'-'+parts.day;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(out.pickupDate)||!Number.isFinite(+parsed)||parsed.toISOString().slice(0,10)!==out.pickupDate||out.pickupDate<today)fail(400,'Choose today or a future pickup date.');
  return out;
}
function price(service,miles){if(!Object.hasOwn(RATES,service)||!Number.isFinite(miles)||miles<0)throw Error('Invalid quote');const [base,rate]=RATES[service];return Math.round(base+rate*miles);}
async function distance(p){
  if(!process.env.GOOGLE_MAPS_API_KEY)throw Error('Maps unavailable');
  const r=await fetch('https://routes.googleapis.com/directions/v2:computeRoutes',{method:'POST',headers:{'Content-Type':'application/json','X-Goog-Api-Key':process.env.GOOGLE_MAPS_API_KEY,'X-Goog-FieldMask':'routes.distanceMeters'},body:JSON.stringify({origin:{address:p.pickup},destination:{address:p.dropoff},travelMode:'DRIVE'}),signal:AbortSignal.timeout(7000)});
  if(!r.ok)throw Error('Maps unavailable');
  const d=(await r.json()).routes?.[0]?.distanceMeters;if(!Number.isFinite(d)||d<0)throw Error('No route');
  return Math.round(d/1609.344*10)/10;
}
function digest(id,code){
  const secret=process.env.BOOKING_OTP_SECRET;if(!secret||secret.length<32)throw Error('OTP configuration');
  return crypto.createHmac('sha256',secret).update(id+':'+code).digest('hex');
}
async function email(to,subject,text,key){
  const {Resend}=require('resend');
  if(!process.env.RESEND_API_KEY||!process.env.RESEND_FROM_EMAIL)throw Error('Email configuration');
  const {error}=await new Resend(process.env.RESEND_API_KEY).emails.send({from:process.env.RESEND_FROM_EMAIL,to:Array.isArray(to)?to:[to],subject,text},{idempotencyKey:key});
  if(error)throw Object.assign(Error('Email unavailable'),{code:error.name});
}
async function issue(body,event){
  const p=validated(body), id=crypto.randomUUID(), code=String(crypto.randomInt(100000,1000000));
  // Reserve a rate-limited challenge before contacting Maps or email.
  const ip=String(event.headers?.['x-nf-client-connection-ip']||'unknown');
  const ipHash=digest('ip',ip);
  const allowed=await db('rpc/caq_reserve_challenge','POST',{p_id:id,p_email:p.email,p_ip:ipHash,p_hash:digest(id,code),p_payload:p});
  if(!allowed)fail(429,'Too many requests. Please try again later.');
  let miles=null,amount=null;
  if(process.env.MANUAL_QUOTE_ONLY==='false'&&p.serviceType!==CUSTOM){try{miles=await distance(p);amount=price(p.serviceType,miles);}catch{ /* request a manual quote instead */ }}
  await db('booking_challenges?id=eq.'+id,'PATCH',{miles,amount_cents:amount});
  let description=amount===null?'Our team will contact you with a quote before any work or payment.':'Estimated total: $'+(amount/100).toFixed(2)+'. No upfront payment.';
  try{await email(p.email,'Your C&A booking verification code','Your code: '+code+' (expires in 10 minutes). '+description+' If you did not request it, ignore this email.','caq-otp-'+id);}
  catch{fail(503,'Verification email could not be sent. Please contact us or retry later.');}
  return {challengeId:id,miles,amountCents:amount,manualQuote:amount===null};
}
// Only these approved company inboxes receive owner alerts; never accept recipients from the browser.
const OWNER_INBOXES=Object.freeze(['james@caqualitysolutions.com','alexisbright@caqualitysolutions.com']);
async function notifyOwners(id,result){
  if(process.env.BOOKING_OWNER_NOTIFICATIONS_ENABLED!=='true')return;
  try{
    // Read the verified challenge, not client-supplied confirmation fields. Its
    // original quote stays stable on retries, even if dispatch later updates the booking.
    const rows=await db('booking_challenges?id=eq.'+id+'&booking_id=not.is.null&select=payload,miles');
    const row=rows[0],p=row?.payload;
    if(!p||rows.length!==1)throw Error('Verified booking details unavailable');
    const manual=result.amountCents===null;
    const lines=[
      'A verified online booking has been received.',
      'Reference: '+result.trackingNumber,
      'Customer: '+p.customerName,
      'Email: '+result.email,
      'Phone: '+p.customerPhone,
      'Service: '+p.serviceType,
      'Pickup: '+p.pickup,
      'Drop-off: '+p.dropoff,
      'Pickup date: '+p.pickupDate,
      'Estimated mileage: '+(row.miles==null?'Not available':row.miles+' miles'),
      'Estimated price: '+(manual?'Manual quote required':'$'+(result.amountCents/100).toFixed(2)),
      'Initial booking status: '+(manual?'Quote Review':'Pending Dispatch'),
      '',
      'Review this booking in the owner dashboard:',
      'https://caqualitysolutions.com/admin/booking-operations.html',
      'No upfront payment has been collected.'
    ];
    // A stable, separate idempotency key prevents duplicate owner emails when
    // confirmation is retried within the existing verification window.
    const send=()=>email(OWNER_INBOXES,'C&A — New verified courier booking',lines.join('\n'),'caq-owner-booking-'+id);
    try{await send();}catch(e){
      if(!['rate_limit_exceeded','concurrent_idempotent_requests','internal_server_error','application_error'].includes(e.code))throw e;
      // Brief bounded retry for a transient provider response, using the very
      // same idempotency key and content.
      await new Promise(resolve=>setTimeout(resolve,1200));
      await send();
    }
  }catch{console.error('Owner booking notification failed');}
}
async function confirm(body){
  const id=String(body.challengeId||''),code=String(body.code||'');
  if(!/^[a-f0-9-]{36}$/i.test(id)||!/^\d{6}$/.test(code)||body.accepted!==true)fail(400,'Enter the six-digit code and accept the displayed estimate or quote request.');
  const result=await db('rpc/caq_verify_and_book','POST',{p_id:id,p_hash:digest(id,code)});
  if(!result||!result.trackingNumber)fail(400,'Invalid or expired verification code. Please try again.');
  // Database transaction commits before email; retries cannot create duplicate jobs.
  try{await email(result.email,'C&A booking received','Reference: '+result.trackingNumber+'\n'+(result.amountCents===null?'Quote requested. No work will begin until pricing is agreed.':'Estimated total: $'+(result.amountCents/100).toFixed(2)+'\nPayment is due within 7 days after the final invoice is sent following delivery.')+'\nNo payment is required today.','caq-confirm-'+id);}catch{console.error('Booking confirmation email failed');}
  await notifyOwners(id,result);
  return {success:true,trackingNumber:result.trackingNumber,amountCents:result.amountCents,manualQuote:result.amountCents===null};
}
exports.handler=async event=>{
  if(event.httpMethod!=='POST')return json(405,{error:'Method not allowed'});
  if(process.env.BOOKING_ENABLED!=='true')return json(503,{error:'Online booking is temporarily unavailable. Please contact us.'});
  try{
    if(!event.body||event.body.length>6000)fail(400,'Invalid request.');
    let body;try{body=JSON.parse(event.body);}catch{fail(400,'Invalid request.');}
    if(!body||typeof body!=='object'||Array.isArray(body))fail(400,'Invalid request.');
    if(body.action==='quote')return json(200,await issue(body,event));
    if(body.action==='confirm')return json(200,await confirm(body));
    return json(400,{error:'Please refresh the booking page.'});
  }catch(e){console.error('Booking request failed',e.code||e.name);return json(e.status||500,{error:e.status?e.message:'Unable to complete the request. Please retry or contact us.'});}
};
exports._test={price,validated,digest};
