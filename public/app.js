const $=s=>document.querySelector(s),esc=s=>String(s??"").replace(/[&<>"']/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[m]));
/* ===== رفع على أجزاء (4 ميجا) مع إعادة محاولة تلقائية وإكمال من مكان الوقوف: بيحل مشكلة فشل الملفات الكبيرة ===== */
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function putChunk(u,blob,onp,reg){return new Promise((res,rej)=>{const x=new XMLHttpRequest();x.open("PUT",u);x.withCredentials=true;x.timeout=300000;x.setRequestHeader("Content-Type","application/octet-stream");if(reg)reg(x);
 x.upload.onprogress=e=>{if(e.lengthComputable)onp(e.loaded)};
 x.onload=()=>{let d={};try{d=JSON.parse(x.responseText)}catch(e){}res({st:x.status,d})};
 x.onerror=()=>rej(new Error("net"));x.ontimeout=()=>rej(new Error("net"));x.onabort=()=>rej(new Error("abort"));x.send(blob)})}
async function upFile(it,onp,onst,reg,stopped){
 const fl=it.file,key="upr:"+it.folder+":"+fl.name+":"+fl.size+":"+fl.lastModified,base=window.UPBASE||1000,drop=()=>{try{localStorage.removeItem(key)}catch(e){}};
 let id=null,off=0,CH=4194304;try{id=localStorage.getItem(key)}catch(e){}
 if(id){try{const st=await api("/api/admin/uploads/"+id);off=st.received||0;CH=st.chunk||CH}catch(e){id=null;off=0;drop()}}
 if(!id){const r=await send("POST","/api/admin/uploads",{name:fl.name,size:fl.size,folder:it.folder,title:it.title});id=r.id;CH=r.chunk||CH;off=0;try{localStorage.setItem(key,id)}catch(e){}}
 it.id=id;it.key=key;it.rnote=off>0?"⏱ كمّلنا من "+Math.round(off/fl.size*100)+"% — الجزء اللي فات مش هيتبعت تاني":"";if(it.rnote)onst(it.rnote);
 let fails=0,sync=0;onp(off,fl.size);
 while(off<fl.size){
  if(stopped())throw new Error("abort");
  const o0=off,end=Math.min(fl.size,o0+CH);let r=null;
  try{r=await putChunk("/api/admin/uploads/"+id+"?offset="+o0,fl.slice(o0,end),l=>onp(o0+l,fl.size),reg)}catch(e){if(stopped()||e.message==="abort")throw new Error("abort")}
  if(r&&r.st===200&&r.d.received>o0){off=r.d.received;fails=0;sync=0;onst("");onp(off,fl.size);continue}
  if(r&&r.st===409&&typeof r.d.received==="number"){if(++sync>6)throw new Error("حصلت مشكلة في ترتيب الأجزاء، ابدأ الرفع من جديد");off=r.d.received;continue}
  if(r&&(r.st===401||r.st===403)){const e=new Error("انتهت الجلسة، سجّل دخول تاني وارفع الملف تاني وهيكمّل من حيث وقف");e.keep=1;throw e}
  if(r&&r.st>=400&&r.st<500&&r.st!==408&&r.st!==429){drop();throw new Error(r.d.error||"حصل خطأ")}
  if(++fails>12){const e=new Error("النت ضعيف أو مقطوع. ارفع الملف تاني (نفس الملف) وهيكمّل من حيث وقف.");e.keep=1;throw e}
  onst("⚠️ مشكلة في الاتصال — إعادة المحاولة "+fails+" من 12");
  if(navigator.onLine===false)await new Promise(res=>{const h=()=>{removeEventListener("online",h);res()};addEventListener("online",h);setTimeout(h,60000)});else await sleep(Math.min(20000,base*2**Math.min(fails,5)))}
 onp(fl.size,fl.size);
 for(let k=0;;k++){
  try{const r=await send("POST","/api/admin/uploads/"+id+"/finish",{});drop();return r}
  catch(e){if(e instanceof TypeError&&k<6){onst("⚠️ مشكلة في الاتصال أثناء إنهاء الرفع — إعادة المحاولة");await sleep(Math.min(15000,base*2**k));continue}
   if(/ما اكتملش/.test(e.message))e.keep=1;else drop();throw e}}}
/* ===== مدير الرفع: الرفع بيكمّل حتى لو اتنقلت لقسم تاني، وشريط التقدّم عايم تحت الشاشة ===== */
const UP={q:[],run:false,total:0,sent:0,done:0,bad:[],cur:null,stop:false,folders:[],el:null};
function upPanel(){if(UP.el)return UP.el;const e=document.createElement("div");e.id="upfloat";e.innerHTML='<div class="upbar"><i></i></div><div class="uptx"></div><div class="upbt"></div>';
 e.addEventListener("click",ev=>{const b=ev.target.closest("[data-up]");if(!b)return;const v=b.dataset.up;
  if(v==="stop"){UP.stop=true;UP.cur&&UP.cur.abort()}else if(v==="close")e.classList.remove("show");else if(v==="open"){e.classList.remove("show");location.hash="#/lib/"+b.dataset.f}});
 document.body.appendChild(e);return UP.el=e}
function upShow(html,btns,pc){const e=upPanel();e.classList.add("show");e.querySelector(".uptx").innerHTML=html;if(e._b!==btns){e._b=btns;e.querySelector(".upbt").innerHTML=btns||""}if(pc!=null)e.querySelector("i").style.width=pc+"%"}
function upAdd(folder,files,title){files.forEach(f=>UP.q.push({folder,file:f,title:files.length===1&&title?title:f.name.replace(/\.[^.]+$/,"")}));UP.total+=files.reduce((a,x)=>a+x.size,0);if(!UP.run)upRun()}
async function upRun(){UP.run=true;UP.stop=false;
 while(UP.q.length&&!UP.stop){const it=UP.q.shift(),fl=it.file,idx=UP.done+UP.bad.length+1,cnt=idx+UP.q.length;
  let ll=0,lt=1;UP.note="";
  const upd=(l,t)=>{ll=l;lt=t;const fr=t?l/t:0,pc=Math.min(100,Math.round((UP.sent+fl.size*fr)/(UP.total||1)*100));
   upShow(`<b dir="ltr">${pc}%</b> — ⬆ رفع ${idx} من ${cnt}${fr>=1?" • جاري المعالجة…":""}<br><bdi>${esc(fl.name)}</bdi>${UP.note?`<br><small>${UP.note}</small>`:""}`,'<button class="btn r" data-up="stop">إلغاء الرفع</button>',pc)};
  upd(0,1);
  try{await upFile(it,upd,m=>{UP.note=m||it.rnote||"";upd(ll,lt)},x=>{UP.cur=x},()=>UP.stop);UP.done++;if(!UP.folders.includes(it.folder))UP.folders.push(it.folder)}
  catch(err){if(UP.stop){if(it.id){api("/api/admin/uploads/"+it.id,{method:"DELETE"}).catch(()=>{});try{localStorage.removeItem(it.key)}catch(e){}}}else UP.bad.push(fl.name+" — "+err.message)}
  UP.sent+=fl.size}
 const done=UP.done,bad=UP.bad,fl=UP.folders,stopped=UP.stop,here=fl.some(x=>location.hash==="#/lib/"+x);
 UP.run=false;UP.cur=null;UP.q=[];UP.total=UP.sent=UP.done=0;UP.bad=[];UP.folders=[];UP.stop=false;
 upShow((stopped?"⛔ اتلغى الرفع. ":"")+(done?`✅ اترفع ${done} ملف`:"")+(bad.length?`<br>⚠️ فشل ${bad.length}:<br>`+bad.map(x=>`<small>${esc(x)}</small>`).join("<br>"):""),
  (!here&&done?`<button class="btn" data-up="open" data-f="${fl[fl.length-1]}">فتح القسم</button> `:"")+'<button class="btn o" data-up="close">إغلاق</button>',100);
 if(here&&done)route();
 if(!bad.length)setTimeout(()=>{if(!UP.run)upPanel().classList.remove("show")},9000)}
addEventListener("beforeunload",e=>{if(UP.run){e.preventDefault();e.returnValue=""}});
async function api(u,o={}){const r=await fetch(u,{credentials:"same-origin",...o});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||"حصل خطأ");return d}
const send=(m,u,b)=>api(u,{method:m,headers:{"Content-Type":"application/json"},body:JSON.stringify(b||{})});
let me=null,timer=null,TK=null,mode="login";
const fmt=t=>new Date(t).toLocaleString("ar-EG");
const examForm=e=>`<form data-f="exam" data-id="${e.id||""}"><label class="l">عنوان الامتحان</label><input name="title" value="${esc(e.title||"")}" required>
<label class="l">وصف</label><input name="descr" value="${esc(e.descr||"")}"><div class="row"><div style="flex:1"><label class="l">المدة (دقيقة)</label><input name="minutes" type="number" min="1" value="${e.minutes||30}"></div>
<div style="flex:1"><label class="l">درجة النجاح %</label><input name="pass_pct" type="number" min="0" max="100" value="${e.pass_pct??50}"></div><div style="flex:1"><label class="l">عدد المحاولات</label><input name="tries" type="number" min="1" value="${e.tries||1}"></div></div>
<label class="l">📢 ميعاد النشر للطلاب (اختياري)</label><input name="publish_at" type="datetime-local" value="${dtl(e.publish_at)}"><p class="mut" style="font-size:13px;margin:4px 0 10px">الامتحان بيظهر للطلاب أوتوماتيك في الميعاد ده. لو سبته فاضي هيفضل مخفي لحد ما تدوس "نشر الآن".</p><div class="row"><div style="flex:1"><label class="l">🕒 يفتح في (اختياري)</label><input name="opens" type="datetime-local" value="${dtl(e.opens)}"></div><div style="flex:1"><label class="l">🔚 يقفل في (اختياري)</label><input name="closes" type="datetime-local" value="${dtl(e.closes)}"></div></div><label class="l">🔑 كود دخول الامتحان (اختياري — الطالب لازم يكتبه عشان يبدأ)</label><input name="code" value="${esc(e.code||"")}" maxlength="40" autocomplete="off"><label class="l"><input type="checkbox" name="show_ans" style="width:auto" ${e.show_ans!==0?"checked":""}> عرض الإجابات الصح للطالب بعد التسليم</label><p><button class="btn g">${e.id?"حفظ التعديلات":"إنشاء الامتحان"}</button></p></form>`;
/* ===== الصور الشخصية ولوحة الشرف ===== */
let REG_PHOTO=null;
async function imgToJpeg(file,S=256){if(!file||!/^image\//.test(file.type))throw new Error("اختار صورة (JPG أو PNG)");if(file.size>15*1048576)throw new Error("الصورة كبيرة قوي (أقصى حجم 15 ميجا)");
 const u=URL.createObjectURL(file);try{const im=await new Promise((ok,no)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=()=>no(new Error("مقدرتش أقرا الصورة، جرّب صورة تانية"));i.src=u});
  const s=Math.min(im.naturalWidth,im.naturalHeight),c=document.createElement("canvas");c.width=c.height=S;const x=c.getContext("2d");x.fillStyle="#fff";x.fillRect(0,0,S,S);x.drawImage(im,(im.naturalWidth-s)/2,(im.naturalHeight-s)/2,s,s,0,0,S,S);return c.toDataURL("image/jpeg",.85)}finally{URL.revokeObjectURL(u)}}
const avt=(n,a,s=44)=>a?`<img class="av" style="--s:${s}px" src="/api/avatar/${esc(a)}.jpg" alt="" width="${s}" height="${s}" loading="lazy">`:`<span class="av ph" style="--s:${s}px;--h:${[...String(n||"?")].reduce((h,c)=>h+c.charCodeAt(0),0)%360}">${esc(String(n||"?").trim().charAt(0)||"?")}</span>`;
function honorHtml(h){if(!h||!h.length)return "";const med=["🥇","🥈","🥉"],top=h.slice(0,3),rest=h.slice(3),
 pod=x=>`<div class="hn r${x.rank}"><div class="hn-av">${x.rank===1?'<span class="crown">👑</span>':""}${avt(x.name,x.avatar,x.rank===1?92:76)}<b class="hn-md">${med[x.rank-1]}</b></div><div class="hn-nm">${esc(x.name)}</div><div class="hn-sc">${x.avg}%</div><small class="mut">${x.n} امتحان</small></div>`;
 return shead("🏆 لوحة الشرف")+`<div class="card hon"><div class="hn-pod">${[top[1],top[0],top[2]].filter(Boolean).map(pod).join("")}</div>`
 +(rest.length?`<div class="hn-list">${rest.map(x=>`<div class="hn-row"><b class="hn-rk">${x.rank}</b>${avt(x.name,x.avatar,40)}<span class="hn-n">${esc(x.name)}</span><span class="bd">${x.avg}%</span></div>`).join("")}</div>`:"")
 +`<small class="mut" style="display:block;text-align:center;margin-top:10px">الترتيب حسب متوسط أفضل درجة في كل امتحان</small></div>`}
function profAv(){return `<div class="card"><h3 style="margin-top:0">📷 صورتي الشخصية</h3><div class="row" style="align-items:center;justify-content:flex-start;gap:16px">${avt(me.name,me.avatar,96)}<div><input type="file" id="pfPhoto" accept="image/*" hidden><button class="btn" data-a="pickphoto">${me.avatar?"تغيير الصورة":"رفع صورة"}</button> ${me.avatar?'<button class="btn r" data-a="delphoto">حذف</button>':""}<p class="mut" style="font-size:13px;margin:8px 0 0">الصورة بتتصغّر وتتقصّ مربعة تلقائيًا.</p></div></div>`
 +(adm()?"":`<hr><label class="l"><input type="checkbox" id="honorT" style="width:auto" ${me.honor!==false?"checked":""}> 🏆 أظهر اسمي وصورتي في لوحة الشرف لو كنت من الأوائل</label>`)+`</div>`}
const vis=e=>e.publish_at>0?e.publish_at<=Date.now():!!e.published;
const V={};
/* ===== أيقونات SVG موحّدة (بدل الإيموجي) ===== */
const IC={home:'<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
 folder:'<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
 files:'<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
 pdf:'<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M8.5 17v-4h1.6a1.2 1.2 0 0 1 0 2.4H8.5"/>',
 audio:'<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><path d="M4 14h3v6H5a1 1 0 0 1-1-1zM20 14h-3v6h2a1 1 0 0 0 1-1z"/>',
 video:'<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9.5v5l4.5-2.5z"/>',
 image:'<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 16l5-5 4 4 3-3 6 6M9 9h.01"/>',
 ppt:'<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M12 16v4M8 20h8M8 9h5a2 2 0 0 1 0 4H8z"/>',
 exam:'<path d="M9 4h6v3H9z"/><path d="M7 5.5H6a2 2 0 0 0-2 2V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5a2 2 0 0 0-2-2h-1"/><path d="M8.5 14l2.5 2.5 4.5-5"/>',
 qa:'<circle cx="12" cy="12" r="9"/><path d="M9.6 9.4a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.2 1-1.2 1.8M12 17h.01"/>',
 more:'<path d="M4 7h16M4 12h16M4 17h16"/>',search:'<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
 play:'<path d="M7 5v14l12-7z"/>',dl:'<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',book:'<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 21a2 2 0 0 1 2-2h13"/>',
 user:'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',users:'<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.5A6.5 6.5 0 0 1 21.5 20"/>',
 trophy:'<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M9 20h6"/>',
 chart:'<path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/>',gear:'<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>',
 save:'<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v6h8M8 21v-7h8v7"/>',sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5"/>',
 moon:'<path d="M20 14a8 8 0 1 1-10-10 7 7 0 0 0 10 10z"/>',out:'<path d="M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4M16 8l4 4-4 4M20 12H9"/>',
 chev:'<path d="M15 6l-6 6 6 6"/>',lock:'<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',unlock:'<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>',
 edit:'<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/>',trash:'<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',plus:'<path d="M12 5v14M5 12h14"/>',
 grip:'<circle cx="9" cy="6" r="1.2"/><circle cx="15" cy="6" r="1.2"/><circle cx="9" cy="12" r="1.2"/><circle cx="15" cy="12" r="1.2"/><circle cx="9" cy="18" r="1.2"/><circle cx="15" cy="18" r="1.2"/>',up:'<path d="M12 19V5M6 11l6-6 6 6"/>',down:'<path d="M12 5v14M6 13l6 6 6-6"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',check:'<path d="M5 12.5l4.5 4.5L19 7.5"/>'};
const ico=(n,sz=22)=>`<svg class="ic" width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IC[n]||""}</svg>`;
const FTY={pdf:{n:"PDF",c:"#e11d48",i:"pdf",a:"فتح الملف"},audio:{n:"صوت",c:"#7c3aed",i:"audio",a:"تشغيل"},video:{n:"فيديو",c:"#0284c7",i:"video",a:"مشاهدة"},image:{n:"صورة",c:"#059669",i:"image",a:"عرض"},pptx:{n:"عرض تقديمي",c:"#ea580c",i:"ppt",a:"تحميل"},exam:{n:"امتحان",c:"#2f4bd8",i:"exam",a:"ادخل الامتحان"}};
const ICON={pdf:"📄",pptx:"📊",audio:"🎧",image:"🖼️",video:"🎬"};
const dtl=t=>{if(!t)return"";const d=new Date(t),p=n=>String(n).padStart(2,"0");return d.getFullYear()+"-"+p(d.getMonth()+1)+"-"+p(d.getDate())+"T"+p(d.getHours())+":"+p(d.getMinutes())};
const OPENK={openpdf:"pdf",playaudio:"audio",playvideo:"video",openimg:"image"};
const rec=o=>{try{const a=JSON.parse(localStorage.getItem("recent")||"[]").filter(x=>(x.u||x.yt)!==(o.u||o.yt));a.unshift({...o,ts:Date.now()});localStorage.setItem("recent",JSON.stringify(a.slice(0,8)))}catch(e){}};
const fileCard=(i,adm,showPath)=>{const u="/files/"+i.file,T=FTY[i.type]||{n:"ملف",c:"#64748b",i:"files",a:"فتح"},t=esc(i.title),canDl=adm||i.allow_dl!==0,dl0=canDl?"1":"0";
 const dl=canDl&&i.file?`<a class="btn o sm" href="${u}?dl=1" title="تحميل">${ico("dl",18)}<span class="hsm2">تحميل</span></a>`:"";
 const P=(act,at)=>`<button class="btn fp" data-a="${act}" ${at}>${ico(act==="openpdf"?"book":act==="openimg"?"image":"play",20)}<span>${T.a}</span></button>`;
 const acts=me?(i.type==="pptx"?(canDl?`<a class="btn fp" href="${u}?dl=1">${ico("dl",20)}<span>تحميل</span></a>`:'<small class="mut">غير متاح للتحميل</small>'):i.type==="audio"?P("playaudio",`data-u="${u}" data-t="${t}" data-dl="${dl0}"`)+dl:i.type==="video"?(i.url?P("playvideo",`data-yt="${esc(i.url.slice(3))}" data-t="${t}"`):P("playvideo",`data-u="${u}" data-t="${t}" data-dl="${dl0}"`)+dl):i.type==="image"?P("openimg",`data-u="${u}" data-t="${t}" data-dl="${dl0}"`)+dl:i.type==="pdf"?P("openpdf",`data-u="${u}" data-t="${t}" data-dl="${dl0}"`)+dl:`<a class="btn fp" target="_blank" rel="noopener" href="${u}">${ico("files",20)}<span>فتح</span></a>${dl}`):'<button class="btn o fp" data-a="needlogin"><span>سجّل دخول لفتح الملف</span></button>';
 const adminBtns=adm?`<div class="fadm">${showPath?"":`<button type="button" class="ib2 grip" title="اسحب لتغيير الترتيب" aria-label="اسحب لتغيير الترتيب">${ico("grip",18)}<span>اسحب</span></button><button class="ib2" data-a="mvi" data-d="-1" data-id="${i.id}" title="نقل لفوق" aria-label="نقل لفوق">${ico("up",18)}</button><button class="ib2" data-a="mvi" data-d="1" data-id="${i.id}" title="نقل لتحت" aria-label="نقل لتحت">${ico("down",18)}</button>`}${i.file&&i.type!=="pptx"?`<button class="ib2" data-a="togdl" data-id="${i.id}" data-on="${i.allow_dl===0?1:0}" title="${i.allow_dl===0?"التحميل مقفول للطلاب — اضغط لفتحه":"التحميل مفتوح للطلاب — اضغط لقفله"}">${ico(i.allow_dl===0?"lock":"unlock",18)}</button>`:""}<button class="ib2" data-a="reni" data-id="${i.id}" data-t="${t}" title="تعديل الاسم">${ico("edit",18)}</button><button class="ib2 red" data-a="deli" data-id="${i.id}" title="حذف">${ico("trash",18)}</button></div>`:"";
 const thumb=me&&i.type==="image"&&i.file?`<img class="tb thumb" loading="lazy" src="${u}" alt="">`:`<div class="tb" style="--c:${T.c}">${ico(T.i,26)}</div>`;
 const where=showPath&&i.path?`<a class="fpath" href="#/lib/${i.folder}">${ico("folder",14)} ${esc(i.path)}</a>`:"";
 return `<div class="fr" data-t="${i.type}" data-id="${i.id}">${thumb}<div class="fi"><div class="ft">${t}</div><div class="fm"><span class="tg" style="--c:${T.c}">${T.n}</span>${where}</div></div><div class="fa">${acts}</div>${adminBtns}</div>`};
async function libData(id){const d=await api("/api/lib?parent="+id),adm=me&&me.role==="admin",ex=adm&&id>0?await api("/api/admin/exams"):[];
 const fg=d.folders.length?'<div class="fg">'+d.folders.map(f=>`<div class="fc"><a class="fca" href="#/lib/${f.id}"><span class="fci">${ico("folder",26)}</span><span class="fct">${esc(f.title)}</span><span class="fcm">${f.sub?f.sub+" قسم • ":""}${f.files} ملف</span></a>`+(adm?`<div class="fadm"><button class="ib2" data-a="renf" data-id="${f.id}" data-t="${esc(f.title)}" title="تعديل الاسم">${ico("edit",18)}</button><button class="ib2 red" data-a="delf" data-id="${f.id}" title="حذف">${ico("trash",18)}</button></div>`:"")+"</div>").join("")+"</div>":(id?"":'<div class="note">لسه مفيش أقسام</div>');
 const rows=d.items.map(i=>i.type!=="exam"?fileCard(i,adm):`<div class="fr" data-t="exam"><div class="tb" style="--c:#2f4bd8">${ico("exam",26)}</div><div class="fi"><div class="ft">${esc(i.title)}${i.published?"":i.publish_at?" <small>(هينزل "+fmt(i.publish_at)+")</small>":" <small>(مخفي)</small>"}</div><div class="fm"><span class="tg" style="--c:#2f4bd8">امتحان</span><span class="mut">${ico("clock",14)} ${i.minutes} دقيقة • ${i.qn} سؤال</span></div></div><div class="fa"><a class="btn fp g" href="#/exam/${i.exam_id}"><span>ادخل الامتحان</span></a></div>${adm?`<div class="fadm"><button class="ib2 red" data-a="deli" data-id="${i.id}" title="حذف">${ico("trash",18)}</button></div>`:""}</div>`).join("");
 const cnt={};d.items.forEach(i=>{cnt[i.type]=(cnt[i.type]||0)+1});const kinds=["pdf","audio","video","image","pptx","exam"].filter(k=>cnt[k]);
 const chips=kinds.length>1?`<div class="chips" id="fchips"><button class="chp on" data-a="flt" data-t="all">الكل <b>${d.items.length}</b></button>`+kinds.map(k=>`<button class="chp" data-a="flt" data-t="${k}">${FTY[k].n} <b>${cnt[k]}</b></button>`).join("")+"</div>":"";
 const it=rows?chips+`<div id="flist" data-f="all">${rows}</div>`:"";
 const forms=adm?`<div class="card"><h3 style="margin-top:0">⚙️ إدارة ${id?"هذا القسم":"الأقسام الرئيسية"}</h3><form data-f="folder" data-id="${id}"><label class="l">➕ إضافة قسم جديد</label><input name="title" placeholder="${id?"مثال: التشريح":"مثال: تمريض المستوى الأول"}" required><p><button class="btn g">إضافة قسم</button></p></form>`
 +(id?`<hr><form data-f="file" data-id="${id}"><label class="l">📎 رفع ملفات (PDF / PowerPoint / أي تسجيل صوتي / فيديو MP4 / صور) — تقدر تختار أكتر من ملف مرة واحدة</label><input name="title" placeholder="اسم الملف (اختياري — لو رفعت أكتر من ملف، كل ملف ياخد اسمه)"><input type="file" name="file" multiple accept="audio/*,.pdf,.pptx,.ppt,.mp3,.m4a,.aac,.wav,.ogg,.oga,.opus,.webm,.weba,.flac,.amr,.3gp,.3ga,.wma,.aiff,.aif,.mka,.m4b,.mp2,.mpga,.caf,.mp4,.m4v,.jpg,.jpeg,.png,.gif,.webp" required style="margin-top:6px"><p><button class="btn g">رفع الملف</button> <span id="upm" class="mut"></span></p></form><hr><form data-f="link" data-id="${id}"><label class="l">🎬 إضافة فيديو من يوتيوب (رابط)</label><input name="title" placeholder="اسم الفيديو (اختياري)"><input name="url" type="url" placeholder="https://www.youtube.com/watch?v=..." required dir="ltr" style="margin-top:6px"><p><button class="btn g">إضافة الفيديو</button></p></form><hr><form data-f="addexam" data-id="${id}"><label class="l">📝 إضافة امتحان إلكتروني للقسم</label><select name="exam_id">${ex.map(e=>`<option value="${e.id}">${esc(e.title)}${e.published?"":" (مخفي)"}</option>`).join("")||'<option value="">لسه ماعملتش امتحانات</option>'}</select><p><button class="btn g">إضافة الامتحان</button></p></form>`:"")+"</div>":"";
 return {d,html:fg+(it?"<h3 style=\"margin:18px 0 8px\">الملفات والمحتوى</h3>"+it:(id&&!d.folders.length?'<div class="note">القسم فاضي لحد دلوقتي</div>':""))+forms}}
V.lib=async id=>{const {d,html}=await libData(id),t=d.path[d.path.length-1];if(!t)return '<div class="note">القسم مش موجود</div>';
 return `<div class="crumb"><a href="#/">الرئيسية</a>`+d.path.map(x=>`<span>${ico("chev",14)}</span><a href="#/lib/${x.id}">${esc(x.title)}</a>`).join("")+`</div><h2 style="margin-top:6px">${esc(t.title)}</h2>`+html};
const examCard=e=>`<div class="card xc"><div class="xh"><span class="tb" style="--c:#2f4bd8">${ico("exam",24)}</span><h3>${esc(e.title)}</h3></div>${e.descr?`<p class="mut">${esc(e.descr)}</p>`:""}<div class="xm"><span>${ico("clock",16)} ${e.minutes} دقيقة</span><span>${ico("qa",16)} ${e.qn} سؤال</span><span>${ico("check",16)} النجاح ${e.pass_pct}%</span></div><a class="btn fp" href="#/exam/${e.id}"><span>التفاصيل والبدء</span></a></div>`;
const shead=(t,h)=>`<div class="sh"><h2>${t}</h2>${h?`<a href="${h}">عرض الكل ${ico("chev",16)}</a>`:""}</div>`;
V.home=async()=>{const lib=await libData(0),hon=await api("/api/honor").catch(()=>[]),nm=me?esc(me.name.trim().split(/\s+/)[0]):"";let nudge="";try{nudge=me&&!me.avatar&&!adm()&&!localStorage.getItem("noAvNudge")?`<div class="note" id="avNudge">📷 ضيف صورتك علشان تظهر في حسابك ولوحة الشرف: <a href="#/profile">حسابي</a> <button class="btn o sm" data-a="hidenudge" aria-label="إخفاء">✕</button></div>`:""}catch(e){}
 return `<section class="hh"><div><h1>${me?"أهلاً "+nm+" 👋":"أهلاً بيك 👋"}</h1><p>اختار القسم الدراسي</p></div><form data-f="search" class="sb2">${ico("search",20)}<input name="q" placeholder="ابحث عن ملف أو محاضرة أو امتحان…" required minlength="2"><button class="btn">بحث</button></form></section>`
 +nudge+honorHtml(hon)+shead("الأقسام الدراسية")+lib.html.replace(/<h3[^>]*>الملفات والمحتوى<\/h3>/,"")};
const FKINDS=[["all","الكل"],["pdf","PDF"],["audio","صوت"],["video","فيديو"],["image","صور"],["pptx","عروض"]];
V.files=async(type,q)=>{type=FKINDS.some(k=>k[0]===type)?type:"all";q=(q||"").trim();
 const d=await api("/api/files?limit=30"+(type!=="all"?"&type="+type:"")+(q?"&q="+encodeURIComponent(q):"")),tot=Object.values(d.counts||{}).reduce((a,b)=>a+b,0);
 const chips=FKINDS.map(([k,n])=>`<a class="chp ${k===type?"on":""}" href="#/files/${k}${q?"/"+encodeURIComponent(q):""}">${n} <b>${k==="all"?tot:(d.counts[k]||0)}</b></a>`).join("");
 const T=FTY[type];
 return `<h2 style="margin-top:0">${type==="all"?"كل الملفات":(T?T.n:"ملفات")==="PDF"?"ملفات PDF":"كل ملفات "+T.n}</h2><form data-f="fsearch" data-t="${type}" class="sb2">${ico("search",20)}<input name="q" value="${esc(q)}" placeholder="ابحث باسم الملف أو القسم…"><button class="btn">بحث</button></form><div class="chips">${chips}</div>`
 +`<p class="mut" style="margin:6px 2px">${d.total} ملف${q?` لبحث "${esc(q)}"`:""}</p><div id="fl">`+(d.items.map(i=>fileCard(i,false,true)).join("")||'<div class="note">مفيش ملفات هنا لحد دلوقتي</div>')+"</div>"
 +(d.total>30?`<p class="center"><button class="btn o" data-a="morefiles" data-t="${type}" data-q="${esc(q)}" data-off="30" data-tot="${d.total}">عرض المزيد (${d.total-30})</button></p>`:"")};
V.exam=async id=>{const e=(await api("/api/exams")).find(x=>x.id==id);if(!e)return '<div class="note">الامتحان مش موجود</div>';
 const n=Date.now(),early=e.opens&&n<e.opens,late=e.closes&&n>e.closes,eff=e.closes&&n<e.closes?Math.min(e.minutes,Math.max(1,Math.ceil((e.closes-n)/60000))):e.minutes,cap=eff<e.minutes,when=(e.opens?`<li>يفتح: ${fmt(e.opens)}</li>`:"")+(e.closes?`<li>يقفل: ${fmt(e.closes)}</li>`:"");
 const act=(cap&&!early&&!late?`<div class="warn">⏱ الامتحان بيتقفل ${fmt(e.closes)} وبيتسلّم تلقائيًا، فوقتك المتاح ${eff} دقيقة بدل ${e.minutes}.</div>`:"")+(early?`<div class="warn">⏳ الامتحان لسه ما بدأش.</div>`:late?`<div class="warn">🔒 انتهى موعد الامتحان.</div>`:(e.has_code?`<label class="l">🔑 كود دخول الامتحان</label><input id="xcode" autocomplete="off" placeholder="اكتب الكود اللي المدرّس إداهولك" style="max-width:320px"><p></p>`:"")+`<button class="btn g" data-a="start" data-id="${e.id}" style="min-width:200px">▶ ابدأ الامتحان</button>`);
 const tile=(i,v,l)=>`<div class="ex-k">${ico(i,22)}<b>${v}</b><small>${l}</small></div>`;
 return `<div class="ex-hero"><div class="ex-hd"><span class="tb">${ico("exam",28)}</span><div><h2>${esc(e.title)}</h2>${e.descr?`<p>${esc(e.descr)}</p>`:""}</div></div><div class="ex-ks">${tile("clock",eff,cap?"دقيقة متاحة":"دقيقة")+tile("qa",e.qn,"سؤال")+tile("check",e.pass_pct+"%","درجة النجاح")+tile("trophy",e.used+" / "+e.tries,"المحاولات")}</div></div>`
 +`<div class="card"><h3 style="margin-top:0">قبل ما تبدأ</h3><ul class="ex-l"><li>التوقيت بيبدأ أول ما تدوس "ابدأ"، والامتحان بيتسلّم تلقائيًا لما الوقت يخلص.</li><li>إجاباتك بتتحفظ تلقائيًا أول بأول.</li><li>ماتقفلش الصفحة ولا تبدّل التبويب أثناء الامتحان، لأن ده بيتسجّل.</li><li>تقدر تعلّم أي سؤال 🚩 وترجعله قبل التسليم.</li>${when}</ul>${act}</div>`};

V.take=async id=>{const d=await api("/api/attempts/"+id);if(d.state==="done"){location.hash="#/result/"+id;return null}
 TK={id,title:d.title,qs:d.qs,ans:d.answers||{},fl:{},i:0,end:Date.now()+d.left,sw:0,w5:0,w1:0};drawQ();timer=setInterval(tick,500);window.onbeforeunload=()=>"الامتحان لسه شغال";return null};
const LTR="أبجدهو";
function toast(m){let el=$("#toast");if(!el){el=document.createElement("div");el.id="toast";el.setAttribute("role","status");document.body.appendChild(el)}el.textContent=m;el.className="show";clearTimeout(toast.t);toast.t=setTimeout(()=>{el.className=""},3500)}
function pickAns(qid,oi){TK.ans[qid]=oi;send("PUT","/api/attempts/"+TK.id+"/answers",{answers:TK.ans}).catch(e=>{if(e&&/انتهى/.test(e.message||""))finish(true)});drawQ()}
function drawQ(){const t=TK,q=t.qs[t.i],n=t.qs.length,done=t.qs.filter(x=>t.ans[x.id]!=null).length,pc=Math.round(done/n*100),last=t.i===n-1,fl=!!t.fl[q.id];
 $("#app").innerHTML=`<div class="ex-bar"><div class="ex-top"><b>${esc(t.title)}</b><span id="tm" class="chip"></span></div><div class="ex-prog" role="progressbar" aria-valuemin="0" aria-valuemax="${n}" aria-valuenow="${done}"><i style="width:${pc}%"></i></div><small class="mut">تمت الإجابة على ${done} من ${n}</small></div>`
 +`<div class="card ex-q"><div class="row"><span class="bd">سؤال ${t.i+1} من ${n}</span><span class="mut">${q.points} درجة</span></div><h3 class="ex-qt">${esc(q.text)}</h3>`
 +q.opts.map((o,k)=>`<label class="ex-o ${t.ans[q.id]===o.i?"on":""}"><input type="radio" name="o" data-a="pick" data-q="${q.id}" data-o="${o.i}" ${t.ans[q.id]===o.i?"checked":""}><span class="lt">${LTR[k]||k+1}</span><span>${esc(o.t)}</span></label>`).join("")
 +`<button type="button" class="btn o ex-fl ${fl?"on":""}" data-a="flag">🚩 ${fl?"شيل العلامة":"علّم للمراجعة"}</button></div>`
 +`<div class="ex-nav"><button class="btn o" data-a="prev" ${t.i?"":"disabled"}>→ السابق</button>`+(last?`<button class="btn g" data-a="finish">تسليم الامتحان</button>`:`<button class="btn" data-a="next">التالي ←</button>`)+`</div>`
 +`<div class="row" style="margin-top:6px"><small class="mut">اختصارات: ← → للتنقل، 1–${Math.min(q.opts.length,9)} لاختيار الإجابة</small>`+(last?"":`<button class="btn o" data-a="finish" style="padding:6px 16px">تسليم</button>`)+`</div>`
 +`<div class="dots">`+t.qs.map((x,k)=>`<button class="dot ${t.ans[x.id]!=null?"ans":""} ${t.fl[x.id]?"fl":""} ${k===t.i?"cur":""}" data-a="go" data-k="${k}" aria-label="سؤال ${k+1}">${k+1}</button>`).join("")+"</div>";tick()}
function tick(){if(!TK)return;const s=Math.max(0,Math.ceil((TK.end-Date.now())/1000)),m=$("#tm");
 if(m){m.textContent=String(Math.floor(s/60)).padStart(2,"0")+":"+String(s%60).padStart(2,"0");m.classList.toggle("low",s<=60);m.classList.toggle("mid",s>60&&s<=300)}
 if(s<=300&&s>60&&!TK.w5){TK.w5=1;toast("⏰ فاضل أقل من 5 دقايق")}
 if(s<=60&&s>0&&!TK.w1){TK.w1=1;toast("⚠️ فاضل أقل من دقيقة!")}
 if(s<=0)finish(true)}
function openFin(){const t=TK,all=t.qs.map((q,k)=>[q,k]),un=all.filter(([q])=>t.ans[q.id]==null),fl=all.filter(([q])=>t.fl[q.id]),ch=a=>a.map(([q,k])=>`<button type="button" class="dot" data-a="fgo" data-k="${k}">${k+1}</button>`).join("");
 $("#finB").innerHTML=`<h3 style="margin-top:0">تسليم الامتحان؟</h3><p>أجبت على <b>${t.qs.length-un.length}</b> من ${t.qs.length} سؤال.</p>`
 +(un.length?`<div class="warn">${un.length} سؤال من غير إجابة (دوس على الرقم ترجعله):<div class="dots" style="margin:8px 0 0">${ch(un)}</div></div>`:"")
 +(fl.length?`<p style="margin-bottom:4px">🚩 معلّمة للمراجعة:</p><div class="dots" style="margin:0 0 12px">${ch(fl)}</div>`:"")
 +`<button class="btn g" style="width:100%" data-a="fin_ok">أيوه، سلّم الامتحان</button><button class="btn o" style="width:100%;margin-top:8px" data-a="fin_no">ارجع للامتحان</button>`;$("#finD").showModal()}
async function finish(auto){if(!TK)return;const t=TK;TK=null;clearInterval(timer);window.onbeforeunload=null;const fd=$("#finD");if(fd&&fd.open)fd.close();
 try{await send("POST","/api/attempts/"+t.id+"/submit",{answers:t.ans,switches:t.sw})}catch(e){}location.hash="#/result/"+t.id;if(auto)setTimeout(()=>alert("انتهى الوقت وتم تسليم الامتحان تلقائيًا"),300)}
V.result=async id=>{const d=await api("/api/attempts/"+id);if(d.state!=="done"){location.hash="#/take/"+id;return null}
 const dt=d.detail||[],okn=dt.filter(x=>x.chosen===x.correct).length,skn=dt.filter(x=>x.chosen<0).length,wrn=dt.length-okn-skn,pc=Math.max(0,Math.min(100,+d.pct||0)),tm=Math.floor(d.secs/60)+":"+String(d.secs%60).padStart(2,"0");
 const st=(v,l)=>`<div><b>${v}</b><small>${l}</small></div>`,stat=s=>s==="right"?"right":s==="skip"?"skip":"wrong";
 return `<div class="card rs ${d.passed?"ok":"no"}"><p class="mut" style="margin:0">${esc(d.title)}</p><div class="rs-ring"><svg viewBox="0 0 120 120" aria-hidden="true"><circle class="bg" cx="60" cy="60" r="52" pathLength="100"/><circle class="rg" cx="60" cy="60" r="52" pathLength="100" stroke-dasharray="${pc} 100"/></svg><b>${d.pct}%</b></div>`
 +`<h2 style="margin:0">${d.passed?"🎉 مبروك، نجحت":"لم تجتز الامتحان"}</h2><p class="mut" style="margin:4px 0 0">درجتك ${d.score} من ${d.total} • درجة النجاح ${d.pass}%</p>`
 +`<div class="rs-st">`+(dt.length?st(okn,"إجابة صحيحة")+st(wrn,"إجابة خاطئة")+st(skn,"بدون إجابة"):st(d.score+" / "+d.total,"الدرجة"))+st(tm,"الوقت المستغرق")+`</div>`
 +`<div class="row" style="justify-content:center;margin-top:16px">`+(d.passed?`<a class="btn g" href="#/cert/${id}">🎓 شهادة النجاح</a>`:"")+`<a class="btn" href="#/">الرئيسية</a><a class="btn o" href="#/my">نتائجي</a></div></div>`
 +(dt.length?`<h3>مراجعة الإجابات</h3><div class="chips"><button class="chp on" data-a="rvf" data-f="all">الكل <b>${dt.length}</b></button><button class="chp" data-a="rvf" data-f="wrong">الغلط <b>${wrn}</b></button><button class="chp" data-a="rvf" data-f="skip">من غير إجابة <b>${skn}</b></button></div><div id="rvl" data-f="all">`
  +dt.map((x,k)=>{const s=x.chosen<0?"skip":x.chosen===x.correct?"right":"wrong";return `<div class="card rvc" data-s="${s}"><b>${k+1}. ${esc(x.text)}</b>`+x.opts.map((o,i)=>`<div class="rv ${i===x.correct?"right":i===x.chosen?"wrong":""}">${i===x.correct?"✔":i===x.chosen?"✖":"•"} ${esc(o)}${i===x.chosen&&i!==x.correct?' <small class="mut">(إجابتك)</small>':""}${i===x.correct?' <small class="mut">(الصحيحة)</small>':""}</div>`).join("")+(x.chosen<0?'<small class="mut">لم تجب على هذا السؤال</small>':"")+(x.expl?`<div class="note" style="margin-top:8px">💡 ${esc(x.expl)}</div>`:"")+"</div>"}).join("")+"</div>":"")};
/* مولّد QR بسيط (وضع البايت، تصحيح أخطاء M، إصدارات 1–10) من غير أي مكتبات خارجية */
const qrMake=text=>{
 const bytes=[...new TextEncoder().encode(text)];
 const T={1:[10,[[1,16]]],2:[16,[[1,28]]],3:[26,[[1,44]]],4:[18,[[2,32]]],5:[24,[[2,43]]],6:[16,[[4,27]]],7:[18,[[4,31]]],8:[22,[[2,38],[2,39]]],9:[22,[[3,36],[2,37]]],10:[26,[[4,43],[1,44]]]};
 const AL={2:[6,18],3:[6,22],4:[6,26],5:[6,30],6:[6,34],7:[6,22,38],8:[6,24,42],9:[6,26,46],10:[6,28,50]};
 let ver=0,cap=0;
 for(let v=1;v<=10;v++){const dc=T[v][1].reduce((a,[c,d])=>a+c*d,0);if(Math.ceil((4+(v<10?8:16)+bytes.length*8)/8)<=dc){ver=v;cap=dc;break}}
 if(!ver)return null;
 const bits=[],put=(val,len)=>{for(let i=len-1;i>=0;i--)bits.push((val>>i)&1)};
 put(4,4);put(bytes.length,ver<10?8:16);bytes.forEach(b=>put(b,8));
 put(0,Math.min(4,cap*8-bits.length));while(bits.length%8)bits.push(0);
 const data=[];for(let i=0;i<bits.length;i+=8){let x=0;for(let j=0;j<8;j++)x=x*2+bits[i+j];data.push(x)}
 for(let p=0xEC;data.length<cap;p^=0xFD)data.push(p);
 const EXP=[],LOG=[];let x=1;for(let i=0;i<255;i++){EXP[i]=x;LOG[x]=i;x<<=1;if(x&256)x^=0x11D}for(let i=255;i<512;i++)EXP[i]=EXP[i-255];
 const mul=(a,b)=>a&&b?EXP[LOG[a]+LOG[b]]:0;
 const gen=k=>{let g=[1];for(let i=0;i<k;i++){const ng=new Array(g.length+1).fill(0);g.forEach((c,j)=>{ng[j]^=c;ng[j+1]^=mul(c,EXP[i])});g=ng}return g};
 const rs=(d,k)=>{const g=gen(k),r=new Array(k).fill(0);d.forEach(b=>{const f=b^r[0];r.shift();r.push(0);if(f)for(let i=0;i<k;i++)r[i]^=mul(g[i+1],f)});return r};
 const [ecn,bl]=T[ver],DB=[],EB=[];let off=0;
 bl.forEach(([c,dn])=>{for(let i=0;i<c;i++){const d=data.slice(off,off+dn);off+=dn;DB.push(d);EB.push(rs(d,ecn))}});
 const out=[];for(let i=0;i<Math.max(...DB.map(d=>d.length));i++)DB.forEach(d=>{if(i<d.length)out.push(d[i])});
 for(let i=0;i<ecn;i++)EB.forEach(e=>out.push(e[i]));
 const n=17+4*ver,mk=v=>Array.from({length:n},()=>new Array(n).fill(v)),M=mk(false),F=mk(false);
 const set=(r,c,v)=>{if(r>=0&&c>=0&&r<n&&c<n){M[r][c]=v;F[r][c]=true}};
 const finder=(r,c)=>{for(let i=-1;i<=7;i++)for(let j=-1;j<=7;j++)set(r+i,c+j,i>=0&&i<=6&&j>=0&&j<=6&&Math.max(Math.abs(i-3),Math.abs(j-3))!==2)};
 finder(0,0);finder(0,n-7);finder(n-7,0);
 for(let i=8;i<n-8;i++){set(6,i,i%2===0);set(i,6,i%2===0)}
 const ap=AL[ver]||[];ap.forEach((r,a)=>ap.forEach((c,b)=>{if((a===0&&b===0)||(a===0&&b===ap.length-1)||(a===ap.length-1&&b===0))return;for(let i=-2;i<=2;i++)for(let j=-2;j<=2;j++)set(r+i,c+j,Math.max(Math.abs(i),Math.abs(j))!==1)}));
 if(ver>=7){let rem=ver;for(let i=0;i<12;i++)rem=(rem<<1)^((rem>>>11)*0x1F25);const vb=(ver<<12)|rem;for(let i=0;i<18;i++){const a=n-11+i%3,b=Math.floor(i/3),v=((vb>>>i)&1)===1;set(b,a,v);set(a,b,v)}}
 const fmt=mask=>{let rem=mask;for(let i=0;i<10;i++)rem=(rem<<1)^((rem>>>9)*0x537);const fb=((mask<<10)|rem)^0x5412,g=i=>((fb>>>i)&1)===1;
  return [...Array(6).keys()].map(i=>[i,8,g(i)]).concat([[7,8,g(6)],[8,8,g(7)],[8,7,g(8)]],[9,10,11,12,13,14].map(i=>[8,14-i,g(i)]),[...Array(8).keys()].map(i=>[8,n-1-i,g(i)]),[8,9,10,11,12,13,14].map(i=>[n-15+i,8,g(i)]),[[n-8,8,true]])};
 fmt(0).forEach(([r,c,v])=>set(r,c,v));
 let bi=0;for(let right=n-1;right>=1;right-=2){if(right===6)right=5;for(let vert=0;vert<n;vert++)for(let j=0;j<2;j++){const c=right-j,up=((right+1)&2)===0,r=up?n-1-vert:vert;if(!F[r][c]&&bi<out.length*8){M[r][c]=((out[bi>>>3]>>>(7-(bi&7)))&1)===1;bi++}}}
 const cond=[(c,r)=>(c+r)%2===0,(c,r)=>r%2===0,(c,r)=>c%3===0,(c,r)=>(c+r)%3===0,(c,r)=>(Math.floor(c/3)+Math.floor(r/2))%2===0,(c,r)=>c*r%2+c*r%3===0,(c,r)=>(c*r%2+c*r%3)%2===0,(c,r)=>((c+r)%2+c*r%3)%2===0];
 const penalty=m=>{let p=0;const line=a=>{let run=1;for(let i=1;i<=n;i++){if(i<n&&a[i]===a[i-1])run++;else{if(run>=5)p+=3+run-5;run=1}}
   const s=a.map(v=>v?1:0).join("");for(const pat of["10111010000","00001011101"]){let k=-1;while((k=s.indexOf(pat,k+1))>=0)p+=40}};
  for(let i=0;i<n;i++){line(m[i]);line(m.map(r=>r[i]))}
  for(let r=0;r<n-1;r++)for(let c=0;c<n-1;c++)if(m[r][c]===m[r][c+1]&&m[r][c]===m[r+1][c]&&m[r][c]===m[r+1][c+1])p+=3;
  const dark=m.flat().filter(Boolean).length,tot=n*n;p+=(Math.ceil(Math.abs(dark*20-tot*10)/tot)-1)*10;return p};
 let best=null,bp=1e9;
 for(let mask=0;mask<8;mask++){const m=M.map(r=>r.slice());for(let r=0;r<n;r++)for(let c=0;c<n;c++)if(!F[r][c]&&cond[mask](c,r))m[r][c]=!m[r][c];fmt(mask).forEach(([r,c,v])=>{m[r][c]=v});const p=penalty(m);if(p<bp){bp=p;best=m}}
 return{n,m:best,ver}};
const qrSvg=t=>{const q=qrMake(t);if(!q)return"";const s=q.n+8;let d="";q.m.forEach((row,y)=>row.forEach((v,x)=>{if(v)d+=`M${x+4} ${y+4}h1v1h-1z`}));return `<svg viewBox="0 0 ${s} ${s}" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges"><rect width="${s}" height="${s}" fill="#fff"/><path d="${d}" fill="#111"/></svg>`};

const certSeal=site=>`<svg viewBox="0 0 120 120" class="seal" aria-hidden="true"><circle cx="60" cy="60" r="57" fill="none" stroke="#3347d4" stroke-width="3"/><circle cx="60" cy="60" r="51" fill="none" stroke="#3347d4" stroke-width="1" stroke-dasharray="2.5 3"/><circle cx="60" cy="60" r="43" fill="#3347d4"/><circle cx="60" cy="60" r="39" fill="none" stroke="#fff" stroke-width="1"/><text x="60" y="52" text-anchor="middle" font-size="22" fill="#fff">★</text><text x="60" y="71" text-anchor="middle" font-size="14" font-weight="800" fill="#fff" font-family="inherit">معتمدة</text><text x="60" y="85" text-anchor="middle" font-size="8" fill="#cfd6ff" font-family="inherit">شهادة موثّقة</text></svg>`;
V.cert=async id=>{const c=await api("/api/attempts/"+id+"/cert"),d=new Date(c.date).toLocaleDateString("ar-EG",{year:"numeric",month:"long",day:"numeric"}),url=location.origin+"/#/verify/"+c.no;
 return `<div class="cert"><div class="cin"><div class="chd"><img src="/icon-192.png" alt=""><span>${esc(c.site)}</span></div>
 <div class="cbody"><div class="ck">شهادة تقدير</div><div class="csub">تُمنح هذه الشهادة إلى</div><div class="cn">${esc(c.name)}</div><div class="csub">تقديرًا لاجتيازه/ا بنجاح امتحان</div><div class="ct">${esc(c.title)}</div><div class="cp">بنسبة نجاح <b>${c.pct}%</b></div></div>
 <div class="cft"><div class="cbx"><b>تاريخ الإصدار</b><span>${d}</span></div><div class="cbx">${certSeal(c.site)}</div><div class="cbx"><i class="sigl"></i><span>توقيع مدير المنصة</span></div><div class="cbx cqr"><div class="qr">${qrSvg(url)}</div><span>امسح للتحقق من الشهادة</span><small dir="ltr">${esc(c.no)}</small></div></div></div></div>
 <p class="noprint"><button class="btn g" onclick="print()">🖨 طباعة / حفظ PDF</button> <a class="btn o" href="#/result/${id}">رجوع</a></p>`};
V.verify=async no=>{const v=await api("/api/verify/"+encodeURIComponent(no||"x")),d=v.valid?new Date(v.date).toLocaleDateString("ar-EG",{year:"numeric",month:"long",day:"numeric"}):"";
 return v.valid?`<div class="card" style="text-align:center"><div style="font-size:52px">✅</div><h2 style="margin:6px 0">شهادة صحيحة وموثّقة</h2><p class="mut">صادرة من ${esc(v.site)}</p><div class="note" style="text-align:start;line-height:2"><b>الاسم:</b> ${esc(v.name)}<br><b>الامتحان:</b> ${esc(v.title)}<br><b>نسبة النجاح:</b> ${v.pct}%<br><b>تاريخ الإصدار:</b> ${d}<br><b>رقم الشهادة:</b> <span dir="ltr">${esc(no)}</span></div></div>`
 :`<div class="card" style="text-align:center"><div style="font-size:52px">❌</div><h2 style="margin:6px 0">الشهادة غير صحيحة</h2><p class="mut">رقم الشهادة غير موجود أو غير مطابق، تأكد من مسح الكود من شهادة أصلية.</p></div>`};
V.my=async()=>{const l=await api("/api/my-attempts");const fin=l.filter(a=>a.finished&&a.total),ps=fin.filter(a=>a.score/a.total*100>=a.pass_pct).length,av=fin.length?Math.round(fin.reduce((t,a)=>t+a.score/a.total*100,0)/fin.length):0;return "<h2>نتائجي</h2>"+(fin.length?`<div class="card row" style="justify-content:space-around;text-align:center"><span><b style="font-size:24px">${fin.length}</b><br><small class="mut">امتحان مكتمل</small></span><span><b style="font-size:24px">${ps}</b><br><small class="mut">نجاح</small></span><span><b style="font-size:24px">${av}%</b><br><small class="mut">متوسط الدرجات</small></span></div>`:"")+(l.map(a=>{const p=a.total?Math.round(a.score/a.total*100):0;return `<div class="card row"><span><b>${esc(a.title)}</b><br><small class="mut">${fmt(a.started)}</small></span>`+(a.finished?`<span><b>${p}%</b> ${p>=a.pass_pct?"✅":"❌"} <a class="btn o" href="#/result/${a.id}">عرض</a></span>`:`<a class="btn g" href="#/take/${a.id}">كمّل الامتحان</a>`)+"</div>"}).join("")||'<div class="note">لسه ماخدتش أي امتحان</div>')};
V.admin=async()=>{if(!me||me.role!=="admin")return '<div class="note">للمدير فقط</div>';const l=await api("/api/admin/exams");
 return `<h2>لوحة المدير</h2><div class="card"><h3 style="margin-top:0">➕ امتحان جديد</h3>${examForm({})}</div>`+l.map(e=>`<div class="card row"><span><b>${esc(e.title)}</b> ${vis(e)?"🟢 منشور":e.publish_at?"🕓 هينزل "+fmt(e.publish_at):"⚪ مخفي"}<br><small class="mut">${e.qn} سؤال • ${e.at} محاولة</small></span><span><a class="btn o" href="#/admin/exam/${e.id}">إدارة</a> <button class="btn" data-a="pub" data-id="${e.id}" data-on="${vis(e)?0:1}">${vis(e)?"إخفاء":"نشر الآن"}</button> <button class="btn o" data-a="dupexam" data-id="${e.id}">نسخ</button> <button class="btn r" data-a="delexam" data-id="${e.id}">حذف</button></span></div>`).join("")};
/* ===== بنك الأسئلة (شكل استفتاءات تليجرام): الأسئلة كلها تحت بعض، والطالب بعد ما يجاوب يشوف نسبة وعدد كل خيار ===== */
const QBS={};
const pqOpts=(raw,sel)=>{const opts=[],map={};raw.forEach((t,i)=>{if(t){map[i]=opts.length;opts.push(t)}});return raw[sel]?{opts,correct:map[sel]}:null};
const pqEdit=q=>`<details class="qed"><summary class="btn o">✏️ تعديل</summary><form data-f="pqe" data-id="${q.id}"><label class="l">نص السؤال</label><textarea name="text" rows="2" required>${esc(q.text)}</textarea>`
 +[0,1,2,3,4,5].map(n=>`<label class="l">الخيار ${n+1}</label><input name="o${n+1}" value="${esc(q.opts[n]||"")}">`).join("")
 +`<label class="l">الإجابة الصح</label><select name="correct">${[0,1,2,3,4,5].map(n=>`<option value="${n}"${n===q.correct?" selected":""}>الخيار ${n+1}</option>`).join("")}</select><label class="l">شرح الإجابة (اختياري)</label><textarea name="expl" rows="2">${esc(q.expl||"")}</textarea><p><button class="btn g">حفظ التعديل</button></p></form></details>`;
const pqHtml=(q,k,adm)=>{const rv=q.correct!==undefined,t=q.total||0;
 const op=q.opts.map((o,i)=>{if(!rv)return `<button class="pqo" data-a="pqans" data-id="${q.id}" data-c="${i}"><span class="pqt">${esc(o)}</span></button>`;
  const n=q.counts[i]||0,pc=t?Math.round(n/t*100):0,good=i===q.correct,bad=i===q.my&&!good;
  return `<div class="pqo done${good?" pq-ok":""}${bad?" pq-no":""}"><span class="pqbar" style="width:${pc}%"></span><span class="pqt">${good?"✔ ":bad?"✖ ":""}${esc(o)}${i===q.my?' <small class="mut">(اختيارك)</small>':""}</span><b class="pqp">${pc}%</b><small class="pqc">${n}</small></div>`}).join("");
 const res=rv&&q.my!=null&&!adm?(q.my===q.correct?'<div class="pqr ok">✅ إجابتك صح</div>':'<div class="pqr no">❌ إجابتك غلط — الإجابة الصح معلّمة بالأخضر</div>'):"";
 const foot=rv?`<div class="pqf">👥 ${t} جاوبوا</div>`+(q.expl?`<div class="note" style="margin:8px 0 0;padding:10px;text-align:start">💡 ${esc(q.expl)}</div>`:""):"";
 const ad=adm?`<div class="row" style="justify-content:flex-start;gap:6px;margin-top:10px"><button class="btn o" data-a="rstpq" data-id="${q.id}">🔄 تصفير الإجابات</button><button class="btn r" data-a="delpq" data-id="${q.id}">🗑 حذف</button></div>`+pqEdit(q):"";
 return `<div class="card pq" id="pq${q.id}"><div class="pqq"><b>${k+1}.</b> ${esc(q.text)}</div>${op}${res}${foot}${ad}</div>`};
const pqSum=()=>{const a=Object.values(QBS),d=a.filter(q=>q.my!=null),ok=d.filter(q=>q.my===q.correct).length;return a.length?`📊 جاوبت ${d.length} من ${a.length}`+(d.length?` • ✅ ${ok} صح • ❌ ${d.length-ok} غلط`:""):""};
V.qb=async id=>{const d=await api("/api/qb?parent="+id),adm=me&&me.role==="admin",cur=d.path[d.path.length-1];
 Object.keys(QBS).forEach(k=>delete QBS[k]);d.questions.forEach(q=>QBS[q.id]=q);
 const crumb='<p class="mut"><a href="#/qb">بنك الأسئلة</a>'+d.path.map(x=>` › <a href="#/qb/${x.id}">${esc(x.title)}</a>`).join("")+"</p>";
 const fg=d.folders.length?'<div class="grid">'+d.folders.map(f=>`<div class="card"><a href="#/qb/${f.id}" style="text-decoration:none;color:inherit"><div style="font-size:34px">📚</div><h3 style="margin:4px 0">${esc(f.title)}</h3><small class="mut">${f.sub?f.sub+" قسم • ":""}${f.qn} سؤال</small></a>`+(adm?`<p><button class="btn o" data-a="renqf" data-id="${f.id}" data-t="${esc(f.title)}">✏️ تعديل الاسم</button> <button class="btn r" data-a="delqf" data-id="${f.id}">🗑</button></p>`:"")+"</div>").join("")+"</div>":(id?"":'<div class="note">لسه مفيش أقسام في بنك الأسئلة</div>');
 let qh="";
 const dlBox=me&&(d.total||d.folders.length)?`<div class="card row" id="pqdl"><span><b>⬇ تحميل ${id?"الأسئلة":"بنك الأسئلة"} كملف PDF</b><br><small class="mut">اختار النسخة اللي تناسبك</small></span><span><button class="btn" data-a="qpdf" data-id="${id}" data-ans="0">الأسئلة فقط</button> <button class="btn o" data-a="qpdf" data-id="${id}" data-ans="1">بالإجابات والشرح</button></span></div>`:"";
 if(id&&d.total){if(!me)qh=`<div class="note">سجّل دخول علشان تحل الأسئلة (${d.total} سؤال)<br><br><button class="btn" data-a="auth" data-m="login">دخول</button></div>`;
  else qh=(!adm?`<div class="card" id="pqsum">${pqSum()}</div>`:"")+d.questions.map((q,k)=>pqHtml(q,k,adm)).join("")}
 else if(id&&!d.folders.length)qh='<div class="note">لسه مفيش أسئلة هنا</div>';
 const forms=adm?`<div class="card"><h3 style="margin-top:0">⚙️ إدارة ${id?"هذا القسم":"الأقسام الرئيسية"}</h3><form data-f="qfolder" data-id="${id}"><label class="l">➕ إضافة ${id?"محاضرة / قسم فرعي":"قسم جديد"}</label><input name="title" placeholder="${id?"مثال: المحاضرة الأولى":"مثال: التشريح"}" required><p><button class="btn g">إضافة</button></p></form>`
  +(id?`<hr><form data-f="pqq" data-id="${id}"><label class="l">❓ إضافة سؤال</label><textarea name="text" rows="2" placeholder="نص السؤال" required></textarea>`+[1,2,3,4,5,6].map(n=>`<input name="o${n}" placeholder="الخيار ${n}${n>2?" (اختياري)":""}" ${n<3?"required":""} style="margin-top:6px">`).join("")
   +`<label class="l">الإجابة الصح</label><select name="correct">${[0,1,2,3,4,5].map(n=>`<option value="${n}">الخيار ${n+1}</option>`).join("")}</select><label class="l">شرح الإجابة (اختياري)</label><textarea name="expl" rows="2"></textarea><p><button class="btn g">إضافة السؤال</button></p></form>`
   +`<hr><form data-f="pqimp" data-id="${id}"><label class="l">📥 إضافة أسئلة كتير مرة واحدة</label><textarea name="text" rows="6" dir="auto" placeholder="عدد عظام الجمجمة؟ | 20 | 22 | 24 | 2 ## الجمجمة فيها 22 عظمة&#10;عاصمة مصر؟ | القاهرة | أسوان | 1" required></textarea><p class="mut" style="font-size:13px">كل سطر سؤال: السؤال | خيار 1 | خيار 2 | ... | رقم الإجابة الصح، وتقدر تضيف شرح بعد علامة ## (اختياري).</p><p><button class="btn g">استيراد</button></p></form>`:"")+"</div>":"";
 return crumb+`<h2 style="margin-top:0">${esc(cur?cur.title:"❓ بنك الأسئلة")}</h2>`+dlBox+fg+qh+forms};
const qAdm=x=>{const s=x.st||{n:0,ok:0},pc=s.n?Math.round(s.ok/s.n*100):0,ex=x.expl?`<div class="note" style="margin:8px 0">💡 ${esc(x.expl)}</div>`:"";
 return (s.n?`<br><small class="mut">📊 ${pc}% جاوبوا صح (${s.ok} من ${s.n})${s.n>=5&&pc<40?" ⚠️ سؤال صعب":""}</small>`:"")+ex
 +`<details class="qed"><summary class="btn o">✏️ تعديل</summary><form data-f="qe" data-id="${x.id}"><label class="l">نص السؤال</label><textarea name="text" rows="2" required>${esc(x.text)}</textarea>`
 +[0,1,2,3,4,5].map(n=>`<label class="l">الخيار ${n+1}</label><input name="o${n+1}" value="${esc(x.opts[n]||"")}">`).join("")
 +`<div class="row"><div style="flex:1"><label class="l">الإجابة الصح</label><select name="correct">${[0,1,2,3,4,5].map(n=>`<option value="${n}"${n===x.correct?" selected":""}>الخيار ${n+1}</option>`).join("")}</select></div><div style="flex:1"><label class="l">الدرجة</label><input name="points" type="number" min="1" value="${x.points}"></div></div>`
 +`<label class="l">شرح الإجابة (اختياري)</label><textarea name="expl" rows="2">${esc(x.expl||"")}</textarea><p><button class="btn g">حفظ التعديل</button></p></form></details>`};
V.adminexam=async id=>{if(!me||me.role!=="admin")return '<div class="note">للمدير فقط</div>';const d=await api("/api/admin/exams/"+id),e=d.exam;
 return `<p><a href="#/admin">← كل الامتحانات</a></p><div class="card"><h3 style="margin-top:0">إعدادات الامتحان</h3>${examForm(e)}</div>
 <div class="card"><h3 style="margin-top:0">➕ إضافة سؤال</h3><form data-f="q" data-id="${e.id}"><label class="l">نص السؤال</label><textarea name="text" rows="2" required></textarea>
 ${[1,2,3,4].map(n=>`<label class="l">الخيار ${n}</label><input name="o${n}" ${n<3?"required":""}>`).join("")}<div class="row"><div style="flex:1"><label class="l">الإجابة الصح</label><select name="correct"><option value="0">الخيار 1</option><option value="1">الخيار 2</option><option value="2">الخيار 3</option><option value="3">الخيار 4</option></select></div><div style="flex:1"><label class="l">الدرجة</label><input name="points" type="number" min="1" value="1"></div></div><label class="l">شرح الإجابة (اختياري — بيظهر للطالب بعد التسليم)</label><textarea name="expl" rows="2"></textarea><p><button class="btn g">إضافة السؤال</button></p></form></div>
 <div class="card"><h3 style="margin-top:0">📥 استيراد أسئلة دفعة واحدة</h3><p class="mut">كل سؤال في سطر بالشكل: <code dir="ltr">السؤال | خيار1 | خيار2 | خيار3 | رقم الإجابة الصح</code></p><form data-f="imp" data-id="${e.id}"><textarea name="text" rows="5" placeholder="عاصمة مصر؟ | القاهرة | الإسكندرية | أسوان | 1"></textarea><p><button class="btn">استيراد</button></p></form></div>
 <h3>الأسئلة (${d.qs.length})</h3>`+(d.qs.map((x,k)=>`<div class="card"><div class="row"><b>${k+1}. ${esc(x.text)}</b><button class="btn r" data-a="delq" data-id="${x.id}" data-e="${e.id}">حذف</button></div>`+x.opts.map((o,i)=>`<div class="rv ${i===x.correct?"right":""}">${i===x.correct?"✔":"•"} ${esc(o)}</div>`).join("")+`<small class="mut">${x.points} درجة</small>`+qAdm(x)+`</div>`).join("")||'<div class="note">لسه مفيش أسئلة</div>')
 +`<div class="row"><h3>النتائج (${d.attempts.length})</h3><a class="btn o" href="/api/admin/exams/${e.id}/export.csv">⬇ تحميل Excel</a></div><div class="card tw"><table><tr><th>الطالب</th><th>الدرجة</th><th>النسبة</th><th>ترك الصفحة</th><th>التاريخ</th><th></th></tr>`
 +d.attempts.map(a=>`<tr><td>${esc(a.name)}<br><small class="mut">${esc(a.email)}</small></td><td>${a.finished?a.score+" / "+a.total:"لم يسلّم"}</td><td>${a.finished&&a.total?Math.round(a.score/a.total*100)+"%":"-"}</td><td>${a.switches}</td><td>${fmt(a.started)}</td><td><button class="btn r" data-a="delatt" data-id="${a.id}" title="حذف المحاولة عشان الطالب يمتحن تاني">🗑</button></td></tr>`).join("")+"</table></div>"};
/* ===== الإعدادات العامة + الثيم + البانر الجانبي ===== */
let ST={name:"منصة الامتحانات",announce:"",reg:true,maint:false},UL=[];
const adm=()=>!!me&&me.role==="admin",DENY='<div class="note">للمدير فقط</div>';
function annBar(){$("#ann").innerHTML=(ST.maint?'<div class="warn">🛠 الموقع تحت الصيانة حاليًا'+(adm()?" (إنت شايفه لأنك مدير)":"")+"</div>":"")+(ST.announce?`<div class="warn ann">📢 ${esc(ST.announce)}</div>`:"")}
async function loadSettings(){try{ST=await api("/api/settings")}catch(e){}const l=$(".logo .ln");if(l)l.textContent=ST.name;document.title=ST.name;annBar();nav()}
const isDark=()=>(document.documentElement.dataset.theme||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"))==="dark";
function applyTheme(){let t=null;try{t=localStorage.getItem("theme")}catch(e){}if(t)document.documentElement.dataset.theme=t}
function toggleTheme(){const n=isDark()?"light":"dark";document.documentElement.dataset.theme=n;try{localStorage.setItem("theme",n)}catch(e){}side()}
function side(){tabs();const s=$("#side");if(!s)return;const cur=location.hash||"#/",ad=adm(),
 L=(h,i,t,on)=>`<a class="sl ${(on===undefined?cur===h:on)?"on":""}" href="${h}"><span>${i}</span><span>${t}</span></a>`;
 s.innerHTML=(me?`<div class="sbox"><div class="av">${esc(me.name.trim().charAt(0)||"?")}</div><div><b>${esc(me.name)}</b><br><small class="mut">${ad?"مدير":"طالب"}</small></div></div>`
  :`<div class="sbox" style="display:block"><p class="mut" style="margin:0 0 8px">أهلاً بيك 👋</p><button class="btn" style="width:100%" data-a="auth" data-m="login">دخول</button>`+(ST.reg?`<button class="btn o" style="width:100%;margin-top:6px" data-a="auth" data-m="register">حساب جديد</button>`:"")+"</div>")
 +'<form data-f="search"><input name="q" placeholder="ابحث عن مادة أو ملف أو امتحان…" required minlength="2"></form>'
 +'<div class="sec">التصفح</div>'+L("#/",ico("home",20),"الرئيسية",cur==="#/"||cur.startsWith("#/lib"))+L("#/files",ico("files",20),"كل الملفات",cur.startsWith("#/files"))+L("#/exams",ico("exam",20),"الامتحانات المتاحة",cur.startsWith("#/exam"))+L("#/qb",ico("qa",20),"بنك الأسئلة",cur.startsWith("#/qb"))
 +(me?L("#/my",ico("trophy",20),"نتائجي")+L("#/profile",ico("user",20),"حسابي"):"")
 +(ad?'<div class="sec">الإدارة</div>'+L("#/admin/dashboard",ico("chart",20),"لوحة التحكم")+L("#/admin/users",ico("users",20),"المستخدمين")
   +L("#/admin/exams",ico("exam",20),"إدارة الامتحانات",cur==="#/admin"||cur==="#/admin/exams"||cur.startsWith("#/admin/exam/"))
   +L("#/",ico("folder",20),"إدارة الأقسام والملفات",false)+L("#/admin/results",ico("chart",20),"كل النتائج")+L("#/admin/settings",ico("gear",20),"إعدادات الموقع")
   +'<a class="sl" href="/api/admin/backup"><span>'+ico("save",20)+'</span><span>نسخة احتياطية</span></a>':"")
 +'<div class="sec">أخرى</div><button class="sl" data-a="theme"><span>'+ico(isDark()?"sun":"moon",20)+"</span><span>"+(isDark()?"الوضع الفاتح":"الوضع الداكن")+"</span></button>"
 +(me?'<button class="sl" data-a="logout"><span>'+ico("out",20)+'</span><span>تسجيل الخروج</span></button>':"")}
function tabs(){const el=$("#tabs");if(!el)return;const cur=location.hash||"#/",
 T=(h,i,t,on,act)=>act?`<button class="tab ${on?"on":""}" data-a="${act}">${ico(i,24)}<span>${t}</span></button>`:`<a class="tab ${on?"on":""}" href="${h}">${ico(i,24)}<span>${t}</span></a>`;
 el.innerHTML=T("#/","home","الرئيسية",cur==="#/"||cur==="")+T("#/files","files","الملفات",cur.startsWith("#/files")||cur.startsWith("#/lib"))+T("#/qb","qa","الأسئلة",cur.startsWith("#/qb"))+T("#/exams","exam","الامتحانات",cur.startsWith("#/exam")||cur.startsWith("#/result"))+T("","more","المزيد",document.body.classList.contains("sopen"),"menu")}
function nav(){$("#navR").innerHTML=me?`<span class="mut hsm" style="font-size:14px">${esc(me.name)}</span><button class="btn sm hsm" data-a="logout">خروج</button><button class="avb" data-a="menu" aria-label="حسابي">${me.avatar?`<img src="/api/avatar/${esc(me.avatar)}.jpg" alt="">`:esc(me.name.trim().charAt(0)||"?")}</button>`:'<button class="btn o" data-a="auth" data-m="login">دخول</button>'+(ST.reg?'<button class="btn" data-a="auth" data-m="register">حساب جديد</button>':"");side()}

/* ===== صفحات جديدة ===== */
const ago=t=>{if(!t)return"—";const s=(Date.now()-t)/1000;return s<300?"🟢 أونلاين الآن":s<3600?"من "+Math.floor(s/60)+" دقيقة":s<86400?"من "+Math.floor(s/3600)+" ساعة":fmt(t)};
const stat=(i,n,t,s)=>`<div class="stat"><div class="si">${i}</div><div><div class="sn">${n}</div><div>${t}</div>${s?`<small class="mut">${s}</small>`:""}</div></div>`;
const bars=(a,lbl)=>{const m=Math.max(1,...a);return'<div class="bars">'+a.map((v,i)=>`<div class="bc"><b>${v}</b><div class="bv" style="height:${Math.max(3,Math.round(v/m*90))}px"></div><small class="mut">${lbl[i]}</small></div>`).join("")+"</div>"};
V.exams=async()=>{const l=await api("/api/exams");return '<h2 style="margin-top:0">الامتحانات المتاحة</h2><div class="grid">'+(l.map(examCard).join("")||'<div class="note">لسه مفيش امتحانات منشورة</div>')+"</div>"};
V.search=async s=>{s=(s||"").trim();const d=s.length<2?{folders:[],items:[],exams:[]}:await api("/api/search?q="+encodeURIComponent(s));
 const none=!d.folders.length&&!d.items.length&&!d.exams.length;
 return `<h2 style="margin-top:0">نتائج البحث عن: ${esc(s)}</h2>`+(none?'<div class="note">مفيش نتائج، جرّب كلمة تانية (حرفين على الأقل)</div>':"")
 +d.folders.map(f=>`<a class="fr lnk" href="#/lib/${f.id}"><div class="tb" style="--c:#2f4bd8">${ico("folder",26)}</div><div class="fi"><div class="ft">${esc(f.title)}</div><div class="fm"><span class="tg" style="--c:#2f4bd8">قسم</span></div></div><span class="fa">${ico("chev",20)}</span></a>`).join("")
 +d.exams.map(e=>`<a class="fr lnk" href="#/exam/${e.id}"><div class="tb" style="--c:#2f4bd8">${ico("exam",26)}</div><div class="fi"><div class="ft">${esc(e.title)}</div><div class="fm"><span class="tg" style="--c:#2f4bd8">امتحان</span></div></div><span class="fa">${ico("chev",20)}</span></a>`).join("")
 +d.items.filter(i=>i.type!=="exam").map(i=>fileCard({...i,path:i.ftitle},adm(),true)).join("")};
V.profile=async()=>{if(!me)return '<div class="note">سجّل دخول الأول</div>';return `<h2 style="margin-top:0">👤 حسابي</h2><div class="card"><p><b>${esc(me.name)}</b> <span class="bd">${adm()?"مدير":"طالب"}</span></p><a class="btn o" href="#/my">🏆 نتائجي</a></div>${profAv()}<div class="card"><h3 style="margin-top:0">🔑 تغيير كلمة السر</h3><form data-f="pw"><label class="l">كلمة السر الحالية</label><input name="old" type="password" required><label class="l">كلمة السر الجديدة</label><input name="new" type="password" minlength="6" required><p><button class="btn g">حفظ</button></p></form></div>`};
V.dash=async()=>{if(!adm())return DENY;const d=await api("/api/admin/stats"),u=d.users,a=d.attempts,e=d.exams,f=d.files,
 lbl=[6,5,4,3,2,1,0].map(i=>new Date(Date.now()-i*864e5).toLocaleDateString("ar-EG",{weekday:"short"})),nf=(f.pdf||0)+(f.pptx||0)+(f.audio||0)+(f.image||0);
 return '<h2 style="margin-top:0">📊 لوحة التحكم</h2><div class="stats">'
 +stat("👥",u.total,"إجمالي المستخدمين",`طلاب ${u.students} • مديرين ${u.admins}`)+stat("🟢",u.online,"أونلاين دلوقتي","آخر 5 دقايق")
 +stat("🆕",u.week,"مسجّلين جدد","آخر 7 أيام")+stat("🚫",u.banned,"حسابات موقوفة")
 +stat("📝",e.published+" / "+e.total,"امتحانات منشورة",e.questions+" سؤال")+stat("✍️",a.finished,"محاولات مسلّمة",a.active+" جارية دلوقتي")
 +stat("🏆",a.passRate+"%","نسبة النجاح","متوسط الدرجات "+a.avg+"%")+stat("📁",d.folders,"أقسام")
 +stat("📎",nf,"ملفات مرفوعة",`📄${f.pdf||0} 📊${f.pptx||0} 🎧${f.audio||0} 🖼️${f.image||0}`)+stat("💾",(d.bytes/1048576).toFixed(1)+" MB","مساحة الملفات")+"</div>"
 +`<div class="grid"><div class="card"><h3 style="margin-top:0">🆕 تسجيلات جديدة (آخر 7 أيام)</h3>${bars(d.daily.users,lbl)}</div><div class="card"><h3 style="margin-top:0">✍️ محاولات امتحانات (آخر 7 أيام)</h3>${bars(d.daily.attempts,lbl)}</div></div>`
 +`<div class="grid"><div class="card"><div class="row"><h3 style="margin:0">👥 آخر المسجّلين</h3><a href="#/admin/users">عرض الكل</a></div>`
 +d.recentUsers.map(x=>`<div class="row" style="padding:6px 0;border-bottom:1px solid var(--bd)"><span><b>${esc(x.name)}</b><br><small class="mut" dir="ltr">${esc(x.email)}</small></span><small class="mut">${ago(x.last_seen)}</small></div>`).join("")+"</div>"
 +`<div class="card"><div class="row"><h3 style="margin:0">🏆 آخر النتائج</h3><a href="#/admin/results">عرض الكل</a></div>`
 +(d.recentAttempts.map(x=>`<div class="row" style="padding:6px 0;border-bottom:1px solid var(--bd)"><span><b>${esc(x.name)}</b><br><small class="mut">${esc(x.title)}</small></span><b>${x.finished&&x.total?Math.round(x.score/x.total*100)+"%":"لم يسلّم"}</b></div>`).join("")||'<div class="note">لسه مفيش محاولات</div>')+"</div></div>"
 +`<div class="card"><h3 style="margin-top:0">⚡ اختصارات</h3><div class="row" style="justify-content:flex-start"><a class="btn" href="#/admin/users">👥 المستخدمين</a><a class="btn" href="#/admin/exams">➕ امتحان جديد</a><a class="btn" href="#/">📁 الأقسام والملفات</a><a class="btn o" href="#/admin/settings">⚙️ الإعدادات</a><a class="btn o" href="/api/admin/backup">💾 نسخة احتياطية</a></div></div>`};
V.users=async()=>{if(!adm())return DENY;UL=await api("/api/admin/users");const on=UL.filter(x=>x.last_seen&&Date.now()-x.last_seen<3e5).length;
 return `<div class="row"><h2 style="margin:0">👥 المستخدمين (${UL.length})</h2><span><button class="btn g" data-a="newuser">➕ مستخدم جديد</button> <a class="btn o" href="/api/admin/users.csv">⬇ Excel</a></span></div>`
 +`<p class="mut">🟢 أونلاين دلوقتي: ${on} • 🚫 موقوفين: ${UL.filter(x=>x.banned).length}</p><input data-filter="ut" placeholder="🔍 ابحث بالاسم أو الإيميل…">`
 +`<div class="card tw" style="margin-top:10px"><table id="ut"><thead><tr><th>الاسم</th><th>الصلاحية</th><th>آخر ظهور</th><th>تاريخ التسجيل</th><th>الامتحانات</th><th></th></tr></thead><tbody>`
 +UL.map(x=>`<tr data-s="${esc((x.name+" "+x.email).toLowerCase())}"><td><b>${esc(x.name)}</b>${x.banned?' <span class="bd r">🚫 موقوف</span>':""}<br><small class="mut" dir="ltr">${esc(x.email)}</small></td><td><span class="bd ${x.role==="admin"?"":"g"}">${x.role==="admin"?"مدير":"طالب"}</span></td><td>${ago(x.last_seen)}</td><td>${x.created?fmt(x.created):"—"}</td><td>${x.att}${x.avg!=null?` • متوسط ${x.avg}%`:""}</td><td><button class="btn o" data-a="edituser" data-id="${x.id}">✏️ تعديل</button></td></tr>`).join("")+"</tbody></table></div>"};
function openUser(u){const d=$("#userD"),f=d.querySelector("form"),g=n=>f.elements.namedItem(n);f.dataset.id=u?u.id:"";$("#userT").textContent=u?"تعديل المستخدم":"مستخدم جديد";
 g("name").value=u?u.name:"";g("email").value=u?u.email:"";g("password").value="";g("password").required=!u;g("role").value=u?u.role:"student";g("banned").checked=!!(u&&u.banned);
 $("#pwHint").textContent=u?"(سيبها فاضية لو مش عايز تغيّرها)":"(6 أحرف على الأقل)";$("#delU").style.display=u?"block":"none";$("#delAv").style.display=u&&u.avatar?"block":"none";$("#userM").textContent="";d.showModal()}
V.results=async()=>{if(!adm())return DENY;const l=await api("/api/admin/attempts");
 return `<h2 style="margin-top:0">📈 كل النتائج (آخر ${l.length} محاولة)</h2><input data-filter="rt" placeholder="🔍 ابحث باسم الطالب أو الامتحان…"><div class="card tw" style="margin-top:10px"><table id="rt"><thead><tr><th>الطالب</th><th>الامتحان</th><th>الدرجة</th><th>النسبة</th><th>ترك الصفحة</th><th>التاريخ</th><th></th></tr></thead><tbody>`
 +l.map(a=>`<tr data-s="${esc((a.name+" "+a.email+" "+a.title).toLowerCase())}"><td>${esc(a.name)}<br><small class="mut" dir="ltr">${esc(a.email)}</small></td><td>${esc(a.title)}</td><td>${a.finished?a.score+" / "+a.total:"لم يسلّم"}</td><td>${a.finished&&a.total?Math.round(a.score/a.total*100)+"%":"-"}</td><td>${a.switches}</td><td>${fmt(a.started)}</td><td><button class="btn r" data-a="delatt" data-id="${a.id}" title="حذف المحاولة عشان الطالب يمتحن تاني">🗑</button></td></tr>`).join("")+"</tbody></table></div>"};
V.settings=async()=>{if(!adm())return DENY;const bk=await api("/api/admin/backups").catch(()=>[]);return `<h2 style="margin-top:0">⚙️ إعدادات الموقع</h2><div class="card"><form data-f="settings"><label class="l">اسم المنصة</label><input name="name" value="${esc(ST.name)}" maxlength="60" required>
 <label class="l">📢 إعلان يظهر لكل الزوار (سيبه فاضي لو مفيش)</label><textarea name="announce" rows="2" maxlength="300">${esc(ST.announce)}</textarea>
 <label class="l"><input type="checkbox" name="reg" style="width:auto" ${ST.reg?"checked":""}> السماح بتسجيل حسابات جديدة</label>
 <label class="l"><input type="checkbox" name="maint" style="width:auto" ${ST.maint?"checked":""}> 🛠 وضع الصيانة (الطلاب مش هيقدروا يستخدموا الموقع، وإنت كمدير بتفضل شغّال)</label><p><button class="btn g">حفظ الإعدادات</button></p></form></div>
 <div class="card"><h3 style="margin-top:0">💾 نسخة احتياطية</h3><p class="mut">بتحمّل ملف فيه كل بيانات الموقع (المستخدمين والامتحانات والنتائج والأقسام). الملفات المرفوعة (PDF وصور وتسجيلات) مش داخلة فيها. احتفظ بالنسخة في مكان آمن لأنها فيها بيانات الطلاب.</p><a class="btn" href="/api/admin/backup">⬇ تحميل نسخة احتياطية</a><h4>🗓 النسخ التلقائية (بتتعمل يوميًا، وبيتحفظ آخر 7)</h4>${bk.length?bk.map(x=>`<div class="row"><span dir="ltr">${esc(x.name)} <small class="mut">(${Math.round(x.size/1024)} ك.ب)</small></span><a class="btn o" href="/api/admin/backups/${encodeURIComponent(x.name)}">⬇ تحميل</a></div>`).join(""):'<p class="mut">أول نسخة تلقائية بتتعمل بعد دقيقة من تشغيل السيرفر.</p>'}<p class="mut">النسخ التلقائية على نفس الـ Volume، فحمّل نسخة على جهازك من وقت للتاني.</p></div>`};
async function route(){clearInterval(timer);side();if(!TK)window.onbeforeunload=null;const p=(location.hash.slice(1)||"/").split("/");let v;
 if(TK&&p[1]!=="take"){const t=TK;if(confirm("الامتحان لسه شغال، تسلّمه دلوقتي؟"))await finish(false);else{location.hash="#/take/"+t.id;return}}
 document.body.classList.toggle("exam",p[1]==="take");
 try{if(p[1]==="exam")v=await V.exam(p[2]);else if(p[1]==="take")v=await V.take(p[2]);else if(p[1]==="result")v=await V.result(p[2]);else if(p[1]==="cert")v=await V.cert(p[2]);else if(p[1]==="verify")v=await V.verify(p[2]);else if(p[1]==="lib")v=await V.lib(+p[2]);else if(p[1]==="my")v=await V.my();else if(p[1]==="admin"&&p[2]==="exam")v=await V.adminexam(p[3]);else if(p[1]==="admin"&&p[2]==="dashboard")v=await V.dash();else if(p[1]==="admin"&&p[2]==="users")v=await V.users();else if(p[1]==="admin"&&p[2]==="results")v=await V.results();else if(p[1]==="admin"&&p[2]==="settings")v=await V.settings();else if(p[1]==="admin")v=await V.admin();else if(p[1]==="exams")v=await V.exams();else if(p[1]==="search")v=await V.search(decodeURIComponent(p[2]||""));else if(p[1]==="files")v=await V.files(p[2],decodeURIComponent(p[3]||""));else if(p[1]==="qb")v=await V.qb(+p[2]||0);else if(p[1]==="profile")v=await V.profile();else v=await V.home()}catch(e){v='<div class="note">'+esc(e.message)+"</div>"}
 if(v!=null){$("#app").innerHTML=v;scrollTo(0,0)}}
async function loadMe(){me=(await api("/api/me")).user;annBar();nav();route()}
document.addEventListener("click",async e=>{const b=e.target.closest("[data-a]");if(!b)return;const a=b.dataset.a,id=b.dataset.id;
 if(OPENK[a])rec({a,type:OPENK[a],title:b.dataset.t,u:b.dataset.u,yt:b.dataset.yt,dl:b.dataset.dl});
 try{
  if(a==="auth"){mode=b.dataset.m;$("#authT").textContent=mode==="login"?"تسجيل الدخول":"حساب جديد";$("#regF").style.display=mode==="login"?"none":"block";$("#authM").textContent="";$("#authD").showModal()}
  else if(a==="closeauth")$("#authD").close();
  else if(a==="logout"){apStop();await send("POST","/api/logout");location.hash="#/";await loadMe()}
  else if(a==="start"){if(!me){alert("سجّل دخول الأول");return}const cd=$("#xcode"),d=await send("POST","/api/exams/"+id+"/start",{code:cd?cd.value:""});location.hash="#/take/"+d.id}
  else if(a==="pick"){pickAns(+b.dataset.q,+b.dataset.o)}
  else if(a==="pickphoto"){$("#pfPhoto").click()}
  else if(a==="delphoto"){if(confirm("تمسح صورتك؟")){await api("/api/me/avatar",{method:"DELETE"});await loadMe()}}
  else if(a==="hidenudge"){try{localStorage.setItem("noAvNudge","1")}catch(x){}const n=$("#avNudge");if(n)n.remove()}
  else if(a==="deluseravatar"){const uid=$("#userD form").dataset.id;if(uid&&confirm("تمسح صورة المستخدم ده؟")){await api("/api/admin/users/"+uid+"/avatar",{method:"DELETE"});$("#userD").close();route()}}
  else if(a==="qpdf"){await qbPdf(+id||0,b.dataset.ans==="1",b)}
  else if(a==="mvi"){const el=b.closest(".fr"),d=+b.dataset.d;let s=el;do{s=d<0?s.previousElementSibling:s.nextElementSibling}while(s&&s.dataset.t!==el.dataset.t);if(!s)return;b.disabled=true;try{await send("POST","/api/admin/items/"+id+"/move",{dir:d});d<0?s.before(el):s.after(el);el.scrollIntoView({block:"nearest"})}finally{b.disabled=false}}
  else if(a==="flag"){const q=TK.qs[TK.i];TK.fl[q.id]=!TK.fl[q.id];drawQ()}
  else if(a==="fgo"){$("#finD").close();TK.i=+b.dataset.k;drawQ()}else if(a==="fin_no"){$("#finD").close()}else if(a==="fin_ok"){await finish(false)}
  else if(a==="rvf"){$("#rvl").dataset.f=b.dataset.f;document.querySelectorAll('.chp[data-a="rvf"]').forEach(c=>c.classList.toggle("on",c===b))}
  else if(a==="prev"){TK.i--;drawQ()}else if(a==="next"){TK.i++;drawQ()}else if(a==="go"){TK.i=+b.dataset.k;drawQ()}
  else if(a==="finish"){openFin()}
  else if(a==="pub"){await send("POST","/api/admin/exams/"+id+"/publish",{on:+b.dataset.on});route()}
  else if(a==="delexam"){if(confirm("حذف الامتحان وكل أسئلته ونتايجه نهائيًا؟")){await api("/api/admin/exams/"+id,{method:"DELETE"});route()}}
  else if(a==="renf"){const t=prompt("الاسم الجديد للقسم:",b.dataset.t);if(t){await send("PUT","/api/admin/folders/"+id,{title:t});route()}}
  else if(a==="delf"){if(confirm("حذف القسم بكل اللي جواه من أقسام وملفات؟ مفيش رجوع.")){await api("/api/admin/folders/"+id,{method:"DELETE"});route()}}
  else if(a==="deli"){if(confirm("حذف العنصر ده من القسم؟")){await api("/api/admin/items/"+id,{method:"DELETE"});route()}}
  else if(a==="pqans"){b.disabled=true;try{const c=b.closest(".card"),r=await send("POST","/api/pq/"+id+"/answer",{choice:+b.dataset.c});QBS[id]=r;c.outerHTML=pqHtml(r,[...document.querySelectorAll(".pq")].indexOf(c),false);const sm=$("#pqsum");if(sm)sm.innerHTML=pqSum()}catch(err){b.disabled=false;throw err}}
  else if(a==="renqf"){const t=prompt("الاسم الجديد:",b.dataset.t);if(t){await send("PUT","/api/admin/qfolders/"+id,{title:t});route()}}
  else if(a==="delqf"){if(confirm("حذف القسم بكل اللي جواه من أقسام وأسئلة؟ مفيش رجوع.")){await api("/api/admin/qfolders/"+id,{method:"DELETE"});route()}}
  else if(a==="delpq"){if(confirm("حذف السؤال؟")){await api("/api/admin/pq/"+id,{method:"DELETE"});route()}}
  else if(a==="rstpq"){if(confirm("تصفير إجابات الطلاب على السؤال ده؟")){const r=await send("POST","/api/admin/pq/"+id+"/reset");alert("اتصفّر "+r.cleared+" إجابة");route()}}
  else if(a==="flt"){const t=b.dataset.t,l=$("#flist");if(l)l.dataset.f=t;document.querySelectorAll("#fchips .chp").forEach(x=>x.classList.toggle("on",x===b))}
  else if(a==="morefiles"){b.disabled=true;try{const off=+b.dataset.off,d=await api("/api/files?limit=30&offset="+off+(b.dataset.t!=="all"?"&type="+b.dataset.t:"")+(b.dataset.q?"&q="+encodeURIComponent(b.dataset.q):""));
    $("#fl").insertAdjacentHTML("beforeend",d.items.map(i=>fileCard(i,false,true)).join(""));const n=off+d.items.length;if(n>=d.total)b.parentNode.remove();else{b.dataset.off=n;b.disabled=false;b.textContent="عرض المزيد ("+(d.total-n)+")"}}catch(err){b.disabled=false;throw err}}
  else if(a==="menu"){document.body.classList.toggle("sopen");tabs()}
  else if(a==="theme")toggleTheme();
  else if(a==="newuser")openUser(null);
  else if(a==="edituser")openUser(UL.find(x=>x.id==id));
  else if(a==="closeuser")$("#userD").close();
  else if(a==="deluser"){const uid=$("#userD form").dataset.id;if(uid&&confirm("حذف المستخدم ده وكل محاولاته نهائيًا؟")){await api("/api/admin/users/"+uid,{method:"DELETE"});$("#userD").close();route()}}
  else if(a==="delatt"){if(confirm("حذف المحاولة دي؟ الطالب هيقدر يمتحن تاني.")){await api("/api/admin/attempts/"+id,{method:"DELETE"});route()}}
  else if(a==="dupexam"){const d=await send("POST","/api/admin/exams/"+id+"/duplicate");location.hash="#/admin/exam/"+d.id}
  else if(a==="reni"){const t=prompt("الاسم الجديد:",b.dataset.t);if(t){await send("PUT","/api/admin/items/"+id,{title:t});route()}}
  else if(a==="needlogin")alert("سجّل دخول الأول علشان تفتح الملفات");
  else if(a==="openpdf")openPdf(b.dataset.u,b.dataset.t,b);
  else if(a==="openimg")openImg(b.dataset.u,b.dataset.t,b);
  else if(a==="playaudio")openAudio(b.dataset.u,b.dataset.t,b);
  else if(a==="playvideo")openVideo(b.dataset,b);
  else if(a==="togdl"){await send("PUT","/api/admin/items/"+id+"/dl",{on:+b.dataset.on});route()}
  else if(a==="delq"){if(confirm("حذف السؤال؟")){await api("/api/admin/questions/"+id,{method:"DELETE"});route()}}
 }catch(err){alert(err.message)}});
document.addEventListener("submit",async e=>{const f=e.target,k=f.dataset.f;if(!k)return;e.preventDefault();const o=Object.fromEntries(new FormData(f)),id=f.dataset.id;
 try{
  if(k==="auth"){try{if(mode!=="login"&&REG_PHOTO)o.photo=REG_PHOTO;await send("POST",mode==="login"?"/api/login":"/api/register",o);REG_PHOTO=null;const pv=$("#regPv");if(pv){pv.style.backgroundImage="";pv.textContent="+"}$("#authD").close();f.reset();await loadMe()}catch(err){$("#authM").textContent=err.message}}
  else if(k==="exam"){o.show_ans=f.show_ans.checked;o.opens=o.opens?new Date(o.opens).getTime():0;o.closes=o.closes?new Date(o.closes).getTime():0;o.publish_at=o.publish_at?new Date(o.publish_at).getTime():0;if(id){await send("PUT","/api/admin/exams/"+id,o);alert("تم الحفظ ✔")}else{const d=await send("POST","/api/admin/exams",o);location.hash="#/admin/exam/"+d.id}}
  else if(k==="folder"){await send("POST","/api/admin/folders",{parent:+id,title:o.title});route()}
  else if(k==="file"){const fs=[...f.elements.namedItem("file").files];if(!fs.length)return;upAdd(+id,fs,(o.title||"").trim());f.reset();
   $("#upm").textContent="بدأ الرفع ⬆ تابعه من الشريط اللي تحت. تقدر تتنقل في الموقع وهو مكمّل، بس ماتقفلش الصفحة لحد ما يخلص."}
  else if(k==="link"){await send("POST","/api/admin/folders/"+id+"/link",{title:o.title,url:o.url});route()}
   else if(k==="addexam"){await send("POST","/api/admin/folders/"+id+"/exam",{exam_id:+o.exam_id});route()}
  else if(k==="q"){await send("POST","/api/admin/exams/"+id+"/questions",{text:o.text,opts:[o.o1,o.o2,o.o3,o.o4],correct:+o.correct,points:+o.points,expl:o.expl});route()}
  else if(k==="qe"){const raw=[1,2,3,4,5,6].map(n=>(o["o"+n]||"").trim()),sel=+o.correct;if(!raw[sel]){alert("الإجابة الصح لازم تكون خيار مكتوب");return}const opts=[],map={};raw.forEach((t,i)=>{if(t){map[i]=opts.length;opts.push(t)}});
   await send("PUT","/api/admin/questions/"+id,{text:o.text,opts,correct:map[sel],points:+o.points,expl:o.expl});route()}
  else if(k==="qfolder"){await send("POST","/api/admin/qfolders",{title:o.title,parent:+id});route()}
  else if(k==="pqq"||k==="pqe"){const m=pqOpts([1,2,3,4,5,6].map(n=>(o["o"+n]||"").trim()),+o.correct);if(!m){alert("الإجابة الصح لازم تكون خيار مكتوب");return}
   await send(k==="pqq"?"POST":"PUT",k==="pqq"?"/api/admin/qfolders/"+id+"/questions":"/api/admin/pq/"+id,{text:o.text,opts:m.opts,correct:m.correct,expl:o.expl});route()}
  else if(k==="pqimp"){const r=await send("POST","/api/admin/qfolders/"+id+"/import",{text:o.text});alert("تمت إضافة "+r.ok+" سؤال"+(r.bad?" وتخطي "+r.bad+" سطر فيه خطأ":""));route()}
  else if(k==="fsearch"){location.hash="#/files/"+f.dataset.t+((o.q||"").trim()?"/"+encodeURIComponent(o.q.trim()):"")}
  else if(k==="search"){document.body.classList.remove("sopen");location.hash="#/search/"+encodeURIComponent(o.q.trim())}
  else if(k==="user"){o.banned=f.elements.namedItem("banned").checked;try{if(id)await send("PUT","/api/admin/users/"+id,o);else await send("POST","/api/admin/users",o);$("#userD").close();route()}catch(err){$("#userM").textContent=err.message}}
  else if(k==="settings"){o.reg=f.elements.namedItem("reg").checked;o.maint=f.elements.namedItem("maint").checked;await send("PUT","/api/admin/settings",o);await loadSettings();alert("تم الحفظ ✔")}
  else if(k==="pw"){await send("POST","/api/me/password",o);f.reset();alert("تم تغيير كلمة السر ✔")}
  else if(k==="imp"){const d=await send("POST","/api/admin/exams/"+id+"/import",{text:o.text});alert(`تم استيراد ${d.ok} سؤال`+(d.bad?` وتم تجاهل ${d.bad} سطر غير صحيح`:""));route()}
 }catch(err){alert(err.message)}});
/* تحميل بنك الأسئلة كملف PDF: بنرسم الصفحات على canvas (عشان الخط العربي يتشكّل صح) ونحطها في ملف PDF بسيط من غير مكتبات خارجية */
function pdfFromJpegs(jp,W,H){const enc=new TextEncoder(),parts=[],offs=[];let len=0;
 const add=x=>{const b=typeof x==="string"?enc.encode(x):x;parts.push(b);len+=b.length},obj=(n,body)=>{offs[n]=len;add(n+" 0 obj\n"+body+"\nendobj\n")};
 const n=jp.length;add("%PDF-1.4\n");obj(1,"<</Type/Catalog/Pages 2 0 R>>");obj(2,"<</Type/Pages/Count "+n+"/Kids["+jp.map((_,k)=>(3+3*k)+" 0 R").join(" ")+"]>>");
 jp.forEach((j,k)=>{const p=3+3*k,c=p+1,im=p+2,cs="q 595 0 0 842 0 0 cm /Im0 Do Q";
  obj(p,"<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</XObject<</Im0 "+im+" 0 R>>>>/Contents "+c+" 0 R>>");
  obj(c,"<</Length "+cs.length+">>\nstream\n"+cs+"\nendstream");
  offs[im]=len;add(im+" 0 obj\n<</Type/XObject/Subtype/Image/Width "+W+"/Height "+H+"/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length "+j.length+">>\nstream\n");add(j);add("\nendstream\nendobj\n")});
 const tot=3*n+3,xr=len;let x="xref\n0 "+tot+"\n0000000000 65535 f \n";for(let i=1;i<tot;i++)x+=String(offs[i]).padStart(10,"0")+" 00000 n \n";
 add(x+"trailer\n<</Size "+tot+"/Root 1 0 R>>\nstartxref\n"+xr+"\n%%EOF");return new Blob(parts,{type:"application/pdf"})}
async function buildQbPdf(d,ans){const W=1190,H=1684,M=72,CW=W-2*M,LIM=H-110,FF="Cairo,Tahoma,Arial,sans-serif",S=(ST&&ST.name)||"بنك الأسئلة",LT="أبجدهوزحط",R=W-M,TX=R-62,TW=CW-62;
 try{await Promise.all([document.fonts.load("400 24px Cairo","ابجد"),document.fonts.load("700 24px Cairo","ابجد")])}catch(e){}
 const cv=document.createElement("canvas");cv.width=W;cv.height=H;const cx=cv.getContext("2d"),jp=[];let y=M,pn=0;
 const fnt=(w,s)=>w+" "+s+"px "+FF,rr=(x,yy,w,h,r)=>{cx.beginPath();cx.roundRect?cx.roundRect(x,yy,w,h,r):cx.rect(x,yy,w,h);cx.fill()};
 const jpg=()=>{cx.direction="rtl";cx.textAlign="center";cx.textBaseline="top";cx.font=fnt("400",20);cx.fillStyle="#94a3b8";cx.fillText(S+" • صفحة "+(++pn),W/2,H-62);
  const b=atob(cv.toDataURL("image/jpeg",.82).split(",")[1]),u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);jp.push(u)};
 const np=first=>{if(!first)jpg();cx.fillStyle="#fff";cx.fillRect(0,0,W,H);cx.direction="rtl";cx.textBaseline="top";y=M};
 const wrap=(t,f,mw)=>{cx.font=f;const out=[];String(t).split("\n").forEach(par=>{const ws=par.split(/\s+/).filter(Boolean);let cur="";for(const w of ws){const t2=cur?cur+" "+w:w;if(!cur||cx.measureText(t2).width<=mw)cur=t2;else{out.push(cur);cur=w}}out.push(cur)});return out};
 const put=(lines,f,col,xr,lh)=>{for(const l of lines){if(y+lh>LIM)np();cx.font=f;cx.fillStyle=col;cx.textAlign="right";cx.fillText(l,xr,y+4);y+=lh}};
 const badge=(txt,x,yy,r,fill,col)=>{cx.fillStyle=fill;cx.beginPath();cx.arc(x,yy,r,0,7);cx.fill();cx.fillStyle=col;cx.font=fnt("700",r>20?24:22);cx.textAlign="center";cx.fillText(txt,x,yy-r+(r>20?8:7))};
 np(true);cx.fillStyle="#2f4bd8";cx.fillRect(0,0,W,14);y=M+10;
 put([S],fnt("800",44),"#2f4bd8",R,70);put(wrap(d.title,fnt("700",34),CW),fnt("700",34),"#16213a",R,56);
 put([d.total+" سؤال • "+(ans?"نسخة بالإجابات والشرح":"نسخة بدون إجابات")+" • "+new Date().toLocaleDateString("ar-EG")],fnt("400",22),"#6a7590",R,40);
 cx.fillStyle="#e3e8f3";cx.fillRect(M,y+8,CW,3);y+=34;
 for(const g of d.groups){
  if(d.groups.length>1){const f=fnt("700",28),L=wrap(g.title,f,CW-40),h=L.length*46+22;if(y+h+160>LIM)np();cx.fillStyle="#2f4bd8";rr(M,y,CW,h,16);cx.fillStyle="#fff";cx.font=f;cx.textAlign="right";L.forEach((l,i)=>cx.fillText(l,R-20,y+14+i*46));y+=h+22}
  g.qs.forEach((q,k)=>{const fq=fnt("700",26),fo=fnt("400",24),fe=fnt("400",22),qL=wrap(q.text,fq,TW),oL=q.opts.map(o=>wrap(o,fo,TW-8)),eL=ans&&q.expl?wrap("الشرح: "+q.expl,fe,CW-40):[];
   const h=Math.max(1,qL.length)*44+10+oL.reduce((s,l)=>s+l.length*40+10,0)+(eL.length?eL.length*36+24:0);
   if(y+h>LIM&&y>M+60&&h<LIM-M)np();
   if(y+44>LIM)np();badge(String(k+1),R-22,y+22,22,"#2f4bd8","#fff");put(qL,fq,"#16213a",TX,44);y+=10;
   q.opts.forEach((o,i)=>{const ok=ans&&q.correct===i,L=oL[i],hh=L.length*40;if(y+hh>LIM)np();
    if(ok){cx.fillStyle="#dcfce7";rr(M,y-4,CW,hh+8,12)}
    badge(LT[i]||String(i+1),R-22,y+18,18,ok?"#16a34a":"#e8edff",ok?"#fff":"#2f4bd8");
    cx.font=fnt(ok?"700":"400",24);cx.fillStyle=ok?"#166534":"#16213a";cx.textAlign="right";L.forEach((l,j)=>cx.fillText(l,TX,y+4+j*40));
    if(ok){cx.textAlign="left";cx.font=fnt("700",26);cx.fillText("✓",M+16,y+2)}y+=hh+10});
   if(eL.length){const hh=eL.length*36+16;if(y+hh>LIM)np();cx.fillStyle="#f1f5f9";rr(M,y,CW,hh,12);cx.font=fe;cx.fillStyle="#475569";cx.textAlign="right";eL.forEach((l,j)=>cx.fillText(l,R-20,y+10+j*36));y+=hh+8}
   y+=24})}
 jpg();return pdfFromJpegs(jp,W,H)}
async function qbPdf(id,ans,btn){const bt=[...document.querySelectorAll("#pqdl .btn")],old=btn.textContent;bt.forEach(x=>x.disabled=true);btn.textContent="جاري تجهيز الملف…";
 try{const d=await api("/api/qb/"+id+"/export?ans="+(ans?1:0));if(!d.total){alert("مفيش أسئلة في القسم ده");return}
  await new Promise(r=>setTimeout(r,40));const blob=await buildQbPdf(d,ans),u=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=u;a.download=((d.title||"بنك الأسئلة").replace(/[\\\/:*?"<>|]+/g," ").trim().slice(0,60)||"بنك الأسئلة")+(ans?" - بالإجابات":"")+".pdf";document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),60000)}
 catch(e){alert((e&&e.message)||"حصلت مشكلة في تجهيز الملف")}finally{bt.forEach(x=>x.disabled=false);btn.textContent=old}}
/* سحب وترتيب الملفات بالإصبع أو الماوس من مقبض "اسحب" (للمدير) */
let DR=null;
function drPlace(){const el=DR.el,y=DR.y,sibs=[...el.parentElement.children].filter(x=>x!==el&&x.dataset.t===DR.t&&x.offsetParent);
 const ref=sibs.find(s=>{const r=s.getBoundingClientRect();return y<r.top+r.height/2});
 if(ref){if(el.nextElementSibling!==ref)ref.before(el)}else{const last=sibs[sibs.length-1];if(last&&last.nextElementSibling!==el)last.after(el)}}
function drScroll(){if(!DR)return;const y=DR.y,top=64+90,bot=innerHeight-90-(innerWidth<=860?64:0);let d=0;if(y<top)d=-Math.ceil((top-y)/6);else if(y>bot)d=Math.ceil((y-bot)/6);
 if(d){scrollBy(0,Math.max(-22,Math.min(22,d)));drPlace()}DR.raf=requestAnimationFrame(drScroll)}
document.addEventListener("pointerdown",e=>{const h=e.target.closest(".grip");if(!h||DR||(e.pointerType==="mouse"&&e.button!==0))return;const el=h.closest(".fr");if(!el||!el.dataset.id)return;e.preventDefault();
 DR={el,t:el.dataset.t,pid:e.pointerId,y:e.clientY,start:[...el.parentElement.children].indexOf(el)};try{h.setPointerCapture(e.pointerId)}catch(x){}
 el.classList.add("drag");document.body.classList.add("dragging");if(navigator.vibrate)try{navigator.vibrate(15)}catch(x){}DR.raf=requestAnimationFrame(drScroll)});
document.addEventListener("pointermove",e=>{if(!DR||e.pointerId!==DR.pid)return;e.preventDefault();DR.y=e.clientY;drPlace()},{passive:false});
async function drEnd(e,cancel){if(!DR||e.pointerId!==DR.pid)return;const d=DR;DR=null;cancelAnimationFrame(d.raf);d.el.classList.remove("drag");document.body.classList.remove("dragging");
 const kids=[...d.el.parentElement.children];if(cancel){route();return}if(kids.indexOf(d.el)===d.start)return;
 const ids=kids.filter(x=>x.dataset.t===d.t&&x.dataset.id).map(x=>+x.dataset.id);
 try{await send("POST","/api/admin/items/order",{ids});toast("تم حفظ الترتيب ✔")}catch(err){alert((err&&err.message)||"حصلت مشكلة في حفظ الترتيب");route()}}
document.addEventListener("pointerup",e=>drEnd(e,false));document.addEventListener("pointercancel",e=>drEnd(e,true));
document.addEventListener("contextmenu",e=>{if(e.target.closest(".grip"))e.preventDefault()});
document.addEventListener("change",async e=>{const t=e.target;
 if(t.id==="regPhoto"){try{REG_PHOTO=t.files[0]?await imgToJpeg(t.files[0]):null;const pv=$("#regPv");pv.style.backgroundImage=REG_PHOTO?`url(${REG_PHOTO})`:"";pv.textContent=REG_PHOTO?"":"+";$("#authM").textContent=""}catch(err){REG_PHOTO=null;t.value="";$("#authM").textContent=err.message}}
 else if(t.id==="pfPhoto"){try{const p=await imgToJpeg(t.files[0]);await send("POST","/api/me/avatar",{photo:p});await loadMe()}catch(err){alert(err.message||"حصلت مشكلة في رفع الصورة");t.value=""}}
 else if(t.id==="honorT"){try{await send("POST","/api/me/honor",{show:t.checked});if(me)me.honor=t.checked}catch(err){t.checked=!t.checked;alert(err.message)}}});
/* اختصارات الكيبورد أثناء الامتحان: ← التالي، → السابق (الواجهة RTL)، 1-9 لاختيار إجابة */
document.addEventListener("keydown",e=>{if(!TK||e.ctrlKey||e.metaKey||e.altKey||document.querySelector("dialog[open]"))return;const q=TK.qs[TK.i];
 if(e.key==="ArrowLeft"){e.preventDefault();if(TK.i<TK.qs.length-1){TK.i++;drawQ()}}
 else if(e.key==="ArrowRight"){e.preventDefault();if(TK.i>0){TK.i--;drawQ()}}
 else if(/^[1-9]$/.test(e.key)){const o=q.opts[+e.key-1];if(o)pickAns(q.id,o.i)}});
document.addEventListener("visibilitychange",()=>{if(TK&&document.hidden)TK.sw++});
document.addEventListener("input",e=>{const t=e.target.dataset&&e.target.dataset.filter;if(!t)return;const v=e.target.value.trim().toLowerCase();document.querySelectorAll("#"+t+" tr[data-s]").forEach(tr=>{tr.style.display=tr.dataset.s.includes(v)?"":"none"})});
document.addEventListener("click",e=>{if(e.target.closest("#side a"))document.body.classList.remove("sopen")});

/* ================= نافذة مشتركة (PDF / صوت) ================= */
let OV=null;
function openOv(el,opener,onclose){closeOv(true);OV={el,opener,onclose,pushed:true};document.body.appendChild(el);document.body.classList.add("vopen");history.pushState({ov:1},"",location.href)}
function closeOv(silent){if(!OV)return;if(!silent&&OV.pushed){history.back();return}cleanupOv()}
function cleanupOv(){if(!OV)return;const o=OV;OV=null;try{o.onclose&&o.onclose()}catch(e){}o.el.remove();document.body.classList.remove("vopen");if(o.opener&&o.opener.isConnected)o.opener.focus()}
addEventListener("popstate",()=>{if(OV)cleanupOv()});
addEventListener("hashchange",()=>{if(OV)cleanupOv()});
const mk=(h,c)=>{const d=document.createElement("div");if(c)d.className=c;d.innerHTML=h;return d};

/* ================= عارض PDF (pdf.js متحمّل من السيرفر نفسه) ================= */
let PJL=null;
const loadPdfjs=()=>PJL||(PJL=import("/pdfjs.min.mjs").then(m=>{m.GlobalWorkerOptions.workerSrc="/pdfjs.worker.min.mjs";return m}).catch(e=>{PJL=null;throw e}));
/* علامة مائية خفيفة باسم الطالب على صفحات الـ PDF (رادع للتسريب مش حماية كاملة) */
function wmark(c){const n=me&&me.role!=="admin"?me.name:"";if(!n)return;try{const x=c.getContext("2d");x.save();x.setTransform(1,0,0,1,0,0);x.globalAlpha=.08;x.fillStyle="#000";x.font="bold "+Math.round(c.width/17)+"px sans-serif";x.textAlign="center";x.textBaseline="middle";x.rotate(-Math.PI/6);const st=c.width/3;for(let yy=-c.height;yy<c.height*1.6;yy+=st)for(let xx=-c.width;xx<c.width*1.6;xx+=st*1.7)x.fillText(n,xx,yy);x.restore()}catch(e){}}
/* عرض الصورة جوه الموقع (من غير ما نفتح تبويب أو صفحة جديدة) مع تكبير وتصغير */
function openImg(u,title,opener){
 const dlOk=!(opener&&opener.dataset&&opener.dataset.dl==="0");
 const o=mk(`<div class="vtb"><button class="ib" data-v="close" title="إغلاق (Esc)">✕</button><span class="vt">${esc(title)}</span><button class="ib" data-v="zout" title="تصغير">−</button><span class="zl" id="imz">100%</span><button class="ib" data-v="zin" title="تكبير">+</button><button class="ib" data-v="fit" title="ملاءمة الشاشة">↔</button>${dlOk?`<a class="ib" href="${u}?dl=1" title="تحميل الصورة">⬇</a>`:""}</div><div class="vpg imgv"><div class="vmsg" id="imm">جاري تحميل الصورة…</div><img alt="${esc(title)}" hidden></div>`,"ovl");
 const img=o.querySelector("img"),zl=o.querySelector("#imz"),msg=o.querySelector("#imm");let z=1,base=0;
 const apply=()=>{img.style.maxWidth=z===1?"":"none";img.style.maxHeight=z===1?"":"none";img.style.width=z===1?"":Math.round(base*z)+"px";zl.textContent=Math.round(z*100)+"%"};
 img.onload=()=>{msg.remove();img.hidden=false;base=img.clientWidth||img.naturalWidth};
 img.onerror=()=>{msg.textContent="تعذّر تحميل الصورة"};
 img.src=u;
 img.addEventListener("dblclick",()=>{z=z>1?1:2.5;apply()});
 o.addEventListener("click",e=>{const b=e.target.closest("[data-v]");if(!b)return;const v=b.dataset.v;if(v==="close")closeOv();else if(v==="zin"){z=Math.min(6,z*1.4);apply()}else if(v==="zout"){z=Math.max(1,z/1.4);apply()}else if(v==="fit"){z=1;apply()}});
 o.addEventListener("keydown",e=>{if(e.key==="+"||e.key==="="){z=Math.min(6,z*1.4);apply()}else if(e.key==="-"){z=Math.max(1,z/1.4);apply()}});
 openOv(o,opener,null);o.tabIndex=-1;o.querySelector('[data-v="close"]').focus()}
function openPdf(u,title,opener){
 const dlOk=!(opener&&opener.dataset&&opener.dataset.dl==="0");
 const o=mk(`<div class="vtb"><button class="ib" data-v="close" title="إغلاق (Esc)">✕</button><span class="vt">${esc(title)}</span>
  <button class="ib" data-v="zout" title="تصغير">−</button><span class="zl" id="pvz">100%</span><button class="ib" data-v="zin" title="تكبير">+</button><button class="ib" data-v="fit" title="ملاءمة عرض الصفحة">↔</button>
  <span class="row" style="gap:4px;direction:ltr"><input class="pgn" id="pvn" type="number" min="1" value="1" aria-label="رقم الصفحة"><span id="pvt" class="mut">/ –</span></span>
  ${dlOk?`<a class="ib" href="${u}?dl=1" title="تحميل الملف">⬇</a>`:""}</div><div class="vpg" id="pvs"><div class="vmsg">جاري تحميل الملف…</div></div>`,"ovl");
 const P={doc:null,task:null,pg:[],bw:612,bh:792,z:1,fit:true,obs:null,raf:0,dead:false};
 const sc=o.querySelector("#pvs"),zl=o.querySelector("#pvz"),pn=o.querySelector("#pvn"),pt=o.querySelector("#pvt");
 const fitZ=()=>Math.max(.3,Math.min(2,(sc.clientWidth-24)/P.bw));
 const setZ=(z,keep)=>{z=Math.min(4,Math.max(.3,z));const r=keep&&sc.scrollHeight?sc.scrollTop/sc.scrollHeight:0;P.z=z;zl.textContent=Math.round(z*100)+"%";layout();if(keep)sc.scrollTop=r*sc.scrollHeight};
 function layout(){P.pg.forEach(w=>{if(w._t)try{w._t.cancel()}catch(e){}w._t=null;w._z=null;w._busy=false;w.replaceChildren(String(w.dataset.n));w.style.width=Math.round(P.bw*P.z)+"px";w.style.height=Math.round(P.bh*P.z)+"px"});
  if(P.obs){P.obs.disconnect();P.pg.forEach(w=>P.obs.observe(w))}}
 async function render(w){if(w._busy||w._z===P.z||P.dead)return;w._busy=true;const z=P.z;
  try{const pg=await P.doc.getPage(+w.dataset.n);if(P.dead||z!==P.z){w._busy=false;return}
   const vp=pg.getViewport({scale:z}),d=Math.min(devicePixelRatio||1,2.5),c=document.createElement("canvas");
   c.width=Math.floor(vp.width*d);c.height=Math.floor(vp.height*d);c.style.width=Math.round(vp.width)+"px";c.style.height=Math.round(vp.height)+"px";
   w.style.width=c.style.width;w.style.height=c.style.height;
   const t=pg.render({canvas:c,viewport:vp,transform:d!==1?[d,0,0,d,0,0]:null});w._t=t;await t.promise;
   if(P.dead||z!==P.z){c.width=0;w._busy=false;return}
   wmark(c);
   w.replaceChildren(c);w._z=z;w._t=null;w._busy=false}
  catch(e){w._busy=false;if(e&&e.name!=="RenderingCancelledException")console.error(e)}}
 function unrender(w){const c=w.querySelector("canvas");if(c){c.width=0;c.height=0}w.replaceChildren(String(w.dataset.n));w._z=null;if(w._t){try{w._t.cancel()}catch(e){}w._t=null}w._busy=false}
 const cur=()=>{const y=sc.scrollTop+sc.clientHeight/3;let n=1;for(let i=0;i<P.pg.length;i++){if(P.pg[i].offsetTop+P.pg[i].offsetHeight>y){n=i+1;break}n=i+1}return n};
 sc.addEventListener("scroll",()=>{if(P.raf)return;P.raf=requestAnimationFrame(()=>{P.raf=0;if(document.activeElement!==pn)pn.value=cur()})});
 pn.addEventListener("change",()=>{const n=Math.min(P.pg.length,Math.max(1,+pn.value||1));pn.value=n;sc.scrollTop=P.pg[n-1].offsetTop-8});
 pn.addEventListener("keydown",e=>{if(e.key==="Enter")pn.blur()});
 let rt=0;const onR=()=>{clearTimeout(rt);rt=setTimeout(()=>{if(P.fit&&P.doc)setZ(fitZ(),true)},200)};addEventListener("resize",onR);
 o.addEventListener("click",e=>{const b=e.target.closest("[data-v]");if(!b)return;const v=b.dataset.v;
  if(v==="close")closeOv();else if(v==="zin"){P.fit=false;setZ(P.z*1.2,true)}else if(v==="zout"){P.fit=false;setZ(P.z/1.2,true)}else if(v==="fit"){P.fit=true;setZ(fitZ(),true)}});
 o.addEventListener("keydown",e=>{if(e.target===pn)return;if(e.key==="+"||e.key==="="){P.fit=false;setZ(P.z*1.2,true)}else if(e.key==="-"){P.fit=false;setZ(P.z/1.2,true)}});
 function fallback(){sc.innerHTML=`<div class="vmsg">تعذّر عرض الملف بالقارئ المدمج. ${"<br>"}<a class="btn" style="margin-top:10px" href="${u}?dl=1">⬇ تحميل الملف</a></div>`}
 openOv(o,opener,()=>{P.dead=true;removeEventListener("resize",onR);if(P.obs)P.obs.disconnect();P.pg.forEach(unrender);try{P.task&&P.task.destroy()}catch(e){}P.doc=null});
 o.tabIndex=-1;o.querySelector('[data-v="close"]').focus();
 (async()=>{try{const lib=await loadPdfjs();if(P.dead)return;
   P.task=lib.getDocument({url:u,withCredentials:true});
   P.doc=await P.task.promise;if(P.dead)return;
   const f=await P.doc.getPage(1),v=f.getViewport({scale:1});P.bw=v.width;P.bh=v.height;
   pt.textContent="/ "+P.doc.numPages;pn.max=P.doc.numPages;
   const inn=mk("","vin");for(let i=1;i<=P.doc.numPages;i++){const w=mk(String(i),"pgw");w.dataset.n=i;inn.appendChild(w);P.pg.push(w)}
   sc.replaceChildren(inn);
   P.obs=new IntersectionObserver(es=>es.forEach(e=>e.isIntersecting?render(e.target):unrender(e.target)),{root:sc,rootMargin:"1400px 0px"});
   setZ(fitZ(),false)}
  catch(e){console.error(e);if(!P.dead)fallback()}})()}

/* ================= مشغّل الصوت: بيكمّل شغل وإنت بتتنقل، وبيفتكر مكان الوقوف ================= */
const AP={a:null,u:null,title:"",res:0,last:0,note:0,ready:false,mini:null,dl:true};
const lsg=(k,d)=>{try{const v=localStorage.getItem(k);return v==null?d:+v}catch(e){return d}},lss=(k,v)=>{try{localStorage.setItem(k,v)}catch(e){}},lsd=k=>{try{localStorage.removeItem(k)}catch(e){}};
const fT=s=>{if(!isFinite(s)||s<0)s=0;s=Math.floor(s);const h=Math.floor(s/3600),m=Math.floor(s%3600/60),c=s%60;return(h?h+":"+String(m).padStart(2,"0"):m)+":"+String(c).padStart(2,"0")};
const posKey=()=>"ap_pos:"+AP.u;
function apSave(force){const a=AP.a;if(!a||!AP.u||!AP.ready)return;const t=a.currentTime;if(!isFinite(t))return;if(!force&&Math.abs(t-AP.last)<2.5)return;AP.last=t;
 if(t<3||(isFinite(a.duration)&&a.duration-t<3))lsd(posKey());else lss(posKey(),Math.floor(t))}
function apMiniUpd(){const m=AP.mini,a=AP.a;if(!m||!a)return;const d=a.duration;m.querySelector('[data-m="pp"]').textContent=a.paused?"▶":"⏸";
 m.querySelector(".mtm").textContent=fT(a.currentTime)+(isFinite(d)?" / "+fT(d):"");m.querySelector(".mpr").style.width=(isFinite(d)&&d>0?Math.min(100,a.currentTime/d*100):0)+"%"}
function apAudio(){if(AP.a)return AP.a;const a=new Audio();a.preload="metadata";AP.a=a;
 a.volume=Math.min(1,Math.max(0,lsg("ap_vol",1)));a.playbackRate=lsg("ap_rate",1);
 a.addEventListener("loadedmetadata",()=>{const d=a.duration,r=AP.res;
  const go=()=>{if(r>3&&(!isFinite(d)||r<d-3)){a.currentTime=r;AP.note=r}AP.ready=true;apMiniUpd()};
  if(d===Infinity){a.currentTime=1e101;a.addEventListener("timeupdate",function f(){a.removeEventListener("timeupdate",f);a.currentTime=0;go()},{once:true})}else go()});
 a.addEventListener("timeupdate",()=>{apSave(false);apMiniUpd()});
 a.addEventListener("durationchange",apMiniUpd);a.addEventListener("play",apMiniUpd);
 a.addEventListener("pause",()=>{apSave(true);apMiniUpd()});
 a.addEventListener("ended",()=>{if(AP.u)lsd(posKey());AP.last=0;AP.note=0;apMiniUpd()});
 addEventListener("pagehide",()=>apSave(true));
 if("mediaSession" in navigator)[["play",()=>a.play()],["pause",()=>a.pause()],["seekbackward",()=>{a.currentTime=Math.max(0,a.currentTime-10)}],["seekforward",()=>{a.currentTime=a.currentTime+10}],["seekto",d=>{a.currentTime=d.seekTime}]].forEach(([k,f])=>{try{navigator.mediaSession.setActionHandler(k,f)}catch(e){}});
 return a}
function apMini(){if(AP.mini)return AP.mini;const m=mk(`<div class="mpr"></div><button class="ib" data-m="pp" title="تشغيل / إيقاف">▶</button><div class="mt"></div><small class="mtm">0:00</small><button class="ib" data-m="open" title="فتح المشغّل">⛶</button><button class="ib" data-m="stop" title="إيقاف وإغلاق">✕</button>`,"amini");
 m.addEventListener("click",e=>{const b=e.target.closest("[data-m]");if(!b)return;const v=b.dataset.m,a=AP.a;
  if(v==="pp"){a.paused?a.play().catch(()=>{}):a.pause()}else if(v==="open")apModal(b);else if(v==="stop")apStop()});
 document.body.appendChild(m);return AP.mini=m}
function apLoad(u,title){const a=apAudio();apSave(true);AP.u=u;AP.title=title;AP.res=lsg("ap_pos:"+u,0);AP.note=0;AP.ready=false;AP.last=0;a.src=u;a.load();
 apMini().querySelector(".mt").textContent=title;document.body.classList.add("hasmini");apMiniUpd();
 if("mediaSession" in navigator){try{navigator.mediaSession.metadata=new MediaMetadata({title})}catch(e){}}}
function apStop(){const a=AP.a;if(!a||!AP.u)return;apSave(true);a.pause();a.removeAttribute("src");a.load();AP.u=null;AP.note=0;AP.ready=false;document.body.classList.remove("hasmini");
 if("mediaSession" in navigator){try{navigator.mediaSession.metadata=null}catch(e){}}}
function openAudio(u,title,opener){const a=apAudio();if(AP.u!==u){apLoad(u,title);AP.dl=!(opener&&opener.dataset&&opener.dataset.dl==="0")}apModal(opener);if(a.paused)a.play().catch(()=>{})}
function apModal(opener){
 const a=AP.a;if(!a||!AP.u)return;const ac=new AbortController(),on=(ev,fn)=>a.addEventListener(ev,fn,{signal:ac.signal});
 const o=mk(`<div class="vtb"><button class="ib" data-v="close" title="رجوع (الصوت هيكمّل) — Esc">→ رجوع</button><span class="vt">🎧 مشغّل الصوت</span></div><div class="apc" role="main"><div class="cover" id="acv">🎧</div><div class="tt">${esc(AP.title)}</div>
  <div class="tl"><small id="ac">0:00</small><input id="as" type="range" min="0" max="0" step="0.1" value="0" aria-label="التقدّم" disabled><small id="ad">–:––</small></div>
  <div class="ctl"><button class="ib" data-v="b10" title="رجوع 10 ثواني (←)">⏪ 10</button><button class="play" data-v="pp" id="app_" title="تشغيل / إيقاف (مسافة)">▶</button><button class="ib" data-v="f10" title="تقديم 10 ثواني (→)">10 ⏩</button></div>
  <div class="st" id="ast"></div><div class="st" id="anote"></div>
  <div class="opt2"><div class="vol"><button class="ib" data-v="mute" id="am" title="كتم (M)">🔊</button><input id="av" type="range" min="0" max="1" step="0.05" aria-label="مستوى الصوت"></div>
   <label class="row" style="gap:6px;margin:0">السرعة <select id="ar" aria-label="سرعة التشغيل">${[.5,.75,1,1.25,1.5,1.75,2].map(x=>`<option value="${x}">${x}×</option>`).join("")}</select></label>
   <button class="ib" data-v="loop" id="al" title="تكرار">🔁</button>${AP.dl?`<a class="ib" href="${AP.u}?dl=1" title="تحميل الملف">⬇ تحميل</a>`:""}</div></div>`,"ovl apg");
 const q=s=>o.querySelector(s),cv=o.querySelector("#acv"),seek=q("#as"),cu=q("#ac"),du=q("#ad"),pp=q("#app_"),st=q("#ast"),nt=q("#anote"),vo=q("#av"),mu=q("#am"),rt=q("#ar"),lp=q("#al");
 let drag=false;
 const vol=()=>{mu.textContent=a.muted||a.volume===0?"🔇":a.volume<.5?"🔉":"🔊";vo.value=a.muted?0:a.volume};
 const dur=()=>{const d=a.duration;if(isFinite(d)&&d>0){seek.max=d;seek.disabled=false;du.textContent=fT(d)}else du.textContent="–:––"};
 const tick=()=>{if(!drag){seek.value=a.currentTime;cu.textContent=fT(a.currentTime)}};
 const icon=()=>{pp.textContent=a.paused?"▶":"⏸";cv.classList.toggle("pl",!a.paused)};
 const note=()=>{nt.innerHTML=AP.note>0?`⏱ كمّلنا من ${fT(AP.note)} <button class="ib" data-v="restart" style="height:30px;margin-inline-start:6px">من الأول</button>`:""};
 const goto_=t=>{const d=isFinite(a.duration)?a.duration:1e9;a.currentTime=Math.min(d,Math.max(0,t));AP.note=0;note()};
 vol();dur();tick();icon();note();rt.value=String(a.playbackRate);lp.classList.toggle("on",a.loop);
 st.textContent=a.error?"⚠️ المتصفح مش قادر يشغّل صيغة الملف دي — حمّله وشغّله من جهازك":a.readyState<3?"جاري التحميل…":"";if(a.error)pp.disabled=true;
 on("loadedmetadata",()=>{dur();note()});on("durationchange",dur);on("timeupdate",tick);on("play",()=>{icon();st.textContent=""});on("pause",icon);
 on("waiting",()=>{st.textContent="جاري التحميل…"});on("playing",()=>{st.textContent=""});on("canplay",()=>{if(a.paused)st.textContent=""});
 on("ended",()=>{icon();st.textContent="انتهى التسجيل";note()});
 on("error",()=>{st.textContent="⚠️ المتصفح مش قادر يشغّل صيغة الملف دي — حمّله وشغّله من جهازك";pp.disabled=true});on("volumechange",vol);
 seek.addEventListener("input",()=>{drag=true;cu.textContent=fT(+seek.value)});seek.addEventListener("change",()=>{goto_(+seek.value);drag=false});
 vo.addEventListener("input",()=>{a.muted=false;a.volume=+vo.value;lss("ap_vol",a.volume)});
 rt.addEventListener("change",()=>{a.playbackRate=+rt.value;lss("ap_rate",rt.value)});
 const toggle=()=>{a.paused?a.play().catch(()=>{st.textContent="⚠️ تعذّر التشغيل"}):a.pause()};
 o.addEventListener("click",e=>{const b=e.target.closest("[data-v]");if(!b)return;const v=b.dataset.v;
  if(v==="close")closeOv();else if(v==="pp")toggle();else if(v==="b10")goto_(a.currentTime-10);else if(v==="f10")goto_(a.currentTime+10);
  else if(v==="restart"){goto_(0)}
  else if(v==="mute"){a.muted=!a.muted;if(!a.muted&&a.volume===0)a.volume=.5}
  else if(v==="loop"){a.loop=!a.loop;lp.classList.toggle("on",a.loop)}});
 o.addEventListener("keydown",e=>{const t=e.target,tag=t.tagName;if(tag==="SELECT"||(tag==="INPUT"&&t.type==="range"&&["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End"].includes(e.key)))return;
  if(e.key===" "&&tag!=="BUTTON"){e.preventDefault();toggle()}
  else if(e.key==="ArrowLeft"){e.preventDefault();goto_(a.currentTime-5)}else if(e.key==="ArrowRight"){e.preventDefault();goto_(a.currentTime+5)}
  else if(e.key==="ArrowUp"){e.preventDefault();a.muted=false;a.volume=Math.min(1,a.volume+.1);lss("ap_vol",a.volume)}else if(e.key==="ArrowDown"){e.preventDefault();a.volume=Math.max(0,a.volume-.1);lss("ap_vol",a.volume)}
  else if(e.key==="m"||e.key==="M")a.muted=!a.muted});
 openOv(o,opener,()=>{ac.abort();document.body.classList.remove("apmodal")});
 document.body.classList.add("apmodal");pp.focus()}
/* ================= مشغّل الفيديو (ملف MP4 أو يوتيوب) ================= */
function openVideo(ds,opener){
 const yt=ds.yt,u=ds.u,title=ds.t||"",dlOk=ds.dl!=="0";if(yt&&!/^[\w-]{11}$/.test(yt))return;
 if(AP.a&&!AP.a.paused)AP.a.pause();
 const rates=[.5,.75,1,1.25,1.5,1.75,2],r0=lsg("vp_rate",1),key="vp_pos:"+u;
 const o=mk(`<div class="vtb"><button class="ib" data-v="close" title="رجوع — Esc">→ رجوع</button><span class="vt">🎬 ${esc(title)}</span>${!yt&&dlOk?`<a class="ib" href="${u}?dl=1" title="تحميل الملف">⬇</a>`:""}</div>
  <div class="vbody"><div class="vwrap">${yt?`<iframe src="https://www.youtube-nocookie.com/embed/${yt}?rel=0&playsinline=1" allow="accelerometer; autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" title="${esc(title)}"></iframe>`:`<video id="vv" controls playsinline preload="metadata" ${dlOk?"":'controlsList="nodownload" '}src="${u}"></video>`}</div>
  ${yt?"":`<div class="vopt"><label class="row" style="gap:6px;margin:0">السرعة <select id="vr" aria-label="سرعة التشغيل">${rates.map(x=>`<option value="${x}" ${x===r0?"selected":""}>${x}×</option>`).join("")}</select></label><span id="vn" class="mut"></span></div>`}</div>`,"ovl apg");
 let v=null,last=0;
 if(!yt){v=o.querySelector("#vv");const vn=o.querySelector("#vn"),vr=o.querySelector("#vr"),res=lsg(key,0);
  const save=f=>{if(!v||!isFinite(v.currentTime))return;const t=v.currentTime;if(!f&&Math.abs(t-last)<3)return;last=t;if(t<5||(isFinite(v.duration)&&v.duration-t<5))lsd(key);else lss(key,Math.floor(t))};
  v.playbackRate=r0;v.addEventListener("loadedmetadata",()=>{v.playbackRate=+vr.value;if(res>5&&(!isFinite(v.duration)||res<v.duration-5)){v.currentTime=res;vn.innerHTML=`⏱ كمّلنا من ${fT(res)} <button class="ib" data-v="restart" style="height:30px;margin-inline-start:6px">من الأول</button>`}});
  v.addEventListener("timeupdate",()=>save(false));v.addEventListener("pause",()=>save(true));v.addEventListener("ended",()=>lsd(key));
  v.addEventListener("error",()=>{vn.textContent="⚠️ تعذّر تشغيل الفيديو، جرّب تحميله"});
  vr.addEventListener("change",()=>{v.playbackRate=+vr.value;lss("vp_rate",vr.value)});
  o.addEventListener("click",e=>{if(e.target.closest('[data-v="restart"]')){v.currentTime=0;vn.textContent=""}});
  o._save=()=>save(true)}
 o.addEventListener("click",e=>{if(e.target.closest('[data-v="close"]'))closeOv()});
 openOv(o,opener,()=>{if(v){try{o._save()}catch(e){}v.pause();v.removeAttribute("src");v.load()}});
 const cb=o.querySelector('[data-v="close"]');cb.focus();if(v)v.play().catch(()=>{})}
/* الصوت يوقف لما الطالب يدخل امتحان أو يسجّل خروج */
addEventListener("hashchange",()=>{if(/^#\/take/.test(location.hash))apStop()});
addEventListener("keydown",e=>{if(e.key==="Escape"&&OV)closeOv()});
setInterval(()=>{if(me&&!document.hidden)api("/api/me").catch(()=>{})},120000);
addEventListener("hashchange",route);applyTheme();loadSettings().then(loadMe);
if("serviceWorker" in navigator)addEventListener("load",()=>{navigator.serviceWorker.register("/sw.js").catch(()=>{})});
