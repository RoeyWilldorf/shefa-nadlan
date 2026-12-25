// /office/simple: the office for someone who does not want an office system. Four buttons, one question
// per screen, and the phone's own Back button works. Everything is saved through the regular office API.
import {canListen,listen,stopListening,cancelListening} from "./simple-voice.mjs";
import {socialPhoto} from "./social-size.mjs?v=1";
import {photoWithThumb} from "./photo-enhance.mjs?v=4";

const top=document.getElementById("top"), main=document.getElementById("main"), toast=document.getElementById("toast");
const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const nis=value=>`${new Intl.NumberFormat("he-IL").format(value)}\u00a0₪`;
const people=["שרל","רועי"], other=name=>people.find(p=>p!==name);
const intents={buy:"רוצה לקנות",rent:"רוצה לשכור",sell:"רוצה למכור",let:"רוצה להשכיר"};
const intentNames={...intents,invest:"משקיע",general:"פנייה כללית",visit:"רוצה לראות נכס",access:"פנייה בנושא נגישות",returning:"לקוח חוזר",prospect:"בעל נכס"};
const featureNames={lift:"מעלית",parking:"חניה",shelter:"ממ״ד",balcony:"מרפסת",storage:"מחסן",yard:"חצר"};
const paths={
  back:'<path d="M5 12h14M13 6l6 6-6 6"/>',person:'<circle cx="10" cy="8" r="4"/><path d="M3 20c0-4 3-6 7-6s7 2 7 6M19 7v6M16 10h6"/>',
  camera:'<path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="4"/>',
  sign:'<path d="M3 20c3 0 3-4 5-4s1 3 3 3 2-2 4-2M14 11l6-6 2 2-6 6-3 1z"/>',day:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M8 15l3 3 5-5"/>',
  mic:'<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8"/>',stop:'<rect x="6" y="6" width="12" height="12" rx="1"/>',
  check:'<path d="M4 13l5 5L20 6"/>',phone:'<path d="M5 3h4l2 5-3 2a12 12 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2z"/>',
  share:'<circle cx="6" cy="12" r="3"/><circle cx="18" cy="5" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.7 10.6l6.6-4M8.7 13.4l6.6 4"/>',save:'<path d="M12 3v12M7 11l5 5 5-5M4 20h16"/>',
  chat:'<path d="M4 20l1-5a8 8 0 1 1 3 3z"/>',map:'<path d="M12 21s7-6 7-12a7 7 0 0 0-14 0c0 6 7 12 7 12z"/><circle cx="12" cy="9" r="2.5"/>',images:'<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="M21 15l-5-5L5 21"/>',
};
const icon=name=>`<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name]}</svg>`;

// ---------- memory ----------
// The draft survives the phone closing the page (Android does that when the camera opens).
const load=(store,key)=>{ try { return JSON.parse(store.getItem(key)); } catch { return null; } };
const keep=(store,key,value)=>{ try { value==null?store.removeItem(key):store.setItem(key,JSON.stringify(value)); } catch {} };
let who=load(localStorage,"shefa-simple-who"); if (!people.includes(who)) who=null;
let draft=load(sessionStorage,"shefa-simple-draft");
const saveDraft=()=>keep(sessionStorage,"shefa-simple-draft",draft);
let state=null, signing=null, installPrompt=null;

// ---------- server ----------
async function api(path,method="GET",body) {
  const form=body instanceof FormData;
  let response;
  try { response=await fetch(`/api/office/${path}`,{method,cache:"no-store",credentials:"same-origin",...(body?{body:form?body:JSON.stringify(body),headers:form?{}:{"Content-Type":"application/json"}}:{})}); }
  catch { throw Error("אין חיבור לאינטרנט. בדקו את החיבור ונסו שוב."); }
  if (response.status===403) { location.href="/login?next=simple"; throw Error("צריך להיכנס שוב."); }
  const data=await response.json().catch(()=>({}));
  if (!response.ok) throw Object.assign(Error(data.error||"משהו השתבש. נסו שוב."),{status:response.status});
  return data;
}
const loadState=async()=>state=await api("state");
// The signing API arrives with the signing update. Until then there is no button for it.
const loadSigning=async()=>signing=await api("signing").catch(error=>{ if (error.status===404) return null; throw error; });

// ---------- moving between screens ----------
let at=0;
const route=()=>decodeURIComponent(location.hash.slice(1));
const go=hash=>{ location.hash=hash; };
const editing=()=>route().endsWith("/edit");
const swap=hash=>{ history.replaceState({at},"",hash?`#${hash}`:location.pathname); show(); };
function home() { if (at>0) history.go(-at); else swap(""); }
function finish(hash) { draft={done:true,...draft}; saveDraft(); swap(hash); }

