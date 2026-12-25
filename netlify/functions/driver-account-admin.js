const json=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store, private'},body:JSON.stringify(body)});
const owners=new Set(['james@caqualitysolutions.com','alexisbright@caqualitysolutions.com']);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
async function request(path,method='GET',body,token){
 const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 if(!key||!process.env.SUPABASE_URL)throw Error('Configuration');
 const r=await fetch(process.env.SUPABASE_URL+path,{method,headers:{apikey:key,Authorization:'Bearer '+(token||key),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('Request failed');return r.json();
}
exports.handler=async event=>{
 if(event.httpMethod!=='POST')return json(405,{error:'Method not allowed'});
 if(process.env.DRIVER_PORTAL_ENABLED!=='true')return json(503,{error:'Driver portal disabled'});
 const token=(event.headers?.authorization||event.headers?.Authorization||'').match(/^Bearer (.+)$/i)?.[1];if(!token)return json(401,{error:'Owner sign-in required'});
 try{
  let u;try{u=await request('/auth/v1/user','GET',undefined,token);}catch{return json(401,{error:'Invalid session'});}
  if(!uuid(u.id)||!u.email_confirmed_at||!owners.has(String(u.email||'').toLowerCase()))return json(403,{error:'Owner authorization required'});
  const [admin]=await request('/rest/v1/admin_users?select=id,role,status&id=eq.'+u.id);
  if(admin?.role!=='super_admin'||String(admin.status).toLowerCase()!=='active')return json(403,{error:'Active owner authorization required'});
  if(!event.body||event.body.length>3000)return json(400,{error:'Invalid request'});
  let b;try{b=JSON.parse(event.body);}catch{return json(400,{error:'Invalid request'});}
  if(b?.action!=='invite')return json(400,{error:'Invalid action'});
  const name=typeof b.name==='string'?b.name.trim():'',email=typeof b.email==='string'?b.email.trim().toLowerCase():'';
  if(!name||name.length>100||/[\x00-\x1f]/.test(name)||email.length>254||!/^([^\s@]+)@([^\s@]+)\.[^\s@]+$/.test(email)||owners.has(email))return json(400,{error:'Enter a separate driver name and email.'});
  // Supabase invitation is an administrator-only operation. Explicit exact redirect; no caller-supplied URL.
  const redirect='https://caqualitysolutions.com/driver/login.html';
  let invited;
  try{invited=await request('/auth/v1/invite?redirect_to='+encodeURIComponent(redirect),'POST',{email});}
  catch{return json(409,{error:'Invitation failed. Check Supabase Authentication for an existing user or email delivery errors before retrying.'});}
  const auth=invited.user||invited;
  if(!uuid(auth.id)||String(auth.email||'').toLowerCase()!==email)return json(409,{error:'Invitation may have been sent. Ask owner to check the Auth account before retrying.'});
  const linked=await request('/rest/v1/rpc/caq_driver_enroll','POST',{p_actor:u.id,p_user:auth.id,p_name:name,p_email:email});
  if(linked!==true)return json(409,{error:'Invitation may have been sent, but driver authorization was not created. Review Supabase before retrying.'});
  return json(200,{success:true});
 }catch(e){console.error('Driver enrollment failed',e.name);return json(503,{error:'Enrollment could not be completed. Check Supabase before retrying.'});}
};
