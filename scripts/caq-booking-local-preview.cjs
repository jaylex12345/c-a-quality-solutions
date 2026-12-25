'use strict';
// Local-only preview: actual booking handler, simulated DB and email, real Google Maps if keys supplied.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const root=path.resolve(__dirname,'..');
const fake=process.env.CAQ_TEST_FAKE_ROUTES==='true';
const backend=process.env.GOOGLE_MAPS_API_KEY, browser=process.env.GOOGLE_MAPS_BROWSER_KEY;
if(!fake&&(!backend||!browser||backend===browser))throw Error('Provide two distinct Google Maps keys in the terminal session.');
Object.assign(process.env,{BOOKING_ENABLED:'true',MANUAL_QUOTE_ONLY:'false',SUPABASE_URL:'https://caq-local-test.invalid',SUPABASE_SERVICE_ROLE_KEY:'fake-local-only',BOOKING_OTP_SECRET:require('node:crypto').randomBytes(32).toString('hex'),RESEND_API_KEY:'fake-local-only',RESEND_FROM_EMAIL:'test@example.invalid'});
if(fake)process.env.GOOGLE_MAPS_API_KEY='mock';
const realFetch=global.fetch;
global.fetch=async(input,options={})=>{
  const url=new URL(String(input));
  if(url.origin==='https://caq-local-test.invalid'){
    if(url.pathname==='/rest/v1/rpc/caq_reserve_challenge'&&options.method==='POST')return Response.json(true);
    if(url.pathname==='/rest/v1/booking_challenges'&&options.method==='PATCH')return Response.json([]);
    throw Error('Unexpected local test DB action');
  }
  if(url.href==='https://routes.googleapis.com/directions/v2:computeRoutes'&&options.method==='POST')return fake?Response.json({routes:[{distanceMeters:19472.9}]}):realFetch(input,options);
  throw Error('External request blocked in local test');
};
const previousLoad=Module._load;
Module._load=function(name,...args){
 if(name==='resend')return {Resend:class{constructor(){this.emails={send:async()=>({data:{id:'local'},error:null})};}}};
 if(name==='stripe')throw Error('Stripe unavailable in local test');
 return previousLoad.call(this,name,...args);
};
const booking=require('../netlify/functions/create-booking.js').handler;
const config=require('../netlify/functions/public-maps-config.js').handler;
const allow={'/request-quote.html':'text/html; charset=utf-8','/assets/js/book-now.js':'application/javascript','/assets/css/style.css':'text/css','/assets/images/logo.jpeg':'image/jpeg','/assets/images/hero-car.jpg':'image/jpeg'};
const reply=(res,status,type,body)=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin'});res.end(body);};
const json=(res,status,data)=>reply(res,status,'application/json',JSON.stringify(data));
let quoteRequests=0;
http.createServer(async(req,res)=>{
 try{
  if(req.headers.host!=='localhost:8888')return json(res,403,{error:'Local access only. Open localhost:8888.'});
  const url=new URL(req.url,'http://localhost:8888');
  if(req.method==='GET'&&url.pathname==='/.netlify/functions/public-maps-config'){
   const r=await config({httpMethod:'GET'});return reply(res,r.statusCode,'application/json',r.body);
  }
  if(req.method==='POST'&&url.pathname==='/.netlify/functions/create-booking'){
   if(req.headers.origin!=='http://localhost:8888')return json(res,403,{error:'Local origin only.'});
   let body='';for await(const b of req){body+=b;if(body.length>6000)return json(res,413,{error:'Request too large'});}
   const p=JSON.parse(body);
   if(p.action!=='quote')return json(res,400,{error:'Local preview stops at price verification; no booking is created.'});
   if(typeof p.email!=='string'||!/^test@example\.invalid$/i.test(p.email.trim()))return json(res,400,{error:'Use test@example.invalid in this local preview.'});
   if(++quoteRequests>10)return json(res,429,{error:'Local preview limit reached. Restart to test further.'});
   const r=await booking({httpMethod:'POST',headers:{'x-nf-client-connection-ip':'caq-local-preview'},body});
   return reply(res,r.statusCode,'application/json',r.body);
  }
  if(req.method!=='GET')return json(res,405,{error:'Method not allowed'});
  if(url.pathname==='/'){res.writeHead(302,{Location:'/request-quote.html'});return res.end();}
  if(!Object.hasOwn(allow,url.pathname))return json(res,404,{error:'Preview only'});
  let bytes=fs.readFileSync(path.join(root,url.pathname.slice(1)));
  if(url.pathname==='/request-quote.html')bytes=bytes.toString('utf8').replace('<body>','<body><p style="padding:12px;background:#fff3cd;color:#333;text-align:center">LOCAL TEST ONLY. Use test@example.invalid and public test addresses. Email is simulated; stop after seeing the estimate. No booking or payment is created.</p>');
  return reply(res,200,allow[url.pathname],bytes);
 }catch{return json(res,500,{error:'Local preview request failed.'});}
}).listen(8888,'127.0.0.1',()=>console.log('LOCAL BOOKING PREVIEW: http://localhost:8888/ — no production database, email or Stripe. Ctrl+C to stop.'));