function bar(title) {
  top.innerHTML=title==null?`<div><img src="/media/shefa-round.webp" alt=""><strong>שלום ${esc(who||"")}</strong></div>`
    :`<div><button type="button" class="back" data-back>${icon("back")}חזרה</button><strong>${esc(title)}</strong></div>`;
}
function paint(title,html) {
  bar(title); main.innerHTML=html; window.scrollTo(0,0);
  const field=main.querySelector("[data-focus]");
  (field||main).focus({preventScroll:true});
}
function problem(error) {
  let box=main.querySelector(".problem");
  if (!box) { box=document.createElement("p"); box.className="problem"; box.setAttribute("role","alert"); main.prepend(box); }
  box.textContent=error?.message??error;
  box.scrollIntoView({block:"nearest"});
}
let toastTimer;
function say(text,undo) {
  clearTimeout(toastTimer);
  toast.innerHTML=`<span>${esc(text)}</span>${undo?'<button type="button">ביטול</button>':""}`;
  toast.querySelector("button")?.addEventListener("click",()=>{ toast.innerHTML=""; undo(); });
  toastTimer=setTimeout(()=>{toast.innerHTML="";},undo?9000:4000);
}
const waiting=title=>{ bar(title); main.innerHTML='<p class="wait" role="status">רגע…</p>'; };
// Runs a save once, however many times the button is pressed.
async function once(button,work) {
  if (button.disabled) return;
  const label=button.innerHTML;
  button.disabled=true; button.textContent="רגע…";
  try { await work(); } catch(error) { problem(error); }
  if (button.isConnected) { button.disabled=false; button.innerHTML=label; }
}
const on=(selector,work,event="click")=>main.querySelectorAll(selector).forEach(node=>node.addEventListener(event,e=>work(node,e)));

// ---------- one question on a screen ----------
function micButton(button,field,small) {
  const draw=(active,again)=>{ button.classList.toggle("on",active); button.innerHTML=active?`${icon("stop")}מקשיב…`:`${icon("mic")}${again?"להוסיף":small?"לענות בדיבור":"לחצו ודברו"}`; };
  draw(false,false);
  button.addEventListener("click",()=>{
    if (button.classList.contains("on")) return stopListening();
    const before=small?"":field.value.trim();
    main.querySelector(".problem")?.remove();
    draw(true);
    listen({onText:text=>{ field.value=[before,text].filter(Boolean).join(" "); field.dispatchEvent(new Event("input")); },
      onEnd:error=>{ if (!button.isConnected) return; draw(false,!small&&Boolean(field.value.trim())); if (error) problem(error); }});
  });
}
function ask({bar:title,question,hint="",value="",type="text",voice=true,required=true,next="המשך",check,save}) {
  const numeric=type==="tel"||type==="numeric";
  paint(title,`<h1><label for="answer">${esc(question)}</label></h1>${hint?`<p class="soft">${esc(hint)}</p>`:""}
    <form><input class="answer" id="answer" ${numeric?"data-focus":""} autocomplete="off" ${type==="tel"?'type="tel"':numeric?'type="text" inputmode="decimal"':'type="text"'} ${numeric?'dir="ltr"':""} maxlength="180" value="${esc(value)}"></form>
    ${voice&&canListen&&!numeric?'<button type="button" class="mic small"></button>':""}
    <button type="button" class="big push" data-next>${esc(next)}</button>${required?"":'<button type="button" class="big light" data-skip>לא יודע, לדלג</button>'}`);
  const field=main.querySelector("#answer"), mic=main.querySelector(".mic");
  if (mic) micButton(mic,field,true);
  const submit=()=>{
    const said=field.value.trim();
    if (!said&&required) return problem("צריך למלא כאן תשובה.");
    const wrong=said&&check?.(said);
    if (wrong) return problem(wrong);
    save(said);
  };
  on("[data-next]",submit); on("[data-skip]",()=>save(""));
  on("form",(_,event)=>{ event.preventDefault(); submit(); },"submit");
}
function choose({bar:title,question,hint="",options,save}) {
  paint(title,`<h1>${esc(question)}</h1>${hint?`<p class="soft">${esc(hint)}</p>`:""}${options.map(([key,label])=>`<button type="button" class="big light" data-key="${esc(key)}">${esc(label)}</button>`).join("")}`);
  on("[data-key]",node=>save(node.dataset.key));
}
// A list he taps on. The search box appears only when the list is long.
function pickFrom({bar:title,question,items,extra="",empty,save}) {
  const line=item=>`<button type="button" class="pick" data-key="${esc(item.key)}"><b>${esc(item.title)}</b>${item.note?`<small>${esc(item.note)}</small>`:""}</button>`;
  paint(title,`<h1>${esc(question)}</h1>${extra}${items.length>6?'<input class="answer" type="search" aria-label="חיפוש" placeholder="חיפוש">':""}<div class="section" id="list"></div>`);
  const list=main.querySelector("#list"), search=main.querySelector("[type=search]");
  const draw=()=>{ const q=search?.value.trim()??""; list.innerHTML=items.filter(i=>`${i.title} ${i.note??""}`.includes(q)).slice(0,60).map(line).join("")||`<p class="soft">${esc(q?"לא נמצא. נסו מילה אחרת.":empty)}</p>`; };
  search?.addEventListener("input",draw); draw();
  list.addEventListener("click",event=>{ const node=event.target.closest("[data-key]"); if (node) save(node.dataset.key); });
}
const tidyPhone=value=>value.replace(/[\s().-]/g,"").replace(/^\+972/,"0");
const badPhone=value=>/^0[2-9]\d{7,8}$/.test(tidyPhone(value))?"":"המספר לא נראה תקין. מספר נייד הוא 10 ספרות ומתחיל ב-05.";
// "2.5" is two and a half million for a sale, "5.5" is five and a half thousand for a rental.
const amount=(value,rent)=>{ const m=value.replace(/[,₪\s]/g,"").match(/^\d+(?:\.\d+)?$/); return m?Math.round(Number(m[0])*(Number(m[0])>=100?1:rent?1000:1e6)):null; };
const isRent=c=>["rent","let"].includes(c.intent);
const dial=phone=>`tel:${phone}`, chat=(phone,text="")=>`https://wa.me/972${phone.replace(/\D/g,"").replace(/^(972|0)/,"")}${text?`?text=${encodeURIComponent(text)}`:""}`;
const contact=phone=>`<a class="big light" href="${esc(dial(phone))}">${icon("phone")}להתקשר</a><a class="big light" href="${esc(chat(phone))}" target="_blank" rel="noopener noreferrer">${icon("chat")}וואטסאפ</a>`;
const success=(title,text,buttons)=>{ paint(null,`<div class="done">${icon("check")}<h1 role="status">${esc(title)}</h1><p>${esc(text)}</p></div>${buttons}<button type="button" class="big push" data-home>למסך הראשי</button>`); on("[data-home]",home); };

