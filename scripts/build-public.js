// Publish only reviewed pages and exact static assets. Legacy source stays private.
const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '..'), dest = path.join(root, 'dist');
const allowed = [
  'index.html','about.html','services.html','pricing.html','contact.html',
  'commercial-accounts.html','government-corporate.html','careers.html','vendor-registration.html',
  'privacy.html','terms.html','request-quote.html','booking.html','customer/booking.html',
  'customer-login.html','customer-dashboard.html','customer-invoices.html','customer/invoices.html','assets/js/customer-portal.js','login.html','admin/booking-operations.html',
  'tracking.html','track.html','customer/tracking.html',
  'driver-login.html','driver-dashboard.html','driver-history.html','driver/login.html','driver/dashboard.html','driver/history.html','assets/js/driver-portal.js','admin/driver-enrollment.html',
  'admin/dispatcher.html','dispatcher.html','assets/js/dispatcher.js','admin/live-dispatch.html','assets/js/live-dispatch.js','admin/live-dispatch-map.html','assets/js/live-dispatch-map.js',
  '_redirects','CNAME','robots.txt','sitemap.xml','service-worker.js',
  'assets/css/style.css','css/style.css','assets/js/book-now.js',
  'assets/images/alexis.JPEG','assets/images/hero-car.jpg','assets/images/logo.jpeg',
  'images/alexis.JPEG','images/hero-car.jpg','images/logo.jpeg'
];
const maintenance = [
 'admin-reset-password.html','admin-signup.html','admin.html','admin/login.html','admin/dashboard.html',
 'admin/customers.html','admin/employees.html','admin/invoices.html',
 'admin/payroll.html','admin/reports.html','admin/settings.html',
 'customer-profile.html','customer/profile.html',
 'driver-profile.html','driver/install.html',
 'driver/profile.html','driver/reset-password.html','driver/setup-password.html',
 'customers.html','dashboard.html','deliveries.html','drivers.html',
 'employees.html','invoices.html','payroll.html','profile.html','proofs.html','reports.html',
 'settings.html','success.html','cancel.html','thanks.html'
];
const notice = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Service notice | C&amp;A Quality Solutions</title><style>body{margin:0;font:16px Arial,sans-serif;background:#f4f6fa;color:#17273b}main{max-width:680px;margin:50px auto;padding:28px;background:white;border:1px solid #dce4ef;border-radius:12px}a{color:#0b2d52}p{line-height:1.55}</style></head><body><main><h1>Online account services are temporarily unavailable</h1><p>We are updating our security. For shipment status, delivery assistance, or an existing invoice, please contact our team directly.</p><p><a href="/contact.html">Contact C&amp;A Quality Solutions</a> · <a href="/request-quote.html">Request a courier booking</a></p><p><a href="/login.html">Owner sign-in</a></p><p><a href="/">Return home</a></p></main></body></html>';
// Fail before deleting prior dist if a required file is absent or a symbolic link.
for(const rel of allowed) {
 const p=path.join(root,rel);
 if(!fs.existsSync(p)||!fs.lstatSync(p).isFile()) throw Error('Missing required public file: '+rel);
}
fs.rmSync(dest,{recursive:true,force:true});fs.mkdirSync(dest,{recursive:true});
for(const rel of allowed) {
 const to=path.join(dest,rel);fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(path.join(root,rel),to);
}
for(const rel of maintenance){
 const to=path.join(dest,rel);fs.mkdirSync(path.dirname(to),{recursive:true});fs.writeFileSync(to,notice);
}
console.log('CAQ secure public build ready: '+allowed.length+' approved files, '+maintenance.length+' maintenance pages.');
