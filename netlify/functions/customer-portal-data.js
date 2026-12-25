// The old API authorized access using caller-supplied email/name/id. Never restore that behavior.
exports.handler=async()=>({statusCode:403,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify({error:'Customer account access is temporarily unavailable. Contact support for your invoice or shipment status.'})});