// ---------- home ----------
const tiles=()=>[["client","person","לקוח חדש","אומרים, והמערכת רושמת"],["photos","camera","תמונות לנכס","לצלם או לבחור, והלוגו נכנס לבד"],
  ...(signing?[["sign","sign","החתמת לקוח","שולחים לו לטלפון"]]:[]),["today","day","מה יש לי היום",todayLine()]];
function homeScreen() {
  if (!who) {
    top.innerHTML=`<div><img src="/media/shefa-round.webp" alt=""><strong>שפע נדל״ן</strong></div>`;
    main.innerHTML=`<h1>של מי הטלפון הזה?</h1><p class="soft">שואלים רק פעם אחת.</p>${people.map(p=>`<button type="button" class="big" data-who="${p}">${p}</button>`).join("")}`;
    return on("[data-who]",node=>{ who=node.dataset.who; keep(localStorage,"shefa-simple-who",who); homeScreen(); });
  }
  paint(null,`${tiles().map(([key,image,title,text])=>`<button type="button" class="tile" data-go="${key}">${icon(image)}<span><b>${title}</b><small data-note="${key}">${esc(text)}</small></span></button>`).join("")}
    <div class="small-links">${installPrompt?'<button type="button" data-install>הוספת אייקון לטלפון</button>':""}<a href="/office/groups">פרסום בקבוצות</a><a href="/office">המערכת המלאה</a></div>`);
  on("[data-go]",node=>{ if (node.dataset.go!=="today") { draft=null; saveDraft(); } go(node.dataset.go); });
  on("[data-install]",async()=>{ const prompt=installPrompt; installPrompt=null; await prompt.prompt(); if (!route()) homeScreen(); });
}
async function refreshHome() {
  await Promise.all([loadState(),loadSigning()]);
  if (!route()&&who) homeScreen();
}

