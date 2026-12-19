const express=require('express'),Database=require('better-sqlite3'),bcrypt=require('bcryptjs'),jwt=require('jsonwebtoken'),cookie=require('cookie-parser'),
helmet=require('helmet'),rateLimit=require('express-rate-limit'),path=require('path'),fs=require('fs'),multer=require('multer'),crypto=require('crypto');
const SECRET=process.env.JWT_SECRET;
if(!SECRET||SECRET.length<16){console.error('اضبط JWT_SECRET (16 حرف على الأقل)');process.exit(1)}
const ADMIN=(process.env.ADMIN_EMAIL||'').toLowerCase();
const DATA=process.env.DATA_DIR||path.join(__dirname,'data');fs.mkdirSync(DATA,{recursive:true});
const db=new Database(path.join(DATA,'exams.db'));
db.exec(`CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,name TEXT,email TEXT UNIQUE,pass TEXT,role TEXT DEFAULT 'student');
CREATE TABLE IF NOT EXISTS exams(id INTEGER PRIMARY KEY,title TEXT,descr TEXT,minutes INTEGER,pass_pct INTEGER DEFAULT 50,tries INTEGER DEFAULT 1,show_ans INTEGER DEFAULT 1,published INTEGER DEFAULT 0,created INTEGER);
CREATE TABLE IF NOT EXISTS questions(id INTEGER PRIMARY KEY,exam_id INTEGER,text TEXT,opts TEXT,correct INTEGER,points INTEGER DEFAULT 1,pos INTEGER);
CREATE TABLE IF NOT EXISTS attempts(id INTEGER PRIMARY KEY,exam_id INTEGER,user_id INTEGER,started INTEGER,deadline INTEGER,finished INTEGER,score REAL,total REAL,ord TEXT,answers TEXT DEFAULT '{}',switches INTEGER DEFAULT 0);`);
['created INTEGER','last_seen INTEGER','banned INTEGER DEFAULT 0','avatar TEXT','hide_honor INTEGER DEFAULT 0','tg_chat TEXT','honor_set INTEGER'].forEach(c=>{try{db.exec('ALTER TABLE users ADD COLUMN '+c)}catch{}});
try{db.exec('ALTER TABLE questions ADD COLUMN expl TEXT')}catch{}
db.exec('CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY,v TEXT)');
const S={name:'Nursing Mode',announce:'',reg:1,maint:0};
db.prepare('SELECT k,v FROM settings').all().forEach(x=>{if(x.k in S)S[x.k]=(x.k==='reg'||x.k==='maint')?+x.v:x.v});
const saveS=()=>{const st=db.prepare('INSERT OR REPLACE INTO settings(k,v) VALUES(?,?)');for(const k in S)st.run(k,String(S[k]))};
const touch=u=>{const n=Date.now();if(n-(u.last_seen||0)>60000){db.prepare('UPDATE users SET last_seen=? WHERE id=?').run(n,u.id);u.last_seen=n}};
const str=(v,n)=>String(v==null?'':v).trim().slice(0,n);
const num=(v,d,lo,hi)=>{v=Math.round(+v);return Number.isFinite(v)?Math.min(hi,Math.max(lo,v)):d};
const shuffle=a=>{for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a};
const app=express();app.set('trust proxy',1);
/* 'wasm-unsafe-eval' مطلوبة عشان قارئ الـ PDF (pdf.js) يشغّل فك ضغط الصور WebAssembly */
app.use(helmet({contentSecurityPolicy:{useDefaults:true,directives:{'img-src':["'self'",'data:','blob:'],'script-src':["'self'","'wasm-unsafe-eval'"],'frame-src':["'self'",'https://www.youtube-nocookie.com']}}}));app.use(express.json({limit:'200kb'}));app.use(cookie());
app.use(express.static(path.join(__dirname,'public'),{setHeaders:(r,f)=>{if(f.endsWith('.mjs'))r.setHeader('Content-Type','text/javascript; charset=utf-8')}}));
app.use('/api/',rateLimit({windowMs:60000,max:300,skip:q=>q.originalUrl.startsWith('/api/admin/uploads')}));
app.use((q,r,n)=>{if(!S.maint||!/^\/(api|files)\//.test(q.path)||/^\/api\/(login|logout|me|settings|register)/.test(q.path))return n();
 let u=null;try{u=db.prepare('SELECT role FROM users WHERE id=?').get(jwt.verify(q.cookies.t,SECRET).id)}catch{}
 if(u&&u.role==='admin')return n();r.status(503).json({error:'الموقع تحت الصيانة حاليًا، جرّب بعد شوية'})});
const strict=rateLimit({windowMs:15*60000,max:30,message:{error:'محاولات كتير، استنى شوية'}});
const sign=(r,u)=>r.cookie('t',jwt.sign({id:u.id},SECRET,{expiresIn:'30d'}),{httpOnly:true,sameSite:'lax',secure:process.env.NODE_ENV==='production',maxAge:30*864e5});
const auth=(q,r,n)=>{try{const t=jwt.verify(q.cookies.t,SECRET),u=db.prepare('SELECT id,name,role,banned,last_seen FROM users WHERE id=?').get(t.id);if(!u||u.banned)throw 0;touch(u);q.u=u;n()}catch{r.status(401).json({error:'سجّل دخول الأول'})}};
const admin=(q,r,n)=>q.u.role==='admin'?n():r.status(403).json({error:'غير مسموح'});
const wrap=f=>(q,r,n)=>Promise.resolve().then(()=>f(q,r,n)).catch(e=>{console.error(e);r.status(500).json({error:'خطأ في السيرفر'})});

/* ===== صور الطلاب: الموقع بيصغّر الصورة ويحوّلها JPEG قبل الرفع، والسيرفر بيتأكد منها وبيحفظها باسم عشوائي مايتخمّنش ===== */
const AV=path.join(DATA,'avatars');fs.mkdirSync(AV,{recursive:true});
const rmAvatar=u=>{try{if(u&&/^[0-9a-f]{24}$/.test(u.avatar||''))fs.unlinkSync(path.join(AV,u.avatar+'.jpg'))}catch{}};
const saveAvatar=(uid,data)=>{const m=/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(data||''));if(!m)return null;const buf=Buffer.from(m[1],'base64');
 if(buf.length<200||buf.length>120000||buf[0]!==0xFF||buf[1]!==0xD8||buf[2]!==0xFF)return null;
 const name=crypto.randomBytes(12).toString('hex'),old=db.prepare('SELECT avatar FROM users WHERE id=?').get(uid);
 fs.writeFileSync(path.join(AV,name+'.jpg'),buf);db.prepare('UPDATE users SET avatar=? WHERE id=?').run(name,uid);rmAvatar(old);return name};
app.post('/api/register',strict,wrap((q,r)=>{
 const name=str(q.body.name,60),email=str(q.body.email,100).toLowerCase(),pw=String(q.body.password||'');
 if(!name||!/^\S+@\S+\.\S+$/.test(email)||pw.length<6)return r.status(400).json({error:'راجع البيانات (كلمة السر 6 أحرف على الأقل)'});
 if(!S.reg&&email!==ADMIN)return r.status(403).json({error:'التسجيل مقفول حاليًا'});
 try{const role=email===ADMIN?'admin':'student',id=db.prepare('INSERT INTO users(name,email,pass,role,created) VALUES(?,?,?,?,?)').run(name,email,bcrypt.hashSync(pw,10),role,Date.now()).lastInsertRowid;
  let av=null;try{if(q.body.photo)av=saveAvatar(id,q.body.photo)}catch{}
  const hon=!(q.body.honor===false||q.body.honor==='false');try{db.prepare('UPDATE users SET hide_honor=?,honor_set=1 WHERE id=?').run(hon?0:1,id)}catch{}
  sign(r,{id});r.json({user:{name,role,avatar:av,honor:hon,honor_set:true}})}catch{r.status(400).json({error:'الإيميل ده مسجّل قبل كده'})}}));
app.post('/api/login',strict,wrap((q,r)=>{
 const u=db.prepare('SELECT * FROM users WHERE email=?').get(str(q.body.email,100).toLowerCase());
 if(!u||!bcrypt.compareSync(String(q.body.password||''),u.pass))return r.status(400).json({error:'الإيميل أو كلمة السر غلط'});
 if(u.banned)return r.status(403).json({error:'الحساب ده موقوف، كلّم الإدارة'});
 if(u.email===ADMIN&&u.role!=='admin'){db.prepare("UPDATE users SET role='admin' WHERE id=?").run(u.id);u.role='admin'}
 sign(r,u);r.json({user:{name:u.name,role:u.role}})}));
app.post('/api/logout',(q,r)=>{r.clearCookie('t');r.json({ok:1})});
app.get('/api/me',(q,r)=>{try{const t=jwt.verify(q.cookies.t,SECRET),u=db.prepare('SELECT id,name,role,banned,last_seen,avatar,hide_honor,honor_set FROM users WHERE id=?').get(t.id);if(u&&!u.banned){touch(u);r.json({user:{name:u.name,role:u.role,avatar:u.avatar||null,honor:!u.hide_honor,honor_set:!!u.honor_set}})}else r.json({user:null})}catch{r.json({user:null})}});
const avLimit=rateLimit({windowMs:10*60000,max:60,message:{error:'محاولات كتير، استنى شوية'}});
app.post('/api/me/avatar',auth,avLimit,wrap((q,r)=>{let a=null;try{a=saveAvatar(q.u.id,q.body.photo)}catch(e){console.log('[avatar] save failed:',e.message);return r.status(500).json({error:'السيرفر مقدرش يحفظ الصورة، جرّب بعد شوية'})}if(!a)return r.status(400).json({error:'الصورة مش مقبولة، جرّب صورة تانية'});r.json({avatar:a})}));
app.delete('/api/me/avatar',auth,wrap((q,r)=>{rmAvatar(db.prepare('SELECT avatar FROM users WHERE id=?').get(q.u.id));db.prepare('UPDATE users SET avatar=NULL WHERE id=?').run(q.u.id);r.json({ok:1})}));
app.post('/api/me/honor',auth,wrap((q,r)=>{db.prepare('UPDATE users SET hide_honor=?,honor_set=1 WHERE id=?').run(q.body.show?0:1,q.u.id);r.json({ok:1})}));
app.get('/api/avatar/:f',(q,r)=>{const m=/^([0-9a-f]{24})\.jpg$/.exec(q.params.f);if(!m)return r.sendStatus(404);r.sendFile(m[1]+'.jpg',{root:AV,dotfiles:'allow',maxAge:'365d',immutable:true},e=>{if(e&&!r.headersSent)r.sendStatus(404)})});
/* لوحة الشرف: أعلى 10 طلاب بمتوسط أفضل درجة في كل امتحان (الأعلى متوسط، وعند التعادل الأكتر امتحانات ثم الأسرع). الطالب يقدر يخفي نفسه من حسابه */
app.get('/api/honor',wrap((q,r)=>{const rows=db.prepare(`SELECT u.id,u.name,u.avatar,COUNT(*) AS n,ROUND(AVG(b.pct),1) AS avg,SUM(b.secs) AS secs FROM (SELECT a.user_id,a.exam_id,MAX(CASE WHEN a.total>0 THEN a.score*100.0/a.total ELSE 0 END) AS pct,MIN(a.finished-a.started) AS secs FROM attempts a WHERE a.finished IS NOT NULL AND IFNULL(a.pending,0)=0 GROUP BY a.user_id,a.exam_id) b JOIN users u ON u.id=b.user_id WHERE u.role='student' AND IFNULL(u.banned,0)=0 AND IFNULL(u.hide_honor,0)=0 GROUP BY u.id HAVING AVG(b.pct)>0 ORDER BY avg DESC,n DESC,secs ASC LIMIT 10`).all();
 r.json(rows.map((x,i)=>({rank:i+1,name:String(x.name||'').trim().split(/\s+/).slice(0,2).join(' '),avatar:x.avatar||null,avg:x.avg,n:x.n})))}));
app.post('/api/me/password',auth,strict,wrap((q,r)=>{const u=db.prepare('SELECT pass FROM users WHERE id=?').get(q.u.id),np=String(q.body.new||'');
 if(!bcrypt.compareSync(String(q.body.old||''),u.pass))return r.status(400).json({error:'كلمة السر الحالية غلط'});
 if(np.length<6)return r.status(400).json({error:'كلمة السر الجديدة 6 أحرف على الأقل'});
 db.prepare('UPDATE users SET pass=? WHERE id=?').run(bcrypt.hashSync(np,10),q.u.id);r.json({ok:1})}));
app.get('/api/settings',(q,r)=>r.json({name:S.name,announce:S.announce,reg:!!S.reg,maint:!!S.maint,ai:!!(process.env.GEMINI_API_KEY||process.env.ANTHROPIC_API_KEY)}));

/* ===== الطالب ===== */
function finalize(a,when){
 const qs=db.prepare('SELECT id,correct,points,qtype FROM questions WHERE exam_id=?').all(a.exam_id),ans=JSON.parse(a.answers||'{}'),ids=new Set(JSON.parse(a.ord||'[]').map(o=>o.q));
 let sc=0,tot=0,ess=0;qs.forEach(x=>{tot+=x.points;if(x.qtype==='essay'){if(ids.has(x.id))ess++}else if(ans[x.id]===x.correct)sc+=x.points});
 const rr=db.prepare('UPDATE attempts SET finished=?,score=?,total=?,pending=? WHERE id=? AND finished IS NULL').run(when,sc,tot,ess?1:0,a.id);
 if(rr.changes){if(ess)tgPending(a.id);else tgResult(a.id)}}
const getAtt=(id,uid)=>{let a=db.prepare('SELECT * FROM attempts WHERE id=? AND user_id=?').get(id,uid);
 if(a&&!a.finished&&Date.now()>a.deadline){finalize(a,a.deadline);a=db.prepare('SELECT * FROM attempts WHERE id=?').get(a.id)}return a};
/* مراقب الوقت: كل 15 ثانية بيقفل أي محاولة وقتها خلص (حتى لو الطالب قفل الصفحة) وبيطبّق وقت قفل الامتحان على المحاولات الشغّالة */
setInterval(()=>{try{db.prepare('UPDATE attempts SET deadline=(SELECT e.closes FROM exams e WHERE e.id=attempts.exam_id) WHERE finished IS NULL AND (SELECT e.closes FROM exams e WHERE e.id=attempts.exam_id)>0 AND (SELECT e.closes FROM exams e WHERE e.id=attempts.exam_id)<deadline').run();
 db.prepare('SELECT * FROM attempts WHERE finished IS NULL AND deadline<?').all(Date.now()).forEach(a=>finalize(a,a.deadline))}catch(e){}},15000);
/* الامتحان ظاهر للطلاب لو منشور يدويًا أو لو ميعاد النشر المجدول جه */
const certMin=e=>e.cert_pct>0?e.cert_pct:e.pass_pct;
const PUB=a=>'(CASE WHEN '+a+'.publish_at>0 THEN '+a+'.publish_at<='+Date.now()+' ELSE '+a+'.published=1 END)';
/* ===== بوت تليجرام: إشعارات الامتحانات الجديدة ونتايج الطلاب =====
   بيشتغل لو متغير البيئة TELEGRAM_BOT_TOKEN متحط. SITE_URL (اختياري) علشان الروابط جوه الرسايل.
   الطالب بيربط حسابه من "حسابي" برابط مؤقت، والبوت بيستقبل الرسايل بـ long polling (من غير ما تضبط webhook). */
