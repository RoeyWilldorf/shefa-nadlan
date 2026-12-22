// The page of /office/team: what waits for approval, conversations, and the workers' settings.
const $=id=>document.getElementById(id);
const el=(tag,className,text)=>{const n=document.createElement(tag);if(className)n.className=className;if(text!==undefined)n.textContent=text;return n;};
const status=$("team-status");
const say=(text,bad)=>{status.textContent=text;status.hidden=!text;status.classList.toggle("chat-error",Boolean(bad));};
async function api(path="",method="GET",body) {
  const r=await fetch(`/api/office/team${path}`,{method,...(body?{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})}), data=await r.json().catch(()=>({}));
  if (r.status===403) throw Error("החיבור למשרד פג. רעננו את הדף והתחברו שוב.");
  if (!r.ok) throw Error(data.error||"הפעולה נכשלה. נסו שוב.");
  return data;
}
const when=at=>new Intl.DateTimeFormat("he-IL",{timeZone:"Asia/Jerusalem",day:"numeric",month:"numeric",hour:"2-digit",minute:"2-digit"}).format(new Date(at));
const KIND={client:"💬 פנייה ללקוח",owner:"🏠 פנייה לבעל נכס",reply:"↩️ תשובה ללקוח",post:"📣 פוסט"}, CHANNEL={whatsapp:"וואטסאפ",messenger:"מסנג׳ר",comment:"תגובה בפייסבוק"};
const DONE={sent:"נשלח",opened:"נפתח בוואטסאפ",failed:"נכשל"};
function card(title,...lines) { const n=el("article","chat-card");n.append(el("h3","",title));for(const l of lines)if(l)n.append(el("p","",l));const actions=el("div","chat-card-actions"),note=el("p","chat-card-status");note.setAttribute("role","status");return {n,actions,note,end(){this.n.append(actions,note);return this.n;}}; }
function button(c,label,primary,run) {
  const b=el("button",primary?"primary":"",label);b.type="button";
  b.addEventListener("click",async()=>{ c.note.classList.remove("chat-error");for(const x of c.actions.querySelectorAll("button"))x.disabled=true;
    try { await run(b); } catch(error) { c.note.textContent=error.message;c.note.classList.add("chat-error"); }
    finally { if(!c.closed)for(const x of c.actions.querySelectorAll("button"))x.disabled=false; } });
  c.actions.append(b);return b;
}
async function copy(area) { try{await navigator.clipboard.writeText(area.value);}catch{area.select();document.execCommand("copy");} }
const area=(value,label)=>{const t=el("textarea","chat-card-text");t.value=value;t.rows=Math.min(12,Math.ceil(value.length/42)+value.split("\n").length);t.setAttribute("aria-label",label);return t;};

