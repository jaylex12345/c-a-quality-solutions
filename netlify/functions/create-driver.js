// Legacy account management is intentionally disabled during the security upgrade.
exports.handler = async () => ({statusCode:503,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify({error:'Account management is temporarily unavailable. Contact your administrator.'})});