const TG_TOKEN=process.env.TELEGRAM_BOT_TOKEN||'',TG_BASE=(process.env.TELEGRAM_API||'https://api.telegram.org')+'/bot'+TG_TOKEN+'/',SITE=(process.env.SITE_URL||'').replace(/\/+$/,'');
let TG_USER=(process.env.TELEGRAM_BOT_USERNAME||'').replace(/^@/,''),TG_ERR=TG_TOKEN?'جاري الاتصال بتليجرام…':'متغير TELEGRAM_BOT_TOKEN مش متحط في إعدادات الاستضافة (أو السيرفر ماتعملوش restart بعد ما اتضاف)';
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),hx=s=>String(s==null?'':s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
const cairo=t=>new Date(t).toLocaleString('ar-EG',{timeZone:'Africa/Cairo',dateStyle:'medium',timeStyle:'short'});
const tgCall=async(m,b)=>{const r=await fetch(TG_BASE+m,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b||{}),signal:AbortSignal.timeout(45000)});return r.json()};
const tgSend=async(chat,text)=>{if(!TG_TOKEN||!chat)return false;
 try{const j=await tgCall('sendMessage',{chat_id:chat,text,parse_mode:'HTML',disable_web_page_preview:true});
  if(!j.ok){if(j.error_code===403||/chat not found|deactivated/i.test(j.description||''))db.prepare('UPDATE users SET tg_chat=NULL WHERE tg_chat=?').run(String(chat));else if(j.error_code===429)await sleep(((j.parameters&&j.parameters.retry_after)||2)*1000);return false}return true}
 catch(e){console.log('[tg] send failed:',e.message);return false}};
const tgAll=async text=>{for(const x of db.prepare("SELECT DISTINCT tg_chat FROM users WHERE tg_chat IS NOT NULL AND IFNULL(banned,0)=0").all()){await tgSend(x.tg_chat,text);await sleep(60)}};
const examLink=id=>SITE?'\n🔗 '+SITE+'/#/exam/'+id:'';
function tgResult(aid){if(!TG_TOKEN)return;
 try{const a=db.prepare('SELECT a.*,u.tg_chat,e.title,e.pass_pct,e.cert_pct FROM attempts a JOIN users u ON u.id=a.user_id JOIN exams e ON e.id=a.exam_id WHERE a.id=?').get(aid);
  if(!a||!a.tg_chat||!a.finished||!a.total)return;const pct=Math.round(a.score/a.total*100),ok=pct>=a.pass_pct,secs=Math.round((a.finished-a.started)/1000);
  tgSend(a.tg_chat,'🎓 <b>نتيجتك في «'+hx(a.title)+'»</b>\nالدرجة: '+a.score+' من '+a.total+' ('+pct+'%)\n'+(ok?'✅ ناجح':'❌ لم تجتز الامتحان')+' — درجة النجاح '+a.pass_pct+'%\n⏱ الوقت: '+Math.floor(secs/60)+':'+String(secs%60).padStart(2,'0')+(pct>=certMin(a)?'\n🏅 تقدر تطلّع شهادتك من الموقع':'')+(SITE?'\n🔗 '+SITE+'/#/result/'+aid:'')).catch(()=>{})}
 catch(e){console.log('[tg] result failed:',e.message)}}
/* أول تشغيل للنسخة دي: الامتحانات المنشورة قبل كده تتعلّم إنها اتبلّغت علشان الطلاب ماتجيلهمش رسايل عنها */
try{const fl=path.join(DATA,'tg_init');if(!fs.existsSync(fl)){db.prepare('UPDATE exams SET tg_notified=1 WHERE tg_notified IS NULL AND '+PUB('exams')).run();
 db.prepare('UPDATE exams SET tg_open=1 WHERE tg_open IS NULL AND (opens IS NULL OR opens<=?)').run(Date.now());fs.writeFileSync(fl,String(Date.now()))}}catch(e){console.log('[tg] init failed:',e.message)}
async function tgSweep(){if(!TG_TOKEN)return;const now=Date.now();
 for(const e of db.prepare('SELECT * FROM exams e WHERE IFNULL(e.tg_notified,0)!=1 AND '+PUB('e')).all()){
  const n=db.prepare('SELECT COUNT(*) c FROM questions WHERE exam_id=?').get(e.id).c;if(!n)continue;
  db.prepare('UPDATE exams SET tg_notified=1'+(!e.opens||e.opens<=now?',tg_open=1':'')+' WHERE id=?').run(e.id);if(e.closes&&e.closes<=now)continue;
  await tgAll('📢 <b>امتحان جديد</b>\n«'+hx(e.title)+'»\n⏱ المدة: '+e.minutes+' دقيقة • ❓ '+n+' سؤال • ✅ النجاح '+e.pass_pct+'%'+(e.opens>now?'\n🕒 يفتح: '+cairo(e.opens):'')+(e.closes?'\n🔚 يقفل: '+cairo(e.closes):'')+examLink(e.id))}
 for(const e of db.prepare('SELECT * FROM exams e WHERE IFNULL(e.tg_open,0)!=1 AND e.opens>0 AND e.opens<=? AND e.tg_notified=1 AND '+PUB('e')).all(now)){
  db.prepare('UPDATE exams SET tg_open=1 WHERE id=?').run(e.id);if(e.closes&&e.closes<=now)continue;
  await tgAll('🟢 <b>الامتحان فتح دلوقتي</b>\n«'+hx(e.title)+'»'+(e.closes?'\n🔚 بيقفل: '+cairo(e.closes):'')+examLink(e.id))}}
const tgCodes=new Map();
const tgLink=(code,chat)=>{const c=tgCodes.get(code);if(!c||c.exp<Date.now())return null;tgCodes.delete(code);
 db.prepare('UPDATE users SET tg_chat=NULL WHERE tg_chat=?').run(String(chat));db.prepare('UPDATE users SET tg_chat=? WHERE id=?').run(String(chat),c.uid);return db.prepare('SELECT name FROM users WHERE id=?').get(c.uid)};
function tgHandle(up){const m=up.message;if(!m||!m.chat||m.chat.type!=='private'||typeof m.text!=='string')return;const chat=String(m.chat.id),t=m.text.trim(),st=/^\/start(?:@\w+)?(?:\s+(\S+))?$/i.exec(t);
 if(st){if(st[1]){const u=tgLink(st[1],chat);return void tgSend(chat,u?'✅ تم ربط حسابك <b>'+hx(u.name)+'</b>\nهتوصلك هنا إشعارات الامتحانات الجديدة ونتايجك.\nلو عايز توقف الإشعارات ابعت /stop':'⚠️ الرابط ده انتهى أو اتستخدم قبل كده.\nافتح الموقع ← حسابي ← إشعارات تليجرام، واطلب رابط جديد.')}
  return void tgSend(chat,'أهلاً بيك في بوت '+hx(S.name)+' 👋\nعلشان تستلم إشعارات الامتحانات ونتايجك: افتح الموقع ← حسابي ← إشعارات تليجرام ← اربط الحساب.')}
 if(/^\/stop/i.test(t)){db.prepare('UPDATE users SET tg_chat=NULL WHERE tg_chat=?').run(chat);return void tgSend(chat,'تم إيقاف الإشعارات 🔕\nتقدر تربط حسابك تاني من الموقع في أي وقت.')}
 if(/^\/(status|me)/i.test(t)){const x=db.prepare('SELECT name FROM users WHERE tg_chat=?').get(chat);return void tgSend(chat,x?'✅ مربوط بحساب: <b>'+hx(x.name)+'</b>':'غير مربوط بأي حساب.')}
 tgSend(chat,'الأوامر المتاحة:\n/status — حالة الربط\n/stop — إيقاف الإشعارات')}
async function tgPoll(){let off=0;
 for(;;){try{const me=await tgCall('getMe');if(me.ok){if(!TG_USER)TG_USER=me.result.username;TG_ERR='';console.log('[tg] bot ready: @'+TG_USER);break}
   TG_ERR='تليجرام رفض الـ token ('+(me.description||'غير معروف')+') — راجع قيمة TELEGRAM_BOT_TOKEN';console.log('[tg] bot error: '+me.description)}
  catch(e){TG_ERR='السيرفر مش قادر يوصل لتليجرام: '+e.message;console.log('[tg] startup failed:',e.message)}await sleep(30000)}
 try{await tgCall('deleteWebhook',{drop_pending_updates:false})}catch(e){}
 for(;;){try{const j=await tgCall('getUpdates',{offset:off,timeout:25,allowed_updates:['message']});
   if(j.ok){for(const x of j.result){off=x.update_id+1;try{tgHandle(x)}catch(e){console.log('[tg] handle failed:',e.message)}}}else{console.log('[tg] getUpdates:',j.description);await sleep(8000)}}catch(e){await sleep(5000)}}}
if(TG_TOKEN){tgPoll();let tgBusy=false;setInterval(async()=>{if(tgBusy)return;tgBusy=true;try{await tgSweep()}catch(e){console.log('[tg] sweep failed:',e.message)}tgBusy=false},15000)}
const tgLim=rateLimit({windowMs:10*60000,max:20,message:{error:'محاولات كتير، استنى شوية'}});
app.get('/api/me/telegram',auth,wrap((q,r)=>{const u=db.prepare('SELECT tg_chat FROM users WHERE id=?').get(q.u.id);const o={enabled:!!TG_TOKEN&&!!TG_USER,bot:TG_USER,linked:!!(u&&u.tg_chat)};if(q.u.role==='admin')o.diag={token:!!TG_TOKEN,error:TG_ERR,site:SITE||null};r.json(o)}));
app.post('/api/me/telegram/code',auth,tgLim,wrap((q,r)=>{if(!TG_TOKEN||!TG_USER)return r.status(400).json({error:'إشعارات تليجرام مش مفعّلة لسه'});
 for(const [k,v] of tgCodes)if(v.uid===q.u.id||v.exp<Date.now())tgCodes.delete(k);const code=crypto.randomBytes(12).toString('base64url');tgCodes.set(code,{uid:q.u.id,exp:Date.now()+15*60000});r.json({url:'https://t.me/'+TG_USER+'?start='+code})}));
app.delete('/api/me/telegram',auth,wrap((q,r)=>{db.prepare('UPDATE users SET tg_chat=NULL WHERE id=?').run(q.u.id);r.json({ok:1})}));
/* ===== مساعد المحاضرة بالذكاء الاصطناعي (زي NotebookLM): ملخص، خريطة ذهنية، أسئلة، وسؤال وجواب على ملف الـ PDF =====
   بيشتغل لو متغير البيئة GEMINI_API_KEY (مفتاح Google المجاني) أو ANTHROPIC_API_KEY متحط. AI_PROVIDER (gemini|anthropic)، AI_MODEL (اختياري)، AI_DAILY_LIMIT (عدد مرات الطالب في اليوم، الافتراضي 10، و0 = بلا حد).
   النتايج (ملخص/خريطة/أسئلة) بتتخزّن في قاعدة البيانات، فأول طلب بس هو اللي بيكلّف، وباقي الطلاب بياخدوها جاهزة. */
const GEM_KEY=process.env.GEMINI_API_KEY||'',ANT_KEY=process.env.ANTHROPIC_API_KEY||'';
const AI_PROVIDER=(process.env.AI_PROVIDER||(GEM_KEY?'gemini':'anthropic')).toLowerCase()==='gemini'?'gemini':'anthropic';
const AI_KEY=AI_PROVIDER==='gemini'?GEM_KEY:ANT_KEY,AI_MODEL=process.env.AI_MODEL||(AI_PROVIDER==='gemini'?'gemini-2.5-flash':'claude-sonnet-5-5');
const AI_URL=AI_PROVIDER==='gemini'?(process.env.GEMINI_API_URL||'https://generativelanguage.googleapis.com')+'/v1beta/models/'+encodeURIComponent(AI_MODEL)+':generateContent':(process.env.ANTHROPIC_API_URL||'https://api.anthropic.com')+'/v1/messages';
const AI_MAXMB=AI_PROVIDER==='gemini'?14:20;
const AI_LIMIT=process.env.AI_DAILY_LIMIT===undefined||process.env.AI_DAILY_LIMIT===''?10:Math.max(0,parseInt(process.env.AI_DAILY_LIMIT,10)||0);
db.exec("CREATE TABLE IF NOT EXISTS ai_cache(item_id INTEGER,mode TEXT,lang TEXT,content TEXT,created INTEGER,PRIMARY KEY(item_id,mode,lang));CREATE TABLE IF NOT EXISTS ai_usage(user_id INTEGER,day TEXT,n INTEGER DEFAULT 0,PRIMARY KEY(user_id,day));");
const aiDay=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Africa/Cairo'});
const aiUnl=u=>u.role==='admin'||!AI_LIMIT;
const aiLeft=u=>aiUnl(u)?null:Math.max(0,AI_LIMIT-((db.prepare('SELECT n FROM ai_usage WHERE user_id=? AND day=?').get(u.id,aiDay())||{n:0}).n));
const aiUse=(u,d)=>{if(!aiUnl(u))db.prepare('INSERT INTO ai_usage(user_id,day,n) VALUES(?,?,?) ON CONFLICT(user_id,day) DO UPDATE SET n=MAX(0,n+?)').run(u.id,aiDay(),Math.max(0,d),d)};
const aiPdf=id=>{const it=db.prepare("SELECT id,title,file FROM items WHERE id=? AND type='pdf' AND file IS NOT NULL").get(id);if(!it||!/^[a-f0-9]{24}\.pdf$/.test(it.file))return null;const p=path.join(PDFS,it.file);try{return {it,p,size:fs.statSync(p).size}}catch(e){return null}};
const AI_SYS=lang=>'إنت مساعد دراسة لطلاب التمريض. شغلك بس على المحاضرة (PDF) المرفقة: ماتضيفش معلومات من برّا المحاضرة، ولو حاجة مش مذكورة فيها قول كده بوضوح. ماتديش تشخيص أو علاج لحالات شخصية. '+(lang==='en'?'اكتب الرد كله بالإنجليزية الواضحة.':'اكتب الرد بالعربية المبسّطة (الفصحى السهلة)، وسيب المصطلحات الطبية بالإنجليزية بين قوسين لما تكون مهمة.');
const AI_PROMPT={
 summary:'اعمل ملخص منظّم للمحاضرة بصيغة Markdown: عنوان رئيسي بـ "# "، وأقسام بـ "## "، ونقاط بـ "- "، وخلّي الكلمات المهمة **بين نجمتين**. ركّز على اللي غالبًا بيجي في الامتحان، وخلّي الملخص حوالي 500 لـ 800 كلمة. اختم بقسم "## أهم المصطلحات" فيه تعريف مختصر لكل مصطلح. رجّع الملخص بس من غير أي مقدمة.',
 mindmap:'اعمل خريطة ذهنية شاملة وتفصيلية للمحاضرة كلها من أولها لآخرها. اقرا كل الصفحات قبل ما ترد وماتتجاهلش أي جزء (خصوصًا آخر المحاضرة). كل عنوان رئيسي أو قسم في المحاضرة لازم يبقى فرع رئيسي بنفس ترتيب ظهوره. تحت كل فرع حط النقاط اللي بتتذاكر للامتحان على حسب الموجود في المحاضرة (تعريفات، أسباب، أعراض وعلامات، تشخيص، علاج، رعاية تمريضية، مضاعفات، أرقام وقيم طبيعية). ماتخترعش أي معلومة مش مكتوبة في المحاضرة. رجّع JSON فقط (من غير أي كلام تاني ولا ```) بالشكل ده: {"text":"عنوان المحاضرة","children":[{"text":"فرع","children":[{"text":"فرع فرعي","children":[{"text":"نقطة"}]}]}]}. شروط: من 6 لـ 12 فرع رئيسي حسب طول المحاضرة، وعمق لحد 4 مستويات تحت الجذر، وكل نص مختصر بس معناه كامل (لحد 12 كلمة)، والعدد الكلي للعقد من 50 لـ 120 حسب طول المحاضرة.',
 quiz:'اعمل 10 أسئلة اختيار من متعدد من المحاضرة بمستويات صعوبة متنوعة. رجّع JSON فقط (من غير أي كلام تاني ولا ```) بالشكل ده: {"questions":[{"q":"نص السؤال","options":["أ","ب","ج","د"],"answer":0,"explanation":"سبب الإجابة الصحيحة من المحاضرة"}]}. شروط: 4 اختيارات بالظبط لكل سؤال، إجابة صحيحة واحدة بس، و"answer" رقم من 0 لـ 3، وغيّر مكان الإجابة الصحيحة بين الأسئلة، والشرح مختصر.'};
