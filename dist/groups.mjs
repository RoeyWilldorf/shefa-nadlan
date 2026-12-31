// Office page /office/groups: posting a property to the Facebook groups of its area. Facebook does not let
// any system post to groups, so each press copies the text and opens the next group, and a person pastes it.
import {groupsFor,groupWait,groupState,groupOpening,groupBody,groupExtra,groupMissing,listingLink,postsToday,REPEAT_DAYS,DAY_LIMIT} from "./group-post.mjs?v=2";
import {towns as officeTowns} from "./listings.mjs";

const view=document.getElementById("groups-view"), status=document.getElementById("scout-status");
const API="/api/office/groups", MOST=10;
const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const say=(text,error=false)=>{status.textContent=text;status.classList.toggle("scout-error",error);};
const day=at=>new Intl.DateTimeFormat("he-IL",{timeZone:"Asia/Jerusalem",day:"numeric",month:"numeric"}).format(new Date(at));
const count=(n,one,many)=>n===1?one:`${n} ${many}`;
const dealNames={"":"מכירה והשכרה",sale:"רק מכירה",rent:"רק השכרה"};
const apple=/iP(hone|ad|od)/.test(navigator.userAgent)||/Mac/.test(navigator.userAgent)&&navigator.maxTouchPoints>1;
const route=()=>location.hash.slice(1);

async function api(path="",method="GET",body) {
  let response;
  try { response=await fetch(API+path,{method,cache:"no-store",credentials:"same-origin",...(body?{body:JSON.stringify(body),headers:{"Content-Type":"application/json"}}:{})}); }
  catch { throw Error("אין חיבור לאינטרנט. בדקו את החיבור ונסו שוב."); }
  if (response.status===403) throw Error("החיבור למשרד הסתיים. היכנסו שוב בלשונית אחרת ונסו שוב.");
  const data=await response.json().catch(()=>({}));
  if (!response.ok) throw Error(data.error||"הפעולה נכשלה. נסו שוב.");
  return data;
}

let data=null;      // {groups,properties,posts}
let photos=[], picked=new Set(), body="", withLink=true, shareFiles=null, editing=null;
// The group he went to. Kept on the phone, because the browser may reload the page while Facebook is open.
const PENDING="shefa-group-pending";
const pending={
  get() { try { return JSON.parse(localStorage.getItem(PENDING)); } catch { return null; } },
  set(value) { try { value?localStorage.setItem(PENDING,JSON.stringify(value)):localStorage.removeItem(PENDING); } catch {} },
};
// So are his changes to the text, for the same reason.
const draft={
  get(id) { try { return JSON.parse(sessionStorage.getItem(`shefa-group-text-${id}`)); } catch { return null; } },
  keep() { try { sessionStorage.setItem(`shefa-group-text-${route()}`,JSON.stringify({body,withLink})); } catch {} },
};
const fitting=property=>groupsFor(data.groups,property);
const stateOf=(g,p)=>groupState(data.posts,g.id,p.id,Date.now(),g.rules?.once);
const mine=()=>data.suggested.filter(g=>g.joined);
const toJoin=property=>groupsFor(data.suggested.filter(g=>!g.joined),property);
const number=new Intl.NumberFormat("he-IL");
const about=g=>g.rules?`<small>${g.rules.general?"קבוצה כללית":"קבוצת נדל״ן"} · ${number.format(g.rules.members)} חברים · ${g.rules.posts>=10000?"מעל ":""}${number.format(g.rules.posts)} פוסטים בחודש</small>`:"";
const rulesLine=g=>g.note?`<small>כללי הקבוצה: ${esc(g.note)}</small>`:"";
const addMine=()=>`<div class="group-tip"><p><b>${count(mine().length,"קבוצה אחת שכבר בדקנו","קבוצות שכבר בדקנו")}</b> ואתם חברים בהן: הכללים, הפעילות והאזור של כל אחת. לחיצה אחת מוסיפה את כולן, ואפשר לשנות או להסיר אחר כך.</p><button type="button" class="button primary" data-act="add-mine">הוספת ${count(mine().length,"הקבוצה","הקבוצות")}</button></div>`;
const property=()=>data.properties.find(p=>p.id===route());

