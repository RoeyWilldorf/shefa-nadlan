// Office screen /office/sign: prepare documents for signature, send the link, follow what was signed.
const view=document.getElementById("sign-view"), alerts=document.getElementById("sign-alerts"), status=document.getElementById("scout-status");
const e=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const nis=value=>new Intl.NumberFormat("he-IL").format(value||0);
const when=iso=>new Intl.DateTimeFormat("he-IL",{dateStyle:"short",timeStyle:"short",timeZone:"Asia/Jerusalem"}).format(new Date(iso));
const today=()=>new Intl.DateTimeFormat("en-CA",{year:"numeric",month:"2-digit",day:"2-digit",timeZone:"Asia/Jerusalem"}).format(new Date());
const say=(text,error=false)=>{status.textContent=text;status.classList.toggle("scout-error",error);};
const opt=(value,label,current)=>`<option value="${e(value)}"${String(value)===String(current)?" selected":""}>${e(label)}</option>`;
const field=(name,label,value="",attrs="")=>`<label class="field"><span>${label}</span><input name="${name}" value="${e(value)}" ${attrs}></label>`;
let data, draft, sent=null, find="";
// Suggested encryption key: made in this browser, stays the same until the page is reloaded.
const newKey=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,"0")).join("");

async function api(path="",method="GET",body) {
  const response=await fetch(`/api/office/signing${path}`,{method,cache:"no-store",headers:body?{"Content-Type":"application/json"}:undefined,body:body?JSON.stringify(body):undefined});
  if (response.status===403) { location.href="/login"; throw Error("נדרשת התחברות."); }
  const result=await response.json().catch(()=>({}));
  if (!response.ok) throw Error(result.error||"הפעולה נכשלה.");
  return result;
}
const addMonths=(day,months)=>{const [y,m,d]=day.split("-").map(Number);const last=new Date(Date.UTC(y,m+months,0)).getUTCDate();return new Date(Date.UTC(y,m-1+months,Math.min(d,last))).toISOString().slice(0,10);};
const fees=()=>data.settings?.fees??data.defaults.fees;
const property=id=>data.properties.find(p=>p.id===id);
const maxEnd=p=>addMonths(today(),p?.deal==="sale"&&!data.nonDwelling.includes(p.property_type)?6:12);
const linkOf=token=>`${location.origin}/sign/${token}`;
function waLink(r) {
  const text=`שלום ${r.name}, כאן ${r.agent&&!r.test?`${r.agent} משפע נדל״ן`:"שפע נדל״ן"}.\n${r.test?"זה מסמך ניסיון, הוא אינו מחייב.\n":""}מצורף לעיונך ולחתימתך: ${r.title}${r.properties.length?` (${r.properties.join(", ")})`:""}.\n${linkOf(r.token)}\n\nהקישור אישי. אפשר לקרוא, לשאול אותי כל שאלה ואז לחתום מהטלפון.`;
  return `https://wa.me/972${r.phone.replace(/^0/,"")}?text=${encodeURIComponent(text)}`;
}