// ---------- new client ----------
const newClient=()=>({kind:"client",id:crypto.randomUUID(),said:"",name:"",phone:"",intent:"",town:"",rooms:null,budget:null,type:"",features:[]});
const clientSteps={
  intent:c=>choose({bar:"לקוח חדש",question:`מה ${c.name||"הלקוח"} רוצה?`,options:Object.entries(intents),save:v=>answered({intent:v})}),
  name:c=>ask({bar:"לקוח חדש",question:"איך קוראים ללקוח?",value:c.name,check:v=>v.length<2?"צריך שם מלא.":v.length>80?"השם ארוך מדי.":"",save:v=>answered({name:v})}),
  phone:c=>ask({bar:"לקוח חדש",question:`מה הטלפון של ${c.name||"הלקוח"}?`,type:"tel",value:c.phone,check:badPhone,save:v=>answered({phone:tidyPhone(v)})}),
  town:c=>ask({bar:"לקוח חדש",question:"באיזה יישוב?",value:c.town,required:false,check:v=>v.length>70?"השם ארוך מדי.":"",save:v=>answered({town:v})}),
  rooms:c=>ask({bar:"לקוח חדש",question:"כמה חדרים?",type:"numeric",value:c.rooms??"",required:false,check:v=>Number(v)>0&&Number(v)<=100?"":"צריך מספר, למשל 4 או 3.5.",save:v=>answered({rooms:v?Number(v):null})}),
  budget:c=>ask({bar:"לקוח חדש",question:["sell","let"].includes(c.intent)?"כמה הוא מבקש?":"מה התקציב?",hint:isRent(c)?"לחודש. למשל 5500.":"אפשר לכתוב 2500000, או 2.5 שזה שניים וחצי מיליון.",type:"numeric",value:c.budget??"",required:false,
    check:v=>amount(v,isRent(c))&&amount(v,isRent(c))<=1e9?"":`צריך מספר, למשל ${isRent(c)?"5500":"2500000"}.`,save:v=>answered({budget:v?amount(v,isRent(c)):null})}),
};
const missing=c=>["name","phone","intent"].find(key=>!c[key]);
function answered(change) {
  Object.assign(draft,change); saveDraft();
  const next=missing(draft);
  // A correction returns to the card. On the way there: the next missing answer.
  if (editing()) history.back(); else go(next?`client/${next}`:"client/card");
}
function clientScreen(step) {
  if (!step) {
    if (draft?.kind!=="client"||draft.done) { draft=newClient(); saveDraft(); }
    paint("לקוח חדש",`<h1><label for="said">ספרו לי על הלקוח</label></h1>
      ${canListen?'<button type="button" class="mic"></button>':'<p class="soft">אפשר להקליד, או ללחוץ על המיקרופון במקלדת ולדבר.</p>'}
      <p class="example" ${draft.said?"hidden":""}>למשל: ״דני כהן מחפש 4 חדרים בגדרה עד 2.5 מיליון, הטלפון שלו 052…״</p>
      <textarea class="answer" id="said" maxlength="1200" placeholder="כאן יופיע מה שאמרתם">${esc(draft.said)}</textarea>
      <button type="button" class="big push" data-next ${draft.said?"":"disabled"}>המשך</button>`);
    const field=main.querySelector("#said"), next=main.querySelector("[data-next]"), mic=main.querySelector(".mic");
    if (mic) micButton(mic,field,false);
    field.addEventListener("input",()=>{ next.disabled=!field.value.trim(); main.querySelector(".example").hidden=Boolean(field.value.trim()); draft.said=field.value; saveDraft(); });
    return next.addEventListener("click",()=>once(next,async()=>{
      cancelListening();
      const mine=draft, said=field.value.trim();
      const found=await api("simple/understand","POST",{text:said});
      if (draft!==mine||route()!=="client") return; // he went back meanwhile
      Object.assign(draft,found,{said}); saveDraft();
      go(missing(draft)?`client/${missing(draft)}`:"client/card");
    }));
  }
  if (draft?.kind!=="client") return swap("");
  if (step==="done") return clientDone();
  if (draft.done) return swap("");
  if (step==="card") return clientCard();
  if (clientSteps[step]) return clientSteps[step](draft);
  swap("");
}
function clientCard() {
  const owner=["sell","let"].includes(draft.intent);
  const line=(key,label,value)=>`<li><button type="button" data-edit="${key}"${value?"":' class="empty"'}><span><span>${label}</span><b>${value?esc(value):"לא נאמר"}</b></span><em>${value?"תיקון":"הוספה"}</em></button></li>`;
  paint("לקוח חדש",`<h1>הכול נכון?</h1><ul class="facts">${line("name","שם",draft.name)}${line("phone","טלפון",draft.phone)}${line("intent","מה רוצה",intentNames[draft.intent])}
    ${line("town","איפה",draft.town)}${line("rooms","חדרים",draft.rooms?String(draft.rooms):"")}${line("budget",owner?"מחיר מבוקש":"תקציב",draft.budget?nis(draft.budget):"")}
    ${draft.type||draft.features.length?`<li><div><span><span>עוד</span><b>${esc([draft.type,...draft.features.map(k=>featureNames[k])].filter(Boolean).join(", "))}</b></span></div></li>`:""}</ul>
    <button type="button" class="big green push" data-save>${icon("check")}נכון, לשמור</button>`);
  on("[data-edit]",node=>go(`client/${node.dataset.edit}/edit`));
  on("[data-save]",button=>once(button,async()=>{
    const {id,name,phone,intent,town,rooms,budget,type,features,said}=draft;
    await api("leads","POST",{requestId:id,name,phone,intent,town,rooms,budget,type,features,message:said,source:"מסך פשוט",assignedTo:who});
    finish("client/done");
  }));
}
function clientDone() {
  success("הלקוח נשמר",`${draft.name} נמצא עכשיו במערכת.`,`<div class="row">${contact(draft.phone)}</div><button type="button" class="big light" data-another>עוד לקוח</button>`);
  on("[data-another]",()=>{ draft=null; saveDraft(); swap("client"); });
}