async function aiCall(lang,pdfB64,history,question,maxTokens,json){
 const hist=history||[];let res;
 if(AI_PROVIDER==='gemini'){
  const pdf={inline_data:{mime_type:'application/pdf',data:pdfB64}},contents=[];
  if(hist.length){contents.push({role:'user',parts:[pdf,{text:hist[0].t}]});hist.slice(1).forEach(h=>contents.push({role:h.r==='a'?'model':'user',parts:[{text:h.t}]}));contents.push({role:'user',parts:[{text:question}]})}
  else contents.push({role:'user',parts:[pdf,{text:question}]});
  const gc={maxOutputTokens:json?16384:8192,temperature:json?0.2:0.4};if(json)gc.responseMimeType='application/json';
  res=await fetch(AI_URL,{method:'POST',headers:{'content-type':'application/json','x-goog-api-key':AI_KEY},body:JSON.stringify({systemInstruction:{parts:[{text:AI_SYS(lang)}]},contents,generationConfig:gc}),signal:AbortSignal.timeout(240000)});
  const j=await res.json().catch(()=>({}));if(!res.ok){const e=new Error((j.error&&j.error.message)||('HTTP '+res.status));e.status=res.status;throw e}
  const c=(j.candidates||[])[0];if(!c||!c.content){const e=new Error((j.promptFeedback&&j.promptFeedback.blockReason)?'الطلب اتحجب: '+j.promptFeedback.blockReason:'الرد جه فاضي');throw e}
  return (c.content.parts||[]).map(p=>p.text||'').join('\n').trim()}
 const doc={type:'document',source:{type:'base64',media_type:'application/pdf',data:pdfB64},cache_control:{type:'ephemeral'}},msgs=[];
 if(hist.length){msgs.push({role:'user',content:[doc,{type:'text',text:hist[0].t}]});hist.slice(1).forEach(h=>msgs.push({role:h.r==='a'?'assistant':'user',content:h.t}));msgs.push({role:'user',content:question})}
 else msgs.push({role:'user',content:[doc,{type:'text',text:question}]});
 res=await fetch(AI_URL,{method:'POST',headers:{'content-type':'application/json','x-api-key':AI_KEY,'anthropic-version':'2023-06-01'},body:JSON.stringify({model:AI_MODEL,max_tokens:maxTokens,system:AI_SYS(lang),messages:msgs}),signal:AbortSignal.timeout(240000)});
 const j=await res.json().catch(()=>({}));if(!res.ok){const e=new Error((j.error&&j.error.message)||('HTTP '+res.status));e.status=res.status;throw e}
 return (j.content||[]).filter(b=>b.type==='text').map(b=>b.text).join('\n').trim()}
const aiJson=t=>{t=String(t).replace(/^\s*```(?:json)?\s*/i,'').replace(/\s*```\s*$/,'').trim();const a=t.indexOf('{'),b=t.lastIndexOf('}');if(a<0||b<=a)throw new Error('الرد مش بصيغة صحيحة');return JSON.parse(t.slice(a,b+1))};
const aiTxt=(s,n)=>String(s==null?'':s).replace(/\s+/g,' ').trim().slice(0,n);
function aiClean(mode,raw){
 if(mode==='summary'){const t=String(raw||'').trim();if(t.length<40)throw new Error('الملخص طلع فاضي');return t.slice(0,12000)}
 const j=aiJson(raw);
 if(mode==='mindmap'){let cnt=0;const walk=(n,d)=>{cnt++;const o={text:aiTxt(n&&n.text,140)||'—'};if(d<5&&Array.isArray(n&&n.children)&&cnt<200){const ch=n.children.slice(0,16).map(c=>walk(c,d+1)).filter(Boolean);if(ch.length)o.children=ch}return o};const t=walk(j,0);if(!t.children)throw new Error('الخريطة طلعت فاضية');return JSON.stringify(t)}
 const qs=(Array.isArray(j.questions)?j.questions:[]).map(x=>({q:aiTxt(x&&x.q,400),options:Array.isArray(x&&x.options)?x.options.slice(0,4).map(o=>aiTxt(o,200)):[],answer:Number.isInteger(x&&x.answer)?x.answer:-1,explanation:aiTxt(x&&x.explanation,500)})).filter(x=>x.q&&x.options.length===4&&x.options.every(Boolean)&&x.answer>=0&&x.answer<4).slice(0,15);
 if(qs.length<3)throw new Error('مقدرتش أطلّع أسئلة سليمة');return JSON.stringify({questions:qs})}
const aiNodes=n=>1+((n&&n.children)||[]).reduce((s,c)=>s+aiNodes(c),0),aiCk=m=>m==='mindmap'?'mindmap2':m;
const aiOut=(mode,s)=>mode==='summary'?s:JSON.parse(s);
const aiErr=(e,q)=>{console.log('[ai] failed:',e.message);const m=String(e.message||'');
 if(q.u.role==='admin')return 'خطأ من الذكاء الاصطناعي: '+m;
 if(/page|pages/i.test(m)&&/100|1000|limit|exceed/i.test(m))return 'المحاضرة طويلة قوي والمساعد مش بيقدر يقراها';
 if(e.status===429||e.status===529)return 'المساعد مشغول دلوقتي، جرّب بعد دقيقة';return 'المساعد الذكي مش متاح دلوقتي، جرّب بعد شوية'};
const aiBusy=new Map(),aiLim=rateLimit({windowMs:60000,max:15,message:{error:'بالراحة شوية، استنى دقيقة'}});
const aiReady=(q,r,f)=>{if(!AI_KEY){r.status(503).json({error:'المساعد الذكي مش مفعّل لسه'});return false}if(!f){r.status(404).json({error:'الملف مش موجود أو مش PDF'});return false}
 if(f.size>AI_MAXMB*1048576){r.status(413).json({error:'ملف الـ PDF كبير قوي (أكتر من '+AI_MAXMB+' ميجا) والمساعد مش بيقدر يقراه'});return false}return true};
app.get('/api/ai/status',auth,wrap((q,r)=>{const f=q.query.id?aiPdf(+q.query.id):null;r.json({enabled:!!AI_KEY,left:aiLeft(q.u),limit:aiUnl(q.u)?null:AI_LIMIT,title:f?f.it.title:null,pdf:!!f,model:q.u.role==='admin'?AI_PROVIDER+':'+AI_MODEL:undefined,maxMb:AI_MAXMB})}));
app.post('/api/ai/:id/ask',auth,aiLim,async(q,r)=>{try{
 const f=aiPdf(+q.params.id);if(!aiReady(q,r,f))return;const lang=q.body.lang==='en'?'en':'ar',question=aiTxt(q.body.question,800);if(question.length<2)return r.status(400).json({error:'اكتب سؤالك الأول'});
 const hist=(Array.isArray(q.body.history)?q.body.history:[]).slice(-6).map(h=>({r:h&&h.r==='a'?'a':'u',t:aiTxt(h&&h.t,1500)})).filter(h=>h.t);
 const msgs=[];hist.forEach(h=>{if(msgs.length&&msgs[msgs.length-1].r===h.r)msgs[msgs.length-1].t+='\n'+h.t;else msgs.push(h)});while(msgs.length&&msgs[0].r!=='u')msgs.shift();
 if(msgs.length&&msgs[msgs.length-1].r==='u')msgs.pop();
 const left=aiLeft(q.u);if(left!==null&&left<=0)return r.status(429).json({error:'خلص حدك اليومي من المساعد الذكي ('+AI_LIMIT+' مرات). جرّب بكرة.'});
 aiUse(q.u,1);
 try{const first=msgs.length?msgs[0].t:'';const history=msgs.length?msgs:null;
  const ans=await aiCall(lang,fs.readFileSync(f.p).toString('base64'),history,question,1200);r.json({answer:ans,left:aiLeft(q.u)})}
 catch(e){aiUse(q.u,-1);r.status(e.status===429?429:502).json({error:aiErr(e,q)})}
}catch(e){console.error(e);r.status(500).json({error:'خطأ في السيرفر'})}});
app.post('/api/ai/:id/:mode',auth,aiLim,async(q,r)=>{try{
 const mode=q.params.mode;if(!AI_PROMPT[mode])return r.status(400).json({error:'نوع غير معروف'});const f=aiPdf(+q.params.id);if(!aiReady(q,r,f))return;
 const lang=q.body.lang==='en'?'en':'ar',fresh=q.u.role==='admin'&&!!q.body.fresh,id=f.it.id;
 if(!fresh){const c=db.prepare('SELECT content FROM ai_cache WHERE item_id=? AND mode=? AND lang=?').get(id,aiCk(mode),lang);if(c)return r.json({mode,lang,cached:true,data:aiOut(mode,c.content),left:aiLeft(q.u)})}
 const key=id+':'+mode+':'+lang;if(aiBusy.has(key)&&!fresh){try{const s=await aiBusy.get(key);return r.json({mode,lang,cached:true,data:aiOut(mode,s),left:aiLeft(q.u)})}catch(e){return r.status(502).json({error:aiErr(e,q)})}}
 const left=aiLeft(q.u);if(left!==null&&left<=0)return r.status(429).json({error:'خلص حدك اليومي من المساعد الذكي ('+AI_LIMIT+' مرات). جرّب بكرة.'});
 aiUse(q.u,1);
 const job=(async()=>{const pdf=fs.readFileSync(f.p).toString('base64'),tk=mode==='summary'?3500:mode==='mindmap'?6000:3000;
  let s=aiClean(mode,await aiCall(lang,pdf,null,AI_PROMPT[mode],tk,mode!=='summary'));
  if(mode==='mindmap'&&aiNodes(JSON.parse(s))<25){try{const s2=aiClean(mode,await aiCall(lang,pdf,null,AI_PROMPT.mindmap+'\n\nتنبيه: المحاولة السابقة طلعت ناقصة وقليلة الفروع. وسّع الخريطة وغطّي كل أقسام المحاضرة بتفاصيل أكتر.',tk,true));if(aiNodes(JSON.parse(s2))>aiNodes(JSON.parse(s)))s=s2}catch(e){console.log('[ai] retry failed:',e.message)}}
  db.prepare('INSERT OR REPLACE INTO ai_cache(item_id,mode,lang,content,created) VALUES(?,?,?,?,?)').run(id,aiCk(mode),lang,s,Date.now());return s})();
 aiBusy.set(key,job);
 try{const s=await job;r.json({mode,lang,cached:false,data:aiOut(mode,s),left:aiLeft(q.u)})}catch(e){aiUse(q.u,-1);r.status(e.status===429?429:502).json({error:aiErr(e,q)})}finally{aiBusy.delete(key)}
}catch(e){console.error(e);r.status(500).json({error:'خطأ في السيرفر'})}});
/* ===== مميزات احترافية: (1) ترتيب الطالب في الامتحان (2) دفتر الأخطاء (3) تحليلات الامتحان للمدير (4) مكافحة الغش الذكية ===== */
db.exec("CREATE TABLE IF NOT EXISTS mistakes_done(user_id INTEGER,question_id INTEGER,at INTEGER,PRIMARY KEY(user_id,question_id));");
const r1=x=>Math.round(x*10)/10,short2=n=>String(n||'').trim().split(/\s+/).slice(0,2).join(' ');
/* ترتيب الطالب: أفضل محاولة لكل طالب، بدون المديرين والحسابات الموقوفة. اللي مخفي نفسه من لوحة الشرف مايظهرش في القايمة (بس الطالب نفسه بيشوف ترتيبه) */
function examRank(a){
 const rows=db.prepare("SELECT b.user_id,b.pct,u.name,u.avatar,u.hide_honor FROM (SELECT user_id,MAX(CASE WHEN total>0 THEN score*100.0/total ELSE 0 END) AS pct FROM attempts WHERE exam_id=? AND finished IS NOT NULL AND IFNULL(pending,0)=0 GROUP BY user_id) b JOIN users u ON u.id=b.user_id WHERE u.role='student' AND IFNULL(u.banned,0)=0").all(a.exam_id);
 const me=rows.find(x=>x.user_id===a.user_id);if(!me||rows.length<2)return null;
 const pos=1+rows.filter(x=>x.pct>me.pct).length,below=rows.filter(x=>x.pct<me.pct).length,avg=rows.reduce((s,x)=>s+x.pct,0)/rows.length;
 const sorted=rows.slice().sort((x,y)=>y.pct-x.pct),rk=x=>1+rows.filter(z=>z.pct>x.pct).length,fmt=x=>({rank:rk(x),name:short2(x.name),avatar:x.avatar||null,pct:r1(x.pct),me:x.user_id===a.user_id});
 const top=sorted.filter(x=>x.user_id===a.user_id||!x.hide_honor).slice(0,5).map(fmt);if(!top.some(x=>x.me))top.push(fmt(me));
 return {pos,of:rows.length,better:Math.round(below/(rows.length-1)*100),avg:Math.round(avg),top}}
/* مكافحة الغش: كل خروج من صفحة الامتحان بيتسجّل على السيرفر، ولو الامتحان له حد أقصى (max_sw) الامتحان بيتسلّم تلقائيًا لما الطالب يوصله */
const vioLast=new Map();
app.post('/api/attempts/:id/violation',auth,wrap((q,r)=>{const a=getAtt(q.params.id,q.u.id);if(!a)return r.status(404).json({error:'المحاولة مش موجودة'});if(a.finished)return r.json({finished:true});
 const e=db.prepare('SELECT max_sw FROM exams WHERE id=?').get(a.exam_id),max=(e&&e.max_sw)||0,now=Date.now();
 if(now-(vioLast.get(a.id)||0)<2500)return r.json({switches:a.switches||0,max,dup:true});if(vioLast.size>5000)vioLast.clear();vioLast.set(a.id,now);
 const sw=Math.min(999,(a.switches||0)+1);db.prepare('UPDATE attempts SET switches=? WHERE id=?').run(sw,a.id);
 if(max>0&&sw>=max){finalize(db.prepare('SELECT * FROM attempts WHERE id=?').get(a.id),now);return r.json({finished:true,forced:true,switches:sw,max})}
 r.json({switches:sw,max})}));
/* دفتر الأخطاء: الأسئلة اللي الطالب غلط فيها في امتحانات إجاباتها ظاهرة. السؤال بيتشال لما يجاوبه صح (في الامتحان بعد كده أو في التدريب)، ويرجع لو غلط فيه تاني */
function mistakesOf(uid){
 const rows=db.prepare("SELECT a.ord,a.answers,a.finished,e.title FROM attempts a JOIN exams e ON e.id=a.exam_id WHERE a.user_id=? AND a.finished IS NOT NULL AND e.show_ans=1 ORDER BY a.finished").all(uid);
 const doneAt=new Map(db.prepare('SELECT question_id,at FROM mistakes_done WHERE user_id=?').all(uid).map(x=>[x.question_id,x.at])),Qc=new Map(),res=new Map();
 const getQ=id=>{if(!Qc.has(id))Qc.set(id,db.prepare('SELECT * FROM questions WHERE id=?').get(id)||null);return Qc.get(id)};
 for(const a of rows){let ans={},ord=[];try{ans=JSON.parse(a.answers||'{}');ord=JSON.parse(a.ord||'[]')}catch(e){}
  for(const o of ord){const x=getQ(o.q);if(!x)continue;const ch=ans[x.id];
   if(ch!=null&&ch!==x.correct){const p=res.get(x.id);res.set(x.id,{q:x,exam:a.title,chosen:ch,when:a.finished,times:(p?p.times:0)+1});if(doneAt.has(x.id)&&doneAt.get(x.id)<a.finished)doneAt.delete(x.id)}
   else if(ch===x.correct)res.delete(x.id)}}
 return [...res.values()].filter(m=>!doneAt.has(m.q.id)).sort((x,y)=>y.when-x.when)}
