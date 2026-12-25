const crypto=require('node:crypto');
const json=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
function digest(value){const secret=process.env.BOOKING_OTP_SECRET;if(!secret||secret.length<32)throw Error('OTP configuration');return crypto.createHmac('sha256',secret).update('caq-portal:'+value).digest('hex');}
async function rpc(name,body){
 const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 if(!key||!process.env.SUPABASE_URL)throw Error('Database configuration');
 const r=await fetch(process.env.SUPABASE_URL+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('Portal database request failed');
 return r.json();
}
const allowed=(value,choices,fallback)=>choices.includes(value)?value:fallback;
function project(r){
 if(!r||!/^CAQ-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(r.reference))return null;
 return {reference:r.reference,
 service:allowed(r.service,['Standard Courier','Priority / Same-Day Delivery','Medical Courier','Legal Courier','Property Services','Dedicated Route / Monthly Contract'],'Courier service'),
 pickupDate:typeof r.pickup_date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(r.pickup_date)?r.pickup_date:null,
 bookingStatus:allowed(r.booking_status,['Quote under review','Awaiting dispatch','Dispatched','Assigned','Picked up','In transit','Out for delivery','Delivered','Cancelled'],'Contact support'),
 amount:typeof r.amount==='number'&&Number.isFinite(r.amount)&&r.amount>=0.01&&r.amount<=50000?r.amount:null,
 invoiceStatus:allowed(r.invoice_status,['Paid','Invoice sent','Processing — contact support','Not issued'],'Contact support')};
}
exports.handler=async event=>{
 if(event.httpMethod!=='POST')return json(405,{error:'Method not allowed'});
 if(process.env.CUSTOMER_PORTAL_ENABLED!=='true')return json(503,{error:'Customer account access is temporarily unavailable.'});
 try{
  if(!event.body||event.body.length>3000)return json(400,{error:'Invalid request'});
  let b;try{b=JSON.parse(event.body);}catch{return json(400,{error:'Invalid request'});}
  if(!b||typeof b!=='object'||Array.isArray(b))return json(400,{error:'Invalid request'});
  if(b.action==='request'){
   const email=typeof b.email==='string'?b.email.trim().toLowerCase():'';
   if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return json(400,{error:'Enter a valid booking email.'});
   const id=crypto.randomUUID(),code=String(crypto.randomInt(100000,1000000));
   const ip=String(event.headers?.['x-nf-client-connection-ip']||'unknown');
   if(await rpc('caq_portal_reserve',{p_id:id,p_email:email,p_ip:digest('ip:'+ip),p_hash:digest(id+':'+code)})!==true)return json(429,{error:'Too many requests. Please try again later.'});
   const {Resend}=require('resend');
   if(!process.env.RESEND_API_KEY||!process.env.RESEND_FROM_EMAIL)throw Error('Email configuration');
   const {error}=await new Resend(process.env.RESEND_API_KEY).emails.send({from:process.env.RESEND_FROM_EMAIL,to:[email],subject:'C&A customer portal verification',text:'Your customer portal code is '+code+'. It expires in 10 minutes and can be used once. Never share this code. If you did not request it, ignore this email.'},{idempotencyKey:'caq-portal-'+id});
   if(error)throw Error('Email unavailable');
   return json(200,{challengeId:id});
  }
  if(b.action==='verify'){
   const id=typeof b.challengeId==='string'?b.challengeId:'',code=typeof b.code==='string'?b.code:'';
   if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)||!/^[0-9]{6}$/.test(code))return json(400,{error:'Enter the six-digit code.'});
   const r=await rpc('caq_portal_verify',{p_id:id,p_hash:digest(id+':'+code)});
   if(!r)return json(400,{error:'Invalid, expired or already used code.'});
   if(!Array.isArray(r.rows))throw Error('Unexpected response');
   return json(200,{rows:r.rows.slice(0,100).map(project).filter(Boolean)});
  }
  return json(400,{error:'Invalid action'});
 }catch(e){console.error('Customer portal request failed',e.name);return json(503,{error:'Customer account access is unavailable. Please retry or contact us.'});}
};
