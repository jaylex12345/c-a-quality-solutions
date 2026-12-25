const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const key='AIza'+'A'.repeat(35);
class Element{
 constructor(tag){this.tag=tag;this.children=[];this.disabled=false;this.hidden=false;this.sent=[];this.attrs={};this.contentWindow={postMessage:(d)=>this.sent.push(d)}}
 append(n){this.children.push(n);n.parent=this}
 replaceChildren(){this.children=[]}
 remove(){this.parent.children=this.parent.children.filter(x=>x!==this)}
 setAttribute(k,v){this.attrs[k]=v}
}
(async()=>{
 const nodes=Object.fromEntries(['message','positions','refresh','stop','logout','map-shell','map-toggle','map-fit','map-status','map-panel'].map(k=>[k,new Element(k)]));
 const document={hidden:false,getElementById:k=>nodes[k],createElement:t=>new Element(t),createTextNode:t=>({textContent:t}),addEventListener:(k,f)=>docEvents[k]=f};
 const events={},docEvents={},now=Date.now();let clock=now;
 const stamp=(n)=>new Date(n).toISOString();
 const base={latitude:39,longitude:-77,accuracy_m:10,updated_at:stamp(now),started_at:stamp(now-1000),driver_name:'DEMO',reference:'TEST'};
 const rows=[{...base,map_consented:true},{...base,map_consented:false},{...base,map_consented:true,updated_at:stamp(now-89000)},{...base,map_consented:true,updated_at:stamp(now-91000)},{...base,map_consented:true,started_at:stamp(now-601000)}];
 const FakeDate=class extends Date{static now(){return clock}};
 let prune;
 const context={document,window:{addEventListener:(k,f)=>events[k]=f,CAQ_SUPABASE_URL:'mock'},supabase:{createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:'mock',user:{id:'owner'}}}}),onAuthStateChange:()=>{}}})},fetch:async u=>({ok:true,json:async()=>u.includes('gps')||u.includes('dispatcher-operations')?{rows}:{enabled:true,browserKey:key}}),AbortSignal,Date:FakeDate,confirm:()=>true,clearTimeout:()=>{},clearInterval:()=>{},setInterval:f=>{prune=f;return 1},setTimeout:()=>1};
 vm.runInNewContext(fs.readFileSync('assets/js/live-dispatch.js','utf8'),context);await new Promise(setImmediate);
 assert.equal(nodes.positions.children.length,3);assert.equal(nodes['map-shell'].children.length,0);
 nodes['map-toggle'].onclick();let frame=nodes['map-shell'].children[0];assert.equal(frame.attrs.sandbox,'allow-scripts');
 events.message({source:frame.contentWindow,origin:'null',data:{type:'caq-map-init'}});
 events.message({source:frame.contentWindow,origin:'null',data:{type:'caq-map-ready'}});
 const pins=frame.sent.at(-1).pins;assert.equal(pins.length,2);assert.equal(Object.keys(pins[0]).sort().join(','),'accuracy,lat,lng,number');
 clock=now+2000;prune();assert.equal(frame.sent.at(-1).pins.length,1);assert.equal(nodes.positions.children.length,2);
 nodes.stop.onclick();assert.equal(nodes['map-shell'].children.length,0);assert.equal(nodes.positions.children.length,0);
 nodes.refresh.onclick();await new Promise(setImmediate);assert.equal(nodes['map-shell'].children.length,0);
 document.hidden=true;docEvents.visibilitychange();assert.equal(nodes.positions.children.length,0);
 const {handler}=require(process.cwd()+'/netlify/functions/public-maps-config.js');
 Object.assign(process.env,{GOOGLE_MAPS_BROWSER_KEY:key,GOOGLE_MAPS_API_KEY:'backend',BOOKING_ENABLED:'true',GPS_ENABLED:'true',DISPATCHER_ENABLED:'true',LIVE_DISPATCH_MAP_ENABLED:'false'});
 const check=async q=>JSON.parse((await handler({httpMethod:'GET',queryStringParameters:q})).body);
 assert.equal((await check({})).enabled,true);assert.equal((await check({feature:'dispatch'})).enabled,false);process.env.LIVE_DISPATCH_MAP_ENABLED='true';assert.equal((await check({feature:'dispatch'})).browserKey,key);
 console.log('PASS: mock DOM opt-in, sandbox, consent filtering, stale/session expiry, minimal map payload, pause/hidden cleanup, default-off refresh, feature-gated config and unchanged booking config.');
})().catch(e=>{console.error(e);process.exitCode=1});
