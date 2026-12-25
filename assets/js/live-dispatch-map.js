'use strict';
// This frame has an opaque sandbox origin. It never receives account tokens,
// driver names, delivery references, addresses or rows without map consent.
(()=>{
 if(window.parent===window)return;
 const parentOrigin=new URL(location.href).origin;
 const send=type=>parent.postMessage({type},parentOrigin);
 let map,overlays=[],pins=[],booted=false;
 function fit(){
  if(!map||!pins.length)return;
  if(pins.length===1){map.setCenter({lat:pins[0].lat,lng:pins[0].lng});map.setZoom(14);return;}
  const bounds=new google.maps.LatLngBounds();for(const p of pins)bounds.extend({lat:p.lat,lng:p.lng});map.fitBounds(bounds,55);
 }
 function render(newPins){
  const first=!pins.length;
  for(const overlay of overlays)overlay.setMap(null);overlays=[];pins=newPins;
  if(!map)return;
  class NumberPin extends google.maps.OverlayView{
   constructor(p){super();this.p=p;}
   onAdd(){this.node=document.createElement('div');this.node.className='caq-pin';this.node.textContent=String(this.p.number);this.getPanes().overlayLayer.append(this.node);}
   draw(){const xy=this.getProjection()?.fromLatLngToDivPixel(new google.maps.LatLng(this.p.lat,this.p.lng));if(xy&&this.node){this.node.style.left=xy.x+'px';this.node.style.top=xy.y+'px';}}
   onRemove(){this.node?.remove();this.node=null;}
  }
  for(const p of pins){
   const circle=new google.maps.Circle({map,center:{lat:p.lat,lng:p.lng},radius:p.accuracy,strokeColor:'#0b416e',strokeOpacity:.6,strokeWeight:1,fillColor:'#2689c9',fillOpacity:.15,clickable:false});
   const pin=new NumberPin(p);pin.setMap(map);overlays.push(circle,pin);
  }
  if(first)fit();
 }
 window.gm_authFailure=()=>send('caq-map-error');
 window.caqGoogleMapReady=()=>{
  try{
   map=new google.maps.Map(document.getElementById('map'),{center:{lat:39,lng:-77},zoom:9,streetViewControl:false,mapTypeControl:false,fullscreenControl:false,clickableIcons:false,maxZoom:18});
   send('caq-map-ready');
  }catch{send('caq-map-error');}
 };
 window.addEventListener('message',e=>{
  if(e.source!==parent||e.origin!==parentOrigin||!e.data)return;
  const d=e.data;
  if(d.type==='caq-map-key'&&!booted&&typeof d.key==='string'&&/^AIza[\w-]{35}$/.test(d.key)){
   booted=true;const script=document.createElement('script');script.async=true;script.referrerPolicy='strict-origin';
   script.src='https://maps.googleapis.com/maps/api/js?key='+encodeURIComponent(d.key)+'&loading=async&callback=caqGoogleMapReady&v=quarterly&auth_referrer_policy=origin';
   script.onerror=()=>send('caq-map-error');document.head.append(script);
  }else if(d.type==='caq-map-pins'&&map&&Array.isArray(d.pins)){
   const valid=d.pins.slice(0,100).filter(p=>Number.isInteger(p.number)&&p.number>0&&p.number<=100&&Number.isFinite(p.lat)&&Math.abs(p.lat)<=90&&Number.isFinite(p.lng)&&Math.abs(p.lng)<=180&&Number.isFinite(p.accuracy)&&p.accuracy>=0&&p.accuracy<=10000);
   render(valid);
  }else if(d.type==='caq-map-fit')fit();
 });
 send('caq-map-init');
})();
