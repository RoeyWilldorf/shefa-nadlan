// Office page /office/scout: private listings from Yad2, photo studio (logo burned in), copy from photos, message templates.
import {ownerMessage,defaultTemplates,replyTemplates,FOLLOWUP_DAYS,listingLink,sourceName,scoutSources} from "./scout-message.mjs?v=2";
import {preparePhoto} from "./photo-enhance.mjs?v=2";
import {chosenFacts} from "./hood.mjs";
import {sourceAsOf,snapshots} from "./market-data.mjs";
import {marketCheck,snapshotBasis,govBasis,loadGov,govKey,toneRank} from "./scout-market.mjs?v=2";

const view=document.getElementById("scout-view");
const status=document.getElementById("scout-status");
const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const nis=value=>new Intl.NumberFormat("he-IL").format(value||0);
const when=iso=>iso?new Intl.DateTimeFormat("he-IL",{dateStyle:"short",timeStyle:"short",timeZone:"Asia/Jerusalem"}).format(new Date(iso.endsWith("Z")||iso.includes("+")?iso:iso+"+02:00")):"";
const waNumber=phone=>{const d=String(phone||"").replace(/\D/g,"");return /^05\d{8}$/.test(d)?"972"+d.slice(1):/^9725\d{8}$/.test(d)?d:"";};
const DAY=86400000;
const AGENT_KEY="shefa-scout-agent";