// ---------- photos ----------
const queue=[]; // {folder,file,url,error}
let uploading=false;
async function photosScreen(step) {
  if (step==="new") return ask({bar:"תמונות לנכס",question:"מה הכתובת של הנכס?",hint:"למשל: הרצל 12 גדרה",check:v=>v.length>90?"השם ארוך מדי.":"",
    save:async name=>{ const button=main.querySelector("[data-next]"); await once(button,async()=>{ const {id}=await api("photos","POST",{name}); if (route()==="photos/new") swap(`photos/${id}`); }); }});
  if (step) return folderScreen(step);
  waiting("תמונות לנכס");
  const {folders,properties}=await api("photos");
  if (route()!=="photos") return;
  const linked=new Set(folders.map(f=>f.property_id).filter(Boolean));
  const count=n=>n===1?"תמונה אחת":n?`${n} תמונות`:"אין עדיין תמונות";
  const items=[...folders.map(f=>({key:f.id,title:f.name,note:count(f.photos)})),
    ...properties.filter(p=>!linked.has(p.id)&&!["sold","rented","archived"].includes(p.status)).map(p=>({key:`property:${p.id}`,title:p.title,note:p.town}))];
  pickFrom({bar:"תמונות לנכס",question:"של איזה נכס התמונות?",items,empty:"אין עדיין נכסים.",extra:'<button type="button" class="big" data-new>נכס חדש</button>',
    save:async key=>{
      if (!key.startsWith("property:")) return go(`photos/${key}`);
      const property=properties.find(p=>p.id===key.slice(9)), button=main.querySelector(`[data-key="${key}"]`);
      await once(button,async()=>go(`photos/${(await api("photos","POST",{name:property.title.slice(0,90),propertyId:property.id})).id}`));
    }});
  on("[data-new]",()=>go("photos/new"));
}
const shot=id=>`<a href="/api/office/photos/file/${id}" target="_blank" rel="noopener" aria-label="התמונה בגדול"><img src="/api/office/photos/file/${id}?small" alt="" loading="lazy"></a>`;
async function folderScreen(id) {
  waiting("תמונות לנכס");
  const {folder,photos}=await api(`photos/${encodeURIComponent(id)}`);
  if (route()!==`photos/${id}`) return;
  paint("תמונות לנכס",`<h1>${esc(folder.name)}</h1>
    <label class="big camera">${icon("camera")}<span>לצלם תמונה</span><input type="file" accept="image/*" capture="environment"></label>
    <label class="big light camera">${icon("images")}<span>לבחור מהגלריה</span><input type="file" accept="image/*" multiple></label>
    <p class="soft">הלוגו נכנס לבד לכל תמונה. אפשר לבחור כמה תמונות יחד.</p>
    <div id="saving" role="status"></div><div class="shots" id="shots">${photos.reverse().map(p=>shot(p.id)).join("")}</div>
    <button type="button" class="big light" data-share ${photos.length?"":"hidden"}>${icon("share")}לפייסבוק ולאינסטגרם</button>
    <button type="button" class="big push" data-finish>סיימתי</button>`);
  on("input[type=file]",field=>{ for (const file of field.files) queue.push({folder:id,file}); field.value=""; upload(); },"change");
  on("[data-share]",()=>go(`share/${id}`));
  on("[data-finish]",()=>{ if (queue.some(q=>!q.error)) return problem("עוד רגע, התמונות עדיין נשמרות."); if (queue.length) return problem("יש תמונות שלא נשמרו. לחצו על ״לנסות שוב״."); say("התמונות נשמרו"); home(); });
  drawQueue();
}
function drawQueue() {
  const box=document.getElementById("saving"), here=queue.filter(q=>route()===`photos/${q.folder}`), bad=here.filter(q=>q.error), rest=here.length-bad.length;
  if (!box) return;
  box.innerHTML=(rest?`<p class="saving">${rest===1?"שומר תמונה…":`שומר ${rest} תמונות…`}</p>`:"")+
    (bad.length?`<p class="problem">${bad.length===1?"תמונה אחת לא נשמרה":`${bad.length} תמונות לא נשמרו`}: ${esc(bad[0].error)}</p><button type="button" class="big light" data-retry>לנסות שוב</button>`:"");
  box.querySelector("[data-retry]")?.addEventListener("click",()=>{ bad.forEach(q=>{q.error="";}); upload(); });
}
// One at a time, so an ordinary phone keeps up. He can go on shooting meanwhile.
async function upload() {
  drawQueue();
  if (uploading) return;
  uploading=true;
  for (let item;(item=queue.find(q=>!q.error));) {
    try {
      const {photo,thumb}=await photoWithThumb(item.file,{corner:"auto",scale:.15,watermark:.2});
      const form=new FormData();
      form.set("photo",photo,"photo.jpg"); form.set("thumb",thumb,"thumb.jpg"); form.set("name",item.file.name.replace(/\.[^.]+$/,""));
      const {id}=await api(`photos/${item.folder}/photos`,"POST",form);
      queue.splice(queue.indexOf(item),1);
      if (route()===`photos/${item.folder}`) {
        document.getElementById("shots")?.insertAdjacentHTML("afterbegin",shot(id));
        main.querySelector("[data-share]")?.removeAttribute("hidden");
      }
    } catch(error) { item.error=error.message; }
    drawQueue();
  }
  uploading=false;
}
window.addEventListener("beforeunload",event=>{ if (queue.length) event.preventDefault(); });

// ---------- Facebook and Instagram ----------
// The phone's own share sheet does the publishing: he picks the app there and posts from it.
const MOST=10; // the most files a browser shares at once
let sharing=null; // {folder,ids,files,urls}
async function shareScreen(folder,step) {
  const here=route();
  if (step==="ready") {
    if (sharing?.folder!==folder||!sharing.files) return swap(`share/${folder}`);
    const {files,urls}=sharing, can=navigator.canShare?.({files});
    paint("פרסום",`<h1>${files.length===1?"התמונה מוכנה":`${files.length} תמונות מוכנות`}</h1><div class="ready">${urls.map(u=>`<img src="${u}" alt="תצוגה של התמונה המוכנה">`).join("")}</div>
      ${can?`<button type="button" class="big green push" data-send>${icon("share")}לשתף</button><p class="soft">בחלון שייפתח בוחרים פייסבוק או אינסטגרם.</p>`:""}
      <button type="button" class="big light" data-save>${icon("save")}לשמור בטלפון</button>`);
    on("[data-send]",async()=>{ try { await navigator.share({files}); } catch(error) { if (error.name!=="AbortError") problem("השיתוף לא נפתח. אפשר לשמור בטלפון ולהעלות משם."); } });
    return on("[data-save]",()=>{ files.forEach((file,i)=>{ const link=document.createElement("a"); link.href=urls[i]; link.download=file.name; link.click(); }); say("נשמר בתיקיית ההורדות"); });
  }
  waiting("פרסום");
  const {photos}=await api(`photos/${encodeURIComponent(folder)}`);
  if (route()!==here) return;
  photos.reverse();
  sharing?.urls?.forEach(URL.revokeObjectURL);
  sharing={folder,ids:(sharing?.folder===folder?sharing.ids:[]).filter(id=>photos.some(p=>p.id===id))};
  if (photos.length===1) sharing.ids=[photos[0].id];
  paint("פרסום",`<h1>אילו תמונות לפרסם?</h1><p class="soft">לוחצים על כל תמונה שרוצים, עד ${MOST}.</p>
    <div class="shots">${photos.map(p=>`<button type="button" data-pick="${p.id}" aria-label="${esc(p.name)}" aria-pressed="${sharing.ids.includes(p.id)}"><img src="/api/office/photos/file/${p.id}?small" alt="" loading="lazy"></button>`).join("")}</div>
    <h2 class="push">איך לפרסם?</h2><div class="row"><button type="button" class="big" data-size="post">פוסט</button><button type="button" class="big" data-size="story">סטורי</button></div>`);
  on("[data-pick]",node=>{
    const {pick}=node.dataset, chosen=sharing.ids.includes(pick);
    if (!chosen&&sharing.ids.length>=MOST) return say(`אפשר עד ${MOST} תמונות בכל פעם`);
    sharing.ids=chosen?sharing.ids.filter(id=>id!==pick):[...sharing.ids,pick];
    node.setAttribute("aria-pressed",String(!chosen)); main.querySelector(".problem")?.remove();
  });
  on("[data-size]",button=>once(button,async()=>{
    const mine=sharing, format=button.dataset.size, files=[];
    if (!mine.ids.length) throw Error("קודם בוחרים תמונה אחת לפחות.");
    for (const [i,id] of [...mine.ids].entries()) {
      const response=await fetch(`/api/office/photos/file/${id}`,{credentials:"same-origin"}).catch(()=>null);
      if (!response?.ok) throw Error("התמונה לא נטענה. בדקו את החיבור ונסו שוב.");
      files.push(new File([await socialPhoto(await response.blob(),format)],`shefa-${format}-${i+1}.jpg`,{type:"image/jpeg"}));
    }
    if (sharing!==mine||route()!==here) return; // he went back meanwhile
    Object.assign(mine,{files,urls:files.map(file=>URL.createObjectURL(file))});
    go(`share/${folder}/ready`);
  }));
}