// ---------- new document ----------
function startDraft(kind,{propertyId="",leadId=""}={}) {
  draft={kind,properties:[],signers:[{name:"",phone:""}],leadId:"",broker:0,wantExclusive:false,exclusive:{end:"",actions:[...data.printedActions]},orderNumber:"",test:false,address:{},form:{},fee:{}};
  if (propertyId&&property(propertyId)) pickProperty(propertyId);
  if (leadId) pickLead(leadId);
}
const allowed=p=>!data.kinds[draft.kind].deal||p.deal===data.kinds[draft.kind].deal;
function pickProperty(id) {
  const p=property(id), owner=data.kinds[draft.kind].owner;
  if (!p||!allowed(p)||draft.properties.includes(id)) return;
  draft.properties=owner?[id]:[...draft.properties,id].slice(0,10);
  draft.address[id]??=p.address;
  draft.fee[id]??={...fees()[draft.kind==="exclusive"?p.deal==="rent"?"landlord":"seller":draft.kind]};
  if (owner) draft.form[id]??={...p.form,directions:[]};
  if (owner) { draft.exclusive.end=addMonths(today(),3); if (!draft.signers[0].name) draft.signers[0]={name:p.owner,phone:p.ownerPhone}; }
}
function pickLead(id) {
  const lead=data.leads.find(l=>l.id===id);
  draft.leadId=lead?id:"";
  if (!lead) return;
  draft.signers[0]={name:lead.name,phone:lead.phone};
  if (lead.property_id&&!draft.properties.length) pickProperty(lead.property_id);
}
function feeFields(id,fee,rent) {
  return `${`<label class="field"><span>דמי תיווך</span><input name="fee-amount" data-id="${id}" type="number" min="0" step="0.01" required value="${e(fee.amount)}"></label>`}
    <label class="field"><span>חישוב</span><select name="fee-mode" data-id="${id}">${opt("percent",rent?"% מדמי שכירות חודשיים":"% ממחיר העסקה",fee.mode)}${opt("fixed","סכום קבוע בש״ח",fee.mode)}</select></label>
    <label class="field"><span>מע״מ</span><select name="fee-vat" data-id="${id}">${opt("plus","בתוספת מע״מ",fee.vat)}${opt("included","כולל מע״מ",fee.vat)}</select></label>`;
}
// The lines of the printed owner form. Filled from the property card; an empty line stays blank on the form.
let formOpen=false;
function formFields(id) {
  const f=draft.form[id], empty=data.propertyFields.filter(([key])=>!String(f[key]??"").trim()).length;
  const shown=draft.kind==="exclusive"?data.propertyFields.filter(([key])=>["type","rooms","notes"].includes(key)):data.propertyFields;
  return `<details data-form ${formOpen?"open":""}><summary>פרטי הנכס בטופס${draft.kind==="exclusive"?"":` (${empty} שורות ריקות)`}</summary><div class="scout-fields">
    ${shown.map(([key,label])=>`<label class="field${key==="notes"?" wide":""}"><span>${e(label)}</span><input name="form" data-id="${id}" data-key="${key}" maxlength="${key==="notes"?600:60}" value="${e(f[key])}"></label>`).join("")}</div>
    ${draft.kind==="exclusive"?"":`<div class="sign-directions"><span>כיוונים</span>${data.directions.map(name=>`<label class="sign-check"><input type="checkbox" name="direction" data-id="${id}" value="${name}" ${f.directions.includes(name)?"checked":""}><span>${name}</span></label>`).join("")}</div>`}</details>`;
}
function newPage() {
  const kinds=[["seller","הזמנת תיווך למכירה, עם בלעדיות אם רוצים"],["landlord","הזמנת תיווך להשכרה"],["buyer","לפני שרואים נכסים למכירה"],["renter","לפני שרואים נכסים להשכרה"],["exclusive","למי שכבר חתם על הזמנה"]];
  const chooser=`<section class="sign-box"><h2>את מי מחתימים?</h2><div class="sign-kinds">${kinds.map(([key,hint])=>`<button type="button" data-kind="${key}" aria-pressed="${draft?.kind===key}">${data.kinds[key].label}<small>${hint}</small></button>`).join("")}</div></section>`;
  if (sent) { view.innerHTML=chooser+sentBox(); return; }
  if (!draft) { view.innerHTML=chooser; return; }
  const spec=data.kinds[draft.kind], owner=spec.owner, choices=data.properties.filter(p=>allowed(p)&&!draft.properties.includes(p.id));
  const first=property(draft.properties[0]), showExclusive=draft.kind==="exclusive"||draft.wantExclusive;
  const brokers=data.settings?.brokers;
  view.innerHTML=`${chooser}<form class="sign-box" novalidate><h2>${e(spec.title)}</h2>
    ${draft.properties.map(id=>{const p=property(id);return `<div class="sign-prop"><header><strong>${e(p.title)} · ${e(p.town)} · ${nis(p.price)} ₪</strong><button type="button" class="button outline" data-remove="${id}" aria-label="הסרת ${e(p.title)}">הסרה</button></header>
      <div class="scout-fields"><label class="field wide"><span>כתובת הנכס כפי שתופיע במסמך${owner?"":" (הלקוח רואה אותה לפני החתימה)"}</span><input name="address" data-id="${id}" maxlength="200" required value="${e(draft.address[id])}"></label>
      ${feeFields(id,draft.fee[id],p.deal==="rent")}</div>${owner?formFields(id):""}<div></div></div>`;}).join("")}
    ${owner&&draft.properties.length?"":`<label class="field wide"><span>${draft.properties.length?"הוספת נכס נוסף":"בחירת נכס"}</span><select name="add-property">${opt("",choices.length?"בחרו נכס":"אין נכסים מתאימים. מוסיפים נכס במסך הנכסים",'')}${choices.map(p=>opt(p.id,`${p.title} · ${p.town} · ${nis(p.price)} ₪`,"")).join("")}</select></label>`}
    ${owner?"":`<label class="field wide"><span>לקוח קיים (רשות)</span><select name="lead">${opt("","לקוח חדש",draft.leadId)}${data.leads.map(l=>opt(l.id,`${l.name} · ${l.phone}`,draft.leadId)).join("")}</select></label>`}
    ${draft.signers.map((s,i)=>`<fieldset><legend>${draft.signers.length>1?`חותם ${i+1}`:"מי חותם"}</legend><div class="scout-fields">${field("signer-name","שם מלא",s.name,`data-i="${i}" maxlength="60" required`)}${field("signer-phone","טלפון נייד",s.phone,`data-i="${i}" type="tel" dir="ltr" maxlength="20" required`)}</div>${i?`<button type="button" class="button outline" data-drop="${i}">הסרת החותם</button>`:""}</fieldset>`).join("")}
    ${draft.signers.length<4?`<button type="button" class="button outline" data-add-signer>הוספת חותם, למשל בן או בת זוג</button>`:""}
    ${owner&&draft.kind!=="exclusive"?`<label class="sign-check"><input type="checkbox" name="want-exclusive" ${draft.wantExclusive?"checked":""}><span>להחתים גם על בלעדיות. לפי החוק זה מסמך נפרד, והוא נפתח מיד אחרי חתימת ההזמנה.</span></label>`:""}
    ${showExclusive?`<fieldset><legend>בלעדיות</legend><div class="scout-fields">${field("end","תאריך סיום",draft.exclusive.end,`type="date" min="${today()}" max="${maxEnd(first)}" required`)}${draft.kind==="exclusive"?field("order-number","מספר טופס בעלי הנכס שכבר נחתם",draft.orderNumber,'maxlength="20" dir="ltr"'):""}</div>
      <p class="office-small">במכירת דירה החוק מגביל בלעדיות לשישה חודשים. יש לבצע את פעולות השיווק בשליש הראשון של התקופה.</p><p><b>פעולות השיווק שתבצעו (לפחות שתיים)</b></p>
      ${Object.entries(data.actions).map(([key,label])=>`<label class="sign-check"><input type="checkbox" name="action" value="${key}" ${draft.exclusive.actions.includes(key)?"checked":""}><span>${e(label)}</span></label>`).join("")}</fieldset>`:""}
    ${brokers?.length>1?`<label class="field"><span>המתווך במסמך</span><select name="broker">${brokers.map((b,i)=>opt(i,b.name,draft.broker)).join("")}</select></label>`:""}
    ${data.live?`<label class="sign-check"><input type="checkbox" name="test" ${draft.test?"checked":""}><span>מסמך ניסיון שאינו מחייב</span></label>`:""}
    <div class="office-actions"><button class="button primary" type="submit">${data.live&&!draft.test?"הכנת קישור לחתימה":"הכנת מסמך ניסיון"}</button></div></form>`;
}
function sentBox() {
  return `<section class="sign-box" data-sent><h2>המסמך מוכן לחתימה</h2>${sent.map(r=>`<div class="sign-row"><div><p><strong>${e(r.name)}</strong> · <bdi>${e(r.phone)}</bdi></p><p>${e(r.title)}${r.test?' <span class="sign-badge trial">ניסיון</span>':""}</p></div>${linkActions(r)}</div>`).join("")}
    <p class="office-small">הקישור אישי ותקף ל־14 יום. ״חתימה כאן״ פותחת את המסמך במכשיר הזה, לחתימה בפגישה.</p></section>`;
}
const linkActions=r=>`<div class="office-actions"><a class="button primary" href="${e(waLink(r))}" target="_blank" rel="noopener noreferrer">שליחה ב־WhatsApp</a>
  <button class="button outline" type="button" data-copy="${e(r.token)}">העתקת קישור</button><a class="button outline" href="/sign/${e(r.token)}" target="_blank" rel="noopener">חתימה כאן</a></div>`;

