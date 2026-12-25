'use strict';
// This key is intentionally public: use only the website-restricted browser key.
// Never return the Routes backend key or other environment variables.
exports.handler = async event => {
  const headers = {'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
  const json = (statusCode, body) => ({statusCode, headers, body:JSON.stringify(body)});
  if (event.httpMethod !== 'GET') return json(405,{error:'Method not allowed'});
  const browserKey = process.env.GOOGLE_MAPS_BROWSER_KEY;
  if (process.env.BOOKING_ENABLED !== 'true' || !browserKey || browserKey === process.env.GOOGLE_MAPS_API_KEY || !/^AIza[\w-]{35}$/.test(browserKey)) return json(200,{enabled:false});
  return json(200,{enabled:true,browserKey});
};
