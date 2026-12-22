// Client side of /sign/<private link>: read the document, fill in details, sign with a finger.
const view=document.getElementById("sign-view");
const token=location.pathname.split("/")[2];
const e=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const WIDTH=600, HEIGHT=200, MAX_NUMBERS=3900;

async function call(body) {
  const response=await fetch(`/api/sign/${token}`,body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{cache:"no-store"});
  const result=await response.json().catch(()=>({}));
  if (!response.ok) throw Error(result.error||"הפעולה לא הושלמה. נסו שוב.");
  return result;
}
function present(html) {
  view.innerHTML=html;
  view.querySelector("h1")?.focus({preventScroll:true});
  scrollTo({top:0});
}
const heading=text=>`<h1 tabindex="-1">${e(text)}</h1>`;
const field=(name,label,attrs,value="")=>`<label class="field"><span>${label}</span><input name="${name}" ${attrs} value="${e(value)}"></label>`;
const check=(name,label)=>`<label class="visit-check"><input type="checkbox" name="${name}" required><span>${label}</span></label>`;
const trial='<p class="sign-trial">זה מסמך ניסיון עם פרטים לדוגמה. הוא אינו מחייב, ואין להזין בו פרטים אמיתיים.</p>';

function signaturePad(box) {
  const canvas=box.querySelector("canvas"), pen=canvas.getContext("2d");
  let strokes=[], current=null, total=0;
  function draw() {
    const ratio=devicePixelRatio||1, {width,height}=canvas.getBoundingClientRect();
    canvas.width=Math.round(width*ratio); canvas.height=Math.round(height*ratio);
    pen.setTransform(canvas.width/WIDTH,0,0,canvas.height/HEIGHT,0,0);
    pen.lineWidth=4; pen.lineCap=pen.lineJoin="round"; pen.strokeStyle="#112a4d";
    for (const s of strokes) {
      pen.beginPath(); pen.moveTo(s[0],s[1]);
      if (s.length===2) pen.lineTo(s[0]+.1,s[1]);
      for (let i=2;i<s.length;i+=2) pen.lineTo(s[i],s[i+1]);
      pen.stroke();
    }
    box.classList.toggle("has-ink",strokes.length>0);
  }
  const clamp=(value,max)=>Math.max(0,Math.min(max,Math.round(value)));
  function add(event) {
    const box=canvas.getBoundingClientRect();
    const x=clamp((event.clientX-box.left)/box.width*WIDTH,WIDTH), y=clamp((event.clientY-box.top)/box.height*HEIGHT,HEIGHT);
    if (total>=MAX_NUMBERS||current.length&&Math.hypot(x-current.at(-2),y-current.at(-1))<3) return;
    current.push(x,y); total+=2;
  }
  canvas.addEventListener("pointerdown",event=>{
    if (current||event.button>0||strokes.length>=80||total>=MAX_NUMBERS) return;
    event.preventDefault(); canvas.setPointerCapture(event.pointerId);
    current=[]; current.pointer=event.pointerId; strokes.push(current); add(event); draw();
  });
  canvas.addEventListener("pointermove",event=>{
    if (current?.pointer!==event.pointerId) return;
    for (const point of event.getCoalescedEvents?.()??[event]) add(point);
    add(event); draw();
  });
  for (const type of ["pointerup","pointercancel"]) canvas.addEventListener(type,event=>{if (current?.pointer===event.pointerId) current=null;});
  new ResizeObserver(draw).observe(canvas);
  return {clear(){strokes=[];current=null;total=0;draw();},value:()=>strokes.map(s=>[...s])};
}