// ---------- documents ----------
// The screen loads the last 100 documents; an older one is fetched by its running number.
let lookup;
async function findNumber() {
  const {requests}=await api(`/number/${find.trim()}`).catch(()=>({requests:[]}));
  const extra=requests.filter(r=>!data.requests.some(x=>x.id===r.id));
  if (!extra.length||currentTab()!=="documents") return;
  data.requests.push(...extra); documentsPage(); view.querySelector("[name=find]").focus();
}
function documentsPage() {
  const stateOf=r=>r.status==="signed"?["signed",`נחתם ${when(r.signedAt)}`]:r.status==="cancelled"?["","בוטל"]:r.status==="expired"?["","פג תוקף"]:r.openedAt?["opened",`נפתח ${when(r.openedAt)}, טרם נחתם`]:["","נוצר, טרם נפתח"];
  const line=r=>{const [cls,text]=stateOf(r);return `<div class="sign-row"><div><p><strong>${e(r.name)}</strong>${r.phone?` · <bdi>${e(r.phone)}</bdi>`:""} <span class="sign-badge ${cls}">${text}</span>${r.test?' <span class="sign-badge trial">ניסיון</span>':""}</p>
    ${r.numberText?`<p><strong>${e(r.numberText)}</strong></p>`:""}<p>${e(r.title)} · ${e(r.properties.join(", "))}</p><p class="office-small">אסמכתה <bdi>${e(r.reference)}</bdi> · הוכן ${when(r.createdAt)}${r.endsOn?` · בלעדיות עד ${r.endsOn.split("-").reverse().join(".")}`:""}</p></div>
    ${r.status==="signed"?`<div class="office-actions"><a class="button outline" href="/api/office/signing/doc/${r.id}" target="_blank" rel="noopener">צפייה</a><a class="button outline" href="/api/office/signing/doc/${r.id}?format=pdf">PDF</a></div>`
      :r.token?`<div>${linkActions(r)}<button class="button outline" type="button" data-cancel="${r.id}">ביטול המסמך</button></div>`:""}</div>`;};
  const group=(title,list,none)=>`<section class="sign-box"><h2>${title} (${list.length})</h2>${list.map(line).join("")||`<p>${none}</p>`}</section>`;
  const found=r=>[r.number,String(r.number??"").padStart(5,"0"),r.name,r.phone,...r.properties].some(x=>String(x??"").includes(find.trim()));
  view.innerHTML=group("ממתינים לחתימה",data.requests.filter(r=>r.status==="sent"),"אין מסמכים שממתינים.")+`<label class="field wide"><span>חיפוש לפי מספר סידורי, שם או נכס</span><input type="search" name="find" value="${e(find)}"></label>`+group("נחתמו",data.requests.filter(r=>r.status==="signed"&&found(r)),find?"לא נמצא מסמך מתאים.":"עוד לא נחתמו מסמכים.")+
    group("בוטלו או פג תוקפם",data.requests.filter(r=>["cancelled","expired"].includes(r.status)),"אין.");
}