async function api(path,body) {
  const response=await fetch(path,body===undefined?{credentials:"same-origin"}:{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  if (response.status===403) { location.href="/login"; throw Error("נדרשת התחברות."); }
  const data=await response.json().catch(()=>({}));
  if (!response.ok) throw Object.assign(Error(data.error||"הפעולה נכשלה."),{data});
  return data;
}
const say=(text,error=false)=>{status.textContent=text;status.classList.toggle("scout-error",error);};

// ---------------- listings ----------------
let data=null;
const filters={deal:"all",range:"7",stage:"open",city:"",source:"",q:"",drops:false,sort:"date",pricey:false};
let gov=new Map(), govState="idle";
let marketMemo=new WeakMap();
const market=l=>marketMemo.get(l)||marketMemo.set(l,marketCheck0(l)).get(l);
const marketCheck0=l=>marketCheck(l,{snap:snapshotBasis(l,snapshots,sourceAsOf),gov:(g=>g&&govBasis(l,g.town,g.hood))(gov.get(govKey(l))),asOf:sourceAsOf});
// Government medians load in the background; the list is drawn again when they arrive.
function loadMarket() {
  if (govState!=="idle") return;
  govState="loading";
  loadGov(data.listings.filter(l=>!l.gone)).then(m=>{gov=m;marketMemo=new WeakMap();govState=m.size?"ok":"failed";if (currentTab()==="listings") renderListings();});
}

// How promising an owner is for the office: sellers over renters, price drops and ads that sit a long time
// (the owner is tired of selling alone), fresh ads (call before other brokers do). Reasons are shown on the card.
export function potential(l,now=Date.now()) {
  const reasons=[];
  let score=l.deal==="sale"?3:1;
  if (l.prev_price&&l.price<l.prev_price) { score+=3; reasons.push("📉 הוריד מחיר"); }
  const posted=Date.parse(l.posted_at?(/Z|[+-]\d\d:?\d\d$/.test(l.posted_at)?l.posted_at:l.posted_at+"+02:00"):l.first_seen);
  const days=Math.floor((now-posted)/DAY);
  if (days>=45) { score+=2; reasons.push(`⏳ ${days} יום באוויר`); }
  else if (days<=3) { score+=2; reasons.push("🆕 מודעה חדשה"); }
  if (l.owner_name) score+=1;
  if (l.also) { score+=1; reasons.push("מפרסם בכמה אתרים"); }
  if (l.gone) score-=5;
  return {score,reasons};
}

async function loadListings() {
  say("טוען נכסים…");
  const first=!data;
  data=await api("/api/office/scout?days=60");
  if (first&&data.status.cycles<1) filters.range="all";
  say("");
}

function statusBox() {
  const s=data.status, run=s.last_run;
  const okText=run?(run.ok?`✅ סריקה אחרונה: ${when(run.at)} · נקראו ${run.pages} עמודים`:`⚠️ הסריקה האחרונה (${when(run.at)}) נכשלה: ${esc(run.error||"")}`):"⏳ הסריקה הראשונה תרוץ בדקות הקרובות (כל 30 דקות).";
  const warmup=s.cycles<1?`<p class="office-small">סבב ההיכרות הראשון עם כל המודעות באזור עדיין רץ. נכסים שנמצאים בו מסומנים כ״קיים״, ומהסבב הבא כל מודעה חדשה תסומן ״חדש״ ותיכנס לדוח הבוקר.</p>`:"";
  const channels=[s.email?"✉️ מייל בוקר פעיל":"✉️ מייל בוקר: חסר RESEND_API_KEY בהגדרות השרת",s.whatsapp?"💬 WhatsApp למשרד פעיל":"💬 WhatsApp למשרד לא מחובר"].join(" · ");
  return `<section class="scout-statusbox"><p><b>${okText}</b></p><p>${nis(s.total)} מודעות פרטיות פעילות באזור גדרה-יבנה · ${channels}</p>${warmup}
    <div class="office-actions"><button class="button outline" type="button" data-act="run">סריקה עכשיו</button><button class="button outline" type="button" data-act="report">שליחת דוח בוקר עכשיו</button></div></section>`;
}

function visible() {
  const now=Date.now();
  const q=filters.q.trim();
  return data.listings.filter(l=>{
    if (filters.deal!=="all"&&l.deal!==filters.deal) return false;
    if (filters.city&&l.city!==filters.city) return false;
    if (filters.source&&(l.source||"yad2")!==filters.source) return false;
    if (filters.stage==="open"&&["not_relevant","optout","signed"].includes(l.stage)) return false;
    if (filters.view==="send"&&!filters.pricey&&market(l).tone==="high") return false;
    if (filters.stage==="followup") return outreach(l).kind==="followup";
    if (filters.stage==="tosend") return outreach(l).kind==="first"&&!l.gone;
    if (filters.stage!=="open"&&filters.stage!=="all"&&l.stage!==filters.stage) return false;
    if (filters.drops&&!(l.prev_price&&l.price<l.prev_price)) return false;
    if (filters.range!=="all") {
      const days=Number(filters.range);
      const fresh=!l.baseline&&now-Date.parse(l.first_seen)<days*DAY;
      const drop=l.price_changed_at&&now-Date.parse(l.price_changed_at)<days*DAY;
      if (!fresh&&!drop&&filters.stage==="open"&&l.stage==="new") return false;
    }
    if (q&&![l.city,l.neighborhood,l.street,l.kind,l.owner_name,l.description,l.notes].join(" ").includes(q)) return false;
    return true;
  }).sort((a,b)=>filters.sort!=="potential"?0:(filters.view==="send"?sendRank(a)-sendRank(b)||toneRank[market(a).tone]-toneRank[market(b).tone]:0)||potential(b).score-potential(a).score);
}

function card(l) {
  const isNew=!l.baseline&&Date.now()-Date.parse(l.first_seen)<DAY;
  const drop=l.prev_price&&l.price<l.prev_price;
  const facts=[l.kind,l.rooms&&`${l.rooms} חד׳`,l.area&&`${l.area} מ״ר`,l.floor!=null&&`קומה ${l.floor}`].filter(Boolean).join(" · ");
  const place=[l.street&&`${l.street}${l.house?" "+l.house:""}`,l.neighborhood,l.city].filter(Boolean).join(", ");
  const o=outreach(l);
  const stages=Object.entries(data.stages).map(([k,v])=>`<option value="${k}" ${k===l.stage?"selected":""}>${esc(v)}</option>`).join("");
  return `<article class="scout-card ${l.gone?"is-gone":""}" id="${esc(l.token)}" data-token="${esc(l.token)}">
    <a class="scout-photo" ${listingLink(l)?`href="${esc(listingLink(l))}"`:""} target="_blank" rel="noopener noreferrer">${l.image?`<img src="${esc(l.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">`:"<span>אין תמונה</span>"}</a>
    <div class="scout-body">
      <p class="scout-badges"><span class="badge src">${esc(sourceName(l))}</span>${also(l)}${l.deal==="rent"?'<span class="badge rent">להשכרה</span>':'<span class="badge sale">למכירה</span>'}${isNew?'<span class="badge new">חדש</span>':l.baseline?'<span class="badge old">קיים</span>':""}${drop?`<span class="badge drop">📉 ירד מ-${nis(l.prev_price)} ₪</span>`:""}${l.gone?'<span class="badge old">ירד מיד2</span>':""}</p>
      ${potential(l).reasons.length?`<p class="scout-why">${potential(l).reasons.map(esc).join(" · ")}</p>`:""}
      <h3>${esc(facts||"נכס")}</h3><p>${esc(place)}</p>
      <p class="scout-price">${l.price?`${nis(l.price)} ₪${l.deal==="rent"?" לחודש":""}`:"מחיר לא צוין"}</p>
      ${marketLine(l)}
      <p class="office-small">${l.owner_name?`בעלים: <b>${esc(l.owner_name)}</b> · `:""}${l.posted_at?`פורסם ${when(l.posted_at)}`:`נמצא ${when(l.first_seen)}`}${l.tags?` · ${esc(l.tags)}`:""}</p>
      ${l.description?`<details><summary>תיאור הבעלים</summary><p class="scout-desc">${esc(l.description)}</p></details>`:""}
      <div class="scout-fields">
        <label class="field"><span>שם הבעלים</span><input name="ownerName" value="${esc(l.owner_name)}" autocomplete="off"></label>
        <label class="field"><span>טלפון (מהמודעה)</span><input name="phone" value="${esc(l.phone)}" inputmode="tel" placeholder="05X-XXXXXXX" autocomplete="off"></label>
        <label class="field"><span>סטטוס</span><select name="stage">${stages}</select></label>
        <label class="field wide"><span>הערות</span><input name="notes" value="${esc(l.notes)}" autocomplete="off"></label>
      </div>
      ${o.note?`<p class="scout-outreach">${esc(o.note)}</p>`:""}
      ${o.kind?`<details class="scout-message" ${o.kind==="followup"||filters.view==="send"?"open":""}><summary>${o.kind==="followup"?"🔁 הודעת המשך":"💬 הודעה מוכנה לבעלים"} (${l.deal==="rent"?"השכרה":"מכירה"})</summary><textarea rows="${filters.view==="send"?6:12}" name="message">${esc(message(l,o.kind))}</textarea></details>`:""}
      <div class="office-actions">
        ${listingLink(l)?`<a class="button outline" href="${esc(listingLink(l))}" target="_blank" rel="noopener noreferrer">${o.kind==="first"&&!l.phone?"1. פתיחת המודעה (לטלפון)":"פתיחת המודעה"}</a>`:""}
        ${o.kind?`<button class="button primary" type="button" data-act="wa" data-kind="${o.kind}" ${waNumber(l.phone)?"":"disabled"}>${o.kind==="first"?"2. שליחה ב-WhatsApp":"שליחת הודעת המשך ב-WhatsApp"}</button>
        <button class="button outline" type="button" data-act="copy">העתקת ההודעה</button>
        <button class="button outline" type="button" data-act="mark" data-kind="${o.kind}" title="אם שלחתם את ההודעה מחוץ למערכת">✓ כבר שלחתי</button>`:""}
        ${l.contacted_at&&!["signed","not_relevant","optout"].includes(l.stage)?Object.entries(replyTemplates).map(([k,label])=>`<button class="button outline" type="button" data-act="reply" data-reply="${k}">העתקת תשובה ${esc(label)}</button>`).join(""):""}
        ${waNumber(l.phone)?`<a class="button outline" href="tel:${esc(l.phone)}">📞 חיוג</a>`:""}
      </div>
    </div></article>`;
}
function marketLine(l) {
  const m=market(l);
  const pending=govState==="loading"&&!m.basis.some(b=>b.includes("ממשלתי"))?" · בודק גם באתר הנדל״ן הממשלתי…":"";
  return `<details class="scout-market tone-${m.tone}"><summary>${esc(m.label)}${esc(pending)}</summary><ul>${m.basis.map(b=>`<li>${esc(b)}</li>`).join("")}</ul><p class="office-small">זו בדיקה ראשונית לפי העיר והשכונה. לפני שמציעים מחיר בודקים עסקאות מהשנה האחרונה באותו בניין ובאותו רחוב.</p>${l.street?`<button class="button outline" type="button" data-act="building">🏢 עסקאות בבניין (העתקת כתובת ופתיחת אתר הנדל״ן הממשלתי)</button>`:""}</details>`;
}
// Owners who got a hand-written first message on 25 Dec 2026 outside this page (not recorded here yet).
const FIRST_BATCH=new Set(["4k5es944","g0wgbcau","lxu97i73","s5jhm44k","mv4tmobc","mzbmkpdf","07j69ry8"]);
export const noBroker=l=>/(ללא|בלי)\s*(תיווך|מתווכים)|לא\s*למתווכים|מתווכים\s*(לא|נא\s*לא)|אין\s*תיווך/.test(`${l.description||""} ${l.tags||""}`);
const sendRank=l=>(FIRST_BATCH.has(l.token)&&!l.contacted_at?2:0)+(noBroker(l)?1:0);
// What may be sent to this owner now: one first message, then one follow-up FOLLOWUP_DAYS later. Never more.
// The same flat found on another site (e.g. Yad2 and Madlan): one card, with a link to the other copy.
function also(l) {
  return String(l.also||"").split("\n").filter(Boolean).map(line=>{
    const [source,url]=line.split(" ");
    return /^https:\/\//.test(url||"")?`<a class="badge also" href="${esc(url)}" target="_blank" rel="noopener noreferrer">גם ב${esc(scoutSources[source]||source)}</a>`:"";
  }).join("");
}
function outreach(l) {
  const first=l.contacted_at||l.phone_contacted_at;
  if (l.stage==="optout"||l.phone_optout) return {kind:null,note:"🚫 בעל הנכס ביקש לא לפנות אליו."};
  if (!first) return {kind:"first",note:[FIRST_BATCH.has(l.token)?"⚠️ ייתכן שכבר נשלחה לבעלים הודעה ידנית ב-25.12 (הרשימה הראשונה). בדוק ב-WhatsApp, ואם נשלחה לחץ ״✓ כבר שלחתי״.":"",noBroker(l)?"✋ הבעלים כתב במודעה שהוא לא רוצה תיווך. אם פונים, רק בעדינות, ועדיף להציע הערכת מחיר בלבד.":""].filter(Boolean).join(" ")};
  const sentNote=`✓ נשלחה הודעה ${when(first)}${!l.contacted_at?" (לאותו טלפון, במודעה אחרת)":""}.`;
  const followed=l.followup_at||l.phone_followup_at;
  if (followed) return {kind:null,note:`${sentNote} ✓ נשלחה הודעת המשך ${when(followed)}. לא שולחים יותר.`};
  if (["interested","signed","not_relevant"].includes(l.stage)) return {kind:null,note:sentNote};
  const due=Date.parse(first)+FOLLOWUP_DAYS*DAY;
  if (Date.now()<due) return {kind:null,note:`${sentNote} הודעת המשך תיפתח כאן ב-${when(new Date(due).toISOString()).split(",")[0]}.`};
  return {kind:"followup",note:`${sentNote} 🔁 לא ענו? הגיע הזמן להודעת ההמשך (האחרונה).`};
}
const message=(l,kind="first")=>ownerMessage(l,data.templates,localStorage.getItem(AGENT_KEY)||"רועי",kind);

function sendNote() {
  const base=data.listings.filter(l=>l.city===filters.city&&outreach(l).kind==="first"&&!l.gone);
  const high=base.filter(l=>market(l).tone==="high").length;
  const unknown=base.filter(l=>market(l).tone==="unknown").length;
  return `<p class="scout-market-note">מסודר לפי מחיר: קודם נכסים שקרובים למחיר השוק (עד 10%), אחריהם מתחת לשוק, בלי מספיק נתונים (${unknown}) ומעט מעל. ${high?`${high} נכסים שמחירם גבוה ביותר מ-20% מהשוק ${filters.pricey?"מוצגים בסוף":"מוסתרים"}. <button class="button outline" type="button" data-act="pricey">${filters.pricey?"הסתרת היקרים":"הצגת היקרים"}</button>`:""}${govState==="failed"?" ⚠️ אתר הנדל״ן הממשלתי לא נטען, ההשוואה רק לפי עסקאות המכר שיש למשרד.":""}</p>`;
}
function renderListings() {
  const list=visible();
  const cities=[...new Set(data.listings.map(l=>l.city).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"he"));
  const opt=(value,label,current)=>`<option value="${value}" ${value===current?"selected":""}>${esc(label)}</option>`;
  const toSend=data.listings.filter(l=>l.city==="גדרה"&&outreach(l).kind==="first"&&!l.gone).length;
  view.innerHTML=`<h1>נכסים ללא תיווך · גדרה והסביבה</h1>${statusBox()}
    <div class="scout-preset"><button class="button primary" type="button" data-act="gedera">📋 הודעות מוכנות לכל הנכסים בגדרה (${toSend})</button>
    <span class="office-small">כל בעלי הנכסים הפרטיים בגדרה שעוד לא קיבלו הודעה, מהמבטיחים ביותר, עם הודעה אישית לכל נכס. הרשימה מתעדכנת עם כל סריקה.</span></div>
    <form class="scout-filters" role="search" onsubmit="return false">
      <label class="field"><span>עסקה</span><select name="deal">${opt("all","הכל",filters.deal)}${opt("sale","מכירה",filters.deal)}${opt("rent","השכרה",filters.deal)}</select></label>
      <label class="field"><span>תקופה</span><select name="range">${opt("1","חדשים מ-24 שעות",filters.range)}${opt("7","חדשים מ-7 ימים",filters.range)}${opt("30","חדשים מ-30 יום",filters.range)}${opt("all","כל המודעות",filters.range)}</select></label>
      <label class="field"><span>יישוב</span><select name="city">${opt("","כל היישובים",filters.city)}${cities.map(c=>opt(c,c,filters.city)).join("")}</select></label>
      <label class="field"><span>מקור</span><select name="source">${opt("","כל המקורות",filters.source)}${Object.entries(scoutSources).map(([k,v])=>opt(k,v,filters.source)).join("")}</select></label>
      <label class="field"><span>סטטוס</span><select name="stage">${opt("open","פתוחים לטיפול",filters.stage)}${opt("tosend","💬 עוד לא קיבלו הודעה",filters.stage)}${opt("followup","🔁 מחכים להודעת המשך",filters.stage)}${opt("all","הכל",filters.stage)}${Object.entries(data.stages).map(([k,v])=>opt(k,v,filters.stage)).join("")}</select></label>
      <label class="field"><span>מיון</span><select name="sort">${opt("date","לפי תאריך",filters.sort)}${opt("potential","לפי פוטנציאל",filters.sort)}</select></label>
      <label class="field"><span>חיפוש</span><input name="q" value="${esc(filters.q)}" placeholder="רחוב, שכונה, שם…"></label>
      <label class="office-check"><input type="checkbox" name="drops" ${filters.drops?"checked":""}> רק ירידות מחיר</label>
      <label class="field"><span>שם השולח בהודעה</span><input name="agent" value="${esc(localStorage.getItem(AGENT_KEY)||"רועי")}"></label>
    </form>
    ${filters.view==="send"?sendNote():""}
    ${manualForm()}
    <p class="office-small">${list.length} נכסים מוצגים, מיד2 וממדלן (נכס שמופיע בשניהם מוצג פעם אחת). טלפון הבעלים מוסתר באתרים עד לחיצה, לכן: פותחים את המודעה, מעתיקים את הטלפון לשדה, ולוחצים WhatsApp. ההודעה נפתחת מוכנה לשליחה ממכשיר המשרד. המערכת לא שולחת לבעלים כלום בעצמה.</p>
    <div class="scout-list">${list.map(card).join("")||'<p class="scout-empty">אין נכסים שמתאימים לסינון. נסו ״כל המודעות״.</p>'}</div>`;
  const target=decodeURIComponent(location.hash.slice(1));
  if (target&&!["listings","studio","writer","messages"].includes(target)) document.getElementById(target)?.scrollIntoView({block:"start"});
}

function manualForm() {
  return `<details class="scout-manual"><summary>➕ הוספת נכס פרטי מפייסבוק או ממקור אחר</summary>
    <p class="office-small">פייסבוק לא מאפשר סריקה אוטומטית של קבוצות ו-Marketplace. מצאתם בעלים פרטי בקבוצה? מוסיפים כאן ומקבלים את אותה הודעה מוכנה ואת אותו מעקב.</p>
    <form class="scout-fields" data-manual>
      <label class="field"><span>מקור</span><select name="source"><option value="facebook">פייסבוק</option><option value="other">אחר</option></select></label>
      <label class="field"><span>עסקה</span><select name="deal"><option value="sale">מכירה</option><option value="rent">השכרה</option></select></label>
      <label class="field"><span>יישוב *</span><input name="city" required value="גדרה"></label>
      <label class="field"><span>רחוב</span><input name="street"></label>
      <label class="field"><span>סוג נכס</span><input name="kind" placeholder="דירה"></label>
      <label class="field"><span>חדרים</span><input name="rooms" inputmode="decimal"></label>
      <label class="field"><span>מחיר (₪)</span><input name="price" inputmode="numeric"></label>
      <label class="field"><span>שם הבעלים</span><input name="ownerName"></label>
      <label class="field"><span>טלפון</span><input name="phone" inputmode="tel"></label>
      <label class="field wide"><span>קישור לפוסט</span><input name="url" type="url" placeholder="https://www.facebook.com/…"></label>
      <div class="office-actions"><button class="button primary" type="submit">הוספה לרשימה</button></div>
    </form></details>`;
}
view.addEventListener("submit",async event=>{
  const form=event.target.closest("[data-manual]");
  if (!form) return;
  event.preventDefault();
  try {
    const result=await api("/api/office/scout/manual",Object.fromEntries(new FormData(form)));
    await loadListings(); filters.range="all"; filters.stage="all"; filters.source=""; renderListings();
    document.getElementById(result.token)?.scrollIntoView({block:"start"}); say("הנכס נוסף ✓");
  } catch(error) { say(error.message,true); }
});

async function saveListing(article,patch) {
  const token=article.dataset.token;
  const l=data.listings.find(x=>x.token===token);
  try { await api(`/api/office/scout/listings/${token}`,patch); Object.assign(l,{...(patch.ownerName!==undefined?{owner_name:patch.ownerName}:{}),...patch}); say("נשמר ✓"); }
  catch(error) { say(error.message,true); }
  return l;
}

view.addEventListener("change",async event=>{
  const el=event.target;
  if (el.closest(".scout-filters")) {
    if (el.name==="agent") { localStorage.setItem(AGENT_KEY,el.value.trim()||"רועי"); renderListings(); return; }
    filters[el.name]=el.type==="checkbox"?el.checked:el.value;
    if (el.name!=="sort") filters.view="";
    renderListings(); return;
  }
  const article=el.closest(".scout-card");
  if (!article||el.closest("[data-manual]")||!["ownerName","phone","stage","notes"].includes(el.name)) return;
  const l=await saveListing(article,{[el.name]:el.value});
  if (el.name!=="notes") rerender(article,l);
});
function rerender(article,l) {
  const open=article.querySelector(".scout-message")?.open;
  article.outerHTML=card(l);
  const fresh=document.getElementById(l.token);
  if (open&&fresh?.querySelector(".scout-message")) fresh.querySelector(".scout-message").open=true;
}
view.addEventListener("input",event=>{ if (event.target.name==="q"&&event.target.closest(".scout-filters")) { filters.q=event.target.value; clearTimeout(view._t); view._t=setTimeout(()=>{renderListings();document.querySelector('.scout-filters [name=q]')?.focus();},400);} });

view.addEventListener("click",async event=>{
  const button=event.target.closest("[data-act]");
  if (!button) return;
  const act=button.dataset.act;
  if (act==="gedera") {
    Object.assign(filters,{city:"גדרה",range:"all",stage:"tosend",source:"",deal:"all",drops:false,q:"",sort:"potential",view:"send",pricey:false});
    renderListings(); return;
  }
  if (act==="pricey") { filters.pricey=!filters.pricey; renderListings(); return; }
  if (act==="run"||act==="report") {
    button.disabled=true; say(act==="run"?"סורק את יד2…":"שולח דוח…");
    try {
      const result=await api(`/api/office/scout/${act}`,{});
      if (act==="run") { say(result.ok?`הסריקה הסתיימה: ${result.found} מודעות פרטיות נקראו, ${result.fresh} חדשות במערכת.`:`הסריקה נכשלה: ${result.error}`,!result.ok); await loadListings(); renderListings(); }
      else say(result.sent?`הדוח נשלח (${result.fresh} חדשים, ${result.drops} ירידות מחיר).`:"הדוח לא נשלח: יש להגדיר מייל (RESEND_API_KEY) או WhatsApp למשרד בהגדרות השרת.",!result.sent);
    } catch(error) { say(error.message,true); }
    button.disabled=false; return;
  }
  const article=button.closest(".scout-card");
  if (!article) return;
  const l=data.listings.find(x=>x.token===article.dataset.token);
  const text=article.querySelector("textarea[name=message]")?.value||"";
  if (act==="building") {
    const address=[l.street,l.house,l.city].filter(Boolean).join(" ");
    window.open("https://www.nadlan.gov.il/","_blank","noopener");
    await navigator.clipboard.writeText(address).then(()=>say(`הכתובת ״${address}״ הועתקה. הדביקו אותה בחיפוש באתר שנפתח ובדקו עסקאות מהשנה האחרונה בבניין.`),()=>say(`חפשו באתר שנפתח: ${address}`));
    return;
  }
  if (act==="reply") { await navigator.clipboard.writeText(message(l,button.dataset.reply)).then(()=>say("התשובה הועתקה ✓ הדביקו אותה בשיחה בוואטסאפ."),()=>say("ההעתקה נכשלה.",true)); return; }
  if (act==="mark") {
    const kind=button.dataset.kind;
    if (outreach(l).kind!==kind) return;
    try {
      const result=await api(`/api/office/scout/listings/${l.token}`,{sent:kind});
      if (kind==="first") { l.contacted_at=result.at; if (l.stage==="new") l.stage="contacted"; } else l.followup_at=result.at;
      say("סומן כנשלח ✓ המערכת לא תציע לשלוח שוב לבעלים האלה.");
    } catch(error) { say(error.message,true); }
    rerender(article,l); return;
  }
  if (act==="copy") { await navigator.clipboard.writeText(text).then(()=>say("ההודעה הועתקה ✓"),()=>say("ההעתקה נכשלה. סמנו את הטקסט והעתיקו ידנית.",true)); article.querySelector(".scout-message").open=true; }
  if (act==="wa") {
    const number=waNumber(l.phone);
    if (!number) return;
    const kind=button.dataset.kind;
    if (outreach(l).kind!==kind) return;
    window.open(`https://wa.me/${number}?text=${encodeURIComponent(text)}`,"_blank","noopener");
    try {
      const result=await api(`/api/office/scout/listings/${l.token}`,{sent:kind});
      if (kind==="first") { l.contacted_at=result.at; if (l.stage==="new") l.stage="contacted"; } else l.followup_at=result.at;
      if (kind==="followup") for (const other of data.listings) if (other!==l&&other.phone&&other.phone.replace(/\D/g,"")===l.phone.replace(/\D/g,"")) other.phone_followup_at=result.at;
      for (const other of data.listings) if (other!==l&&other.phone&&other.phone.replace(/\D/g,"")===l.phone.replace(/\D/g,"")&&kind==="first") other.phone_contacted_at=result.at;
      say(kind==="first"?"נרשם שנשלחה הודעה ✓ הודעה נוספת לא תישלח לבעלים האלה.":"נרשמה הודעת ההמשך ✓ זו הייתה ההודעה האחרונה לבעלים האלה.");
    } catch(error) { say(error.message,true); }
    rerender(article,l);
  }
});

// ---------------- photo studio ----------------
const studio={photos:[],opts:{enhance:true,corner:"bottom-right",scale:14}}; // {name, blob, url}

function renderStudio() {
  view.innerHTML=`<h1>תמונות עם לוגו</h1>
  <p>בוחרים תמונות של נכס של המשרד, והמערכת משפרת תאורה וצבעים, מקטינה לגודל מתאים לפרסום ומטביעה את הלוגו של שפע נדל״ן בתוך התמונה עצמה, כך שאי אפשר להעתיק אותה בלי המיתוג.</p>
  <label class="scout-drop" tabindex="0"><input type="file" accept="image/*" multiple hidden name="files"><b>📷 לחצו לבחירת תמונות</b><span>או גררו לכאן (אפשר כמה בבת אחת)</span></label>
  <div class="scout-fields">
    <label class="office-check"><input type="checkbox" name="enhance" ${studio.opts.enhance?"checked":""}> שיפור אוטומטי (תאורה, צבעים, חדות)</label>
    <label class="field"><span>מיקום הלוגו</span><select name="corner">${Object.entries({"bottom-right":"ימין למטה","bottom-left":"שמאל למטה","top-right":"ימין למעלה","top-left":"שמאל למעלה"}).map(([k,v])=>`<option value="${k}" ${k===studio.opts.corner?"selected":""}>${v}</option>`).join("")}</select></label>
    <label class="field"><span>גודל הלוגו</span><input type="range" name="scale" min="9" max="24" value="${studio.opts.scale}"></label>
  </div>
  <p class="office-small" id="studio-status" role="status"></p>
  <div class="studio-grid">${studio.photos.map((p,i)=>`<figure><img src="${p.url}" alt="${esc(p.name)}"><figcaption><a class="button outline" download="${esc(p.name)}" href="${p.url}">הורדה</a><button class="button outline" type="button" data-remove="${i}">הסרה</button></figcaption></figure>`).join("")}</div>
  ${studio.photos.length?`<div class="office-actions"><button class="button primary" type="button" data-studio="all">הורדת כל התמונות</button><a class="button outline" href="#writer">✍️ כתיבת תיאור לפי התמונות האלה</a><button class="button outline" type="button" data-studio="clear">ניקוי</button></div>`:""}`;
}
async function addPhotos(files) {
  const list=[...files].filter(f=>f.type.startsWith("image/"));
  // Photos are added from the studio tab and from the writer tab.
  const progress=text=>{const node=document.getElementById("studio-status")||document.getElementById("writer-status");if (node) node.textContent=text;};
  const field=name=>view.querySelector(`[name=${name}]`);
  if (field("corner")) studio.opts={enhance:field("enhance").checked,corner:field("corner").value,scale:Number(field("scale").value)};
  const opts={...studio.opts,scale:studio.opts.scale/100};
  let done=0;
  for (const file of list) {
    progress(`מעבד תמונה ${++done} מתוך ${list.length}…`);
    try {
      const blob=await preparePhoto(file,opts);
      const name="shefa-"+file.name.replace(/\.[^.]+$/,"")+".jpg";
      studio.photos.push({name,blob,url:URL.createObjectURL(blob),source:file});
    } catch { progress(`לא הצלחנו לפתוח את ${file.name}`); }
  }
  if (currentTab()==="writer") return renderWriter();
  if (currentTab()!=="studio") return;
  renderStudio();
  progress(list.length?`${list.length} תמונות מוכנות עם לוגו ✓`:"");
}

// ---------------- copy from photos ----------------
const writer={features:"",result:null};
const fieldVal=name=>view.querySelector(`[name="${name}"]`)?.value??"";

function renderWriter() {
  const photos=studio.photos;
  // Adding photos redraws the page: keep what was already typed.
  const typed=document.getElementById("writer-out")?[...view.querySelectorAll(".scout-fields [name]")].map(f=>[f.name,f.value]):[];
  view.innerHTML=`<h1>תיאור לפרסום לפי התמונות</h1>
  <p>ה-AI מסתכל על התמונות, מוצא את היתרונות שרואים בהן (אור, מרחב, מטבח, מרפסת, גימור, נוף), ואז כותב תיאור לפרסום יחד עם הפרטים שתמלאו, שם השכונה ויתרונותיה מתוך המפה. אפשר לתקן את רשימת היתרונות ולכתוב מחדש.</p>
  <label class="scout-drop" tabindex="0"><input type="file" accept="image/*" multiple hidden name="files"><b>📷 ${photos.length?`${photos.length} תמונות נבחרו · להוספה לחצו כאן`:"בחירת תמונות של הנכס"}</b><span>עד 6 תמונות נשלחות לניתוח</span></label>
  <div class="studio-grid small">${photos.slice(0,6).map(p=>`<figure><img src="${p.url}" alt=""></figure>`).join("")}</div>
  <div class="scout-fields">
    <label class="field"><span>עסקה</span><select name="deal"><option value="sale">מכירה</option><option value="rent">השכרה</option></select></label>
    <label class="field"><span>סוג נכס</span><input name="type" placeholder="דירה, דירת גן, קוטג׳…"></label>
    <label class="field"><span>יישוב</span><input name="town" value="גדרה"></label>
    <label class="field"><span>שכונה</span><input name="neighborhood"></label>
    <label class="field"><span>חדרים</span><input name="rooms" inputmode="decimal"></label>
    <label class="field"><span>שטח (מ״ר)</span><input name="area" inputmode="numeric"></label>
    <label class="field"><span>קומה</span><input name="floor" inputmode="numeric"></label>
    <label class="field"><span>מחיר (₪)</span><input name="price" inputmode="numeric"></label>
    <label class="field wide"><span>מה עוד חשוב לציין (לא חובה)</span><input name="notes" placeholder="ממ״ד, חניה כפולה, כניסה גמישה…"></label>
    <label class="field"><span>לאן</span><select name="channel"><option value="marketplace">יד2 / מודעה</option><option value="facebook">פייסבוק</option><option value="instagram">אינסטגרם</option><option value="whatsapp">WhatsApp</option><option value="site">אתר המשרד</option></select></label>
    <label class="field"><span>טון</span><select name="tone"><option value="warm">חם ומזמין</option><option value="luxury">יוקרתי</option><option value="investor">למשקיעים</option><option value="urgent">הזדמנות</option></select></label>
  </div>
  <div id="writer-hood"></div>
  <div class="office-actions"><button class="button primary" type="button" data-write="photos" ${photos.length?"":"disabled"}>✨ ניתוח התמונות וכתיבת תיאור</button></div>
  <p class="office-small" id="writer-status" role="status" aria-live="polite"></p>
  <div id="writer-out"></div>`;
  for (const [name,value] of typed) view.querySelector(`.scout-fields [name="${name}"]`).value=value;
  renderWriterOut();
}
function renderWriterOut() {
  const out=document.getElementById("writer-out");
  if (!out) return;
  const r=writer.result;
  out.innerHTML=(writer.features?`<label class="field wide"><span>מה ה-AI ראה בתמונות (אפשר לתקן)</span><textarea name="features" rows="8">${esc(writer.features)}</textarea></label>
    <div class="office-actions"><button class="button outline" type="button" data-write="again">כתיבה מחדש לפי הרשימה</button></div>`:"")+
    (r?`<label class="field wide"><span>כותרת</span><input name="outTitle" value="${esc(r.title)}"></label><label class="field wide"><span>תיאור</span><textarea name="outBody" rows="12">${esc(r.body)}</textarea></label>
    <div class="office-actions"><button class="button primary" type="button" data-write="copy">העתקת כותרת + תיאור</button></div>`:"");
}
async function write(fromPhotos) {
  const out=document.getElementById("writer-status");
  const body={deal:fieldVal("deal"),type:fieldVal("type"),town:fieldVal("town"),neighborhood:fieldVal("neighborhood"),rooms:fieldVal("rooms"),area:fieldVal("area"),
    floor:fieldVal("floor"),price:fieldVal("price").replace(/\D/g,""),notes:fieldVal("notes"),channel:fieldVal("channel"),tone:fieldVal("tone")};
  if (fromPhotos) { out.textContent="מכין תמונות לניתוח…"; body.images=await Promise.all(studio.photos.slice(0,6).map(p=>small(p.source||p.blob))); }
  else body.features=view.querySelector("[name=features]")?.value||writer.features;
  out.textContent="אוסף את יתרונות השכונה…";
  view.querySelectorAll("[data-write]").forEach(b=>b.disabled=true);
  body.hoodFacts=await chosenFacts(document.getElementById("writer-hood"),body.town,body.neighborhood);
  out.textContent=fromPhotos?"ה-AI מסתכל על התמונות וכותב… (עד דקה)":"כותב מחדש…";
  try {
    const r=await api("/api/office/scout/describe",body);
    writer.features=r.features; writer.result=r; out.textContent="מוכן ✓ עברו על הטקסט לפני פרסום.";
  } catch(error) { if (error.data?.features) writer.features=error.data.features; out.textContent=error.message; }
  view.querySelectorAll("[data-write]").forEach(b=>b.disabled=false);
  renderWriterOut();
}
// ~1024px JPEG as a data URL, small enough for the AI request.
async function small(file) {
  const bitmap=await createImageBitmap(file);
  const scale=Math.min(1,1024/Math.max(bitmap.width,bitmap.height));
  const canvas=document.createElement("canvas");
  canvas.width=Math.round(bitmap.width*scale); canvas.height=Math.round(bitmap.height*scale);
  canvas.getContext("2d").drawImage(bitmap,0,0,canvas.width,canvas.height);
  return canvas.toDataURL("image/jpeg",.8);
}

// ---------------- message templates ----------------
function renderMessages() {
  const t=data?.templates||defaultTemplates;
  view.innerHTML=`<h1>נוסחי ההודעות לבעלי נכסים</h1>
  <p>כאן קובעים את ההודעה שנפתחת ב-WhatsApp לכל נכס. מילים בסוגריים מסולסלים מוחלפות אוטומטית: <code>{שם}</code> שם הבעלים, <code>{סוכן}</code> השולח, <code>{נכס}</code> סוג, חדרים ויישוב, <code>{ברחוב}</code>, <code>{עיר}</code>, <code>{מחיר}</code>, <code>{טלפונים}</code> הטלפונים של המשרד.</p>
  <p class="office-small">כדאי לכתוב רק יתרונות שהמשרד באמת נותן, ולהשאיר את שורת ההסרה בסוף. פנייה שיווקית בהודעה לאדם פרטי בלי הסכמה מראש עלולה להיחשב ״דבר פרסומת״ לפי חוק התקשורת (חוק הספאם). לכן מומלץ להתחיל בשיחת טלפון, ולשלוח את ההודעה למי שאמר שמתאים לו.</p>
  <label class="field wide"><span>🏠 הודעה לבעלים שמוכרים</span><textarea name="sale" rows="5">${esc(t.sale)}</textarea></label>
  <label class="field wide"><span>🔑 הודעה לבעלים שמשכירים</span><textarea name="rent" rows="5">${esc(t.rent)}</textarea></label>
  <h2>🔁 הודעת המשך (פעם אחת בלבד, ${FOLLOWUP_DAYS} יום אחרי ההודעה הראשונה, אם לא ענו)</h2>
  <p class="office-small">רוצים להוסיף מבצע לזמן מוגבל? כתבו אותו כאן. <code>{תאריך}</code> הוא שבוע מיום השליחה.</p>
  <label class="field wide"><span>הודעת המשך למוכרים</span><textarea name="followup_sale" rows="4">${esc(t.followup_sale)}</textarea></label>
  <label class="field wide"><span>הודעת המשך למשכירים</span><textarea name="followup_rent" rows="4">${esc(t.followup_rent)}</textarea></label>
  <h2>↩️ תשובות מוכנות כשבעלים עונים</h2>
  ${Object.entries(replyTemplates).map(([k,label])=>`<label class="field wide"><span>${esc(label)}</span><textarea name="${k}" rows="3">${esc(t[k])}</textarea></label>`).join("")}
  <div class="office-actions"><button class="button primary" type="button" data-tpl="save">שמירה</button><button class="button outline" type="button" data-tpl="reset">חזרה לנוסח המקורי</button></div>`;
}

view.addEventListener("click",async event=>{
  const studioBtn=event.target.closest("[data-studio],[data-remove]");
  if (studioBtn) {
    if (studioBtn.dataset.remove!==undefined) { const [p]=studio.photos.splice(Number(studioBtn.dataset.remove),1); URL.revokeObjectURL(p.url); renderStudio(); }
    else if (studioBtn.dataset.studio==="all") for (const p of studio.photos) { const a=document.createElement("a"); a.href=p.url; a.download=p.name; a.click(); await new Promise(r=>setTimeout(r,350)); }
    else if (studioBtn.dataset.studio==="clear") { studio.photos.forEach(p=>URL.revokeObjectURL(p.url)); studio.photos=[]; renderStudio(); }
    return;
  }
  const w=event.target.closest("[data-write]");
  if (w) {
    if (w.dataset.write==="copy") { const text=`${fieldVal("outTitle")}\n\n${fieldVal("outBody")}`; navigator.clipboard.writeText(text).then(()=>document.getElementById("writer-status").textContent="הועתק ✓"); }
    else write(w.dataset.write==="photos");
    return;
  }
  const tpl=event.target.closest("[data-tpl]");
  if (tpl) {
    try {
      const templates=await api("/api/office/scout/templates",tpl.dataset.tpl==="reset"?{reset:true}:Object.fromEntries(Object.keys(defaultTemplates).map(k=>[k,fieldVal(k)])));
      if (data) data.templates=templates; say("הנוסחים נשמרו ✓"); renderMessages();
    } catch(error) { say(error.message,true); }
  }
});
view.addEventListener("change",event=>{ if (event.target.name==="files") addPhotos(event.target.files); });
view.addEventListener("dragover",event=>{ if (event.target.closest(".scout-drop")) event.preventDefault(); });
view.addEventListener("drop",event=>{ if (!event.target.closest(".scout-drop")) return; event.preventDefault(); addPhotos(event.dataTransfer.files); });
view.addEventListener("keydown",event=>{ if (event.target.classList.contains("scout-drop")&&(event.key==="Enter"||event.key===" ")) { event.preventDefault(); event.target.querySelector("input").click(); } });

// ---------------- tabs ----------------
const currentTab=()=>{const h=location.hash.slice(1);return ["studio","writer","messages"].includes(h)?h:"listings";};
async function show() {
  const tab=currentTab();
  document.querySelectorAll(".scout-tabs a").forEach(a=>a.dataset.tab===tab?a.setAttribute("aria-current","page"):a.removeAttribute("aria-current"));
  try {
    if (tab==="studio") return renderStudio();
    if (tab==="writer") return renderWriter();
    if (!data) await loadListings();
    loadMarket();
    if (tab==="messages") return renderMessages();
    renderListings();
  } catch(error) { say(error.message,true); }
}
window.addEventListener("hashchange",show);
show();