app.get('/api/mistakes',auth,wrap((q,r)=>{const l=mistakesOf(q.u.id);r.json({count:l.length,items:l.slice(0,200).map(m=>({id:m.q.id,exam:m.exam,text:m.q.text,opts:JSON.parse(m.q.opts),correct:m.q.correct,chosen:m.chosen,expl:m.q.expl||'',times:m.times}))})}));
app.post('/api/mistakes/:id/answer',auth,wrap((q,r)=>{const id=+q.params.id,m=mistakesOf(q.u.id).find(x=>x.q.id===id);if(!m)return r.status(404).json({error:'السؤال ده مش في دفتر أخطائك'});
 const ch=Number.isInteger(q.body.choice)?q.body.choice:-1,ok=ch===m.q.correct;if(ok)db.prepare('INSERT OR REPLACE INTO mistakes_done(user_id,question_id,at) VALUES(?,?,?)').run(q.u.id,id,Date.now());r.json({ok,correct:m.q.correct,expl:m.q.expl||''})}));
/* تحليلات الامتحان للمدير: ملخص الدرجات وتوزيعها وأصعب الأسئلة وأفضل الطلاب */
app.get('/api/admin/exams/:id/analytics',auth,admin,wrap((q,r)=>{
 const e=db.prepare('SELECT id,title,pass_pct,minutes FROM exams WHERE id=?').get(q.params.id);if(!e)return r.status(404).json({error:'الامتحان مش موجود'});
 const Q=db.prepare('SELECT id,text,opts,correct FROM questions WHERE exam_id=? ORDER BY pos,id').all(e.id),A=db.prepare('SELECT a.id,a.user_id,a.started,a.finished,a.score,a.total,a.ord,a.answers,a.switches,u.name FROM attempts a JOIN users u ON u.id=a.user_id WHERE a.exam_id=? AND a.finished IS NOT NULL AND a.total>0 AND IFNULL(a.pending,0)=0 AND u.role=\'student\'').all(e.id);
 const pct=A.map(a=>a.score*100/a.total).sort((x,y)=>x-y),n=pct.length,sum=pct.reduce((s,x)=>s+x,0),med=n?(n%2?pct[(n-1)/2]:(pct[n/2-1]+pct[n/2])/2):0,hist=Array(10).fill(0);pct.forEach(p=>hist[Math.min(9,Math.floor(p/10))]++);
 const st=Q.map(x=>({id:x.id,text:x.text,opts:JSON.parse(x.opts),correct:x.correct,right:0,wrong:0,skip:0,picks:{}})),by=new Map(st.map(x=>[x.id,x]));
 A.forEach(a=>{let ans={},ord=[];try{ans=JSON.parse(a.answers||'{}');ord=JSON.parse(a.ord||'[]')}catch(e){}
  ord.forEach(o=>{const s=by.get(o.q);if(!s)return;const ch=ans[s.id];if(ch==null)s.skip++;else if(ch===s.correct)s.right++;else{s.wrong++;s.picks[ch]=(s.picks[ch]||0)+1}})});
 const questions=st.map(s=>{const t=s.right+s.wrong+s.skip,top=Object.entries(s.picks).sort((x,y)=>y[1]-x[1])[0];return {id:s.id,text:s.text,total:t,right:s.right,wrong:s.wrong,skip:s.skip,pctRight:t?Math.round(s.right/t*100):null,commonWrong:top?s.opts[+top[0]]:null,commonWrongN:top?top[1]:0}}).filter(x=>x.total).sort((x,y)=>x.pctRight-y.pctRight);
 const best=new Map();A.forEach(a=>{const p=a.score*100/a.total,b=best.get(a.user_id);if(!b||p>b.pct)best.set(a.user_id,{name:short2(a.name),pct:r1(p)})});
 r.json({exam:{id:e.id,title:e.title,pass_pct:e.pass_pct,minutes:e.minutes},attempts:n,students:best.size,avg:n?r1(sum/n):0,median:r1(med),min:n?r1(pct[0]):0,max:n?r1(pct[n-1]):0,passRate:n?Math.round(pct.filter(p=>p>=e.pass_pct).length/n*100):0,
  avgMins:n?r1(A.reduce((s,a)=>s+(a.finished-a.started),0)/n/60000):0,flagged:A.filter(a=>(a.switches||0)>=3).length,hist,questions:questions.slice(0,200),top:[...best.values()].sort((x,y)=>y.pct-x.pct).slice(0,10)})}));
/* ===== الأسئلة المقالية: الطالب بيكتب إجابته، والمدرّس بيصحّحها ويحط درجة وتعليق، والنتيجة بتتحسب (اختيارات + مقالي) بعد التصحيح ===== */
[['questions','qtype TEXT'],['attempts','essays TEXT'],['attempts','grades TEXT'],['attempts','pending INTEGER DEFAULT 0'],['attempts','graded_at INTEGER']].forEach(([t,c])=>{try{db.exec('ALTER TABLE '+t+' ADD COLUMN '+c)}catch(e){}});
function tgPending(aid){if(!TG_TOKEN)return;try{const a=db.prepare('SELECT a.score,a.total,a.ord,a.exam_id,u.tg_chat,e.title FROM attempts a JOIN users u ON u.id=a.user_id JOIN exams e ON e.id=a.exam_id WHERE a.id=?').get(aid);if(!a||!a.tg_chat)return;
 const emx=essayOf(a).reduce((s,x)=>s+x.points,0);
 tgSend(a.tg_chat,'📨 <b>تم استلام إجاباتك في «'+hx(a.title)+'»</b>\n✅ درجتك في الأسئلة الاختيارية: <b>'+a.score+' من '+a.total+'</b>\n⏳ درجة الأسئلة المقالية ('+emx+' درجة) قيد المراجعة، وهتوصلك الدرجة الكلية هنا بعد التصحيح.').catch(()=>{})}catch(e){}}
const essayOf=a=>{const ids=new Set(JSON.parse(a.ord||'[]').map(o=>o.q));return db.prepare("SELECT id,text,points,expl FROM questions WHERE exam_id=? AND qtype='essay' ORDER BY pos,id").all(a.exam_id).filter(x=>ids.has(x.id))};
app.get('/api/admin/grading',auth,admin,wrap((q,r)=>{
 r.json(db.prepare("SELECT a.id,a.finished,a.ord,a.grades,a.exam_id,u.name,e.title FROM attempts a JOIN users u ON u.id=a.user_id JOIN exams e ON e.id=a.exam_id WHERE a.pending=1 AND a.finished IS NOT NULL ORDER BY a.finished").all().map(a=>{const es=essayOf(a),g=JSON.parse(a.grades||'{}');return {id:a.id,name:a.name,title:a.title,finished:a.finished,essays:es.length,graded:es.filter(x=>g[x.id]&&g[x.id].s!=null).length}}))}));
app.get('/api/admin/attempts/:id/grading',auth,admin,wrap((q,r)=>{
 const a=db.prepare('SELECT a.*,u.name,e.title FROM attempts a JOIN users u ON u.id=a.user_id JOIN exams e ON e.id=a.exam_id WHERE a.id=?').get(q.params.id);if(!a||!a.finished)return r.status(404).json({error:'المحاولة مش موجودة أو لسه ماتسلّمتش'});
 const es=JSON.parse(a.essays||'{}'),g=JSON.parse(a.grades||'{}');
 r.json({id:a.id,name:a.name,title:a.title,finished:a.finished,pending:!!a.pending,score:a.score,total:a.total,items:essayOf(a).map(x=>({id:x.id,text:x.text,max:x.points,model:x.expl||'',answer:es[x.id]||'',score:g[x.id]&&g[x.id].s!=null?g[x.id].s:null,fb:(g[x.id]&&g[x.id].f)||''}))})}));
app.post('/api/admin/attempts/:id/grade',auth,admin,wrap((q,r)=>{
 const a=db.prepare('SELECT * FROM attempts WHERE id=?').get(q.params.id);if(!a||!a.finished)return r.status(404).json({error:'المحاولة مش موجودة'});
 const es=essayOf(a),by=new Map(es.map(x=>[x.id,x])),g=JSON.parse(a.grades||'{}'),inp=q.body.grades||{};
 for(const k in inp){const x=by.get(+k);if(!x)continue;const v=inp[k]||{};let s=v.s===''||v.s==null?null:Math.round(Number(v.s)*2)/2;if(s!=null&&(!Number.isFinite(s)||s<0||s>x.points))return r.status(400).json({error:'درجة السؤال لازم تكون بين 0 و '+x.points});
  g[x.id]={s,f:String(v.f||'').trim().slice(0,1000)}}
 const left=es.filter(x=>!(g[x.id]&&g[x.id].s!=null)).length;db.prepare('UPDATE attempts SET grades=? WHERE id=?').run(JSON.stringify(g),a.id);
 if(!left){const qs=db.prepare('SELECT id,correct,points,qtype FROM questions WHERE exam_id=?').all(a.exam_id),ans=JSON.parse(a.answers||'{}');let sc=0,tot=0;
  qs.forEach(x=>{tot+=x.points;if(x.qtype==='essay'){const s=g[x.id]&&g[x.id].s;if(s)sc+=Math.min(x.points,s)}else if(ans[x.id]===x.correct)sc+=x.points});
  const wasPending=!!a.pending;db.prepare('UPDATE attempts SET score=?,total=?,pending=0,graded_at=? WHERE id=?').run(sc,tot,Date.now(),a.id);if(wasPending)tgResult(a.id)}
 r.json({ok:1,remaining:left,done:!left})}));
const codeTries=new Map();
app.get('/api/exams',wrap((q,r)=>{let uid=0;try{uid=jwt.verify(q.cookies.t,SECRET).id}catch{}
 r.json(db.prepare("SELECT e.id,e.title,e.descr,e.minutes,e.pass_pct,e.tries,e.opens,e.closes,(CASE WHEN e.code IS NOT NULL AND e.code!='' THEN 1 ELSE 0 END) AS has_code,(SELECT COUNT(*) FROM questions WHERE exam_id=e.id) AS qn,(SELECT COUNT(*) FROM attempts WHERE exam_id=e.id AND user_id=?) AS used FROM exams e WHERE "+PUB('e')+" ORDER BY e.id DESC").all(uid))}));
app.post('/api/exams/:id/start',auth,wrap((q,r)=>{
 const e=db.prepare('SELECT * FROM exams e WHERE e.id=? AND '+PUB('e')).get(q.params.id);if(!e)return r.status(404).json({error:'الامتحان مش متاح'});
 let act=db.prepare('SELECT * FROM attempts WHERE exam_id=? AND user_id=? AND finished IS NULL').get(e.id,q.u.id);
 if(act&&Date.now()>act.deadline){finalize(act,act.deadline);act=null}
 if(act)return r.json({id:act.id});
 const now0=Date.now();
 if(e.opens&&now0<e.opens)return r.status(400).json({error:'الامتحان لسه ما بدأش، بيفتح '+new Date(e.opens).toLocaleString('ar-EG',{timeZone:'Africa/Cairo'})});
 if(e.closes&&now0>e.closes)return r.status(400).json({error:'انتهى موعد الامتحان'});
 if(e.code){const g=codeTries.get(q.u.id)||{n:0,t:now0};if(now0-g.t>600000){g.n=0;g.t=now0}
  if(g.n>=10)return r.status(429).json({error:'محاولات كتير غلط، استنى شوية وجرّب تاني'});
  if(String(q.body.code||'').trim().toLowerCase()!==String(e.code).toLowerCase()){g.n++;codeTries.set(q.u.id,g);return r.status(400).json({error:'كود الدخول غلط'})}}
 const used=db.prepare('SELECT COUNT(*) c FROM attempts WHERE exam_id=? AND user_id=?').get(e.id,q.u.id).c;
 if(used>=e.tries)return r.status(400).json({error:'استنفدت عدد المحاولات المسموحة'});
 const qs=db.prepare('SELECT id,opts FROM questions WHERE exam_id=? ORDER BY pos,id').all(e.id);
 if(!qs.length)return r.status(400).json({error:'الامتحان لسه مفيهوش أسئلة'});
 const ord=shuffle(qs.slice()).map(x=>({q:x.id,o:shuffle(JSON.parse(x.opts).map((_,i)=>i))})),n=Date.now();
 const dl=e.closes?Math.min(n+e.minutes*60000,e.closes):n+e.minutes*60000;
 const id=db.prepare('INSERT INTO attempts(exam_id,user_id,started,deadline,ord) VALUES(?,?,?,?,?)').run(e.id,q.u.id,n,dl,JSON.stringify(ord)).lastInsertRowid;
 r.json({id})}));
app.get('/api/attempts/:id',auth,wrap((q,r)=>{
 const a=getAtt(q.params.id,q.u.id);if(!a)return r.status(404).json({error:'المحاولة مش موجودة'});
 const e=db.prepare('SELECT * FROM exams WHERE id=?').get(a.exam_id),Q={};db.prepare('SELECT * FROM questions WHERE exam_id=?').all(a.exam_id).forEach(x=>Q[x.id]=x);
 const ord=JSON.parse(a.ord).filter(o=>Q[o.q]),ans=JSON.parse(a.answers),es=JSON.parse(a.essays||'{}'),gr=JSON.parse(a.grades||'{}');
 if(!a.finished)return r.json({state:'active',title:e.title,max_sw:e.max_sw||0,switches:a.switches||0,essays:es,left:a.deadline-Date.now(),submit_in:Math.max(0,Math.ceil(a.started+(a.deadline-a.started)/2-Date.now())),answers:ans,
  qs:ord.map(o=>{const x=Q[o.q],op=JSON.parse(x.opts);return{id:x.id,text:x.text,points:x.points,type:x.qtype==='essay'?'essay':'mcq',opts:o.o.map(i=>({i,t:op[i]}))}})});
 const pct=a.total?Math.round(a.score/a.total*100):0,res={state:'done',title:e.title,pass:e.pass_pct,score:a.score,total:a.total,pct,passed:pct>=e.pass_pct,cert:pct>=certMin(e),cert_min:certMin(e),secs:Math.round((a.finished-a.started)/1000)};
 const eo=ord.filter(o=>Q[o.q].qtype==='essay'),emx=eo.reduce((s,o)=>s+Q[o.q].points,0);
 if(a.pending){res.pending=true;res.essay_count=eo.length;res.essay_max=emx;res.mcq_max=a.total-emx;delete res.pct;res.passed=false;res.cert=false}
 res.rank=a.pending?null:examRank(a);
 res.essays=eo.map(o=>{const x=Q[o.q],g=gr[x.id]||{};return{text:x.text,answer:es[x.id]||'',score:g.s==null?null:g.s,max:x.points,fb:g.f||'',model:e.show_ans&&!a.pending?(x.expl||''):''}});
 if(e.show_ans)res.detail=ord.filter(o=>Q[o.q].qtype!=='essay').map(o=>{const x=Q[o.q];return{text:x.text,opts:JSON.parse(x.opts),correct:x.correct,chosen:ans[x.id]==null?-1:ans[x.id],expl:x.expl||''}});
 r.json(res)}));