// ---------- settings ----------
function settingsPage() {
  if (!data.keyReady) { view.innerHTML='<section class="sign-box"><p>אפשר למלא פרטי מתווך, עמלות ונוסחים אחרי הגדרת מפתח ההצפנה שמוסבר למעלה.</p></section>'+textsPreview(); return; }
  const s=data.settings, base=data.suggestedBroker;
  const brokers=s?.brokers??[{name:"שרל וילדורף",license:"30826114",phone:"0527504034",address:"סברדלוב 5, גדרה"},{name:"רועי וילדורף",license:"3211578",phone:"0527504037",address:"סברדלוב 5, גדרה"}].map(b=>base?.license===b.license?base:b);
  const feeLabels={seller:"מוכר",buyer:"קונה",landlord:"משכיר",renter:"שוכר"};
  view.innerHTML=`<form class="sign-box" data-settings novalidate><h2>המתווכים שמופיעים במסמכים</h2>
    ${brokers.map((b,i)=>`<fieldset data-broker><legend>מתווך ${i+1}</legend><div class="scout-fields">${field("name","שם מלא",b.name,'maxlength="60"')}${field("identity","מספר זהות",b.identity,'inputmode="numeric" maxlength="9" dir="ltr" autocomplete="off"')}
      ${field("license","מספר רישיון",b.license,'maxlength="30"')}${field("phone","טלפון",b.phone,'type="tel" dir="ltr" maxlength="25"')}${field("address","כתובת",b.address,'maxlength="200"')}</div></fieldset>`).join("")}
    <p class="office-small">מתווך בלי מספר זהות לא יישמר ולא יופיע לבחירה.</p>
    <h2>עמלות ברירת מחדל</h2><p class="office-small">אפשר לשנות עמלה בכל מסמך לפני השליחה.</p>
    ${Object.entries(feeLabels).map(([kind,label])=>`<fieldset data-fee="${kind}"><legend>${label}</legend><div class="scout-fields">${feeFields(kind,fees()[kind],["landlord","renter"].includes(kind))}</div></fieldset>`).join("")}
    <h2>מספור לתיוק</h2><p class="office-small">כל מסמך מקבל מספר ברגע החתימה, בלי דילוגים, והמספר מודפס על כל עמוד. לכל סוג יש רצף משלו. אפשר לקבוע מאיזה מספר להתחיל. מספר שכבר ניתן לא חוזר.</p><div class="scout-fields">${Object.entries(data.books).map(([book,label])=>field(`start-${book}`,label,s?.starts?.[book]??data.defaults.firstNumber,'type="number" min="1" max="999999" dir="ltr"')).join("")}</div>
    <h2>נוסחי המסמכים</h2><p class="office-small">כל שורה היא סעיף. פרטי הצדדים והנכס נוספים לבד. {עמלת מכירה} ו־{עמלת השכרה} מתחלפים בעמלה שנקבעה במסמך. השורות שאחרי ״השלמות לפי חוק המתווכים״ אינן בטופס המודפס, והחוק מחייב אותן או שהן מגינות על המשרד. שינוי חל על מסמכים חדשים בלבד.</p>
    ${Object.entries(data.kinds).map(([kind,k])=>`<label class="field wide"><span>${e(k.title)}</span><textarea name="text-${kind}" maxlength="6000">${e(s?.texts?.[kind]||data.defaults.texts[kind])}</textarea></label>`).join("")}
    <div class="office-actions"><button class="button primary" type="submit">שמירה</button><button class="button outline" type="button" data-copy-texts>העתקת כל הנוסחים לעורך דין</button></div></form>`;
}
const allTexts=()=>Object.entries(data.kinds).map(([kind,k])=>`${k.title}\n\n${data.settings?.texts?.[kind]||data.defaults.texts[kind]}`).join("\n\n----------\n\n");
const textsPreview=()=>`<section class="sign-box"><h2>נוסחי המסמכים</h2>${Object.entries(data.kinds).map(([kind,k])=>`<details><summary>${e(k.title)}</summary>${data.defaults.texts[kind].split("\n").map(t=>`<p>${e(t)}</p>`).join("")}</details>`).join("")}
  <div class="office-actions"><button class="button outline" type="button" data-copy-texts>העתקת כל הנוסחים לעורך דין</button></div></section>`;

