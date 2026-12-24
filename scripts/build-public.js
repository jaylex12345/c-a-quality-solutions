// Publish public assets only, not source functions, migrations, backups or credentials.
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),dest=path.join(root,'dist');
fs.rmSync(dest,{recursive:true,force:true});fs.mkdirSync(dest,{recursive:true});
const allowed=new Set(['.html','.css','.js','.jpeg','.jpg','.png','.webp','.svg','.ico','.woff','.woff2','.json','.xml','.txt']);
function copy(src,rel){
 const st=fs.lstatSync(src);if(st.isSymbolicLink())return;
 if(st.isDirectory()){for(const f of fs.readdirSync(src)){if(f.startsWith('.')||/^backup/i.test(f))continue;copy(path.join(src,f),path.join(rel,f));}return;}
 if(!allowed.has(path.extname(src).toLowerCase())&&!['_redirects','CNAME'].includes(path.basename(src)))return;
 // No generic config or JSON exports in the web root.
 if(src.endsWith('.json')&&path.basename(src)!=='manifest.json')return;
 const target=path.join(dest,rel);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(src,target);
}
for(const f of fs.readdirSync(root)){
 if(/\.html$/i.test(f)||['_redirects','CNAME','manifest.json','robots.txt','sitemap.xml','service-worker.js'].includes(f))copy(path.join(root,f),f);
}
for(const d of ['admin','assets','css','customer','driver','images'])if(fs.existsSync(path.join(root,d)))copy(path.join(root,d),d);
