// Retired: new customers must never be charged before delivery.
exports.handler=async()=>({statusCode:410,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify({error:'Upfront checkout has been retired. Book now and pay the invoice after delivery.'})});