function alertsBox() {
  const key=data.keyReady?"":`<li><b>מפתח הצפנה.</b> ב־Cloudflare, בהגדרות של shefa-nadlan, תחת Variables and Secrets, מוסיפים Secret בשם <bdi>VISIT_ENCRYPTION_KEY</bdi> עם הערך הזה. שמרו עותק במקום בטוח. בלי המפתח אי אפשר לפתוח מסמכים חתומים.
    <span class="sign-key" data-key>${newKey}</span><button class="button outline" type="button" data-copy-key>העתקת המפתח</button></li>`;
  const setup=data.live&&data.keyReady&&data.settings?"":`<section class="sign-box warn"><h2>${data.live?"חסרה הגדרה לפני החתמת לקוחות":"כרגע אפשר ליצור רק מסמכי ניסיון"}</h2>
    <p>מסמכי ניסיון עובדים כבר עכשיו, עם פרטים לדוגמה, ואינם מחייבים. לפני החתמת לקוחות אמיתיים:</p><ol>${key}
    ${data.settings?"":"<li><b>פרטי המתווכים.</b> ממלאים בלשונית ההגדרות, אחרי שהמפתח מוגדר.</li>"}
    ${data.live?"":"<li><b>אישור עורך דין לנוסחים.</b> אחרי האישור מוסיפים באותו מקום ב־Cloudflare משתנה בשם <bdi>BROKERAGE_SIGNING_APPROVED</bdi> עם הערך <bdi>1</bdi>.</li>"}</ol></section>`;
  const tours=data.tours.length?`<section class="sign-box warn"><h2>סיורים קרובים בלי חתימת לקוח</h2>${data.tours.map(t=>`<div class="sign-row"><div><p><strong>${e(t.name)}</strong> · ${e(t.property)}</p><p class="office-small">${when(t.starts_at)}${t.assigned_to?` · ${e(t.assigned_to)}`:""}</p></div>
    <button class="button primary" type="button" data-tour="${t.id}">החתמה</button></div>`).join("")}</section>`:"";
  alerts.innerHTML=setup+tours;
}