// ---------- today ----------
const zone={timeZone:"Asia/Jerusalem"};
const dayOf=value=>new Intl.DateTimeFormat("en-CA",{year:"numeric",month:"2-digit",day:"2-digit",...zone}).format(value?new Date(value):new Date());
const hour=value=>new Intl.DateTimeFormat("he-IL",{hour:"2-digit",minute:"2-digit",...zone}).format(new Date(value));
// A shared office: his own first, then the other's, marked.
const mineFirst=(a,b)=>(a.assigned_to===other(who))-(b.assigned_to===other(who));
function agenda() {
  const today=dayOf(), tomorrow=dayOf(Date.now()+86400000), open=state.work.filter(w=>w.status==="open");
  const tours=open.filter(w=>w.kind==="tour").sort((a,b)=>a.starts_at.localeCompare(b.starts_at));
  return {tours:tours.filter(w=>dayOf(w.starts_at)===today),tomorrow:tours.filter(w=>dayOf(w.starts_at)===tomorrow),
    tasks:open.filter(w=>w.kind==="task"&&(!w.starts_at||dayOf(w.starts_at)<=today)).sort(mineFirst),
    calls:state.leads.filter(l=>l.stage==="new").sort((a,b)=>mineFirst(a,b)||b.created_at.localeCompare(a.created_at))};
}
function todayLine() {
  if (!state) return "פגישות ושיחות";
  const {tours,tasks,calls}=agenda();
  const parts=[tours.length&&(tours.length===1?"פגישה אחת":`${tours.length} פגישות`),calls.length&&(calls.length===1?"לקוח אחד לחזור אליו":`${calls.length} לקוחות לחזור אליהם`),tasks.length&&(tasks.length===1?"משימה אחת":`${tasks.length} משימות`)].filter(Boolean);
  return parts.slice(0,2).join(", ")||"אין כלום להיום";
}
const theirs=item=>item.assigned_to===other(who)?`<span class="tag">של ${esc(other(who))}</span>`:"";
function tourCard(w) {
  const p=state.properties.find(x=>x.id===w.property_id), l=state.leads.find(x=>x.id===w.lead_id), place=[p?.internal.address,p?.town].filter(Boolean).join(", ");
  return `<article class="job"><p class="time">${hour(w.starts_at)} ${theirs(w)}</p><p class="who">${esc(l?.name||w.title)}</p>${p?`<p>${esc(p.title)}${place?`<br>${esc(place)}`:""}</p>`:""}
    <div class="row">${l?contact(l.phone):""}${p?.internal.address?`<a class="big light" href="https://waze.com/ul?navigate=yes&amp;q=${encodeURIComponent(place)}" target="_blank" rel="noopener noreferrer">${icon("map")}לנסוע</a>`:""}</div>
    <button type="button" class="big green" data-work="${w.id}">${icon("check")}הפגישה הייתה</button></article>`;
}
function leadLine(l) {
  const p=l.profile;
  return [intentNames[l.intent],p.rooms&&`${p.rooms} חדרים`,p.town,p.budget&&`עד\u00a0${nis(p.budget)}`].filter(Boolean).join(" · ");
}
let showAll=false;
async function todayScreen() {
  waiting("היום");
  await loadState();
  if (route()==="today") { showAll=false; drawToday(); }
}
function drawToday() {
  const {tours,tomorrow,tasks,calls}=agenda(), few=showAll?calls:calls.slice(0,5);
  const date=new Intl.DateTimeFormat("he-IL",{weekday:"long",day:"numeric",month:"long",...zone}).format(new Date());
  const section=(title,cards)=>cards.length?`<section class="section"><h2>${title}</h2>${cards.join("")}</section>`:"";
  const y=window.scrollY;
  paint("היום",`<h1>${esc(date)}</h1>${tours.length||calls.length||tasks.length?"":'<p class="example">אין פגישות, שיחות או משימות להיום.</p>'}
    ${section("פגישות",tours.map(tourCard))}
    ${section(`לחזור ללקוחות (${calls.length})`,few.map(l=>`<article class="job"><p class="who">${esc(l.name)} ${theirs(l)}</p><p>${esc(leadLine(l))}</p><div class="row">${contact(l.phone)}</div><button type="button" class="big green" data-lead="${l.id}">${icon("check")}דיברתי</button></article>`))}
    ${few.length<calls.length?`<button type="button" class="big light" data-all>להראות את כולם (${calls.length})</button>`:""}
    ${section("משימות",tasks.map(w=>`<article class="job"><p class="who">${esc(w.title)} ${theirs(w)}</p>${w.notes?`<p>${esc(w.notes)}</p>`:""}<button type="button" class="big green" data-work="${w.id}">${icon("check")}עשיתי</button></article>`))}
    ${section("מחר",tomorrow.map(w=>`<p class="example"><b>${hour(w.starts_at)}</b> ${esc(state.leads.find(l=>l.id===w.lead_id)?.name||w.title)} ${theirs(w)}</p>`))}`);
  window.scrollTo(0,y);
  on("[data-all]",()=>{ showAll=true; drawToday(); });
  on("[data-work]",b=>once(b,()=>mark("work",b.dataset.work,"done","open")));
  on("[data-lead]",b=>once(b,()=>mark("leads",b.dataset.lead,"contacted","new")));
}
// Marks one item, redraws, and offers to take it back.
async function mark(kind,id,to,from) {
  const send=async value=>{
    await loadState(); // the other phone may have changed it
    const item=state[kind].find(x=>x.id===id);
    if (!item) throw Error("זה כבר לא במערכת.");
    if (kind==="work") await api(`work/${id}`,"PUT",{title:item.title,kind:item.kind,status:value,propertyId:item.property_id,leadId:item.lead_id,assignedTo:item.assigned_to,startsAt:item.starts_at,endsAt:item.ends_at,notes:item.notes,version:item.version});
    else {
      if (value==="contacted"&&item.stage!=="new") return;
      const p=item.profile;
      await api(`leads/${id}`,"PUT",{stage:value,assignedTo:item.assigned_to,town:p.town,budget:p.budget,rooms:p.rooms,area:p.area,moveIn:p.moveIn,type:p.propertyType,features:p.features,message:p.message,version:item.version});
    }
    await loadState();
  };
  await send(to);
  if (route()==="today") drawToday();
  say("סומן",async()=>{ try { await send(from); if (route()==="today") drawToday(); say("הוחזר לרשימה"); } catch(error) { say(error.message); } });
}

