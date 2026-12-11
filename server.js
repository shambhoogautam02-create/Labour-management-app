// Gautam Labour Manager API server (Node.js, no external packages)
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const PORT=process.env.PORT||8080;
const ADMIN_TOKEN=process.env.ADMIN_TOKEN||'';
if(!ADMIN_TOKEN){console.error('Set a strong ADMIN_TOKEN environment variable before starting the server.');process.exit(1)}

const DB_FILE=process.env.DB_FILE||path.join(__dirname,'gautam-labour-data.json');
let db={workers:[],attendance:[],payments:[]},sessions=new Map();
try{if(fs.existsSync(DB_FILE))db=JSON.parse(fs.readFileSync(DB_FILE,'utf8'))}catch(e){console.error('DB read failed',e)}
function persist(){fs.writeFileSync(DB_FILE,JSON.stringify(db,null,2))}
function send(res,status,obj){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type, Authorization','Access-Control-Allow-Methods':'GET,PUT,POST,OPTIONS'});res.end(JSON.stringify(obj))}
function readBody(req){return new Promise((resolve,reject)=>{let s='';req.on('data',c=>s+=c);req.on('end',()=>{try{resolve(JSON.parse(s||'{}'))}catch(e){reject(e)}})})}
function auth(req){let h=req.headers.authorization||'';return h.startsWith('Bearer ')?h.slice(7):''}
function workerForPhone(phone){return db.workers.find(w=>w.active!==false&&String(w.phone||'')===String(phone))}
function attendanceFor(wid){return db.attendance.filter(a=>a.wid===wid)}
function summary(w){
 const aa=attendanceFor(w.id),workedDays=aa.reduce((n,a)=>n+Number(a.days||0),0);
 const totalWages=aa.reduce((n,a)=>n+Number(a.days||0)*Number(a.wage??w.wage??0),0);
 const pp=db.payments.filter(p=>p.wid===w.id).sort((a,b)=>b.date.localeCompare(a.date));
 const paid=pp.reduce((n,p)=>n+Number(p.amount||0),0);
 return {workedDays,attendance:workedDays,totalWages,paid,due:totalWages-paid,payments:pp};
}
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.json':'application/json'};
http.createServer(async(req,res)=>{
 if(req.method==='OPTIONS'){res.writeHead(204,{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type, Authorization','Access-Control-Allow-Methods':'GET,PUT,POST,OPTIONS'});return res.end()}
 const u=new URL(req.url,'http://localhost'),p=u.pathname;
 try{
  if(p==='/api/owner/data'&&req.method==='GET'){
   if(auth(req)!==ADMIN_TOKEN)return send(res,401,{error:'Unauthorized'});
   return send(res,200,{workers:db.workers.map(({passwordHash,passwordSalt,...w})=>w),attendance:db.attendance,payments:db.payments});
  }
  if(p==='/api/owner/data'&&req.method==='PUT'){
   if(auth(req)!==ADMIN_TOKEN)return send(res,401,{error:'Unauthorized'});
   const x=await readBody(req);
   if(!Array.isArray(x.workers)||!Array.isArray(x.attendance)||!Array.isArray(x.payments))return send(res,400,{error:'Invalid data format'});
   const oldWorkers=new Map(db.workers.map(w=>[w.id,w]));
   db={workers:x.workers.map(w=>{const old=oldWorkers.get(w.id)||{};return {...w,passwordSalt:old.passwordSalt,passwordHash:old.passwordHash}}),attendance:x.attendance,payments:x.payments};persist();return send(res,200,{ok:true});
  }
  if(p==='/api/attendance'&&req.method==='GET'){
   if(auth(req)!==ADMIN_TOKEN)
return send(res,401,{error:'Unauthorized'});
   const month=u.searchParams.get('month')||new Date().toISOString().slice(0,7);
   const records=db.attendance.filter(a=>a.date.startsWith(month));
   return send(res,200,{workers:db.workers.filter(w=>w.active!==false).map(w=>({id:w.id,name:w.name})),attendance:records});
  }
  const passwordRoute=p.match(/^\/api\/owner\/workers\/([^/]+)\/password$/);
  if(passwordRoute&&req.method==='POST'){
   if(auth(req)!==ADMIN_TOKEN)return send(res,401,{error:'Unauthorized'});
   const wid=decodeURIComponent(passwordRoute[1]),w=db.workers.find(x=>x.id===wid);
   if(!w)return send(res,404,{error:'Worker not found'});
   const x=await readBody(req),password=String(x.password||'');
   if(password.length<6||password.length>128)return send(res,400,{error:'Password must be 6 to 128 characters'});
   const salt=crypto.randomBytes(16).toString('hex');
   const hash=crypto.scryptSync(password,salt,64).toString('hex');
   w.passwordSalt=salt;w.passwordHash=hash;persist();
   return send(res,200,{ok:true});
  }
  if(p==='/api/auth/worker-login'&&req.method==='POST'){
   const x=await readBody(req),phone=String(x.phone||''),password=String(x.password||'');
   const w=workerForPhone(phone);
   if(!w||!w.passwordSalt||!w.passwordHash)return send(res,401,{error:'मोबाइल नंबर या पासवर्ड गलत है।'});
   const test=crypto.scryptSync(password,w.passwordSalt,64);
   const expected=Buffer.from(w.passwordHash,'hex');
   if(test.length!==expected.length||!crypto.timingSafeEqual(test,expected))return send(res,401,{error:'मोबाइल नंबर या पासवर्ड गलत है।'});
   const token=crypto.randomBytes(32).toString('hex');sessions.set(token,{wid:w.id,expires:Date.now()+12*60*60*1000});
   return send(res,200,{token,worker:{id:w.id,name:w.name}});
  }
  if(p==='/api/worker/summary'&&req.method==='GET'){
   const s=sessions.get(auth(req));if(!s||s.expires<Date.now())return send(res,401,{error:'Session expired'});
   const w=db.workers.find(x=>x.id===s.wid);if(!w)return send(res,404,{error:'Worker not found'});
   return send(res,200,summary(w));
  }
  if(req.method==='GET'){
   const file=p==='/'?'Gautam_Labour_Manager.html':path.basename(p);
   if(!['Gautam_Labour_Manager.html','accounts.html'].includes(file))return send(res,404,{error:'Not found'});
   const f=path.join(__dirname,file);if(!fs.existsSync(f))return send(res,404,{error:'HTML file missing'});
   res.writeHead(200,{'Content-Type':mime[path.extname(f)],'Cache-Control':'no-store'});return fs.createReadStream(f).pipe(res);
  }
  send(res,404,{error:'Not found'});
 }catch(e){console.error(e);send(res,500,{error:'Server error'})}
}).listen(PORT,'0.0.0.0',()=>console.log(`Gautam Labour Manager running on port ${PORT}`));
