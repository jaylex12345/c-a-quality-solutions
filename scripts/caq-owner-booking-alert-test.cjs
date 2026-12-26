// Synthetic test only; intercepts every database, Maps and Resend request.
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const crypto=require('node:crypto');
const source=fs.readFileSync(path.join(__dirname,'../netlify/functions/create-booking.js'),'utf8');
const id='12345678-abcd-4321-9876-123456789abc';
const track='CAQ-12345678-abcd-4321-9876-123456789abc';
const p={customerName:'Synthetic Customer',customerPhone:'5550100',email:'customer@example.invalid',serviceType:'Standard Courier',pickup:'Test Pickup',dropoff:'Test Dropoff',pickupDate:'2099-01-01',instructions:''};
const owners=['james@caqualitysolutions.com','alexisbright@caqualitysolutions.com'];
function fixture({enabled=true,manual=false,failOwner=false,failCustomer=false,failLookup=false,throttleOwner=false}={}){
 const env={BOOKING_ENABLED:'true',BOOKING_OWNER_NOTIFICATIONS_ENABLED:String(enabled),MANUAL_QUOTE_ONLY:'true',BOOKING_OTP_SECRET:'x'.repeat(64),SUPABASE_URL:'https://db.example.invalid',SUPABASE_SERVICE_ROLE_KEY:'mock',RESEND_API_KEY:'mock',RESEND_FROM_EMAIL:'notifications@caqualitysolutions.com'};
 const sent=[],attempts=[],requests=[],logs=[],seen=new Set();
 const result={trackingNumber:track,email:p.email,amountCents:manual?null:14775};
 const expectHash=crypto.createHmac('sha256',env.BOOKING_OTP_SECRET).update(id+':123456').digest('hex');
 const response=x=>({ok:true,text:async()=>JSON.stringify(x)});
 const context={exports:{},process:{env},console:{error:(...args)=>logs.push(args.join(' '))},AbortSignal,setTimeout:fn=>fn(),require:name=>{
  if(name==='node:crypto')return crypto;
  if(name==='resend')return {Resend:class{constructor(){this.emails={send:async(msg,options)=>{
   const key=options.idempotencyKey; attempts.push({msg,key});
   if(throttleOwner&&key.startsWith('caq-owner-')&&attempts.filter(a=>a.key===key).length===1)return {error:{name:'rate_limit_exceeded'}};
   if((failOwner&&key.startsWith('caq-owner-'))||(failCustomer&&key.startsWith('caq-confirm-')))return {error:{name:'mock failure'}};
   if(!seen.has(key)){seen.add(key);sent.push({msg,key});}
   return {data:{id:'mock'},error:null};
  }};}}};
  throw Error('Unexpected require: '+name);
 },fetch:async(url,opts)=>{
  requests.push({url,opts});
  const u=new URL(url);
  assert.equal(u.origin,env.SUPABASE_URL,'No real or unexpected external requests allowed');
  if(u.pathname.endsWith('/rpc/caq_verify_and_book'))return response(JSON.parse(opts.body).p_hash===expectHash?result:null);
  if(u.pathname.endsWith('/rpc/caq_reserve_challenge'))return response(true);
  if(u.pathname.endsWith('/booking_challenges')){
   if(opts.method==='PATCH')return response([]);
   if(failLookup)throw Error('Mock lookup failure');
   assert.equal(u.searchParams.get('id'),'eq.'+id);
   assert.equal(u.searchParams.get('booking_id'),'not.is.null');
   assert.equal(u.searchParams.get('select'),'payload,miles');
   return response([{payload:p,miles:manual?null:39}]);
  }
  throw Error('Unexpected DB route');
 }};
 vm.runInNewContext(source,context);
 const call=async(body)=>context.exports.handler({httpMethod:'POST',headers:{},body:JSON.stringify(body)});
 const confirm=async(code='123456')=>call({action:'confirm',challengeId:id,accepted:true,code,customerName:'Spoofed name',to:'attacker@example.invalid'});
 return {sent,attempts,requests,logs,call,confirm};
}
(async()=>{
 const f=fixture();
 assert.equal((await f.call({action:'quote',...p})).statusCode,200);
 assert.equal(f.sent.length,1);
 assert.match(f.sent[0].key,/^caq-otp-/);
 assert.equal((await f.confirm('000000')).statusCode,400);
 assert.equal(f.sent.length,1);
 const result=await f.confirm();
 assert.equal(result.statusCode,200);
 assert.deepEqual(JSON.parse(result.body),{success:true,trackingNumber:track,amountCents:14775,manualQuote:false});
 const owner=f.sent.find(x=>x.key.startsWith('caq-owner-'));
 assert.deepEqual(Array.from(owner.msg.to),owners);
 assert.equal(owner.msg.from,'notifications@caqualitysolutions.com');
 for(const expected of [track,p.customerName,p.email,p.customerPhone,p.serviceType,p.pickup,p.dropoff,p.pickupDate,'39 miles','$147.75','Pending Dispatch','https://caqualitysolutions.com/admin/booking-operations.html'])assert.ok(owner.msg.text.includes(expected),expected);
 assert.ok(!owner.msg.text.includes('Spoofed name'));
 assert.equal(f.sent.filter(x=>x.key.startsWith('caq-confirm-')).length,1);
 await f.confirm(); assert.equal(f.sent.length,3); // mock provider deduplicates repeat keys
 assert.equal(f.attempts.filter(x=>x.key==='caq-owner-booking-'+id).length,2);
 const manual=fixture({manual:true});await manual.confirm();
 assert.match(manual.sent[1].msg.text,/Manual quote required/);assert.match(manual.sent[1].msg.text,/Quote Review/);
 const off=fixture({enabled:false});await off.confirm();assert.equal(off.sent.length,1);assert.equal(off.requests.length,1);
 const failed=fixture({failOwner:true});assert.equal((await failed.confirm()).statusCode,200);assert.ok(failed.logs.includes('Owner booking notification failed'));assert.equal(failed.sent.length,1);
 const retry=fixture({throttleOwner:true});assert.equal((await retry.confirm()).statusCode,200);assert.equal(retry.attempts.filter(x=>x.key.startsWith('caq-owner-')).length,2);assert.equal(retry.sent.length,2);
 const lookup=fixture({failLookup:true});assert.equal((await lookup.confirm()).statusCode,200);assert.ok(lookup.logs.includes('Owner booking notification failed'));
 const customer=fixture({failCustomer:true});assert.equal((await customer.confirm()).statusCode,200);assert.equal(customer.sent.length,1);assert.match(customer.sent[0].key,/^caq-owner-/);
 console.log('PASS: verified-only recipient alerts, authoritative content, customer email, retry keys, manual quotes, disabled flag, and independent failure handling. No actual email, database or payment calls.');
})().catch(e=>{console.error(e);process.exitCode=1;});
