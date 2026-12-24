const json=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify(body)});
async function db(path,method='GET',body){
 const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 const r=await fetch(process.env.SUPABASE_URL+'/rest/v1/'+path,{method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'return=representation'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('Database request failed');return r.json();
}
exports.handler=async event=>{
 if(event.httpMethod!=='POST')return json(405,{error:'Method not allowed'});
 if(!process.env.STRIPE_WEBHOOK_SECRET||!process.env.STRIPE_SECRET_KEY)return json(503,{error:'Webhook not configured'});
 const stripe=require('stripe')(process.env.STRIPE_SECRET_KEY);
 let e;try{e=stripe.webhooks.constructEvent(event.isBase64Encoded?Buffer.from(event.body||'','base64'):event.body||'',event.headers?.['stripe-signature']||event.headers?.['Stripe-Signature']||'',process.env.STRIPE_WEBHOOK_SECRET);}catch{return json(400,{error:'Invalid signature'});}
 try{
  const obj=e.data.object;
  if(e.type==='invoice.paid'){
   if(obj.metadata?.flow!=='pay_after')return json(200,{received:true,ignored:true});
   const id=String(obj.metadata.bookingId||'');
   if(!/^[a-f0-9-]{36}$/i.test(id))return json(409,{error:'Reconciliation required'});
   const [b]=await db('bookings?id=eq.'+id);
   if(!b||b.stripe_invoice_id!==obj.id||b.source!=='website_pay_after'||obj.status!=='paid'||obj.currency!=='usd'||obj.amount_paid!==Math.round(Number(b.estimated_price)*100))return json(409,{error:'Reconciliation required'});
   await db('bookings?id=eq.'+id,'PATCH',{payment_status:'Paid',invoice_status:'paid'});
   await db('deliveries?tracking_number=eq.'+encodeURIComponent(b.tracking_number),'PATCH',{payment_status:'Paid'});
  }else if(['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(e.type)&&obj.payment_status==='paid'){
   // Existing prepaid sessions only: don't trust arbitrary client metadata or create jobs from it.
   const rows=await db('bookings?checkout_session_id=eq.'+encodeURIComponent(obj.id));
   if(rows.length!==1||rows[0].source==='website_pay_after'||obj.currency!=='usd'||obj.amount_total!==Math.round(Number(rows[0].estimated_price)*100))return json(409,{error:'Legacy payment requires manual reconciliation'});
   await db('bookings?id=eq.'+encodeURIComponent(rows[0].id),'PATCH',{payment_status:'Paid'});
   await db('deliveries?tracking_number=eq.'+encodeURIComponent(rows[0].tracking_number),'PATCH',{payment_status:'Paid'});
  }
  return json(200,{received:true});
 }catch(e){console.error('Stripe webhook failed',e.code||e.name);return json(500,{error:'Webhook processing failed'});}
};