// ---------- signing (when the signing API is available) ----------
const signKinds=[["buyer","קונה, לפני שמראים לו נכס"],["renter","שוכר, לפני שמראים לו נכס"],["seller","מוכר"],["landlord","משכיר"]];
const signOwner=()=>["seller","landlord"].includes(draft.type);
const feeText=(fee,rent)=>`${fee.mode==="percent"?`${fee.amount}% ${rent?"מדמי שכירות חודשיים":"ממחיר העסקה"}`:nis(fee.amount)} ${fee.vat==="plus"?"ועוד מע״מ":"כולל מע״מ"}`;
async function signScreen(step) {
  if (!signing) { waiting("החתמה"); await loadSigning(); if (!signing) return swap(""); if (!route().startsWith("sign")) return; }
  if (!step) {
    draft={kind:"sign"}; saveDraft();
    return choose({bar:"החתמה",question:"את מי מחתימים?",hint:signing.live?"":"כרגע אלה מסמכי ניסיון בלבד. הם לא מחייבים אף אחד.",options:signKinds,save:type=>{ draft={kind:"sign",type}; saveDraft(); go("sign/property"); }});
  }
  if (draft?.kind!=="sign"||draft.done&&step!=="done") return swap("");
  const set=(change,next)=>{ Object.assign(draft,change); saveDraft(); if (editing()) history.back(); else go(`sign/${next}`); };
  const deal=["seller","buyer"].includes(draft.type)?"sale":"rent", property=signing.properties.find(p=>p.id===draft.property);
  if (step==="property") return pickFrom({bar:"החתמה",question:"על איזה נכס?",items:signing.properties.filter(p=>p.deal===deal).map(p=>({key:p.id,title:p.title,note:`${p.town} · ${nis(p.price)}`})),
    empty:"אין נכסים מתאימים. מוסיפים נכס במערכת המלאה.",save:id=>{ const p=signing.properties.find(x=>x.id===id); set({property:id,address:p.address,...(signOwner()?{name:p.owner,phone:p.ownerPhone}:{})},signOwner()?"name":"client"); }});
  if (!property) return swap("");
  if (step==="client") {
    const fits={buyer:["buy","invest","visit","general","returning"],renter:["rent","visit","general","returning"]}[draft.type]??[];
    pickFrom({bar:"החתמה",question:"מי הלקוח?",items:signing.leads.filter(l=>fits.includes(l.intent)).map(l=>({key:l.id,title:l.name,note:l.phone})),empty:"אין עדיין לקוחות ברשימה.",extra:'<button type="button" class="big" data-new>לקוח שלא ברשימה</button>',
      save:id=>{ const l=signing.leads.find(x=>x.id===id); set({lead:id,name:l.name,phone:l.phone},draft.address?"card":"address"); }});
    return on("[data-new]",()=>set({lead:"",name:"",phone:""},"name"));
  }
  if (step==="name") return ask({bar:"החתמה",question:"מה השם המלא של מי שחותם?",value:draft.name,check:v=>v.length<2?"צריך שם מלא.":v.length>60?"השם ארוך מדי.":"",save:v=>set({name:v},"phone")});
  if (step==="phone") return ask({bar:"החתמה",question:`מה הטלפון של ${draft.name}?`,type:"tel",value:draft.phone,check:badPhone,save:v=>set({phone:tidyPhone(v)},draft.address?"card":"address")});
  if (step==="address") return ask({bar:"החתמה",question:"מה הכתובת המלאה של הנכס?",hint:"היא תופיע במסמך.",value:draft.address,save:v=>set({address:v},"card")});
  if (step==="card") return signCard(property);
  if (step==="done") return signDone();
  swap("");
}
function signCard(property) {
  const fee=(signing.settings?.fees??signing.defaults.fees)[draft.type];
  const line=(key,label,value)=>`<li><button type="button" data-edit="${key}"><span><span>${label}</span><b>${esc(value)}</b></span><em>תיקון</em></button></li>`;
  paint("החתמה",`<h1>הכול נכון?</h1>${signing.live?"":'<p class="trial">מסמך ניסיון בלבד. הוא לא מחייב.</p>'}<ul class="facts">
    <li><div><span><span>מסמך</span><b>${esc(signing.kinds[draft.type].title)}</b></span></div></li>${line("name","מי חותם",draft.name)}${line("phone","טלפון",draft.phone)}
    <li><div><span><span>נכס</span><b>${esc(property.title)}, ${nis(property.price)}</b></span></div></li>${line("address","כתובת הנכס",draft.address)}
    <li><div><span><span>דמי תיווך</span><b>${esc(feeText(fee,property.deal==="rent"))}</b></span></div></li></ul>
    <p class="soft">דמי תיווך אחרים או בלעדיות? מכינים <a href="/office/sign">במסך ההחתמות המלא</a>.</p>
    <button type="button" class="big green push" data-save>${icon("check")}נכון, להכין מסמך</button>`);
  on("[data-edit]",node=>go(`sign/${node.dataset.edit}/edit`));
  on("[data-save]",button=>once(button,async()=>{
    const broker=Math.max(0,signing.settings?.brokers.findIndex(b=>b.name.startsWith(who))??0);
    const {links,test}=await api("signing/requests","POST",{kind:draft.type,broker,leadId:draft.lead||null,signers:[{name:draft.name,phone:draft.phone}],properties:[{id:property.id,address:draft.address,fee}]});
    Object.assign(draft,{token:links[0].token,test,title:signing.kinds[draft.type].title}); finish("sign/done");
  }));
}
function signDone() {
  const link=`${location.origin}/sign/${draft.token}`;
  const text=`שלום ${draft.name}, כאן ${who} משפע נדל״ן.\n${draft.test?"זה מסמך ניסיון, הוא אינו מחייב.\n":""}מצורף לעיונך ולחתימתך: ${draft.title}.\n${link}`;
  success("המסמך מוכן",draft.test?"זה מסמך ניסיון בלבד.":`עכשיו שולחים אותו ל${draft.name}.`,
    `<a class="big green" href="${esc(chat(draft.phone,text))}" target="_blank" rel="noopener noreferrer">${icon("chat")}לשלוח בוואטסאפ</a><a class="big light" href="${esc(link)}" target="_blank" rel="noopener">${icon("sign")}לחתום כאן בטלפון שלי</a>`);
}