// ---------------- choosing a property ----------------
function showProperties() {
  const line=p=>{
    const groups=fitting(p), done=groups.filter(g=>stateOf(g,p).posted).length;
    const note=!groups.length?"אין עדיין קבוצה לאזור הזה":done===groups.length?`✓ פורסם בכל ${groups.length===1?"הקבוצה המתאימה":`${groups.length} הקבוצות`}`:`${count(groups.length,"קבוצה מתאימה","קבוצות מתאימות")}${done?`, פורסם ב-${done}`:""}`;
    return `<li><a class="group-property" href="#${p.id}">${p.cover?`<img src="/listing-media/${p.cover}" alt="" loading="lazy">`:'<span class="group-noimage">🏠</span>'}<span><strong>${esc(p.title)}</strong><small>${esc(p.town)} · ${p.deal==="rent"?"השכרה":"מכירה"}</small><small>${note}</small></span></a></li>`;
  };
  view.innerHTML=`<h1>איזה נכס לפרסם בקבוצות?</h1>
    ${data.groups.length?"":mine().length?addMine():`<div class="group-tip"><p><b>קודם מוסיפים קבוצות.</b> פעם אחת רושמים את הקבוצות שאתם חברים בהן ולאיזה אזור כל אחת מתאימה, ומאז המערכת בוחרת לבד לכל נכס.</p><a class="button primary" href="#groups">הוספת קבוצות</a></div>`}
    ${data.properties.length?`<ul class="group-properties">${data.properties.map(line).join("")}</ul>`:'<p class="scout-empty">אין כרגע נכסים פעילים. נכס מופיע כאן אחרי שהסטטוס שלו ״פעיל״ או ״במשא ומתן״.</p>'}`;
}

