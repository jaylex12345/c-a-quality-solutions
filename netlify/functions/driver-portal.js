const json=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
const owners=new Set(['james@caqualitysolutions.com','alexisbright@caqualitysolutions.com']);
async function request(path,method='GET',body,token){
 const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 if(!key||!process.env.SUPABASE_URL)throw Error('Configuration');
 const r=await fetch(process.env.SUPABASE_URL+path,{method,headers:{apikey:key,Authorization:'Bearer '+(token||key),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error('Request failed');return r.json();
}
exports.handler=async event=>{
 if(event.httpMethod!=='POST')return json(405,{error:'Method not allowed'});
 if(process.env.DRIVER_PORTAL_ENABLED!=='true')return json(503,{error:'Driver portal is temporarily unavailable.'});
 try{
  if(!event.body||event.body.length>810000)return json(400,{error:'Invalid request'});
  let b;try{b=JSON.parse(event.body);}catch{return json(400,{error:'Invalid request'});}
  if(b?.action!=='pod'&&event.body.length>3000)return json(400,{error:'Invalid request'});
  if(b?.action==='request'){
   const email=typeof b.email==='string'?b.email.trim().toLowerCase():'';
   if(email.length>254||!/^([^\s@]+)@([^\s@]+)\.[^\s@]+$/.test(email))return json(400,{error:'Enter a valid driver email.'});
   // Existing approved driver only. Never create an account from the public page.
   const rows=await request('/rest/v1/drivers?select=id,auth_user_id,is_active,account_status,role,email&is_active=eq.true&account_status=eq.Active&role=eq.Driver&limit=2&email=eq.'+encodeURIComponent(email.replace(/["\\]/g,'')));
   if(rows.length===1&&uuid(rows[0].auth_user_id)&&rows[0].email===email&&!owners.has(email)){
    const redirect='https://caqualitysolutions.com/driver/login.html';
    // OTP requests use the existing public Auth API key; service role stays server-side.
    const r=await fetch(process.env.SUPABASE_URL+'/auth/v1/otp?redirect_to='+encodeURIComponent(redirect),{method:'POST',headers:{apikey:'sb_publishable_2PBI8u5Ja8mptMnFndFgNg_OCdabfqR','Content-Type':'application/json'},body:JSON.stringify({email,create_user:false}),signal:AbortSignal.timeout(15000)});
    if(!r.ok)console.error('Driver sign-in email could not be sent');
   }
   return json(200,{message:'If your approved account is registered, a sign-in link will be sent. Check your inbox or contact your administrator.'});
  }
  const token=(event.headers?.authorization||event.headers?.Authorization||'').match(/^Bearer (.+)$/i)?.[1];if(!token)return json(401,{error:'Driver sign-in required'});
  let u;try{u=await request('/auth/v1/user','GET',undefined,token);}catch{return json(401,{error:'Invalid or expired session. Request a new link.'});}
  const email=String(u.email||'').toLowerCase();
  if(!uuid(u.id)||!u.email_confirmed_at||owners.has(email))return json(403,{error:'Approved driver authorization required'});
  const drivers=await request('/rest/v1/drivers?select=id,email,is_active,account_status,role&auth_user_id=eq.'+u.id+'&limit=2');
  const d=drivers[0];
  if(drivers.length!==1||!uuid(d.id)||d.email!==email||d.is_active!==true||d.account_status!=='Active'||d.role!=='Driver')return json(403,{error:'Approved driver authorization required'});
  // Exclude all admin accounts, not just the two owners.
  const admins=await request('/rest/v1/admin_users?select=id&id=eq.'+u.id+'&limit=1');
  if(admins.length!==0)return json(403,{error:'Approved driver authorization required'});
  const next={'Assigned':'Picked Up','Picked Up':'In Transit','In Transit':'Out for Delivery'};
  const enabled=process.env.DRIVER_STATUS_ENABLED==='true';
  const pod=process.env.POD_ENABLED==='true';
  const gps=process.env.GPS_ENABLED==='true';
  const mapGps=gps&&process.env.LIVE_DISPATCH_MAP_ENABLED==='true';
  if(b?.action==='gps'){
   if(!gps&&b.mode!=='stop')return json(503,{error:'Location sharing unavailable'});
   if(!uuid(b.deliveryId)||!uuid(b.sessionId)||!['start','update','stop'].includes(b.mode))return json(400,{error:'Invalid location request'});
   const valid=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
   if(b.mode!=='stop'&&(!valid(b.lat,-90,90)||!valid(b.lon,-180,180)||!valid(b.accuracy,0,10000)||(b.mode==='start'&&b.consented!==true)))return json(400,{error:'Location permission and valid coordinates required'});
   // Only a new explicitly consented lease can be mapped. Updates cannot elevate consent.
   const mapStart=mapGps&&b.mode==='start'&&b.mapConsented===true;
   const ok=await request('/rest/v1/rpc/'+(mapStart?'caq_gps_driver_map_start':'caq_gps_driver'),'POST',{p_actor:u.id,p_delivery:b.deliveryId,p_session:b.sessionId,p_action:b.mode,p_lat:b.mode==='stop'?null:b.lat,p_lon:b.mode==='stop'?null:b.lon,p_accuracy:b.mode==='stop'?null:b.accuracy});
   return ok===true?json(200,{success:true}):json(409,{error:'Sharing session unavailable or expired. Check assignment before starting again.'});
  }
  if(b?.action==='pod'){
   if(!pod)return json(503,{error:'Proof submission unavailable'});
   const recipient=typeof b.recipient==='string'?b.recipient.trim():'';
   const valid=(value,max)=>typeof value==='string'&&value.length<=max&&value.length>=8&&/^[A-Za-z0-9+/]+={0,2}$/.test(value)&&value.length%4===0;
   if(!uuid(b.deliveryId)||recipient.length<1||recipient.length>120||!valid(b.photo,666668)||(b.signature!==null&&!valid(b.signature,133336))||b.confirmed!==true)return json(400,{error:'Provide valid proof and confirm delivery.'});
   const ok=await request('/rest/v1/rpc/caq_pod_submit','POST',{p_actor:u.id,p_delivery:b.deliveryId,p_recipient:recipient,p_photo:b.photo,p_signature:b.signature});
   return ok===true?json(200,{success:true}):json(409,{error:'Proof rejected. Refresh and check assignment, status and signature requirement.'});
  }
  if(b?.action==='progress'){
   if(!enabled)return json(503,{error:'Driver progress updates are unavailable.'});
   if(!uuid(b.deliveryId)||typeof b.expected!=='string'||typeof b.next!=='string'||!Object.hasOwn(next,b.expected)||next[b.expected]!==b.next||b.confirmed!==true)return json(400,{error:'Invalid delivery status transition'});
   const ok=await request('/rest/v1/rpc/caq_driver_progress','POST',{p_actor:u.id,p_delivery:b.deliveryId,p_expected:b.expected,p_next:b.next});
   return ok===true?json(200,{success:true}):json(409,{error:'Update rejected. Refresh and confirm this delivery is still assigned to you.'});
  }
  if(b?.action==='logout'){
   const r=await fetch(process.env.SUPABASE_URL+'/auth/v1/logout?scope=local',{method:'POST',headers:{apikey:'sb_publishable_2PBI8u5Ja8mptMnFndFgNg_OCdabfqR',Authorization:'Bearer '+token},signal:AbortSignal.timeout(15000)});
   return json(r.ok?200:503,r.ok?{success:true}:{error:'Session revocation failed'});
  }
  if(b?.action!=='list')return json(400,{error:'Invalid action'});
  const rows=await request('/rest/v1/deliveries?select=id,tracking_number,status,delivery_date,package_type,pickup_address,destination_address,delivery_address,driver_id,assignment_status,booking_status,caq_assigned_at,caq_assigned_by,caq_pod_state,caq_contactless_by,signature_required&driver_id=eq.'+d.id+'&source=eq.website_pay_after&order=created_at.desc&limit=100');
  // No contacts, proof, driver GPS, customer payment or invoice details. Addresses only for assigned, nonterminal jobs.
  const active=new Set(['Pending','Assigned','Dispatched','Picked Up','In Transit','Out for Delivery','Picked up','In transit','Out for delivery']);
  const statuses=new Set([...active,'Delivered','Completed','Cancelled','Canceled','Failed']);
  return json(200,{rows:rows.filter(r=>r.driver_id===d.id).map(r=>({canMapGps:mapGps,canShareGps:gps&&['Assigned','Picked Up','In Transit','Out for Delivery'].includes(r.status)&&r.booking_status==='Dispatched'&&r.assignment_status==='Assigned'&&!!r.caq_assigned_at&&!!r.caq_assigned_by&&!['Submitted','Verified'].includes(r.caq_pod_state),podState:pod?r.caq_pod_state:null,canSubmitPod:pod&&r.status==='Out for Delivery'&&r.booking_status==='Dispatched'&&r.assignment_status==='Assigned'&&!!r.caq_assigned_at&&!!r.caq_assigned_by&&!['Submitted','Verified'].includes(r.caq_pod_state),signatureRequired:pod&&(r.signature_required===true||!r.caq_contactless_by),next:enabled&&uuid(r.id)&&r.assignment_status==='Assigned'&&r.booking_status==='Dispatched'&&r.caq_assigned_at&&r.caq_assigned_by&&Object.hasOwn(next,r.status)?next[r.status]:null,deliveryId:(enabled||pod||gps)&&uuid(r.id)?r.id:null,reference:String(r.tracking_number||'').slice(0,128),status:statuses.has(r.status)?r.status:'Contact dispatch',date:r.delivery_date||null,service:String(r.package_type||'Courier').slice(0,80),pickup:active.has(r.status)?String(r.pickup_address||'').slice(0,300):null,dropoff:active.has(r.status)?String(r.destination_address||r.delivery_address||'').slice(0,300):null}))});
 }catch(e){console.error('Driver portal failed',e.name);return json(503,{error:'Driver portal unavailable. Contact the administrator.'});}
};