// ---------- start ----------
const screens={client:clientScreen,share:shareScreen,photos:photosScreen,today:todayScreen,sign:signScreen};
async function show() {
  cancelListening();
  if (toast.querySelector("button")) toast.innerHTML="";
  const [name,step,more]=route().split("/"); // a third part, "edit", means: opened from the card
  try { if (who&&screens[name]) await screens[name](step,more); else homeScreen(); }
  catch(error) {
    paint("",`<p class="problem" role="alert">${esc(error.message)}</p><button type="button" class="big" data-again>לנסות שוב</button>`);
    on("[data-again]",show);
  }
}
top.addEventListener("click",event=>{ if (event.target.closest("[data-back]")) history.back(); });
window.addEventListener("popstate",()=>{
  if (history.state?.at==null) history.replaceState({at:at+1},"");
  at=history.state.at;
  show();
  if (!route()) refreshHome().catch(()=>{});
});
window.addEventListener("beforeinstallprompt",event=>{ event.preventDefault(); installPrompt=event; if (!route()&&who) homeScreen(); });
window.addEventListener("appinstalled",()=>{ installPrompt=null; if (!route()&&who) homeScreen(); });
// Coming back to the phone later in the day: fresh numbers on the home screen.
document.addEventListener("visibilitychange",()=>{ if (!document.hidden&&!route()&&who) refreshHome().catch(()=>{}); });

// A page that opens in the middle still has the home screen behind its Back button.
if (history.state?.at==null) {
  const hash=location.hash;
  history.replaceState({at:0},"",location.pathname);
  if (hash.length>1) { at=1; history.pushState({at:1},"",hash); }
} else at=history.state.at;
show();
refreshHome().catch(error=>{ if (!route()&&who) problem(error); });