// ---------------- one property ----------------
async function showProperty() {
  const p=property();
  if (!p) { view.innerHTML='<h1>הנכס לא נמצא</h1><p>ייתכן שהוא כבר לא פעיל. <a href="#">לכל הנכסים</a></p>'; return; }
  photos=(await api(`/photos/${p.id}`)).photos;
  if (route()!==p.id) return;
  picked=new Set(photos.slice(0,MOST).map(x=>x.id)); shareFiles=null; ({body,withLink}=draft.get(p.id)??{body:groupBody(p),withLink:true});
  view.innerHTML=`<p><a href="#">→ כל הנכסים</a></p><h1>${esc(p.title)}</h1>
    <section class="group-step"><h2>1. שומרים את התמונות במכשיר</h2><div id="group-photos"></div></section>
    <section class="group-step"><h2>2. בודקים את הטקסט</h2>
      <label class="field wide"><span>שורת הפתיחה משתנה מקבוצה לקבוצה, כדי שהפוסטים לא ייראו כמו ספאם.</span><textarea name="body" rows="11" maxlength="5000">${esc(body)}</textarea></label>
      <label class="office-check"><input type="checkbox" name="link" ${withLink?"checked":""}> להוסיף קישור לנכס באתר</label></section>
    <section class="group-step"><h2>3. מפרסמים, קבוצה אחרי קבוצה</h2><p>לוחצים, הטקסט מועתק והקבוצה נפתחת. שם מדביקים, מוסיפים את התמונות ולוחצים ״פרסום״.</p><div id="group-list"></div></section>`;
  drawPhotos(); drawGroups();
}
function drawPhotos() {
  const box=document.getElementById("group-photos");
  if (!photos.length) { box.innerHTML='<p>אין עדיין תמונות לנכס הזה. אפשר להוסיף ב<a href="/office/photos">תיקיות התמונות</a>, או לפרסם בלי תמונות.</p>'; return; }
  box.innerHTML=`<div class="group-photos">${photos.map((x,i)=>`<button type="button" data-photo="${x.id}" aria-pressed="${picked.has(x.id)}" aria-label="תמונה ${i+1}"><img src="${x.small}" alt="" loading="lazy"></button>`).join("")}</div>
    <button type="button" class="button outline" data-act="photos" ${picked.size?"":"disabled"}>${shareFiles?"התמונות מוכנות, לחצו לשמירה":`שמירת ${count(picked.size,"תמונה אחת","תמונות")}`}</button>
    ${apple?'<p class="office-small">בחלון שנפתח בוחרים ״שמירת תמונות״.</p>':""}`;
}
const postText=(p,index,group)=>[groupOpening(p,index),body.trim(),groupExtra(group,p),withLink&&group?.rules?.links!==false?listingLink(location.origin,p.id):""].filter(Boolean).join("\n\n");
function drawGroups() {
  const p=property(), box=document.getElementById("group-list");
  if (!p||!box) return;
  const groups=fitting(p), waiting=pending.get(), today=postsToday(data.posts);
  const more=toJoin(p), join=more.length?`<div class="group-tip"><p>${more.length===1?"יש עוד קבוצה אחת שמתאימה לנכס הזה, ואתם עדיין לא חברים בה.":`יש עוד ${more.length} קבוצות שמתאימות לנכס הזה, ואתם עדיין לא חברים בהן.`}</p><a class="button outline" href="#join">לקבוצות שכדאי להצטרף אליהן</a></div>`:"";
  if (!groups.length) { box.innerHTML=`${join}<div class="group-tip"><p>אין ברשימה קבוצה שמתאימה ל${p.deal==="rent"?"השכרה":"מכירה"} ב${esc(p.town)}.</p><a class="button primary" href="#groups">הוספת קבוצה</a></div>`; return; }
  const states=groups.map(g=>{const state=stateOf(g,p);return {...state,wait:state.posted?"":groupWait(g,data.posts)};}), next=states.findIndex(s=>!s.posted&&!s.wait), open=states.some(s=>s.wait);
  box.innerHTML=`${today>=DAY_LIMIT?`<p class="group-warning">ב-24 השעות האחרונות סימנתם ${today} פרסומים. כדאי לעצור ולהמשיך מחר, כי הרבה פוסטים ברצף עלולים לגרום לפייסבוק להגביל את החשבון.</p>`:""}
    ${next<0&&open?`<p class="group-done">✓ זהו להיום. לקבוצות שנשארו יש כללים שמאפשרים פרסום רק מאוחר יותר.</p>`:next<0?`<p class="group-done">✓ הנכס פורסם בכל הקבוצות שמתאימות לו. אפשר לפרסם שוב אחרי ${REPEAT_DAYS} ימים.</p>`:""}
    <ol class="group-list">${groups.map((g,i)=>{
      const {posted,last,wait}=states[i], asked=!posted&&waiting?.group===g.id&&waiting.property===p.id;
      return `<li class="${posted?"is-posted":asked?"is-asked":""}" id="g-${g.id}"><div><strong>${esc(g.name)}</strong>
        ${posted?`<small>✓ פורסם ב-${day(last.at)}</small>`:last?`<small>פורסם ב-${day(last.at)}, אפשר שוב</small>`:""}${about(g)}${rulesLine(g)}
        ${!posted&&groupMissing(g,p).length?`<small class="group-missing">הקבוצה דורשת ולא רשום בנכס: ${groupMissing(g,p).join(", ")}. כדאי להוסיף לטקסט.</small>`:""}
        ${posted?"":`<details class="group-preview"><summary>הפוסט לקבוצה הזו</summary><p>${esc(postText(p,i,g))}</p></details>`}</div>
        ${posted?`<button type="button" class="group-undo" data-act="undo" data-id="${last.id}">ביטול הסימון</button>`
        :asked?`<div class="group-ask"><p>פרסמתם בקבוצה הזו?</p><button type="button" class="button primary" data-act="posted" data-id="${g.id}">כן, פרסמתי</button><button type="button" class="button outline" data-act="not-yet">עוד לא</button></div>`
        :wait?`<p class="group-wait">⏳ ${esc(wait)}</p>`
        :`<a class="button ${i===next&&!waitingHere(waiting,groups,states,p)?"primary":"outline"}" href="${esc(g.url)}" target="_blank" rel="noopener noreferrer" data-open="${g.id}" data-index="${i}">העתקה ופתיחת הקבוצה</a>`}</li>`;}).join("")}</ol>${join}`;
}
// While one group waits for an answer, no other button is the main one.
const waitingHere=(waiting,groups,states,p)=>waiting?.property===p.id&&groups.some((g,i)=>g.id===waiting.group&&!states[i].posted);

