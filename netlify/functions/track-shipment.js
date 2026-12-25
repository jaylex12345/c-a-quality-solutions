const crypto=require('node:crypto');
const json=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify(body)});
function digest(value){const secret=process.env.BOOKING_OTP_SECRET;if(!secret||secret.length<32)throw Error('OTP configuration');return crypto.createHmac('sha256',secret).update('caq-tracking:'+value).digest('hex');}
async function rpc(name,body){
 const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 if(!key||!process.env.SUPABASE_URL)throw Error('Database configuration');
 const r=await fetch(process.env.SUPABASE_URL+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('Tracking database request failed');
 return r.json();
}
exports.handler=async event=>{
 if(event.httpMethod!=='POST')return json(405,{error:'Method not allowed'});
 if(process.env.TRACKING_ENABLED!=='true')return json(503,{error:'Online tracking is temporarily unavailable. Please contact our team.'});
 try{
  if(!event.body||event.body.length>3000)return json(400,{error:'Invalid request'});
  let b;try{b=JSON.parse(event.body);}catch{return json(400,{error:'Invalid request'});}
  if(!b||typeof b!=='object'||Array.isArray(b))return json(400,{error:'Invalid request'});
  if(b.action==='request'){
   const email=typeof b.email==='string'?b.email.trim().toLowerCase():'',ref=typeof b.reference==='string'?b.reference.trim().toLowerCase():'';
   if(email.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email)||ref.length<3||ref.length>128||! /^[a-z0-9][a-z0-9 _/-]*$/.test(ref))return json(400,{error:'Enter a valid tracking reference and email.'});
   const id=crypto.randomUUID(),code=String(crypto.randomInt(100000,1000000));
   const ip=String(event.headers?.['x-nf-client-connection-ip']||'unknown');
   const allowed=await rpc('caq_tracking_reserve',{p_id:id,p_email:email,p_ref:ref,p_ip:digest('ip:'+ip),p_hash:digest(id+':'+code)});
   if(allowed!==true)return json(429,{error:'Too many requests. Please try again later.'});
   const {Resend}=require('resend');
   if(!process.env.RESEND_API_KEY||!process.env.RESEND_FROM_EMAIL)throw Error('Email configuration');
   const {error}=await new Resend(process.env.RESEND_API_KEY).emails.send({from:process.env.RESEND_FROM_EMAIL,to:[email],subject:'C&A shipment tracking verification',text:'Your shipment tracking code is '+code+'. It expires in 10 minutes. If you did not request it, ignore this email.'},{idempotencyKey:'caq-tracking-'+id});
   if(error)throw Error('Email unavailable');
   return json(200,{challengeId:id});
  }
  if(b.action==='verify'){
   const id=typeof b.challengeId==='string'?b.challengeId:'',code=typeof b.code==='string'?b.code:'';
   if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)||!/^\d{6}$/.test(code))return json(400,{error:'Enter the six-digit code.'});
   const r=await rpc('caq_tracking_verify',{p_id:id,p_hash:digest(id+':'+code)});
   if(!r)return json(400,{error:'Invalid, expired or already used code.'});
   if(r.found!==true)return json(200,{found:false});
   const statuses=new Set(['Quote under review','Awaiting dispatch','Dispatched','Assigned','Picked up','In transit','Out for delivery','Delivered','Cancelled','Delivery issue — contact support','Status unavailable — contact support']);
   return json(200,{found:true,status:statuses.has(r.status)?r.status:'Status unavailable — contact support'});
  }
  return json(400,{error:'Invalid action'});
 }catch(e){console.error('Tracking request failed',e.code||e.name);return json(503,{error:'Tracking is unavailable. Please retry or contact us.'});}
};