const currentTab=()=>["documents","settings"].includes(location.hash.slice(1))?location.hash.slice(1):"new";
function show() {
  const tab=currentTab();
  document.querySelectorAll(".scout-tabs a").forEach(a=>a.dataset.tab===tab?a.setAttribute("aria-current","page"):a.removeAttribute("aria-current"));
  ({new:newPage,documents:documentsPage,settings:settingsPage})[tab]();
}
async function load() { data=await api(); alertsBox(); }
const copyText=(text,message)=>navigator.clipboard.writeText(text).then(()=>say(message),()=>say("ההעתקה נכשלה בדפדפן הזה.",true));

view.addEventListener("input",event=>{
  const t=event.target, id=t.dataset.id;
  if (t.name==="find") { find=t.value; clearTimeout(lookup); if (/^\d{1,6}$/.test(find.trim())) lookup=setTimeout(findNumber,350); const at=t.selectionStart; documentsPage(); const box=view.querySelector("[name=find]"); box.focus(); box.setSelectionRange(at,at); return; }
  if (!t.closest("form")||t.closest("[data-settings]")||!draft) return;
  if (t.name==="address") draft.address[id]=t.value;
  else if (t.name==="form") draft.form[id][t.dataset.key]=t.value;
  else if (t.name==="direction") draft.form[id].directions=[...view.querySelectorAll("[name=direction]:checked")].map(x=>x.value);
  else if (t.name==="order-number") draft.orderNumber=t.value;
  else if (t.name?.startsWith("fee-")) draft.fee[id][t.name.slice(4)]=t.value;
  else if (t.name==="signer-name") draft.signers[t.dataset.i].name=t.value;
  else if (t.name==="signer-phone") draft.signers[t.dataset.i].phone=t.value;
  else if (t.name==="end") draft.exclusive.end=t.value;
  else if (t.name==="broker") draft.broker=Number(t.value);
  else if (t.name==="action") draft.exclusive.actions=[...view.querySelectorAll("[name=action]:checked")].map(x=>x.value);
});
view.addEventListener("change",event=>{
  const t=event.target;
  if (!draft||t.closest("[data-settings]")) return;
  if (t.name==="add-property") pickProperty(t.value);
  else if (t.name==="lead") pickLead(t.value);
  else if (t.name==="want-exclusive") draft.wantExclusive=t.checked;
  else if (t.name==="test") draft.test=t.checked;
  else return;
  newPage();
  view.querySelector(`[name="${t.name}"]`)?.focus();
});
document.getElementById("sign-office-main").addEventListener("click",async event=>{
  const b=event.target.closest("button"); if (!b) return;
  const d=b.dataset;
  if (d.kind) { sent=null; startDraft(d.kind); newPage(); view.querySelector("form select, form input")?.focus(); }
  else if (d.remove) { draft.properties=draft.properties.filter(id=>id!==d.remove); newPage(); }
  else if (d.drop) { draft.signers.splice(Number(d.drop),1); newPage(); }
  else if (d.addSigner!==undefined) { draft.signers.push({name:"",phone:""}); newPage(); [...view.querySelectorAll("[name=signer-name]")].at(-1).focus(); }
  else if (d.copy) copyText(linkOf(d.copy),"הקישור הועתק.");
  else if (d.copyKey!==undefined) copyText(alerts.querySelector("[data-key]").textContent,"המפתח הועתק. שמרו אותו גם במקום בטוח.");
  else if (d.copyTexts!==undefined) copyText(allTexts(),"הנוסחים הועתקו.");
  else if (d.tour) { const t=data.tours.find(x=>x.id===d.tour); sent=null; startDraft(t.deal==="rent"?"renter":"buyer",{propertyId:t.property_id,leadId:t.lead_id}); if (currentTab()==="new") newPage(); else location.hash="new"; view.scrollIntoView(); }
  else if (d.cancel) {
    if (d.sure===undefined) { d.sure=""; b.textContent="לחיצה נוספת תבטל את המסמך"; return; }
    b.disabled=true;
    try { await api(`/requests/${d.cancel}`,"PUT",{action:"cancel"}); await load(); show(); say("המסמך בוטל."); } catch(error) { b.disabled=false; say(error.message,true); }
  }
});
view.addEventListener("submit",async event=>{
  event.preventDefault();
  const form=event.target, submit=form.querySelector("[type=submit]");
  submit.disabled=true; say("שומר…");
  try {
    if (form.dataset.settings!==undefined) {
      const read=(box,name)=>box.querySelector(`[name="${name}"]`).value;
      const brokers=[...form.querySelectorAll("[data-broker]")].map(box=>Object.fromEntries(["name","identity","license","phone","address"].map(k=>[k,read(box,k)]))).filter(b=>b.identity.trim());
      if (!brokers.length) throw Error("יש למלא מספר זהות של מתווך אחד לפחות.");
      await api("/settings","PUT",{brokers,fees:Object.fromEntries([...form.querySelectorAll("[data-fee]")].map(box=>[box.dataset.fee,{amount:read(box,"fee-amount"),mode:read(box,"fee-mode"),vat:read(box,"fee-vat")}])),
        starts:Object.fromEntries(Object.keys(data.books).map(book=>[book,Number(read(form,`start-${book}`))])),
        texts:Object.fromEntries(Object.keys(data.kinds).map(kind=>[kind,read(form,`text-${kind}`)]))});
      await load(); show(); say("ההגדרות נשמרו.");
      return;
    }
    const result=await api("/requests","POST",{kind:draft.kind,test:draft.test,broker:draft.broker,leadId:draft.leadId,signers:draft.signers,
      properties:draft.properties.map(id=>({id,address:draft.address[id],form:draft.form[id],ownerName:property(id).owner,fee:draft.fee[id]})),orderNumber:draft.orderNumber,exclusive:draft.kind==="exclusive"||draft.wantExclusive?draft.exclusive:null});
    await load();
    sent=result.links.map(link=>data.requests.find(r=>r.id===link.id)); draft=null;
    newPage(); say(""); view.querySelector("[data-sent]").scrollIntoView({block:"center"});
  } catch(error) { say(error.message,true); submit.disabled=false; status.scrollIntoView({block:"center"}); }
});
view.addEventListener("toggle",event=>{ if (event.target.dataset.form!==undefined) formOpen=event.target.open; },true);
window.addEventListener("hashchange",show);
document.addEventListener("visibilitychange",async()=>{ if (!document.hidden&&data&&currentTab()==="documents") { await load().catch(()=>{}); show(); } });
try {
  await load();
  const params=new URLSearchParams(location.search);
  if (Object.hasOwn(data.kinds,params.get("kind")||"")) startDraft(params.get("kind"),{propertyId:params.get("property"),leadId:params.get("lead")});
  say(""); show();
} catch(error) { say(error.message,true); }