// Copying must finish before the link opens Facebook, so it cannot be the asynchronous clipboard.
function copyNow(text) {
  const area=document.createElement("textarea");
  area.value=text; area.readOnly=true; area.className="group-copy";
  document.body.append(area); area.select(); area.setSelectionRange(0,text.length);
  let done=false;
  try { done=document.execCommand("copy"); } catch {}
  area.remove();
  return done;
}

async function photoFile(photo,index) {
  const response=await fetch(photo.url,{credentials:"same-origin"});
  if (!response.ok) throw Error("אחת התמונות לא נטענה. נסו שוב.");
  const url=URL.createObjectURL(await response.blob());
  try {
    // Photos stamped by the server are SVG, which Facebook does not take. Everything leaves here as JPG.
    const image=new Image(); image.src=url; await image.decode();
    const scale=Math.min(1,2048/Math.max(image.naturalWidth,image.naturalHeight)), canvas=document.createElement("canvas");
    canvas.width=Math.round(image.naturalWidth*scale); canvas.height=Math.round(image.naturalHeight*scale);
    canvas.getContext("2d").drawImage(image,0,0,canvas.width,canvas.height);
    const jpeg=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error("הכנת התמונה נכשלה.")),"image/jpeg",.92));
    return new File([jpeg],`shefa-${String(index+1).padStart(2,"0")}.jpg`,{type:"image/jpeg"});
  } finally { URL.revokeObjectURL(url); }
}

const actions={
  async photos() {
    const files=shareFiles??[];
    if (!shareFiles) for (const [i,photo] of photos.filter(x=>picked.has(x.id)).entries()) { say(`מכין תמונה ${i+1} מתוך ${picked.size}…`); files.push(await photoFile(photo,i)); }
    say("");
    if (apple&&navigator.canShare?.({files})) { // on an iPhone this is the way into the photo gallery
      try { await navigator.share({files}); shareFiles=null; }
      catch(error) { if (error.name==="NotAllowedError") shareFiles=files; else { shareFiles=null; if (error.name!=="AbortError") throw error; } }
      return drawPhotos();
    }
    for (const file of files) {
      const link=document.createElement("a"); link.href=URL.createObjectURL(file); link.download=file.name; link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),10000);
      await new Promise(resolve=>setTimeout(resolve,250)); // browsers drop downloads that start together
    }
    say("התמונות נשמרו בתיקיית ההורדות ✓");
  },
  async posted(button) {
    const {post}=await api("/posts","POST",{groupId:button.dataset.id,propertyId:route()});
    data.posts=[...data.posts.filter(x=>x.group_id!==post.group_id||x.property_id!==post.property_id),post];
    pending.set(null); drawGroups(); say("נרשם ✓");
    document.querySelector("#group-list a.primary")?.focus();
  },
  async "add-mine"() { await api("/suggested","POST",{}); await show(); say("הקבוצות נוספו ✓"); },
  async joined(button) { await api("/suggested","POST",{id:button.dataset.id}); await show(); say("הקבוצה נוספה לרשימה ✓"); },
  "not-yet"() { pending.set(null); drawGroups(); },
  async undo(button) { await api(`/posts/${button.dataset.id}`,"DELETE"); data=await api(); drawGroups(); say("הסימון בוטל."); },
  edit(button) { editing=data.groups.find(g=>g.id===button.dataset.id); showGroups(); document.getElementById("group-form").scrollIntoView({block:"start"}); },
  cancel() { editing=null; showGroups(); },
  async remove(button) {
    const g=data.groups.find(x=>x.id===button.dataset.id);
    if (!confirm(`להסיר את ״${g.name}״ מהרשימה? גם הרישום של מה שפורסם בה יימחק.`)) return;
    await api(`/${g.id}`,"DELETE"); data=await api(); if (editing?.id===g.id) editing=null; showGroups(); say("הקבוצה הוסרה.");
  },
};