const cleanEss=(b,a)=>{const ids=new Set(JSON.parse(a.ord).map(o=>o.q)),ok=new Set(db.prepare("SELECT id FROM questions WHERE exam_id=? AND qtype='essay'").all(a.exam_id).map(x=>x.id)),es={};for(const k in(b||{}))if(ids.has(+k)&&ok.has(+k)&&typeof b[k]==='string')es[k]=b[k].slice(0,6000);return es};
const cleanAns=(b,a)=>{const ids=new Set(JSON.parse(a.ord).map(o=>o.q)),o={};for(const k in(b||{}))if(ids.has(+k)&&Number.isInteger(b[k]))o[k]=b[k];return o};
app.put('/api/attempts/:id/answers',auth,wrap((q,r)=>{const a=getAtt(q.params.id,q.u.id);if(!a||a.finished)return r.status(400).json({error:'انتهى الوقت'});
 db.prepare('UPDATE attempts SET answers=? WHERE id=?').run(JSON.stringify(cleanAns(q.body.answers,a)),a.id);
 if(q.body.essays)db.prepare('UPDATE attempts SET essays=? WHERE id=?').run(JSON.stringify(cleanEss(q.body.essays,a)),a.id);r.json({ok:1})}));
app.post('/api/attempts/:id/submit',auth,wrap((q,r)=>{let a=getAtt(q.params.id,q.u.id);if(!a)return r.status(404).json({error:'المحاولة مش موجودة'});
 if(!a.finished){const wait=a.started+(a.deadline-a.started)/2-Date.now();if(wait>0)return r.status(403).json({error:'مينفعش تسلّم الامتحان قبل ما يعدّي نص الوقت. التسليم هيتاح بعد '+Math.ceil(wait/60000)+' دقيقة.',wait:Math.ceil(wait)});
  db.prepare('UPDATE attempts SET answers=? WHERE id=?').run(JSON.stringify(cleanAns(q.body.answers,a)),a.id);
  if(q.body.essays)db.prepare('UPDATE attempts SET essays=? WHERE id=?').run(JSON.stringify(cleanEss(q.body.essays,a)),a.id);a=db.prepare('SELECT * FROM attempts WHERE id=?').get(a.id);finalize(a,Date.now())}
 db.prepare('UPDATE attempts SET switches=MAX(IFNULL(switches,0),?) WHERE id=?').run(num(q.body.switches,0,0,999),a.id);r.json({ok:1})}));
/* رقم الشهادة موقّع (HMAC) علشان كود الـ QR ميتخمّنش ولا حد يقدر يألّف شهادة */
const certSig=id=>crypto.createHmac('sha256',SECRET).update('cert:'+id).digest('hex').slice(0,10).toUpperCase();
const certNo=id=>'C-'+id+'-'+certSig(id);
app.get('/api/verify/:no',wrap((q,r)=>{const m=/^C-(\d{1,10})-([0-9A-F]{10})$/.exec(String(q.params.no||''));if(!m)return r.json({valid:false});
 const a=Buffer.from(certSig(m[1])),b=Buffer.from(m[2]);if(a.length!==b.length||!crypto.timingSafeEqual(a,b))return r.json({valid:false});
 const t=db.prepare('SELECT a.finished,a.pending,a.score,a.total,u.name,e.title,e.pass_pct,e.cert_pct FROM attempts a JOIN users u ON u.id=a.user_id JOIN exams e ON e.id=a.exam_id WHERE a.id=?').get(m[1]);
 if(!t||!t.finished||!t.total||t.pending)return r.json({valid:false});const pct=Math.round(t.score/t.total*100);if(pct<certMin(t))return r.json({valid:false});
 r.json({valid:true,name:t.name,title:t.title,pct,date:t.finished,site:S.name})}));
app.get('/api/attempts/:id/cert',auth,wrap((q,r)=>{const a=db.prepare('SELECT * FROM attempts WHERE id=? AND user_id=?').get(q.params.id,q.u.id);
 if(!a||!a.finished||!a.total)return r.status(400).json({error:'مفيش شهادة لمحاولة غير مكتملة'});if(a.pending)return r.status(400).json({error:'الشهادة بتتاح بعد ما المدرّس يصحّح الأسئلة المقالية'});
 const e=db.prepare('SELECT title,pass_pct,cert_pct FROM exams WHERE id=?').get(a.exam_id),pct=Math.round(a.score/a.total*100);
 if(!e||pct<certMin(e))return r.status(400).json({error:'الشهادة متاحة لمن يحصل على '+(e?certMin(e):100)+'% أو أكتر في الامتحان'});
 r.json({name:q.u.name,title:e.title,pct,date:a.finished,site:S.name,no:certNo(a.id)})}));
app.get('/api/my-attempts',auth,wrap((q,r)=>{
 db.prepare('SELECT * FROM attempts WHERE user_id=? AND finished IS NULL AND deadline<?').all(q.u.id,Date.now()).forEach(a=>finalize(a,a.deadline));
 r.json(db.prepare('SELECT a.id,a.started,a.finished,a.score,a.total,a.pending,e.title,e.pass_pct FROM attempts a JOIN exams e ON e.id=a.exam_id WHERE a.user_id=? ORDER BY a.id DESC').all(q.u.id))}));