function documentPage(doc) {
  const c=doc.customer, lock=doc.test?"readonly":"required";
  present(`${heading(doc.title)}<p>אסמכתה <bdi>${e(doc.reference)}</bdi></p>${doc.test?trial:""}
    <article class="visit-panel sign-doc">${doc.sections.map(s=>`<h2>${e(s.title)}</h2>${s.lines.map(line=>`<p>${e(line)}</p>`).join("")}`).join("")}</article>
    <form class="visit-panel" novalidate><h2>הפרטים שלך</h2>
      <div class="visit-fields">${field("name","שם מלא",`maxlength="60" autocomplete="name" ${lock}`,c.name)}
        ${field("identity","מספר תעודת זהות",`inputmode="numeric" maxlength="9" dir="ltr" autocomplete="off" ${lock}`,c.identity)}
        ${field("phone",doc.test?"טלפון":`הטלפון שאליו נשלח הקישור (מסתיים ב־${e(doc.phoneHint)})`,`type="tel" dir="ltr" maxlength="25" autocomplete="tel" ${lock}`,c.phone)}
        ${field("email","דוא״ל (רשות)",`type="email" dir="ltr" maxlength="180" autocomplete="email" ${doc.test?"readonly":""}`)}
        <div class="wide">${field("address","כתובת מגורים מלאה",`maxlength="200" autocomplete="street-address" ${lock}`,c.address)}</div></div>
      <h2 id="pad-title">חתימה</h2>
      <div class="sign-pad"><canvas aria-labelledby="pad-title" role="img"></canvas><span>חתמו כאן באצבע או בעכבר</span></div>
      <button class="button outline" type="button" data-clear>ניקוי החתימה</button>
      <details class="sign-typed"><summary>אי אפשר לחתום באצבע? חתימה בהקלדת השם</summary>${field("typed","השם המלא, כפי שמופיע למעלה",'maxlength="60" autocomplete="off"')}</details>
      ${check("explained","המסמך הוסבר לי בשפה המובנת לי, והייתה לי אפשרות לשאול שאלות.")}
      ${check("accepted",doc.exclusive?"קראתי את הסכם הבלעדיות, כולל תאריך הסיום ופעולות השיווק, ואני מסכים או מסכימה לתנאיו.":"קראתי את המסמך, כולל דמי התיווך, ואני מסכים או מסכימה לתנאיו.")}
      ${check("privacy","אני מאשר או מאשרת את השימוש בפרטים כפי שמפורט במסמך.")}
      <p class="visit-error" data-error role="alert" tabindex="-1" hidden></p>
      <div class="visit-actions"><button class="button primary" type="submit">חתימה על המסמך</button></div></form>`);
  const form=view.querySelector("form"), alert=form.querySelector("[data-error]");
  const pad=signaturePad(form.querySelector(".sign-pad"));
  const problem=(message,target)=>{alert.textContent=message;alert.hidden=false;(target||alert).focus();if (target) alert.scrollIntoView({block:"center"});};
  form.querySelector("[data-clear]").onclick=pad.clear;
  form.oninput=()=>{alert.hidden=true;};
  form.onsubmit=async event=>{
    event.preventDefault();
    alert.hidden=true;
    const missing=[...form.querySelectorAll("[required]")].find(input=>input.type==="checkbox"?!input.checked:!input.value.trim());
    if (missing) return problem(missing.type==="checkbox"?"יש לסמן את כל האישורים לפני החתימה.":`יש למלא: ${missing.closest(".field").querySelector("span").textContent}.`,missing);
    const typedOpen=form.querySelector(".sign-typed").open, strokes=pad.value();
    const typed=form.elements.typed.value.trim();
    if (!strokes.length&&!(typedOpen&&typed)) return problem("חסרה חתימה. חתמו במסגרת החתימה.");
    const submit=form.querySelector("[type=submit]");
    submit.disabled=true; submit.textContent="שומר את החתימה…";
    const fields=Object.fromEntries(["name","identity","phone","email","address"].map(key=>[key,form.elements[key].value]));
    try { donePage(await call({...fields,strokes,typed,explained:true,accepted:true,privacy:true})); }
    catch(error) { submit.disabled=false; submit.textContent="חתימה על המסמך"; problem(error.message); }
  };
}
function donePage(result) {
  const copy=`/sign/${token}/copy`;
  present(`<section class="visit-panel">${heading("המסמך נחתם")}<p>${e(result.title)} · אסמכתה <bdi>${e(result.reference)}</bdi></p>${result.test?trial:""}
    ${result.copy?`<p>העותק זמין בקישור הזה במשך ${result.copyDays} יום. מומלץ לשמור אותו עכשיו.</p>`:"<p>לקבלת עותק נוסף אפשר לפנות למשרד.</p>"}
    ${result.next?'<p class="visit-notice"><strong>נשאר מסמך נפרד אחד לחתימה: הסכם הבלעדיות.</strong></p>':""}
    <div class="visit-actions">${result.next?`<a class="button primary" href="/sign/${e(result.next)}">המשך להסכם הבלעדיות</a>`:""}
    ${result.copy?`<a class="button ${result.next?"outline":"primary"}" href="${copy}?format=pdf">הורדת עותק PDF</a><a class="button outline" href="${copy}">קריאת העותק</a>`:""}</div></section>`);
}
try {
  const doc=await call();
  document.title=`${doc.title} | שפע נדל״ן`;
  if (doc.status==="signed") donePage(doc); else documentPage(doc);
} catch(error) {
  present(`<section class="visit-panel">${heading("לא ניתן לפתוח את המסמך")}<p role="alert">${e(error.message)}</p><p>אפשר לפנות למשרד בטלפונים שבתחתית העמוד.</p></section>`);
}