// ---------------- the list of groups ----------------
function showGroups() {
  const g=editing, chosen=new Set(g?.towns??[]), names=[...new Set([...officeTowns,...data.properties.map(p=>p.town),...data.groups.flatMap(x=>x.towns)])];
  view.innerHTML=`<h1>הקבוצות שלי</h1>${mine().length?addMine():""}
    <form id="group-form" class="group-step"><h2>${g?"עריכת קבוצה":"הוספת קבוצה"}</h2>
      <label class="field"><span>קישור לקבוצה</span><input name="url" dir="ltr" required maxlength="500" value="${esc(g?.url)}" placeholder="facebook.com/groups/…"></label>
      <details class="office-small"><summary>איך מעתיקים את הקישור?</summary><p>פותחים את הקבוצה בפייסבוק. במחשב מעתיקים את הכתובת שלמעלה. בטלפון לוחצים בדף הקבוצה על שיתוף ובוחרים ״העתקת קישור״.</p></details>
      <label class="field"><span>שם הקבוצה</span><input name="name" required maxlength="90" value="${esc(g?.name)}"></label>
      <fieldset><legend>לאילו יישובים היא מתאימה?</legend><div class="group-towns"><label><input type="checkbox" name="everywhere" ${g&&!g.towns.length?"checked":""}> כל האזורים</label>${names.map(t=>`<label><input type="checkbox" name="towns" value="${esc(t)}" ${chosen.has(t)?"checked":""}> ${esc(t)}</label>`).join("")}</div>
        <label class="field"><span>יישוב אחר (אפשר כמה, עם פסיק)</span><input name="more" maxlength="300"></label></fieldset>
      <label class="field"><span>מה מפרסמים בה?</span><select name="deal">${Object.entries(dealNames).map(([k,v])=>`<option value="${k}" ${k===(g?.deal??"")?"selected":""}>${v}</option>`).join("")}</select></label>
      <label class="field"><span>כללי הקבוצה (לא חובה)</span><input name="note" maxlength="300" value="${esc(g?.note)}" placeholder="לדוגמה: מתווכים רק בימי ראשון"></label>
      <div class="office-actions"><button class="button primary" type="submit">${g?"שמירה":"הוספה לרשימה"}</button>${g?'<button class="button outline" type="button" data-act="cancel">ביטול</button>':""}</div></form>
    ${data.groups.length?`<h2>${count(data.groups.length,"קבוצה אחת ברשימה","קבוצות ברשימה")}</h2><ul class="group-list">${data.groups.map(x=>`<li><div><strong>${esc(x.name)}</strong><small>${esc(x.towns.join(", ")||"כל האזורים")} · ${dealNames[x.deal]}</small>${about(x)}${rulesLine(x)}</div>
      <div class="office-actions"><button type="button" class="button outline" data-act="edit" data-id="${x.id}">עריכה</button><button type="button" class="button outline danger" data-act="remove" data-id="${x.id}">הסרה</button></div></li>`).join("")}</ul>`:""}`;
}

