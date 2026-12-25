const json=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
const owners=new Set(['james@caqualitysolutions.com','alexisbright@caqualitysolutions.com']);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
async function request(path,method='GET',body,token){
 const key=process.env.SUPABASE_SERVICE_ROLE_KEY,url=process.env.SUPABASE_URL;
 if(!key||!url)throw Error('Configuration');
 const response=await fetch(url+path,{method,headers:{apikey:key,Authorization:'Bearer '+(token||key),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw Error('Backend request failed');
 return response.json();
}
exports.handler=async event=>{
 if(event.httpMethod!=='POST')return json(405,{error:'Method not allowed'});
 if(process.env.DISPATCHER_ENABLED!=='true')return json(503,{error:'Dispatch is temporarily unavailable.'});
 const token=(event.headers?.authorization||event.headers?.Authorization||'').match(/^Bearer ([^\s]+)$/i)?.[1];
 if(!token||token.length>8192)return json(401,{error:'Owner sign-in required'});
 try{
  if(!event.body||event.body.length>2000)return json(400,{error:'Invalid request'});
  let b;try{b=JSON.parse(event.body);}catch{return json(400,{error:'Invalid request'});}
  if(!b||!['list','assign','pod_contactless','pod_review','pod_verify','pod_reject','gps_list'].includes(b.action))return json(400,{error:'Invalid action'});
  if(b.action==='assign'&&(!uuid(b.bookingId)||!uuid(b.deliveryId)||!uuid(b.driverId)||b.confirmed!==true))return json(400,{error:'Select and confirm a driver and delivery.'});
  let u;try{u=await request('/auth/v1/user','GET',undefined,token);}catch{return json(401,{error:'Invalid or expired owner session.'});}
  if(!uuid(u.id)||!u.email_confirmed_at||!owners.has(String(u.email||'').toLowerCase()))return json(403,{error:'Owner authorization required'});
  const admins=await request('/rest/v1/admin_users?select=id,email,role,status&id=eq.'+u.id+'&limit=2');
  if(admins.length!==1||admins[0].id!==u.id||admins[0].role!=='super_admin'||String(admins[0].status).toLowerCase()!=='active'||String(admins[0].email).toLowerCase()!==String(u.email).toLowerCase())return json(403,{error:'Active owner authorization required'});
  if(b.action==='gps_list'){
   if(process.env.GPS_ENABLED!=='true')return json(503,{error:'Live location sharing unavailable'});
   const rows=await request('/rest/v1/rpc/caq_gps_owner','POST',{p_actor:u.id});
   if(rows===null)return json(403,{error:'Owner authorization required'});
   if(!Array.isArray(rows))throw Error('Unexpected location response');
   return json(200,{rows});
  }
  if(b.action.startsWith('pod_')){
   if(process.env.POD_ENABLED!=='true')return json(503,{error:'Proof review unavailable'});
   const action=b.action.slice(4);
   if(!uuid(b.deliveryId)||(['verify','reject'].includes(action)&&(!uuid(b.proofId)||b.confirmed!==true)))return json(400,{error:'Invalid proof request'});
   const ref=typeof b.reference==='string'?b.reference.trim():'';
   if(['contactless','reject'].includes(action)&&(ref.length<8||ref.length>500||b.confirmed!==true))return json(400,{error:'Provide a clear reference (8–500 characters).'});
   const out=await request('/rest/v1/rpc/caq_pod_owner','POST',{p_actor:u.id,p_delivery:b.deliveryId,p_action:action,p_reference:ref,p_proof:['verify','reject'].includes(action)?b.proofId:null});
   return out===null?json(409,{error:'No eligible proof or action. Refresh dispatch.'}):json(200,out);
  }
  if(b.action==='list'){
   const data=await request('/rest/v1/rpc/caq_dispatch_list','POST',{p_actor:u.id});
   if(data===null)return json(403,{error:'Owner authorization required'});
   if(!Array.isArray(data.drivers)||!Array.isArray(data.deliveries))throw Error('Unexpected result');
   return json(200,{...data,podEnabled:process.env.POD_ENABLED==='true'});
  }
  const ok=await request('/rest/v1/rpc/caq_dispatch_assign','POST',{p_actor:u.id,p_booking:b.bookingId,p_delivery:b.deliveryId,p_driver:b.driverId});
  if(ok!==true)return json(409,{error:'Assignment rejected. Refresh and verify the booking and driver eligibility.'});
  return json(200,{success:true});
 }catch(e){console.error('Dispatcher request failed',e.name);return json(503,{error:'Dispatch request unavailable. Refresh to confirm the current state before retrying.'});}
};
