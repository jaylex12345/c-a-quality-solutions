const json=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify(body)});
const owners=new Set(['james@caqualitysolutions.com','alexisbright@caqualitysolutions.com']);
const db=async(path,method='GET',body,token)=>{
 const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 const r=await fetch(process.env.SUPABASE_URL+path,{method,headers:{apikey:key,Authorization:'Bearer '+(token||key),'Content-Type':'application/json',Prefer:'return=representation'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('Database request failed');return r.json();
};
exports.handler=async event=>{
 if(event.httpMethod!=='POST')return json(405,{error:'Method not allowed'});
 if(process.env.INVOICING_ENABLED!=='true')return json(503,{error:'Invoicing is disabled during release verification'});
 const token=(event.headers?.authorization||event.headers?.Authorization||'').match(/^Bearer (.+)$/i)?.[1];
 if(!token)return json(401,{error:'Sign in required'});
 try{
  let user;try{user=await db('/auth/v1/user','GET',undefined,token);}catch{return json(401,{error:'Invalid session'});}
  if(!user.email_confirmed_at||!owners.has(String(user.email||'').toLowerCase()))return json(403,{error:'Owner authorization required'});
  const [admin]=await db('/rest/v1/admin_users?select=id,role,status&id=eq.'+encodeURIComponent(user.id));
  if(admin?.role!=='super_admin'||String(admin.status).toLowerCase()!=='active')return json(403,{error:'Active owner authorization required'});
  const id=JSON.parse(event.body||'{}').bookingId;
  if(typeof id!=='string'||!/^[a-f0-9-]{36}$/i.test(id))return json(400,{error:'Invalid booking reference'});
  const [b]=await db('/rest/v1/bookings?id=eq.'+id);
  if(!b||b.source!=='website_pay_after'||b.payment_status==='Paid')return json(409,{error:'Booking is not eligible for invoicing'});
  const ds=await db('/rest/v1/deliveries?tracking_number=eq.'+encodeURIComponent(b.tracking_number));
  if(ds.length!==1||ds[0].status!=='Delivered'||!ds[0].caq_completion_reference||!ds[0].caq_completed_by)return json(409,{error:'Delivery must be completed before invoicing'});
  const amount=Math.round(Number(b.estimated_price)*100);
  if(!Number.isSafeInteger(amount)||amount<=0)return json(409,{error:'Invalid agreed price'});
  if(!/^[sr]k_live_/.test(process.env.STRIPE_SECRET_KEY||'')||!/^whsec_.+/.test(process.env.STRIPE_WEBHOOK_SECRET||''))return json(503,{error:'Live Stripe invoicing is not configured.'});
  const stripe=require('stripe')(process.env.STRIPE_SECRET_KEY);
  const key='caq-'+id;
  let invoice;
  if(b.stripe_invoice_id)invoice=await stripe.invoices.retrieve(b.stripe_invoice_id);
  else{
   // On an old interrupted attempt, stop for reconciliation rather than risk another invoice.
   if(b.invoice_status==='creating')return json(409,{error:'Invoice creation needs reconciliation in Stripe before retrying.'});
   const claimed=await db('/rest/v1/bookings?id=eq.'+id+'&stripe_invoice_id=is.null&invoice_status=eq.not_created','PATCH',{invoice_status:'creating'});
   if(claimed.length!==1)return json(409,{error:'Invoice is already being processed'});
   const customer=await stripe.customers.create({email:b.customer_email,name:b.customer_name},{idempotencyKey:key+'-customer'});
   invoice=await stripe.invoices.create({customer:customer.id,collection_method:'send_invoice',days_until_due:7,auto_advance:false,metadata:{bookingId:id,trackingNumber:b.tracking_number,flow:'pay_after'}},{idempotencyKey:key+'-invoice'});
   await db('/rest/v1/bookings?id=eq.'+id+'&stripe_invoice_id=is.null','PATCH',{stripe_invoice_id:invoice.id,invoice_status:'draft'});
  }
  if(invoice.metadata?.bookingId!==id||invoice.metadata?.flow!=='pay_after')return json(409,{error:'Invoice identity mismatch'});
  if(invoice.status==='draft'){
   const items=await stripe.invoices.listLineItems(invoice.id,{limit:10});
   if(items.data.length===0)await stripe.invoiceItems.create({customer:invoice.customer,invoice:invoice.id,amount,currency:'usd',description:b.package_type+' - '+b.tracking_number},{idempotencyKey:key+'-line'});
   invoice=await stripe.invoices.retrieve(invoice.id);
   if(invoice.total!==amount||invoice.currency!=='usd')return json(409,{error:'Invoice amount mismatch. Reconcile before sending.'});
   invoice=await stripe.invoices.finalizeInvoice(invoice.id,{auto_advance:false},{idempotencyKey:key+'-finalize'});
  }
  if(invoice.total!==amount||invoice.currency!=='usd')return json(409,{error:'Invoice amount mismatch'});
  if(invoice.status==='paid')return json(200,{status:'paid'});
  if(invoice.status!=='open')return json(409,{error:'Invoice is not payable'});
  if(b.invoice_status==='sent')return json(200,{status:'sent'});
  await stripe.invoices.sendInvoice(invoice.id,{}, {idempotencyKey:key+'-send'});
  await db('/rest/v1/bookings?id=eq.'+id+'&payment_status=neq.Paid','PATCH',{invoice_status:'sent'});
  return json(200,{status:'sent'});
 }catch(e){console.error('Invoice operation failed',e.code||e.name);return json(500,{error:'Invoice operation failed. Check Stripe before retrying.'});}
};