// ---------------- checked groups the office has not joined ----------------
function showJoin() {
  const reach=g=>g.rules.members*g.rules.posts, groups=data.suggested.filter(g=>!g.joined).sort((a,b)=>reach(b)-reach(a));
  view.innerHTML=`<h1>קבוצות שכדאי להצטרף אליהן</h1>
    ${groups.length?`<p>הגדולות והפעילות ביותר למעלה. נבדקו ב-${day(data.checked)}: פעילות, מתאימות לנכסים באזור, ולא מצאנו בהן כלל שאוסר על מתווכים. נכנסים, לוחצים בפייסבוק ״הצטרפות״, ואחרי שמאשרים אתכם מסמנים כאן.</p>`:'<p class="scout-empty">אין כרגע קבוצות נוספות ברשימה.</p>'}
    <ul class="group-list">${groups.map(g=>`<li><div><strong>${esc(g.name)}</strong>${about(g)}<small>מתאימה ל: ${esc(g.towns.slice(0,6).join(", ")||"כל האזורים")}${g.towns.length>6?" ועוד":""}</small>${rulesLine(g)}</div>
      <div class="group-ask"><a class="button primary" href="${esc(g.url)}" target="_blank" rel="noopener noreferrer">פתיחת הקבוצה</a><button type="button" class="button outline" data-act="joined" data-id="${esc(g.id)}">כבר הצטרפתי</button></div></li>`).join("")}</ul>`;
}

view.addEventListener("click",async event=>{
  const open=event.target.closest("[data-open]");
  if (open) {
    const p=property();
    if (!copyNow(postText(p,Number(open.dataset.index),data.groups.find(g=>g.id===open.dataset.open)))) { event.preventDefault(); return say("ההעתקה לא הצליחה. סמנו את הטקסט והעתיקו ידנית.",true); }
    pending.set({property:p.id,group:open.dataset.open});
    say("הטקסט הועתק ✓"); setTimeout(drawGroups,400); // after the link itself has opened
    return;
  }
  const photo=event.target.closest("[data-photo]");
  if (photo) {
    const id=photo.dataset.photo;
    if (!picked.has(id)&&picked.size>=MOST) return say(`אפשר עד ${MOST} תמונות.`,true);
    picked.has(id)?picked.delete(id):picked.add(id); shareFiles=null; return drawPhotos();
  }
  const button=event.target.closest("[data-act]");
  if (!button) return;
  button.disabled=true;
  try { await actions[button.dataset.act](button); } catch(error) { say(error.message,true); }
  button.disabled=false;
});
view.addEventListener("input",event=>{ if (event.target.name==="body") { body=event.target.value; draft.keep(); drawGroups(); } });
view.addEventListener("change",event=>{
  const {name,checked,form}=event.target;
  if (name==="link") { withLink=checked; draft.keep(); drawGroups(); }
  if (!checked||!form) return;
  if (name==="everywhere") form.querySelectorAll("[name=towns]").forEach(x=>{x.checked=false;});
  else if (name==="towns") form.elements.everywhere.checked=false;
});
view.addEventListener("submit",async event=>{
  event.preventDefault();
  const form=event.target, fields=new FormData(form), button=form.querySelector("[type=submit]");
  const input={url:fields.get("url"),name:fields.get("name"),deal:fields.get("deal"),note:fields.get("note"),everywhere:fields.has("everywhere"),towns:[...fields.getAll("towns"),...fields.get("more").split(",")]};
  if (input.everywhere) input.towns=[];
  button.disabled=true;
  try {
    await api(editing?`/${editing.id}`:"",editing?"PUT":"POST",input);
    const text=editing?"נשמר ✓":"הקבוצה נוספה ✓ אפשר להוסיף עוד אחת.";
    editing=null; data=await api(); showGroups(); say(text); status.scrollIntoView({block:"center"});
  } catch(error) { say(error.message,true); status.scrollIntoView({block:"center"}); }
  button.disabled=false;
});

async function show() {
  const page=route(), tab=["groups","join"].includes(page)?page:"post";
  document.querySelectorAll("[data-tab]").forEach(a=>a.dataset.tab===tab?a.setAttribute("aria-current","page"):a.removeAttribute("aria-current"));
  try {
    data=await api();
    if (route()!==page) return;
    if (page==="groups") showGroups(); else if (page==="join") showJoin(); else if (page) await showProperty(); else showProperties();
  } catch(error) { say(error.message,true); }
}
window.addEventListener("hashchange",()=>{ editing=null; say(""); window.scrollTo({top:0,behavior:"instant"}); show(); });
show();
