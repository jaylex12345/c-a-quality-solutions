// Local-only synthetic preview. No live auth, deliveries, database, email or Stripe.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const key=process.env.GOOGLE_MAPS_BROWSER_KEY;
if(!/^AIza[\w-]{35}$/.test(key||'')){console.error('Set GOOGLE_MAPS_BROWSER_KEY privately before starting.');process.exit(1);}
const files=new Set(['/admin/live-dispatch.html','/admin/live-dispatch-map.html','/assets/js/live-dispatch.js','/assets/js/live-dispatch-map.js']);
const fakeSupabase="window.CAQ_SUPABASE_URL='http://localhost:8888';window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:'synthetic-preview',user:{id:'synthetic-owner'}}}}),onAuthStateChange:()=>{},signOut:async()=>({})}})};";
const server=http.createServer((req,res)=>{
 const host=req.headers.host;
 if(host!=='localhost:8888'&&host!=='127.0.0.1:8888'){res.writeHead(403);return res.end('Forbidden');}
 const url=new URL(req.url,'http://localhost:8888');
 const send=(code,type,data)=>{res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store'});res.end(data);};
 if(url.pathname==='/fake-supabase.js')return send(200,'application/javascript',fakeSupabase);
 if(url.pathname==='/.netlify/functions/public-supabase-config')return send(200,'application/javascript','');
 if(url.pathname==='/.netlify/functions/public-maps-config')return send(200,'application/json',JSON.stringify({enabled:true,browserKey:key}));
 if(url.pathname==='/.netlify/functions/dispatcher-operations'){
  if(req.method!=='POST'||req.headers.authorization!=='Bearer synthetic-preview')return send(403,'application/json','{"error":"Preview access denied"}');
  const now=Date.now(),sample=(name,reference,latitude,longitude,accuracy_m,map_consented,age=0)=>({driver_name:name,reference,latitude,longitude,accuracy_m,map_consented,updated_at:new Date(now-age).toISOString(),started_at:new Date(now-100000).toISOString()});
  return send(200,'application/json',JSON.stringify({rows:[sample('Demo Driver A','DEMO-001',38.995,-77.027,55,true),sample('Demo Driver B','DEMO-002',39.084,-77.152,80,true),sample('Demo Driver C (list only)','DEMO-003',38.98,-77.08,50,false),sample('Expired demo','DEMO-OLD',39,-77,50,true,95000)]}));
 }
 if(url.pathname==='/'){res.writeHead(302,{Location:'/admin/live-dispatch.html'});return res.end();}
 if(!files.has(url.pathname))return send(404,'text/plain','Not found');
 let data=fs.readFileSync(path.join(root,url.pathname.slice(1)),'utf8');
 if(url.pathname==='/admin/live-dispatch.html')data=data.replace('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2','/fake-supabase.js').replace('<h1>Live driver location</h1>','<h1>LOCAL PREVIEW — synthetic driver locations</h1>');
 return send(200,url.pathname.endsWith('.js')?'application/javascript':'text/html',data);
});
server.listen(8888,'127.0.0.1',()=>console.log('LOCAL LIVE MAP PREVIEW: http://localhost:8888/ — synthetic data only. No production database or payments. Ctrl+C to stop.'));