/* ===== المدير ===== */
const ts=v=>{v=Math.round(+v);return Number.isFinite(v)&&v>0?v:null};
const ef=b=>[str(b.title,120),str(b.descr,500),num(b.minutes,30,1,600),num(b.pass_pct,50,0,100),num(b.tries,1,1,50),b.show_ans?1:0,ts(b.opens),ts(b.closes),str(b.code,40)||null,ts(b.publish_at),num(b.cert_pct,0,0,100)||null,num(b.max_sw,0,0,50)||null];
app.get('/api/admin/exams',auth,admin,wrap((q,r)=>r.json(db.prepare('SELECT e.*,(SELECT COUNT(*) FROM questions WHERE exam_id=e.id) AS qn,(SELECT COUNT(*) FROM attempts WHERE exam_id=e.id) AS at FROM exams e ORDER BY e.id DESC').all())));
app.post('/api/admin/exams',auth,admin,wrap((q,r)=>{const f=ef(q.body);if(!f[0])return r.status(400).json({error:'اكتب عنوان الامتحان'});
 r.json({id:db.prepare('INSERT INTO exams(title,descr,minutes,pass_pct,tries,show_ans,opens,closes,code,publish_at,cert_pct,max_sw,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(...f,Date.now()).lastInsertRowid})}));
app.put('/api/admin/exams/:id',auth,admin,wrap((q,r)=>{const f=ef(q.body);if(!f[0])return r.status(400).json({error:'اكتب عنوان الامتحان'});
 db.prepare('UPDATE exams SET title=?,descr=?,minutes=?,pass_pct=?,tries=?,show_ans=?,opens=?,closes=?,code=?,publish_at=?,cert_pct=?,max_sw=? WHERE id=?').run(...f,q.params.id);r.json({ok:1})}));
app.post('/api/admin/exams/:id/publish',auth,admin,wrap((q,r)=>{db.prepare(q.body.on?'UPDATE exams SET published=1,publish_at=NULL WHERE id=?':'UPDATE exams SET published=0,publish_at=NULL WHERE id=?').run(q.params.id);r.json({ok:1})}));
app.delete('/api/admin/exams/:id',auth,admin,wrap((q,r)=>{const i=q.params.id;db.prepare('DELETE FROM items WHERE exam_id=?').run(i);db.prepare('DELETE FROM attempts WHERE exam_id=?').run(i);db.prepare('DELETE FROM questions WHERE exam_id=?').run(i);db.prepare('DELETE FROM exams WHERE id=?').run(i);r.json({ok:1})}));
app.get('/api/admin/exams/:id',auth,admin,wrap((q,r)=>{const e=db.prepare('SELECT * FROM exams WHERE id=?').get(q.params.id);if(!e)return r.status(404).json({error:'مش موجود'});
 const qs=db.prepare('SELECT * FROM questions WHERE exam_id=? ORDER BY pos,id').all(e.id).map(x=>({...x,opts:JSON.parse(x.opts),st:{n:0,ok:0,sk:0}}));
 db.prepare('SELECT answers FROM attempts WHERE exam_id=? AND finished IS NOT NULL').all(e.id).forEach(a=>{let an={};try{an=JSON.parse(a.answers||'{}')}catch{}qs.forEach(x=>{x.st.n++;const v=an[x.id];if(v==null)x.st.sk++;else if(v===x.correct)x.st.ok++})});
 r.json({exam:e,qs,
 attempts:db.prepare('SELECT a.id,u.name,u.email,a.started,a.finished,a.score,a.total,a.switches,a.pending FROM attempts a JOIN users u ON u.id=a.user_id WHERE a.exam_id=? ORDER BY a.id DESC').all(e.id)})}));
app.post('/api/admin/exams/:id/questions',auth,admin,wrap((q,r)=>{
 if(q.body.qtype==='essay'){const t=str(q.body.text,1500);if(!t)return r.status(400).json({error:'اكتب نص السؤال'});
  db.prepare('INSERT INTO questions(exam_id,text,opts,correct,points,pos,expl,qtype) VALUES(?,?,?,?,?,?,?,?)').run(q.params.id,t,'[]',-1,num(q.body.points,5,1,100),Date.now(),str(q.body.expl,2000)||null,'essay');return r.json({ok:1})}
 const t=str(q.body.text,500),o=(Array.isArray(q.body.opts)?q.body.opts:[]).map(x=>str(x,200)).filter(Boolean),c=num(q.body.correct,-1,-1,9);
 if(!t||o.length<2||o.length>6||c<0||c>=o.length)return r.status(400).json({error:'اكتب السؤال وخيارين على الأقل وحدد الإجابة الصح'});
 db.prepare('INSERT INTO questions(exam_id,text,opts,correct,points,pos,expl) VALUES(?,?,?,?,?,?,?)').run(q.params.id,t,JSON.stringify(o),c,num(q.body.points,1,1,100),Date.now(),str(q.body.expl,600)||null);r.json({ok:1})}));
/* تعديل سؤال موجود (النص / الخيارات / الإجابة / الدرجة / الشرح) */
app.put('/api/admin/questions/:id',auth,admin,wrap((q,r)=>{const x=db.prepare('SELECT * FROM questions WHERE id=?').get(q.params.id);if(!x)return r.status(404).json({error:'السؤال مش موجود'});
   if(x.qtype==='essay'){const t=str(q.body.text,1500);if(!t)return r.status(400).json({error:'اكتب نص السؤال'});db.prepare('UPDATE questions SET text=?,points=?,expl=? WHERE id=?').run(t,num(q.body.points,x.points,1,100),str(q.body.expl,2000)||null,x.id);return r.json({ok:1})}
 const t=str(q.body.text,500),o=(Array.isArray(q.body.opts)?q.body.opts:[]).map(v=>str(v,200)).filter(Boolean),c=num(q.body.correct,-1,-1,9);
 if(!t||o.length<2||o.length>6||c<0||c>=o.length)return r.status(400).json({error:'اكتب السؤال وخيارين على الأقل وحدد الإجابة الصح'});
 const changed=JSON.stringify(o)!==x.opts||c!==x.correct;
 if(changed&&db.prepare('SELECT COUNT(*) c FROM attempts WHERE exam_id=? AND finished IS NULL AND deadline>?').get(x.exam_id,Date.now()).c)return r.status(409).json({error:'فيه طلاب بيمتحنوا الامتحان ده دلوقتي، عدّل الخيارات بعد ما يخلصوا (نص السؤال والشرح تقدر تعدّلهم)'});
 db.prepare('UPDATE questions SET text=?,opts=?,correct=?,points=?,expl=? WHERE id=?').run(t,JSON.stringify(o),c,num(q.body.points,x.points,1,100),str(q.body.expl,600)||null,x.id);r.json({ok:1})}));
app.delete('/api/admin/questions/:id',auth,admin,wrap((q,r)=>{db.prepare('DELETE FROM questions WHERE id=?').run(q.params.id);r.json({ok:1})}));
app.post('/api/admin/exams/:id/import',auth,admin,wrap((q,r)=>{let ok=0,bad=0;const ins=db.prepare('INSERT INTO questions(exam_id,text,opts,correct,points,pos) VALUES(?,?,?,?,?,?)');
 String(q.body.text||'').split('\n').forEach(l=>{if(!l.trim())return;const p=l.split('|').map(s=>s.trim()),c=parseInt(p[p.length-1],10),o=p.slice(1,-1).filter(Boolean);
  if(!p[0]||o.length<2||o.length>6||!(c>=1&&c<=o.length)){bad++;return}ins.run(q.params.id,str(p[0],500),JSON.stringify(o.map(x=>str(x,200))),c-1,1,Date.now()+ok);ok++});r.json({ok,bad})}));
app.get('/api/admin/exams/:id/export.csv',auth,admin,wrap((q,r)=>{
 const cell=v=>{v=String(v==null?'':v);if(/^[=+\-@]/.test(v))v="'"+v;return '"'+v.replace(/"/g,'""')+'"'};
 const rows=db.prepare('SELECT u.name,u.email,a.started,a.score,a.total,a.switches,a.finished,a.pending FROM attempts a JOIN users u ON u.id=a.user_id WHERE a.exam_id=? ORDER BY a.id').all(q.params.id);
 r.type('text/csv; charset=utf-8').set('Content-Disposition','attachment; filename="results.csv"').send('\ufeff'+['الاسم,الإيميل,التاريخ,الدرجة,من,النسبة,مرات ترك الصفحة'].concat(rows.map(x=>[x.name,x.email,new Date(x.started).toLocaleString('ar-EG'),x.pending?'قيد التصحيح':x.finished?x.score:'لم يسلّم',x.total,x.finished&&x.total&&!x.pending?Math.round(x.score/x.total*100)+'%':'',x.switches].map(cell).join(','))).join('\n'))}));

/* ===== المكتبة: أقسام ومواد + ملفات PDF + امتحانات ===== */
db.exec(`CREATE TABLE IF NOT EXISTS folders(id INTEGER PRIMARY KEY,parent INTEGER DEFAULT 0,title TEXT,pos INTEGER);
CREATE TABLE IF NOT EXISTS items(id INTEGER PRIMARY KEY,folder INTEGER,type TEXT,title TEXT,file TEXT,exam_id INTEGER,pos INTEGER);`);
if(!db.prepare('SELECT 1 FROM folders LIMIT 1').get()){const ins=db.prepare('INSERT INTO folders(parent,title,pos) VALUES(?,?,?)'),n=Date.now(),id=ins.run(0,'تمريض المستوى الأول',n).lastInsertRowid;ins.run(id,'مواد الترم الأول',n+1);ins.run(id,'مواد الترم الثاني',n+2)}
['url TEXT','allow_dl INTEGER DEFAULT 1'].forEach(c=>{try{db.exec('ALTER TABLE items ADD COLUMN '+c)}catch{}});
['opens INTEGER','closes INTEGER','code TEXT','publish_at INTEGER','cert_pct INTEGER','tg_notified INTEGER','tg_open INTEGER','max_sw INTEGER'].forEach(c=>{try{db.exec('ALTER TABLE exams ADD COLUMN '+c)}catch{}});
const PDFS=path.join(DATA,'pdfs');fs.mkdirSync(PDFS,{recursive:true});
/* أنواع الملفات المسموحة: الامتداد -> النوع / الـ MIME / أقصى حجم بالميجا */
const FT={pdf:{type:'pdf',mime:'application/pdf',mb:50},
 pptx:{type:'pptx',mime:'application/vnd.openxmlformats-officedocument.presentationml.presentation',mb:50},ppt:{type:'pptx',mime:'application/vnd.ms-powerpoint',mb:50},
 mp3:{type:'audio',mime:'audio/mpeg',mb:200},m4a:{type:'audio',mime:'audio/mp4',mb:200},aac:{type:'audio',mime:'audio/aac',mb:200},wav:{type:'audio',mime:'audio/wav',mb:200},ogg:{type:'audio',mime:'audio/ogg',mb:200},webm:{type:'audio',mime:'audio/webm',mb:200},
 opus:{type:'audio',mime:'audio/ogg',mb:200},oga:{type:'audio',mime:'audio/ogg',mb:200},weba:{type:'audio',mime:'audio/webm',mb:200},flac:{type:'audio',mime:'audio/flac',mb:200},m4b:{type:'audio',mime:'audio/mp4',mb:200},mp2:{type:'audio',mime:'audio/mpeg',mb:200},mpga:{type:'audio',mime:'audio/mpeg',mb:200},
 amr:{type:'audio',mime:'audio/amr',mb:200},'3gp':{type:'audio',mime:'audio/3gpp',mb:200},'3ga':{type:'audio',mime:'audio/3gpp',mb:200},wma:{type:'audio',mime:'audio/x-ms-wma',mb:200},aiff:{type:'audio',mime:'audio/aiff',mb:200},aif:{type:'audio',mime:'audio/aiff',mb:200},mka:{type:'audio',mime:'audio/x-matroska',mb:200},caf:{type:'audio',mime:'audio/x-caf',mb:200},
 mp4:{type:'video',mime:'video/mp4',mb:300},m4v:{type:'video',mime:'video/mp4',mb:300},
 jpg:{type:'image',mime:'image/jpeg',mb:15},jpeg:{type:'image',mime:'image/jpeg',mb:15},png:{type:'image',mime:'image/png',mb:15},gif:{type:'image',mime:'image/gif',mb:15},webp:{type:'image',mime:'image/webp',mb:15}};
const DEF={pdf:'ملف PDF',pptx:'عرض تقديمي',audio:'تسجيل صوتي',image:'صورة',video:'فيديو'};
/* فحص أول بايتات الملف عشان نتأكد إنه فعلاً من النوع اللي امتداده كده */
const at=(b,o,a)=>a.every((v,i)=>b[o+i]===v),asc=x=>[...x].map(c=>c.charCodeAt(0));
const mpeg=b=>at(b,0,asc('ID3'))||(b[0]===0xFF&&(b[1]&0xE0)===0xE0);
const MAGIC={pdf:b=>at(b,0,asc('%PDF-')),pptx:b=>at(b,0,[0x50,0x4B,3,4]),ppt:b=>at(b,0,[0xD0,0xCF,0x11,0xE0,0xA1,0xB1,0x1A,0xE1]),
 mp3:mpeg,aac:mpeg,mp2:mpeg,mpga:mpeg,m4a:b=>at(b,4,asc('ftyp')),m4b:b=>at(b,4,asc('ftyp')),'3gp':b=>at(b,4,asc('ftyp')),'3ga':b=>at(b,4,asc('ftyp')),
 opus:b=>at(b,0,asc('OggS')),oga:b=>at(b,0,asc('OggS')),weba:b=>at(b,0,[0x1A,0x45,0xDF,0xA3]),mka:b=>at(b,0,[0x1A,0x45,0xDF,0xA3]),flac:b=>at(b,0,asc('fLaC'))||mpeg(b),amr:b=>at(b,0,asc('#!AMR')),
 wma:b=>at(b,0,[0x30,0x26,0xB2,0x75,0x8E,0x66,0xCF,0x11]),aiff:b=>at(b,0,asc('FORM'))&&at(b,8,asc('AIF')),aif:b=>at(b,0,asc('FORM'))&&at(b,8,asc('AIF')),caf:b=>at(b,0,asc('caff')),mp4:b=>at(b,4,asc('ftyp')),m4v:b=>at(b,4,asc('ftyp')),wav:b=>at(b,0,asc('RIFF'))&&at(b,8,asc('WAVE')),ogg:b=>at(b,0,asc('OggS')),webm:b=>at(b,0,[0x1A,0x45,0xDF,0xA3]),
 jpg:b=>at(b,0,[0xFF,0xD8,0xFF]),jpeg:b=>at(b,0,[0xFF,0xD8,0xFF]),png:b=>at(b,0,[0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A]),gif:b=>at(b,0,asc('GIF8')),webp:b=>at(b,0,asc('RIFF'))&&at(b,8,asc('WEBP'))};
const extOf=n=>path.extname(String(n||'')).slice(1).toLowerCase();
const upl=multer({storage:multer.diskStorage({destination:PDFS,filename:(q,f,cb)=>cb(null,crypto.randomBytes(12).toString('hex')+'.'+extOf(f.originalname))}),limits:{fileSize:300*1024*1024},fileFilter:(q,f,cb)=>cb(FT[extOf(f.originalname)]?null:new Error('TYPE'),true)});
const who=q=>{try{const t=jwt.verify(q.cookies.t,SECRET),u=db.prepare('SELECT id,name,role,banned,last_seen FROM users WHERE id=?').get(t.id);if(!u||u.banned)return null;touch(u);return u}catch{return null}};
app.get('/api/lib',wrap((q,r)=>{const p=num(q.query.parent,0,0,1e9),u=who(q),adm=!!u&&u.role==='admin',trail=[];let c=p,g=0;
 while(c&&g++<20){const f=db.prepare('SELECT id,parent,title FROM folders WHERE id=?').get(c);if(!f)break;trail.unshift({id:f.id,title:f.title});c=f.parent}
 if(p&&!trail.length)return r.status(404).json({error:'القسم مش موجود'});
 const folders=db.prepare('SELECT f.id,f.title,(SELECT COUNT(*) FROM folders WHERE parent=f.id) AS sub,(SELECT COUNT(*) FROM items WHERE folder=f.id) AS files FROM folders f WHERE f.parent=? ORDER BY f.pos,f.id').all(p);
 const items=p?db.prepare('SELECT i.id,i.type,i.title,i.file,i.url,i.allow_dl,i.exam_id,'+PUB('e')+' AS published,e.publish_at,e.minutes,(SELECT COUNT(*) FROM questions WHERE exam_id=e.id) AS qn FROM items i LEFT JOIN exams e ON e.id=i.exam_id WHERE i.folder=? ORDER BY i.pos,i.id').all(p).filter(i=>i.type!=='exam'||adm||i.published):[];
 r.json({path:trail,folders,items})}));
/* كل الملفات (PDF / صوت / فيديو / صور / عروض) في مكان واحد مع مسار القسم، علشان الطالب يوصل للملف من غير ما يدوّر في الأقسام */
app.get('/api/files',wrap((q,r)=>{const t=str(q.query.type,10),k=str(q.query.q,60).replace(/[%_]/g,''),lim=num(q.query.limit,40,1,100),off=num(q.query.offset,0,0,1e6);
 const types=['pdf','audio','video','image','pptx'],w=["i.type<>'exam'"],a=[];
 if(types.includes(t)){w.push('i.type=?');a.push(t)}
 if(k.length>=2){w.push('(i.title LIKE ? OR f.title LIKE ?)');a.push('%'+k+'%','%'+k+'%')}
 const from=' FROM items i LEFT JOIN folders f ON f.id=i.folder WHERE '+w.join(' AND '),memo={};
 const trail=id=>{if(memo[id]!==undefined)return memo[id];const out=[];let c=id,g=0;while(c&&g++<20){const f=db.prepare('SELECT parent,title FROM folders WHERE id=?').get(c);if(!f)break;out.unshift(f.title);c=f.parent}return memo[id]=out.join(' › ')};
 const total=db.prepare('SELECT COUNT(*) c'+from).get(...a).c,counts={};
 db.prepare("SELECT type,COUNT(*) c FROM items WHERE type<>'exam' GROUP BY type").all().forEach(x=>{counts[x.type]=x.c});
 const items=db.prepare('SELECT i.id,i.type,i.title,i.file,i.url,i.allow_dl,i.folder'+from+' ORDER BY i.id DESC LIMIT ? OFFSET ?').all(...a,lim,off).map(x=>({...x,path:trail(x.folder)}));
 r.json({items,total,counts})}));
app.get('/files/:name',auth,wrap((q,r)=>{const n=q.params.name,m=/^[a-f0-9]{24}\.([a-z0-9]+)$/.exec(n),ft=m&&FT[m[1]],it=ft&&db.prepare('SELECT title,allow_dl FROM items WHERE file=?').get(n);
 if(!it)return r.status(404).send('الملف مش موجود');
 if((q.query.dl||ft.type==='pptx')&&it.allow_dl===0&&q.u.role!=='admin')return r.status(403).send('التحميل غير متاح لهذا الملف');
 if(ft.type==='pdf')r.removeHeader('Content-Security-Policy');else r.set('Content-Security-Policy',"default-src 'none'; sandbox");
 const nm=encodeURIComponent((it.title||'file').replace(/[\\/:*?"<>|\r\n]/g,'_')).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16));
 r.type(ft.mime).set('Content-Disposition',(q.query.dl||ft.type==='pptx')?`attachment; filename*=UTF-8''${nm}.${m[1]}`:'inline').sendFile(path.join(PDFS,n))}));
app.post('/api/admin/folders',auth,admin,wrap((q,r)=>{const t=str(q.body.title,100),p=num(q.body.parent,0,0,1e9);if(!t)return r.status(400).json({error:'اكتب اسم القسم'});
 if(p&&!db.prepare('SELECT 1 FROM folders WHERE id=?').get(p))return r.status(404).json({error:'القسم الأب مش موجود'});
 r.json({id:db.prepare('INSERT INTO folders(parent,title,pos) VALUES(?,?,?)').run(p,t,Date.now()).lastInsertRowid})}));
app.put('/api/admin/folders/:id',auth,admin,wrap((q,r)=>{const t=str(q.body.title,100);if(!t)return r.status(400).json({error:'اكتب الاسم'});db.prepare('UPDATE folders SET title=? WHERE id=?').run(t,q.params.id);r.json({ok:1})}));
app.delete('/api/admin/folders/:id',auth,admin,wrap((q,r)=>{const ids=[];(function col(i,d){if(d>20)return;ids.push(i);db.prepare('SELECT id FROM folders WHERE parent=?').all(i).forEach(x=>col(x.id,d+1))})(+q.params.id,0);
 ids.forEach(i=>{db.prepare('SELECT file FROM items WHERE folder=? AND file IS NOT NULL').all(i).forEach(x=>fs.unlink(path.join(PDFS,x.file),()=>{}));db.prepare('DELETE FROM items WHERE folder=?').run(i);db.prepare('DELETE FROM folders WHERE id=?').run(i)});r.json({ok:1,deleted:ids.length})}));
const upHandler=(q,r,n)=>upl.single('file')(q,r,e=>e?r.status(400).json({error:e.code==='LIMIT_FILE_SIZE'?'الملف أكبر من 300 ميجا':e.message==='TYPE'?'نوع الملف مش مدعوم (PDF / PPTX / أي صيغة صوت / فيديو MP4 / صور)':'تعذر رفع الملف'}):n());
const saveFile=wrap((q,r)=>{
 if(!q.file)return r.status(400).json({error:'اختار ملف'});
 const bad=m=>{fs.unlink(q.file.path,()=>{});return r.status(400).json({error:m})},ext=extOf(q.file.filename),ft=FT[ext];
 if(!db.prepare('SELECT 1 FROM folders WHERE id=?').get(q.params.id))return bad('القسم مش موجود');
 if(q.file.size>ft.mb*1048576)return bad('الملف أكبر من '+ft.mb+' ميجا (الحد الأقصى للنوع ده)');
 const fd=fs.openSync(q.file.path,'r'),b=Buffer.alloc(16);fs.readSync(fd,b,0,16,0);fs.closeSync(fd);if(!MAGIC[ext](b))return bad('محتوى الملف مش مطابق لنوعه');
 db.prepare('INSERT INTO items(folder,type,title,file,pos) VALUES(?,?,?,?,?)').run(q.params.id,ft.type,str(q.body.title,150)||DEF[ft.type],q.file.filename,Date.now());r.json({ok:1,type:ft.type})});
app.post('/api/admin/folders/:id/file',auth,admin,upHandler,saveFile);
app.post('/api/admin/folders/:id/pdf',auth,admin,upHandler,saveFile); // توافق مع الواجهة القديمة
/* ===== رفع الملفات الكبيرة على أجزاء (Chunked + Resumable): لو النت قطع بيكمّل من مكان ما وقف بدل ما يفشل ===== */
const TMP=path.join(DATA,'tmp-uploads');fs.mkdirSync(TMP,{recursive:true});
const CHUNK=4*1048576,validId=id=>/^[0-9a-f]{24}$/.test(String(id));
const upMeta=id=>{try{return validId(id)?JSON.parse(fs.readFileSync(path.join(TMP,id+'.json'),'utf8')):null}catch{return null}};
const upSize=id=>{try{return validId(id)?fs.statSync(path.join(TMP,id+'.part')).size:-1}catch{return -1}};
const upDrop=id=>{fs.unlink(path.join(TMP,id+'.part'),()=>{});fs.unlink(path.join(TMP,id+'.json'),()=>{})};
const upSweep=()=>{try{const lim=Date.now()-48*3600e3;fs.readdirSync(TMP).forEach(n=>{const f=path.join(TMP,n);try{if(fs.statSync(f).mtimeMs<lim)fs.unlinkSync(f)}catch{}})}catch{}};
upSweep();{const t=setInterval(upSweep,6*3600e3);if(t&&t.unref)t.unref()}
const noUp=r=>r.status(404).json({error:'الرفع ده مش موجود (ممكن يكون انتهى أو اتمسح)، ابدأ الرفع من جديد'});
app.post('/api/admin/uploads',auth,admin,wrap((q,r)=>{const name=str(q.body.name,200),ext=extOf(name),ft=FT[ext],size=num(q.body.size,0,0,1e12),folder=num(q.body.folder,0,0,1e9);
 if(!ft)return r.status(400).json({error:'نوع الملف مش مدعوم (PDF / PPTX / أي صيغة صوت / فيديو MP4 / صور)'});
 if(!size)return r.status(400).json({error:'الملف فاضي'});
 if(size>ft.mb*1048576)return r.status(400).json({error:'الملف أكبر من '+ft.mb+' ميجا (الحد الأقصى للنوع ده)'});
 if(!db.prepare('SELECT 1 FROM folders WHERE id=?').get(folder))return r.status(404).json({error:'القسم مش موجود'});
 try{const st=fs.statfsSync(DATA);if(st.bavail*st.bsize<size+64*1048576)return r.status(507).json({error:'مساحة التخزين على السيرفر مش كفاية للملف ده، زوّد مساحة الـ Volume أو امسح ملفات قديمة'})}catch{}
 const id=crypto.randomBytes(12).toString('hex');fs.writeFileSync(path.join(TMP,id+'.part'),'');
 fs.writeFileSync(path.join(TMP,id+'.json'),JSON.stringify({name,ext,size,folder,title:str(q.body.title,150)}));r.json({id,chunk:CHUNK})}));
app.get('/api/admin/uploads/:id',auth,admin,wrap((q,r)=>{const m=upMeta(q.params.id);if(!m||m.done)return noUp(r);r.json({received:Math.max(0,upSize(q.params.id)),size:m.size,chunk:CHUNK})}));
app.put('/api/admin/uploads/:id',auth,admin,express.raw({type:()=>true,limit:'8mb'}),wrap((q,r)=>{const id=q.params.id,m=upMeta(id),rec=upSize(id);if(!m||m.done||rec<0)return noUp(r);
 const b=q.body,off=num(q.query.offset,-1,-1,1e13);if(!Buffer.isBuffer(b)||!b.length)return r.status(400).json({error:'جزء فاضي'});
 if(off!==rec)return r.status(409).json({error:'الجزء مش في مكانه',received:rec});
 if(rec+b.length>m.size)return r.status(400).json({error:'حجم الملف أكبر من المتوقع'});
 try{fs.appendFileSync(path.join(TMP,id+'.part'),b)}catch(e){return r.status(e.code==='ENOSPC'?507:500).json({error:e.code==='ENOSPC'?'مساحة التخزين على السيرفر امتلت':'تعذر حفظ الجزء، حاول تاني'})}
 r.json({received:rec+b.length})}));
app.post('/api/admin/uploads/:id/finish',auth,admin,wrap((q,r)=>{const id=q.params.id,m=upMeta(id);if(!m)return noUp(r);if(m.done)return r.json({ok:1,type:m.type});
 const rec=upSize(id);if(rec!==m.size)return r.status(409).json({error:'الرفع لسه ما اكتملش',received:Math.max(0,rec)});
 const ft=FT[m.ext],bad=msg=>{upDrop(id);return r.status(400).json({error:msg})};
 if(!db.prepare('SELECT 1 FROM folders WHERE id=?').get(m.folder))return bad('القسم اتحذف أثناء الرفع');
 const f=path.join(TMP,id+'.part'),fd=fs.openSync(f,'r'),b=Buffer.alloc(16);fs.readSync(fd,b,0,16,0);fs.closeSync(fd);if(!MAGIC[m.ext](b))return bad('محتوى الملف مش مطابق لنوعه');
 const fn=crypto.randomBytes(12).toString('hex')+'.'+m.ext;fs.renameSync(f,path.join(PDFS,fn));
 db.prepare('INSERT INTO items(folder,type,title,file,pos) VALUES(?,?,?,?,?)').run(m.folder,ft.type,m.title||DEF[ft.type],fn,Date.now());
 fs.writeFileSync(path.join(TMP,id+'.json'),JSON.stringify({...m,done:1,type:ft.type}));r.json({ok:1,type:ft.type})}));
app.delete('/api/admin/uploads/:id',auth,admin,wrap((q,r)=>{const m=upMeta(q.params.id);if(m&&!m.done)upDrop(q.params.id);r.json({ok:1})}));
app.post('/api/admin/folders/:id/exam',auth,admin,wrap((q,r)=>{const e=db.prepare('SELECT id,title FROM exams WHERE id=?').get(num(q.body.exam_id,0,0,1e9));
 if(!e||!db.prepare('SELECT 1 FROM folders WHERE id=?').get(q.params.id))return r.status(404).json({error:'الامتحان أو القسم مش موجود'});
 if(db.prepare("SELECT 1 FROM items WHERE folder=? AND type='exam' AND exam_id=?").get(q.params.id,e.id))return r.status(400).json({error:'الامتحان ده مضاف في القسم بالفعل'});
 db.prepare('INSERT INTO items(folder,type,title,exam_id,pos) VALUES(?,?,?,?,?)').run(q.params.id,'exam',e.title,e.id,Date.now());r.json({ok:1})}));
const ytId=u=>{u=String(u||'').trim();let m=/^https?:\/\/(?:www\.|m\.)?youtube\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/)([A-Za-z0-9_-]{11})/.exec(u)||/^https?:\/\/youtu\.be\/([A-Za-z0-9_-]{11})/.exec(u);return m?m[1]:null};
app.post('/api/admin/folders/:id/link',auth,admin,wrap((q,r)=>{const id=ytId(q.body.url);if(!id)return r.status(400).json({error:'الرابط لازم يكون رابط فيديو يوتيوب صحيح'});
 if(!db.prepare('SELECT 1 FROM folders WHERE id=?').get(q.params.id))return r.status(404).json({error:'القسم مش موجود'});
 db.prepare('INSERT INTO items(folder,type,title,url,pos) VALUES(?,?,?,?,?)').run(q.params.id,'video',str(q.body.title,150)||'فيديو','yt:'+id,Date.now());r.json({ok:1})}));
/* حفظ ترتيب جديد لعناصر من نفس النوع في قسم واحد (بيتحطوا في نفس الأماكن اللي كانوا واخدينها) */
app.post('/api/admin/items/order',auth,admin,wrap((q,r)=>{const ids=(Array.isArray(q.body.ids)?q.body.ids:[]).map(Number).filter(Number.isInteger);
 if(ids.length<2||ids.length>500||new Set(ids).size!==ids.length)return r.status(400).json({error:'ترتيب غير صحيح'});
 const get=db.prepare('SELECT id,folder FROM items WHERE id=?'),rows=ids.map(i=>get.get(i));
 if(rows.some(x=>!x)||new Set(rows.map(x=>x.folder)).size!==1)return r.status(400).json({error:'العناصر لازم تكون في نفس القسم'});
 const all=db.prepare('SELECT id FROM items WHERE folder=? ORDER BY pos,id').all(rows[0].folder).map(x=>x.id),set=new Set(ids),out=all.slice();let n=0;
 all.forEach((x,k)=>{if(set.has(x))out[k]=ids[n++]});
 const up=db.prepare('UPDATE items SET pos=? WHERE id=?');db.transaction(()=>out.forEach((x,k)=>up.run(k+1,x)))();r.json({ok:1})}));
/* ترتيب الملفات: نقل عنصر لفوق/تحت وسط العناصر من نفس النوع في نفس القسم */
app.post('/api/admin/items/:id/move',auth,admin,wrap((q,r)=>{const it=db.prepare('SELECT id,folder,type FROM items WHERE id=?').get(q.params.id);if(!it)return r.status(404).json({error:'العنصر مش موجود'});
 const d=+q.body.dir<0?-1:1,all=db.prepare('SELECT id,type FROM items WHERE folder=? ORDER BY pos,id').all(it.folder),i=all.findIndex(x=>x.id===it.id);let j=i+d;while(j>=0&&j<all.length&&all[j].type!==it.type)j+=d;
 if(j>=0&&j<all.length){[all[i],all[j]]=[all[j],all[i]];const up=db.prepare('UPDATE items SET pos=? WHERE id=?');db.transaction(()=>all.forEach((x,k)=>up.run(k+1,x.id)))()}
 r.json({ok:1})}));
app.put('/api/admin/items/:id/dl',auth,admin,wrap((q,r)=>{db.prepare('UPDATE items SET allow_dl=? WHERE id=?').run(q.body.on?1:0,q.params.id);r.json({ok:1})}));
app.delete('/api/admin/items/:id',auth,admin,wrap((q,r)=>{const i=db.prepare('SELECT * FROM items WHERE id=?').get(q.params.id);if(i&&i.file)fs.unlink(path.join(PDFS,i.file),()=>{});db.prepare('DELETE FROM items WHERE id=?').run(q.params.id);r.json({ok:1})}));

/* ===== لوحة المدير: إحصائيات / مستخدمين / نتائج / إعدادات / نسخ احتياطي ===== */
const cnt=(sql,...a)=>db.prepare(sql).get(...a).c;
const csvCell=v=>{v=String(v==null?'':v);if(/^[=+\-@]/.test(v))v="'"+v;return '"'+v.replace(/"/g,'""')+'"'};
app.get('/api/admin/stats',auth,admin,wrap((q,r)=>{
 const n=Date.now(),day=864e5;
 const users={total:cnt('SELECT COUNT(*) c FROM users'),admins:cnt("SELECT COUNT(*) c FROM users WHERE role='admin'"),banned:cnt('SELECT COUNT(*) c FROM users WHERE banned=1'),online:cnt('SELECT COUNT(*) c FROM users WHERE last_seen>?',n-300000),week:cnt('SELECT COUNT(*) c FROM users WHERE created>?',n-7*day)};
 users.students=users.total-users.admins;
 const rows=db.prepare('SELECT a.score,a.total,a.finished,e.pass_pct FROM attempts a JOIN exams e ON e.id=a.exam_id WHERE IFNULL(a.pending,0)=0').all();
 let fin=0,pass=0,sum=0;rows.forEach(x=>{if(x.finished&&x.total){fin++;const p=x.score/x.total*100;sum+=p;if(p>=x.pass_pct)pass++}});
 const attempts={total:rows.length,finished:fin,active:rows.filter(x=>!x.finished).length,passRate:fin?Math.round(pass/fin*100):0,avg:fin?Math.round(sum/fin):0};
 const exams={total:cnt('SELECT COUNT(*) c FROM exams'),published:cnt('SELECT COUNT(*) c FROM exams e WHERE '+PUB('e')),questions:cnt('SELECT COUNT(*) c FROM questions')};
 const files={};db.prepare("SELECT type,COUNT(*) c FROM items WHERE type!='exam' GROUP BY type").all().forEach(x=>files[x.type]=x.c);
 let bytes=0;try{fs.readdirSync(PDFS).forEach(f=>{try{bytes+=fs.statSync(path.join(PDFS,f)).size}catch{}})}catch{}
 const daily=(sql,col)=>{const o=Array(7).fill(0);db.prepare(sql).all(n-7*day).forEach(x=>{const i=6-Math.floor((n-x[col])/day);if(i>=0&&i<7)o[i]++});return o};
 r.json({users,attempts,exams,files,bytes,folders:cnt('SELECT COUNT(*) c FROM folders'),
  daily:{users:daily('SELECT created FROM users WHERE created>?','created'),attempts:daily('SELECT started FROM attempts WHERE started>?','started')},
  recentUsers:db.prepare('SELECT id,name,email,created,last_seen FROM users ORDER BY id DESC LIMIT 8').all(),
  recentAttempts:db.prepare('SELECT u.name,e.title,a.score,a.total,a.finished FROM attempts a JOIN users u ON u.id=a.user_id JOIN exams e ON e.id=a.exam_id ORDER BY a.id DESC LIMIT 8').all()})}));
app.get('/api/admin/users',auth,admin,wrap((q,r)=>{const s='%'+str(q.query.q,60).replace(/[%_]/g,'')+'%';
 r.json(db.prepare("SELECT u.id,u.name,u.email,u.role,u.created,u.last_seen,u.banned,u.avatar,(SELECT COUNT(*) FROM attempts WHERE user_id=u.id) AS att,(SELECT ROUND(AVG(a.score*100.0/a.total)) FROM attempts a WHERE a.user_id=u.id AND a.finished IS NOT NULL AND a.total>0 AND IFNULL(a.pending,0)=0) AS avg FROM users u WHERE u.name LIKE ? OR u.email LIKE ? ORDER BY u.id DESC LIMIT 3000").all(s,s))}));
app.get('/api/admin/users.csv',auth,admin,wrap((q,r)=>{const d=t=>t?new Date(t).toLocaleString('ar-EG'):'';
 const rows=db.prepare('SELECT name,email,role,created,last_seen,banned FROM users ORDER BY id').all();
 r.type('text/csv; charset=utf-8').set('Content-Disposition','attachment; filename="users.csv"').send('\ufeff'+['الاسم,الإيميل,الصلاحية,تاريخ التسجيل,آخر ظهور,موقوف'].concat(rows.map(x=>[x.name,x.email,x.role==='admin'?'مدير':'طالب',d(x.created),d(x.last_seen),x.banned?'نعم':''].map(csvCell).join(','))).join('\n'))}));
app.post('/api/admin/users',auth,admin,wrap((q,r)=>{const name=str(q.body.name,60),email=str(q.body.email,100).toLowerCase(),pw=String(q.body.password||''),role=q.body.role==='admin'?'admin':'student';
 if(!name||!/^\S+@\S+\.\S+$/.test(email)||pw.length<6)return r.status(400).json({error:'راجع البيانات (كلمة السر 6 أحرف على الأقل)'});
 try{r.json({id:db.prepare('INSERT INTO users(name,email,pass,role,created) VALUES(?,?,?,?,?)').run(name,email,bcrypt.hashSync(pw,10),role,Date.now()).lastInsertRowid})}catch{r.status(400).json({error:'الإيميل ده مسجّل قبل كده'})}}));
app.put('/api/admin/users/:id',auth,admin,wrap((q,r)=>{const id=+q.params.id,u=db.prepare('SELECT * FROM users WHERE id=?').get(id);if(!u)return r.status(404).json({error:'المستخدم مش موجود'});
 const name=str(q.body.name,60)||u.name,email=str(q.body.email,100).toLowerCase()||u.email,role=q.body.role==='admin'?'admin':'student',banned=q.body.banned?1:0,pw=String(q.body.password||'');
 if(!/^\S+@\S+\.\S+$/.test(email))return r.status(400).json({error:'الإيميل غير صحيح'});
 if(pw&&pw.length<6)return r.status(400).json({error:'كلمة السر 6 أحرف على الأقل'});
 if(id===q.u.id&&(role!=='admin'||banned))return r.status(400).json({error:'مينفعش تشيل صلاحية المدير من نفسك أو توقف حسابك'});
 if(u.email===ADMIN&&(role!=='admin'||banned))return r.status(400).json({error:'ده حساب المدير الأساسي ومينفعش يتوقف أو يتحوّل لطالب'});
 try{db.prepare('UPDATE users SET name=?,email=?,role=?,banned=? WHERE id=?').run(name,email,role,banned,id);if(pw)db.prepare('UPDATE users SET pass=? WHERE id=?').run(bcrypt.hashSync(pw,10),id);r.json({ok:1})}catch{r.status(400).json({error:'الإيميل ده مستخدم عند حد تاني'})}}));
app.delete('/api/admin/users/:id/avatar',auth,admin,wrap((q,r)=>{const u=db.prepare('SELECT avatar FROM users WHERE id=?').get(+q.params.id);if(u){rmAvatar(u);db.prepare('UPDATE users SET avatar=NULL WHERE id=?').run(+q.params.id)}r.json({ok:1})}));
app.delete('/api/admin/users/:id',auth,admin,wrap((q,r)=>{const id=+q.params.id,u=db.prepare('SELECT * FROM users WHERE id=?').get(id);if(!u)return r.status(404).json({error:'المستخدم مش موجود'});
 if(id===q.u.id||u.email===ADMIN)return r.status(400).json({error:'مينفعش تحذف الحساب ده'});rmAvatar(u);
 db.prepare('DELETE FROM attempts WHERE user_id=?').run(id);db.prepare('DELETE FROM users WHERE id=?').run(id);r.json({ok:1})}));
app.get('/api/admin/attempts',auth,admin,wrap((q,r)=>r.json(db.prepare('SELECT a.id,u.name,u.email,e.title,a.started,a.finished,a.score,a.total,a.switches,a.pending FROM attempts a JOIN users u ON u.id=a.user_id JOIN exams e ON e.id=a.exam_id ORDER BY a.id DESC LIMIT 500').all())));
app.delete('/api/admin/attempts/:id',auth,admin,wrap((q,r)=>{db.prepare('DELETE FROM attempts WHERE id=?').run(q.params.id);r.json({ok:1})}));
app.put('/api/admin/settings',auth,admin,wrap((q,r)=>{S.name=str(q.body.name,60)||'منصة الامتحانات';S.announce=str(q.body.announce,300);S.reg=q.body.reg?1:0;S.maint=q.body.maint?1:0;saveS();r.json({ok:1})}));
app.get('/api/admin/backup',auth,admin,wrap((q,r)=>{const f=path.join(DATA,'backup-'+Date.now()+'.db');db.exec("VACUUM INTO '"+f.replace(/'/g,"''")+"'");
 r.download(f,'exams-backup-'+new Date().toISOString().slice(0,10)+'.db',()=>fs.unlink(f,()=>{}))}));
app.post('/api/admin/exams/:id/duplicate',auth,admin,wrap((q,r)=>{const e=db.prepare('SELECT * FROM exams WHERE id=?').get(q.params.id);if(!e)return r.status(404).json({error:'الامتحان مش موجود'});
 const id=db.prepare('INSERT INTO exams(title,descr,minutes,pass_pct,tries,show_ans,published,opens,closes,code,cert_pct,max_sw,created) VALUES(?,?,?,?,?,?,0,?,?,?,?,?,?)').run(str(e.title+' (نسخة)',120),e.descr,e.minutes,e.pass_pct,e.tries,e.show_ans,e.opens,e.closes,e.code,e.cert_pct||null,e.max_sw||null,Date.now()).lastInsertRowid;
 const ins=db.prepare('INSERT INTO questions(exam_id,text,opts,correct,points,pos,expl) VALUES(?,?,?,?,?,?,?)');
 db.prepare('SELECT * FROM questions WHERE exam_id=? ORDER BY pos,id').all(e.id).forEach((x,i)=>ins.run(id,x.text,x.opts,x.correct,x.points,Date.now()+i,x.expl||null));r.json({id})}));
app.put('/api/admin/items/:id',auth,admin,wrap((q,r)=>{const t=str(q.body.title,150);if(!t)return r.status(400).json({error:'اكتب الاسم'});db.prepare('UPDATE items SET title=? WHERE id=?').run(t,q.params.id);r.json({ok:1})}));
app.get('/api/search',wrap((q,r)=>{const t=str(q.query.q,60).replace(/[%_]/g,''),u=who(q),adm=!!u&&u.role==='admin';if(t.length<2)return r.json({folders:[],items:[],exams:[]});const s='%'+t+'%';
 r.json({folders:db.prepare('SELECT id,title FROM folders WHERE title LIKE ? ORDER BY title LIMIT 20').all(s),
  items:db.prepare('SELECT i.id,i.type,i.title,i.file,i.url,i.allow_dl,i.folder,i.exam_id,'+PUB('e')+' AS published,f.title AS ftitle FROM items i LEFT JOIN exams e ON e.id=i.exam_id LEFT JOIN folders f ON f.id=i.folder WHERE i.title LIKE ? ORDER BY i.id DESC LIMIT 40').all(s).filter(i=>i.type!=='exam'||adm||i.published),
  exams:db.prepare('SELECT id,title,descr FROM exams e WHERE '+PUB('e')+' AND title LIKE ? ORDER BY id DESC LIMIT 20').all(s)})}));
/* ===== نسخ احتياطي تلقائي يومي (آخر 7 نسخ) على نفس الـ Volume ===== */
const BK=path.join(DATA,'backups');try{fs.mkdirSync(BK,{recursive:true})}catch{}
const bkList=()=>{try{return fs.readdirSync(BK).filter(f=>/^auto-\d{8}-\d{4}\.db$/.test(f)).map(f=>{const st=fs.statSync(path.join(BK,f));return{name:f,size:st.size,time:st.mtimeMs}}).sort((a,b)=>b.time-a.time)}catch{return[]}};
function autoBackup(){try{const l=bkList();if(l[0]&&Date.now()-l[0].time<22*3600*1000)return;
 const d=new Date(),p=n=>String(n).padStart(2,'0'),f=path.join(BK,'auto-'+d.getUTCFullYear()+p(d.getUTCMonth()+1)+p(d.getUTCDate())+'-'+p(d.getUTCHours())+p(d.getUTCMinutes())+'.db');
 db.exec("VACUUM INTO '"+f.replace(/'/g,"''")+"'");bkList().slice(7).forEach(x=>fs.unlink(path.join(BK,x.name),()=>{}));console.log('[backup] saved',path.basename(f))}catch(e){console.log('[backup] failed:',e.message)}}
setTimeout(autoBackup,60000);setInterval(autoBackup,3*3600*1000);
app.get('/api/admin/backups',auth,admin,wrap((q,r)=>r.json(bkList())));
app.get('/api/admin/backups/:name',auth,admin,wrap((q,r)=>{const n=q.params.name;if(!/^auto-\d{8}-\d{4}\.db$/.test(n)||!fs.existsSync(path.join(BK,n)))return r.status(404).json({error:'النسخة مش موجودة'});r.download(path.join(BK,n),n)}));
/* ===== بنك الأسئلة: أقسام ← محاضرات ← أسئلة تحت بعض + إحصائية الإجابات زي استفتاءات تليجرام ===== */
db.exec(`CREATE TABLE IF NOT EXISTS qfolders(id INTEGER PRIMARY KEY,parent INTEGER DEFAULT 0,title TEXT,pos INTEGER);
CREATE TABLE IF NOT EXISTS pq(id INTEGER PRIMARY KEY,folder INTEGER,text TEXT,opts TEXT,correct INTEGER,expl TEXT,pos INTEGER);
CREATE TABLE IF NOT EXISTS pq_votes(q INTEGER,user_id INTEGER,choice INTEGER,ts INTEGER,PRIMARY KEY(q,user_id));
CREATE INDEX IF NOT EXISTS pq_folder ON pq(folder);CREATE INDEX IF NOT EXISTS pq_votes_user ON pq_votes(user_id)`);
/* الإجابة الصح والإحصائية بتتبعت بس بعد ما الطالب يجاوب (أو للمدير) */
const pqShape=(x,mine,votes,reveal)=>{const o=JSON.parse(x.opts),res={id:x.id,text:x.text,opts:o,my:mine==null?null:mine};
 if(reveal||mine!=null){const counts=o.map(()=>0);(votes||[]).forEach(v=>{if(v.choice>=0&&v.choice<counts.length)counts[v.choice]=v.c});res.correct=x.correct;res.counts=counts;res.total=counts.reduce((a,b)=>a+b,0);res.expl=x.expl||''}return res};
const pqParse=b=>{const t=str(b.text,500),o=(Array.isArray(b.opts)?b.opts:[]).map(v=>str(v,200)).filter(Boolean),c=num(b.correct,-1,-1,9);return(!t||o.length<2||o.length>6||c<0||c>=o.length)?null:{t,o,c,e:str(b.expl,600)}};
app.get('/api/qb',wrap((q,r)=>{const p=num(q.query.parent,0,0,1e9),u=who(q),adm=!!u&&u.role==='admin',trail=[];let c=p,g=0;
 while(c&&g++<20){const f=db.prepare('SELECT id,parent,title FROM qfolders WHERE id=?').get(c);if(!f)break;trail.unshift({id:f.id,title:f.title});c=f.parent}
 if(p&&!trail.length)return r.status(404).json({error:'القسم مش موجود'});
 const folders=db.prepare('SELECT f.id,f.title,(SELECT COUNT(*) FROM qfolders WHERE parent=f.id) AS sub,(SELECT COUNT(*) FROM pq WHERE folder=f.id) AS qn FROM qfolders f WHERE f.parent=? ORDER BY f.pos,f.id').all(p);
 const total=p?db.prepare('SELECT COUNT(*) c FROM pq WHERE folder=?').get(p).c:0;let questions=[];
 if(p&&u){const vs={},mine={};db.prepare('SELECT q,choice,COUNT(*) c FROM pq_votes WHERE q IN (SELECT id FROM pq WHERE folder=?) GROUP BY q,choice').all(p).forEach(v=>{(vs[v.q]=vs[v.q]||[]).push(v)});
  db.prepare('SELECT q,choice FROM pq_votes WHERE user_id=? AND q IN (SELECT id FROM pq WHERE folder=?)').all(u.id,p).forEach(v=>{mine[v.q]=v.choice});
  questions=db.prepare('SELECT * FROM pq WHERE folder=? ORDER BY pos,id').all(p).map(x=>pqShape(x,mine[x.id],vs[x.id],adm))}
 r.json({path:trail,folders,questions,total,login:!!u})}));
/* تصدير بنك الأسئلة (قسم كامل بكل أقسامه الفرعية) لتحميله PDF. الإجابات والشرح بتتبعت بس لو الطالب طلب النسخة اللي فيها إجابات */
app.get('/api/qb/:id/export',auth,wrap((q,r)=>{const id=num(q.params.id,0,0,1e9),ans=q.query.ans==='1',root=id?db.prepare('SELECT id,title FROM qfolders WHERE id=?').get(id):{id:0,title:'بنك الأسئلة'};
 if(!root)return r.status(404).json({error:'القسم مش موجود'});const groups=[];let total=0;
 (function walk(f,trail,d){if(d>20||total>3000)return;const qs=db.prepare('SELECT text,opts,correct,expl FROM pq WHERE folder=? ORDER BY pos,id').all(f.id);
  if(qs.length){total+=qs.length;groups.push({title:trail.join(' › '),qs:qs.map(x=>({text:x.text,opts:JSON.parse(x.opts),...(ans?{correct:x.correct,expl:x.expl||''}:{})}))})}
  db.prepare('SELECT id,title FROM qfolders WHERE parent=? ORDER BY pos,id').all(f.id).forEach(c=>walk(c,[...trail,c.title],d+1))})(root,id?[root.title]:[],0);
 r.json({title:root.title,total,ans,groups})}));
app.post('/api/pq/:id/answer',auth,wrap((q,r)=>{const x=db.prepare('SELECT * FROM pq WHERE id=?').get(q.params.id);if(!x)return r.status(404).json({error:'السؤال مش موجود'});
 const c=num(q.body.choice,-1,-1,99);if(c<0||c>=JSON.parse(x.opts).length)return r.status(400).json({error:'اختار إجابة'});
 const adm=q.u.role==='admin';if(!adm)db.prepare('INSERT OR IGNORE INTO pq_votes(q,user_id,choice,ts) VALUES(?,?,?,?)').run(x.id,q.u.id,c,Date.now());
 const mine=adm?c:db.prepare('SELECT choice FROM pq_votes WHERE q=? AND user_id=?').get(x.id,q.u.id).choice;
 r.json(pqShape(x,mine,db.prepare('SELECT choice,COUNT(*) c FROM pq_votes WHERE q=? GROUP BY choice').all(x.id),true))}));
app.post('/api/admin/qfolders',auth,admin,wrap((q,r)=>{const t=str(q.body.title,100),p=num(q.body.parent,0,0,1e9);if(!t)return r.status(400).json({error:'اكتب الاسم'});
 if(p&&!db.prepare('SELECT 1 FROM qfolders WHERE id=?').get(p))return r.status(404).json({error:'القسم الأب مش موجود'});
 r.json({id:db.prepare('INSERT INTO qfolders(parent,title,pos) VALUES(?,?,?)').run(p,t,Date.now()).lastInsertRowid})}));
app.put('/api/admin/qfolders/:id',auth,admin,wrap((q,r)=>{const t=str(q.body.title,100);if(!t)return r.status(400).json({error:'اكتب الاسم'});db.prepare('UPDATE qfolders SET title=? WHERE id=?').run(t,q.params.id);r.json({ok:1})}));
app.delete('/api/admin/qfolders/:id',auth,admin,wrap((q,r)=>{const ids=[];(function col(i,d){if(d>20)return;ids.push(i);db.prepare('SELECT id FROM qfolders WHERE parent=?').all(i).forEach(x=>col(x.id,d+1))})(+q.params.id,0);
 ids.forEach(i=>{db.prepare('DELETE FROM pq_votes WHERE q IN (SELECT id FROM pq WHERE folder=?)').run(i);db.prepare('DELETE FROM pq WHERE folder=?').run(i);db.prepare('DELETE FROM qfolders WHERE id=?').run(i)});r.json({ok:1,deleted:ids.length})}));
app.post('/api/admin/qfolders/:id/questions',auth,admin,wrap((q,r)=>{if(!db.prepare('SELECT 1 FROM qfolders WHERE id=?').get(q.params.id))return r.status(404).json({error:'القسم مش موجود'});
 const v=pqParse(q.body);if(!v)return r.status(400).json({error:'اكتب السؤال وخيارين على الأقل وحدد الإجابة الصح'});
 db.prepare('INSERT INTO pq(folder,text,opts,correct,expl,pos) VALUES(?,?,?,?,?,?)').run(q.params.id,v.t,JSON.stringify(v.o),v.c,v.e||null,Date.now());r.json({ok:1})}));
/* استيراد أسئلة كتير مرة واحدة — كل سطر: السؤال | خيار 1 | خيار 2 | ... | رقم الإجابة الصح  (اختياري: ## شرح الإجابة في آخر السطر) */
app.post('/api/admin/qfolders/:id/import',auth,admin,wrap((q,r)=>{if(!db.prepare('SELECT 1 FROM qfolders WHERE id=?').get(q.params.id))return r.status(404).json({error:'القسم مش موجود'});
 let ok=0,bad=0;const ins=db.prepare('INSERT INTO pq(folder,text,opts,correct,expl,pos) VALUES(?,?,?,?,?,?)');
 String(q.body.text||'').split('\n').forEach(l=>{if(!l.trim())return;const [main,...ex]=l.split('##'),p=main.split('|').map(x=>x.trim()),c=parseInt(p[p.length-1],10),o=p.slice(1,-1).filter(Boolean);
  if(!p[0]||o.length<2||o.length>6||!(c>=1&&c<=o.length)){bad++;return}ins.run(q.params.id,str(p[0],500),JSON.stringify(o.map(x=>str(x,200))),c-1,str(ex.join('##'),600)||null,Date.now()+ok);ok++});r.json({ok,bad})}));
app.put('/api/admin/pq/:id',auth,admin,wrap((q,r)=>{const x=db.prepare('SELECT * FROM pq WHERE id=?').get(q.params.id);if(!x)return r.status(404).json({error:'السؤال مش موجود'});
 const v=pqParse(q.body);if(!v)return r.status(400).json({error:'اكتب السؤال وخيارين على الأقل وحدد الإجابة الصح'});
 const n=db.prepare('SELECT COUNT(*) c FROM pq_votes WHERE q=?').get(x.id).c;
 if(n&&(JSON.stringify(v.o)!==x.opts||v.c!==x.correct))return r.status(409).json({error:'فيه '+n+' طالب جاوبوا السؤال ده. اضغط "🔄 تصفير الإجابات" الأول وبعدها عدّل الخيارات أو الإجابة الصح (نص السؤال والشرح تقدر تعدّلهم في أي وقت).'});
 db.prepare('UPDATE pq SET text=?,opts=?,correct=?,expl=? WHERE id=?').run(v.t,JSON.stringify(v.o),v.c,v.e||null,x.id);r.json({ok:1})}));
app.delete('/api/admin/pq/:id',auth,admin,wrap((q,r)=>{db.prepare('DELETE FROM pq_votes WHERE q=?').run(q.params.id);db.prepare('DELETE FROM pq WHERE id=?').run(q.params.id);r.json({ok:1})}));
app.post('/api/admin/pq/:id/reset',auth,admin,wrap((q,r)=>{r.json({ok:1,cleared:db.prepare('DELETE FROM pq_votes WHERE q=?').run(q.params.id).changes})}));

app.use((e,q,r,n)=>e&&e.status===413?r.status(413).json({error:'الصورة أو الطلب كبير قوي'}):r.status(400).json({error:'خطأ في الطلب'}));
/* تشخيص التخزين: بيطبع في Railway Logs هل الـ Volume متوصل فعلًا ولا لأ */
try{const mk=path.join(DATA,'.first-boot'),first=!fs.existsSync(mk);if(first)fs.writeFileSync(mk,String(Date.now()));
console.log('[storage] DATA='+DATA+' | volume mounted='+(fs.statSync(DATA).dev!==fs.statSync('/').dev)+' | first boot here='+first+' | users='+db.prepare('SELECT COUNT(*) c FROM users').get().c)}catch(e){console.log('[storage] check failed:',e.message)}
app.listen(process.env.PORT||3000,()=>console.log('المنصة شغالة')).requestTimeout=15*60000;