function waitingCard(w) {
  const c=card(`${KIND[w.kind]}${w.name?`: ${w.name}`:""}`,w.reason), text=area(w.text,"נוסח");
  c.n.append(text);
  if (w.frame) c.n.append(el("p","team-hint",`יישלח כך: ${w.frame.replace(/\s+/g," ")}`));
  if (w.kind==="owner") c.n.append(el("p","team-hint","וואטסאפ לא מתיר למערכת לכתוב למי שלא נתן לנו את המספר. האישור פותח את ההודעה בטלפון, ושם לוחצים שליחה."));
  if (w.error) c.n.append(el("p","chat-card-warning",w.error));
  const close=label=>{c.closed=true;c.n.classList.add("is-done");c.note.textContent=`✓ ${label}`;text.readOnly=true;c.actions.replaceChildren();};
  if (w.kind==="post"&&!w.system_sends) {
    button(c,"העתקה",true,async()=>{await copy(text);c.note.textContent="הועתק. מדביקים בפייסבוק או בקבוצות";});
    button(c,"פרסמתי",false,async()=>{await api(`/outbox/${w.id}`,"POST",{action:"posted"});close("סומן כפורסם");});
  } else button(c,w.system_sends?(w.kind==="post"?"אישור ופרסום":"אישור ושליחה"):"אישור ופתיחת וואטסאפ",true,async()=>{
    const tab=w.system_sends?null:window.open("","_blank");
    try {
      const out=await api(`/outbox/${w.id}`,"POST",{action:"approve",text:text.value});
      if (out.open) { if(tab){tab.opener=null;tab.location=out.open;}else location.href=out.open; } else tab?.close();
      close(out.done||"נפתח בוואטסאפ. נשאר ללחוץ שם על שליחה");
    } catch(error) { tab?.close();throw error; }
  });
  button(c,"דילוג",false,async()=>{await api(`/outbox/${w.id}`,"POST",{action:"reject"});close(w.kind==="client"||w.kind==="owner"?"דילגנו. לא נציע שוב לפנות לאדם הזה":"דילגנו");});
  return c.end();
}
function threadCard(t) {
  const n=el("details","chat-card team-thread"), head=el("summary");
  if (t.needs_person) n.classList.add("needs");
  head.append(el("strong","",t.name||"לקוח"),el("span","team-hint",`${CHANNEL[t.channel]} · ${when(t.updated_at)} · ${t.needs_person||(t.mode==="human"?"אתם עונים":"העוזר עונה")}`),el("span","team-last",t.last||""));n.append(head);
  const load=async()=>{
    const data=await api(`/threads/${t.id}`), c=card("");c.n=el("div");
    for (const m of data.messages) { const b=el("p",`team-msg ${m.author}`,m.text);b.title=when(m.at);if(m.author==="bot")b.prepend(el("small","","העוזר הדיגיטלי"));if(m.error)b.append(el("small","chat-error",`לא נמסר: ${m.error}`));c.n.append(b); }
    if (data.can_reply) { const text=area("","תשובה ללקוח");text.rows=2;text.placeholder=t.channel==="comment"?"תגובה גלויה לכולם…":"תשובה…";c.n.append(text);button(c,"שליחה",true,async()=>{if(!text.value.trim())return;await api(`/threads/${t.id}`,"POST",{text:text.value});await load();}); }
    else c.n.append(el("p","team-hint","עברו 24 שעות מההודעה האחרונה, ולכן אפשר לענות רק מהטלפון."));
    button(c,data.mode==="human"?"החזרה לעוזר":"אני עונה מכאן",false,async()=>{await api(`/threads/${t.id}`,"POST",{mode:data.mode==="human"?"auto":"human"});await load();});
    button(c,"מחיקה",false,async b=>{if(b.dataset.sure){await api(`/threads/${t.id}`,"DELETE");n.remove();}else{b.dataset.sure="1";b.textContent="למחוק את השיחה?";}});
    n.querySelector(":scope>div")?.remove();n.append(c.end());
  };
  n.addEventListener("toggle",()=>{if(n.open)load().catch(e=>say(e.message,true));});
  return n;
}
function workerCard(w) {
  const c=card(w.name,w.job,w.activity);if(w.missing)c.n.append(el("p","chat-card-warning",w.missing));
  const label=el("label","chat-field","מצב"),select=el("select");for(const [v,t] of Object.entries(w.modes))select.append(new Option(t,v,false,v===w.mode));label.append(select);c.n.append(label);
  select.addEventListener("change",async()=>{try{await api(`/workers/${w.id}`,"POST",{mode:select.value});c.note.textContent="נשמר";}catch(e){c.note.textContent=e.message;}});
  return c.end();
}
const EXPERTS="מתאים קונים, מעריך מחיר, סוכן מימון, מתאם פגישות, מעצב גרפי, עורך וידאו ומזהה טרנדים";
function connectCards(k) {
  const fb=card(`${k.messenger?"✓ ":""}פייסבוק: מסנג׳ר ותגובות`,k.messenger?`מחובר לעמוד ${k.page}.`:k.app?"לחיצה אחת, ואישור ההרשאות בפייסבוק.":"חסרה אפליקציה של Meta. מוסיפים ב-Cloudflare את FB_APP_ID ואת FB_APP_SECRET.");
  if (k.app) { const a=el("a","",k.messenger?"חיבור מחדש":"חיבור פייסבוק");a.href="/office/social/connect?messages=1";fb.actions.append(a); }
  const wa=card(`${k.whatsapp?"✓ ":""}וואטסאפ עסקי`,k.whatsapp?"המפתחות קיימים. ״הפעלה״ מחברת את קבלת ההודעות ושולחת את נוסח הפנייה לאישור וואטסאפ.":"חסרות הגדרות ב-Cloudflare: WHATSAPP_TOKEN, WHATSAPP_PHONE_ID, WHATSAPP_WABA_ID, וגם אפליקציית Meta.");
  if (k.whatsapp&&k.waba&&k.app) {
    const label=el("label","chat-field","קוד בן 6 ספרות שתבחרו למספר (רק בהפעלה הראשונה)"),pin=el("input");pin.inputMode="numeric";pin.maxLength=6;pin.autocomplete="off";label.append(pin);wa.n.append(label);
    button(wa,"הפעלה",true,async()=>{const {steps}=await api("/connect/whatsapp","POST",{pin:pin.value});wa.note.textContent=steps.map(s=>`${s.ok?"✓":"✗"} ${s.label}${s.note?`: ${s.note}`:""}`).join("\n");wa.note.style.whiteSpace="pre-line";});
  }
  const y=card("יד2","אין ליד2 חיבור למענה אוטומטי, והתנאים שלו אוסרים בוטים. מדביקים את ההודעה למנהל המשרד ומקבלים תשובה מוכנה.");
  const a=el("a","","למנהל המשרד");a.href="/office/chat";y.actions.append(a);
  return [fb.end(),wa.end(),y.end()];
}
async function load() {
  const d=await api();
  const fill=(id,nodes,empty)=>$(id).replaceChildren(...(nodes.length?nodes:[el("p","team-hint",empty)]));
  fill("team-waiting",d.waiting.map(waitingCard),"אין כרגע מה לאשר. הצוות מכין עבודה חדשה כל בוקר.");
  const now=card("");now.n=el("div");button(now,"הכנת עבודה עכשיו",false,async()=>{now.note.textContent="מכין…";const m=await api("/run","POST",{});if(m.outreach||m.posts)await load();else now.note.textContent="אין כרגע מישהו חדש לפנות אליו או נכס לפרסם.";});$("team-waiting").append(now.end());
  fill("team-threads",d.threads.map(threadCard),"עוד אין שיחות. הן יופיעו כאן אחרי חיבור וואטסאפ או פייסבוק.");
  const chat=card("מנהל המשרד והמומחים שלו",`בשיחה איתו עובדים גם: ${EXPERTS}.`);const a=el("a","","לשיחה");a.href="/office/chat";chat.actions.append(a);
  const scout=card("סורק נכסים","מחפש מודעות בלי תיווך ביד2 ובמדלן ומדווח כל בוקר.");const s=el("a","","לנכסים שנמצאו");s.href="/office/scout";scout.actions.append(s);
  fill("team-workers",[chat.end(),...d.workers.map(workerCard),scout.end()],"");
  fill("team-connect",connectCards(d.connections),"");
  $("team-recent").replaceChildren(...(d.recent.length?d.recent.map(r=>el("li","",`${when(r.updated_at)} · ${KIND[r.kind]}${r.name?`: ${r.name}`:""} · ${DONE[r.status]}${r.error?` (${r.error})`:""}`)):[el("li","","עוד לא נעשה כלום.")]));
  say("");
}
load().then(()=>{ const q=new URLSearchParams(location.search);if(q.get("facebook")==="ok")say("פייסבוק מחובר. עובד המענה יענה למסנג׳ר ולתגובות.");else if(q.get("facebook"))say(`החיבור לפייסבוק נכשל: ${q.get("reason")||""}`,true); },error=>say(error.message,true));
