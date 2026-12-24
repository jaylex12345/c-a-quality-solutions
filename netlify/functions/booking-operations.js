// Owner-only operational workflow; no service key is exposed to the browser.
const json=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify(body)});
const owners=new Set(['james@caqualitysolutions.com','alexisbright@caqualitysolutions.com']);
async function db(path,method='GET',body,token){
 const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 const r=await fetch(process.env.SUPABASE_URL+path,{method,headers:{apikey:key,Authorization:'Bearer '+(token||key),'Content-Type':'application/json',Prefer:'return=representation'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('Database request failed');return r.json();
}
exports.handler=async event=>{
 if(event.httpMethod!=='POST')return json(405,{error:'Method not allowed'});
 const token=(event.headers?.authorization||event.headers?.Authorization||'').match(/^Bearer (.+)$/i)?.[1];
 if(!token)return json(401,{error:'Sign in required'});
 try{
  let u;try{u=await db('/auth/v1/user','GET',undefined,token);}catch{return json(401,{error:'Invalid session'});}
  if(!u.email_confirmed_at||!owners.has(String(u.email||'').toLowerCase()))return json(403,{error:'Owner authorization required'});
  const [admin]=await db('/rest/v1/admin_users?select=id,role,status&id=eq.'+encodeURIComponent(u.id));
  if(admin?.role!=='super_admin'||String(admin.status).toLowerCase()!=='active')return json(403,{error:'Active owner authorization required'});
  const body=JSON.parse(event.body||'{}');
  if(body.action==='list'){
   const rows=await db('/rest/v1/bookings?source=in.(website_pay_after,website_quote)&select=id,source,caq_quote_approved_at,caq_quote_acceptance_reference,tracking_number,customer_name,customer_email,customer_phone,pickup_address,destination_address,package_type,estimated_price,delivery_date,booking_status,payment_status,invoice_status,notes&order=created_at.desc&limit=100');
   const deliveries=await db('/rest/v1/deliveries?source=eq.website_pay_after&select=tracking_number,status,delivery_time&order=created_at.desc&limit=1000');
   const map=new Map(deliveries.map(d=>[d.tracking_number,d.status]));
   return json(200,{rows:rows.map(b=>({...b,delivery_status:map.get(b.tracking_number)||null}))});
  }
  if(body.action==='check_integrations'){
   const checks={bookingEnabled:process.env.BOOKING_ENABLED==='true',manualOnly:process.env.MANUAL_QUOTE_ONLY==='true',invoicingEnabled:process.env.INVOICING_ENABLED==='true',liveKey:false,invoiceRead:false,webhookEndpoint:false,webhookSecretPresent:/^whsec_.+/.test(process.env.STRIPE_WEBHOOK_SECRET||''),emailConfigured:!!(process.env.RESEND_API_KEY&&process.env.RESEND_FROM_EMAIL)};
   if(/^[sr]k_live_/.test(process.env.STRIPE_SECRET_KEY||'')){
    const stripe=require('stripe')(process.env.STRIPE_SECRET_KEY,{timeout:8000,maxNetworkRetries:0});
    try{checks.liveKey=(await stripe.balance.retrieve()).livemode===true;}catch{}
    if(checks.liveKey){
     try{await stripe.invoices.list({limit:1});checks.invoiceRead=true;}catch{}
     try{for await(const ep of stripe.webhookEndpoints.list({limit:100})){
      if(ep.livemode===true&&ep.status==='enabled'&&ep.url==='https://caqualitysolutions.com/.netlify/functions/stripe-webhook'&&ep.enabled_events.some(x=>x==='invoice.paid'||x==='*')){checks.webhookEndpoint=true;break;}
     }}catch{}
    }
   }
   return json(200,{checks});
  }
  const id=body.bookingId;if(typeof id!=='string'||!/^[a-f0-9-]{36}$/i.test(id))return json(400,{error:'Invalid booking'});
  if(body.action==='record_quote'){
   const cents=body.amountCents,reference=typeof body.reference==='string'?body.reference.trim():'';
   if(!Number.isSafeInteger(cents)||cents<1||cents>5000000||reference.length<8||reference.length>500||body.customerAccepted!==true)return json(400,{error:'Provide a customer-approved price up to $50,000 and its acceptance reference (8–500 characters).'});
   const result=await db('/rest/v1/rpc/caq_record_accepted_quote','POST',{p_booking:id,p_cents:cents,p_reference:reference,p_actor:u.id});
   if(result!==true)return json(409,{error:'Quote is no longer eligible for approval.'});
   return json(200,{success:true});
  }
  if(body.action==='promote'||body.action==='complete'){
   const result=await db('/rest/v1/rpc/caq_owner_delivery','POST',{p_booking:id,p_action:body.action,p_proof:typeof body.proof==='string'?body.proof.slice(0,500):'',p_actor:u.id});
   if(result!==true)return json(409,{error:'Booking is not eligible for this action'});
   return json(200,{success:true});
  }
  return json(400,{error:'Invalid action'});
 }catch(e){console.error('Booking operations failed',e.code||e.name);return json(500,{error:'Unable to complete operation'});}
};
