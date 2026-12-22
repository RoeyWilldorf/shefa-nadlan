// The page of /office/chat. The answer arrives as one JSON object per line (see worker/office-chat.mjs).
import {areaMarket} from "./market.mjs?v=3";
import {drawDesign,makeVideo,loadPicture,canMakeVideo,videoSeconds,FORMATS} from "./chat-media.mjs?v=2";

const $=id=>document.getElementById(id);
const log=$("chat-log"), form=$("chat-form"), box=$("chat-text"), welcome=$("chat-welcome"), drawer=$("chat-history"), send=form.querySelector("button");
let chatId=null, busy=false, view=0;

const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const el=(tag,className,textValue)=>{const node=document.createElement(tag);if(className)node.className=className;if(textValue!==undefined)node.textContent=textValue;return node;};
async function api(path,options={}) {
  const response=await fetch(path,{...options,headers:options.body?{"Content-Type":"application/json"}:{}});
  const data=await response.json().catch(()=>({}));
  if (response.status===403) throw Error("החיבור למשרד פג. רעננו את הדף והתחברו שוב.");
  if (!response.ok) throw Error(data.error||"הפעולה נכשלה. נסו שוב.");
  return data;
}

// ---------- formatting: a small, safe part of Markdown ----------
const inline=value=>esc(value).replace(/`([^`]+)`/g,"$1").replace(/\*\*(.+?)\*\*/g,"<strong>$1</strong>")
  .replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+|\/office[^\s)]*)\)/g,'<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
export function markdown(source) {
  const out=[];let list=null,table=null;
  const close=()=>{if(list){out.push(`</${list}>`);list=null;}if(table){out.push(`<div class="chat-table"><table>${table.map((r,i)=>`<tr>${r.map(c=>`<${i?"td":"th"}>${inline(c)}</${i?"td":"th"}>`).join("")}</tr>`).join("")}</table></div>`);table=null;}};
  for (const raw of source.split("\n")) {
    const line=raw.trim();let m;
    if (/^\|.*\|$/.test(line)) { if(list)close(); if(!/^\|[\s:|-]+\|$/.test(line)) (table??=[]).push(line.slice(1,-1).split("|").map(c=>c.trim())); continue; }
    if ((m=/^(?:[-*•]|(\d+)[.)])\s+(.*)/.exec(line))) { const kind=m[1]?"ol":"ul"; if(list!==kind){close();out.push(m[1]?`<ol start="${m[1]}">`:"<ul>");list=kind;} out.push(`<li>${inline(m[2])}</li>`); continue; }
    if (!line) { if(table)close(); continue; }
    close();
    if ((m=/^#{1,4}\s+(.*)/.exec(line))) out.push(`<h3>${inline(m[1])}</h3>`);
    else if (!/^-{3,}$/.test(line)) out.push(`<p>${inline(line)}</p>`);
  }
  close();
  return out.join("");
}

// ---------- the conversation ----------
const nearEnd=()=>innerHeight+scrollY>document.documentElement.scrollHeight-160;
const toEnd=()=>scrollTo({top:document.documentElement.scrollHeight});
function addUser(textValue) { const node=el("div","chat-user",textValue);log.append(node);return node; }
function answerView() {
  const node=el("div","chat-answer");log.append(node);
  let current=null, source="";
  const working=el("p","chat-working","חושב…");
  const add=child=>{ const follow=nearEnd(); working.isConnected?working.before(child):node.append(child); if(follow)toEnd(); return child; };
  return {node,
    text(delta){ if(!current){current=add(el("div","chat-text"));source="";} const follow=nearEnd(); source+=delta;current.innerHTML=markdown(source); if(follow)toEnd(); },
    step(label){ current=null; const last=working.isConnected?working.previousElementSibling:node.lastElementChild; if(last?.classList.contains("chat-steps")){if(!last.textContent.split(" · ").includes(label))last.textContent+=` · ${label}`;}else add(el("p","chat-steps",label)); working.textContent=`${label}…`; },
    card(card){ current=null; add(cardView(card)); },
    notice(value,error){ current=null; const n=add(el("p",error?"chat-notice chat-error":"chat-notice",value)); if(error)n.setAttribute("role","alert"); },
    restart(){ if(current){current.remove();current=null;} },
    mark(){ current=null; },
    wait(on){ if(on){working.textContent="חושב…";node.append(working);if(nearEnd())toEnd();}else working.remove(); }};
}
async function browserTool(call) {
  try {
    if (call.name!=="government_prices") return {id:call.id};
    const {town,neighborhood,rooms,deal}=call.input||{};
    const data=await areaMarket({town,neighborhood,rooms,deal,type:"דירה"});
    return {id:call.id,data:data&&{town:data.town,neighborhood:data.neighborhood||undefined,rooms:data.label,median_in_neighborhood:data.hood?.price,neighborhood_period:data.hood?.when,median_in_town:data.city?.price,town_period:data.city?.when,
      national_median:(data.city||data.hood)?.country,change_last_year_percent:data.change,rent_yield_percent:data.yield,source:data.link}};
  } catch { return {id:call.id}; }
}
async function stream(body,out) {
  const response=await fetch("/api/office/chat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  if (!response.ok) { const data=await response.json().catch(()=>({})); throw Object.assign(Error(response.status===403?"החיבור למשרד פג. רעננו את הדף והתחברו שוב.":data.error||"השליחה נכשלה. נסו שוב."),{shown:true}); }
  const reader=response.body.getReader(), decoder=new TextDecoder();
  let rest="", calls=null, done=false;
  for (;;) {
    const {done:ended,value}=await reader.read();
    rest+=decoder.decode(value||new Uint8Array(),{stream:!ended});
    const lines=rest.split("\n");rest=lines.pop();
    for (const line of lines) {
      if (!line) continue;
      const event=JSON.parse(line);
      if (event.type==="chat") { chatId=event.id; history.replaceState(null,"",`#${chatId}`); }
      else if (event.type==="browser") calls=event.calls;
      else if (event.type==="done") done=true;
      else if (event.type==="notice"||event.type==="error") out.notice(event.text,event.type==="error");
      else out[event.type]?.(event.type==="card"?event.card:event.text);
    }
    if (ended) break;
  }
  if (!done) throw Error("cut");
  return calls;
}
async function follow(calls,out) {
  while (calls) { out.mark(); out.wait(true); calls=await stream({chatId,results:await Promise.all(calls.map(browserTool))},out); }
}
function setBusy(value) { busy=value; send.disabled=value; }
async function ask(textValue) {
  if (busy||!textValue.trim()) return;
  const mine=view;
  setBusy(true);welcome.hidden=true;
  const bubble=addUser(textValue.trim()), out=answerView();
  out.wait(true);box.value="";grow();toEnd();
  try { await follow(await stream({chatId,text:textValue.trim()},out),out); }
  catch(error) {
    if (error.shown) { out.node.remove();bubble.remove();box.value=textValue;grow();say(error.message); }
    else if (mine===view) { out.notice("החיבור נותק. בודק אם התשובה נשמרה…"); await recover(); }
  } finally { out.wait(false); setBusy(false); }
}
function say(message) { const node=el("p","chat-notice chat-error",message);node.setAttribute("role","alert");log.append(node);toEnd(); }

// After a lost connection the server still finishes the answer; wait for it and show it.
async function recover() {
  if (!chatId) return say("ההודעה לא נשלחה. נסו שוב.");
  const mine=view;
  for (const wait of [1500,4000,8000,15000,30000]) {
    await new Promise(r=>setTimeout(r,wait));
    if (mine!==view) return;
    try { const chat=await api(`/api/office/chat/${chatId}`); if (chat.busy) continue; return await show(chat); } catch {}
  }
  say("אין חיבור לשרת. רעננו את הדף כדי לראות את התשובה.");
}
async function show(chat) {
  view++;chatId=chat.id;history.replaceState(null,"",`#${chat.id}`);
  log.replaceChildren();welcome.hidden=true;
  let out=null;
  for (const turn of chat.turns) {
    if (turn.role==="user") { addUser(turn.text); out=null; continue; }
    out=answerView();
    for (const part of turn.parts) { out.mark(); out[part.type](part.type==="card"?part.card:part.text); }
  }
  toEnd();
  if (chat.busy) { out??=answerView(); out.wait(true); await recover(); return; }
  if (chat.pending) {
    out??=answerView(); setBusy(true);
    try { await follow(chat.pending,out); } catch(error) { out.notice(error.shown?error.message:"החיבור נותק. נסו שוב.",true); } finally { out.wait(false); setBusy(false); }
  }
}
function fresh() { if(busy)return; view++;chatId=null;history.replaceState(null,"",location.pathname);log.replaceChildren();welcome.hidden=false;closeDrawer();box.focus(); }

// ---------- cards ----------
const ICONS={meeting:"📅",task:"✅",client:"👤",property:"🏠",message:"💬",copy:"✍️",social:"📣",design:"🎨",video:"🎬"};
function cardView(card) {
  const node=el("article",`chat-card card-${card.kind}`), title=el("h3","",`${ICONS[card.kind]||""} ${card.title}`), status=el("p","chat-card-status"), actions=el("div","chat-card-actions");
  status.setAttribute("role","status");node.append(title);
  for (const line of card.lines||[]) node.append(el("p","",line));
  let editor=null;
  if (card.message) { editor=el("textarea","chat-card-text");editor.value=card.message;editor.rows=Math.min(14,card.message.split("\n").length+2);editor.setAttribute("aria-label",card.title);node.append(editor); }
  if (card.warning) node.append(el("p","chat-card-warning",card.warning));
  if (card.missing) node.append(el("p","chat-card-warning",card.missing));
  const button=(label,primary,run)=>{const b=el("button",primary?"primary":"",label);b.type="button";b.addEventListener("click",()=>run(b));actions.append(b);return b;};
  const mark=async message=>{status.textContent=`✓ ${message}`;node.classList.add("is-done");card.status="done";await api(`/api/office/chat/${chatId}/cards/${card.id}`,{method:"POST",body:"{}"}).catch(()=>{});};
  const problem=error=>{status.textContent=error.message;status.classList.add("chat-error");};
  if (card.kind==="design") designCard(card,node,actions,button,status);
  else if (card.kind==="video") videoCard(card,node,actions,button,status);
  if (card.whatsapp) button(card.whatsapp.phone?"פתיחה ב-WhatsApp":"שיתוף ב-WhatsApp",true,async b=>{
    const {phone,record}=card.whatsapp, url=`https://wa.me/${phone}?text=${encodeURIComponent(editor.value)}`;
    status.classList.remove("chat-error");
    if (!record?.mustSucceed) {
      window.open(url,"_blank","noopener");
      if (record) api(record.path,{method:"POST",body:JSON.stringify(record.noteText?{...record.body,note:`${record.body.note}: ${editor.value.slice(0,1200)}`}:record.body)}).catch(()=>{});
      return mark("נפתח ב-WhatsApp. השליחה שם, בלחיצה שלכם");
    }
    // Owners: one first message and one follow-up. The server decides before WhatsApp opens.
    b.disabled=true;
    const tab=window.open("","_blank");
    try { await api(record.path,{method:"POST",body:JSON.stringify(record.body)}); if(tab){tab.opener=null;tab.location=url;}else location.href=url; await mark("נרשם שנשלחה הודעה לבעל הנכס"); }
    catch(error) { tab?.close();problem(error); }
  });
  if (editor) button("העתקה",false,async()=>{ try{await navigator.clipboard.writeText(editor.value);}catch{editor.select();document.execCommand("copy");} status.classList.remove("chat-error");status.textContent="הועתק"; });
  if (card.requests) {
    const run=button(card.button,true,async()=>{
      run.disabled=true;status.classList.remove("chat-error");status.textContent="שומר…";
      try {
        for (;card.requests.length;card.requests.shift()) { // a retry after a failure continues from the step that failed
          const {method,path,body}=card.requests[0];
          if (!path.startsWith("/api/office/")) throw Error("פעולה לא נתמכת.");
          const result=await api(path,{method,body:JSON.stringify(withEdits(card,body,editor))});
          if (result.skipped) throw Error("הנכס לא פורסם. בדקו שהוא מופיע באתר ושפייסבוק מחובר.");
          const failed=(result.results||[]).filter(r=>r.error), posted=(result.results||[]).filter(r=>!r.error);
          if (failed.length&&!posted.length) throw Error(failed.map(r=>`${r.network}: ${r.error}`).join(" · "));
          if (failed.length) { card.done=`פורסם ב-${posted.map(r=>r.network).join(", ")}. לא פורסם ב-${failed.map(r=>`${r.network} (${r.error})`).join(", ")}`; }
        }
        await mark(card.done);
      } catch(error) { problem(error);run.disabled=false; }
    });
    if (card.status==="done") run.disabled=true;
  }
  if (card.link) { const a=el("a","",card.link.label);a.href=card.link.url;a.target="_blank";a.rel="noopener noreferrer";actions.append(a); }
  if (card.status==="done") { status.textContent=`✓ ${card.done||"בוצע"}`;node.classList.add("is-done"); }
  node.append(actions,status);
  return node;
}
function withEdits(card,body,editor) {
  if (!editor) return body;
  if (card.kind==="social") return {...body,text:editor.value};
  if (card.kind==="copy") { const [title,...rest]=editor.value.trim().split("\n"); return {...body,title:title.slice(0,200),body:rest.join("\n").trim()||title}; }
  return body;
}

// Photos approved for marketing, plus photos the person adds from the device.
async function pictures(card,holder,{many}) {
  const chosen=new Map(), grid=el("div","chat-photos"), note=el("p","chat-card-status","טוען תמונות…");
  const add=(key,src,on)=>{
    const b=el("button","chat-photo");b.type="button";b.setAttribute("aria-label",`תמונה ${grid.children.length+1}`);
    const image=el("img");image.src=src;image.alt="";image.loading="lazy";b.append(image);grid.append(b);
    const set=value=>{ if(value&&!many)for(const other of grid.querySelectorAll("[aria-pressed=true]"))other.click(); value?chosen.set(key,src):chosen.delete(key); b.setAttribute("aria-pressed",value); };
    b.addEventListener("click",()=>{ if(b.getAttribute("aria-pressed")==="true"){set(false);}else if(!many||chosen.size<8)set(true); grid.dispatchEvent(new Event("change")); });
    b.setAttribute("aria-pressed","false"); if(on)set(true);
  };
  const file=el("input");file.type="file";file.accept="image/*";file.multiple=many;
  const label=el("label","chat-file","הוספת תמונות מהמכשיר");label.append(file);
  file.addEventListener("change",()=>{ for(const f of file.files) add(`local-${Math.random()}`,URL.createObjectURL(f),many?chosen.size<8:true); note.textContent="";grid.dispatchEvent(new Event("change")); });
  holder.append(note,grid,label);
  try {
    const {files}=await api(`/api/office/properties/${card.media.property_id}`), photos=files.filter(f=>f.public_photo&&f.mime.startsWith("image/"));
    photos.slice(0,24).forEach((f,i)=>add(f.id,`/api/office/files/${f.id}`,many?i<5:i===0));
    note.textContent=photos.length?"":"אין לנכס תמונות שאושרו לשיווק. אפשר להוסיף מהמכשיר.";
  } catch(error) { note.textContent=error.message; }
  return {chosen,grid};
}
async function deliver(blob,name,status) {
  const file=new File([blob],name,{type:blob.type});
  // On a phone the share sheet saves to the gallery or opens Instagram and WhatsApp directly.
  if (matchMedia("(pointer:coarse)").matches&&navigator.canShare?.({files:[file]})) { try { await navigator.share({files:[file]}); return; } catch(error) { if(error.name==="AbortError") return; } }
  const link=el("a");link.href=URL.createObjectURL(blob);link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),5000);status.textContent="הקובץ ירד למכשיר";
}
const field=(label,value,max)=>{const wrapNode=el("label","chat-field",label),input=el("input");input.value=value||"";input.maxLength=max;wrapNode.append(input);return [wrapNode,input];};
async function designCard(card,node,actions,button,status) {
  const [h,headline]=field("כותרת",card.headline,60),[s,subtitle]=field("משפט משנה",card.subtitle,90);
  const f=el("label","chat-field","פורמט"),format=el("select");for(const [key,x] of Object.entries(FORMATS))format.append(new Option(x.label,key,false,key===card.format));f.append(format);
  const holder=el("div"),canvas=el("canvas","chat-canvas");canvas.setAttribute("role","img");canvas.setAttribute("aria-label",card.title);
  node.append(canvas,h,s,f,holder);
  let turn=0,picture=null,source=null;
  const save=button("הורדה או שיתוף",true,()=>canvas.toBlob(blob=>blob?deliver(blob,"shefa-design.jpg",status):(status.textContent="יצירת התמונה נכשלה."),"image/jpeg",.93));
  const draw=async()=>{
    const mine=++turn, src=[...photos.chosen.values()][0]||null;
    save.disabled=true;
    try { if(src!==source){const next=src?await loadPicture(src):null;if(mine!==turn)return;picture=next;source=src;} await drawDesign(canvas,{media:card.media,headline:headline.value||card.headline,subtitle:subtitle.value,format:format.value},picture);save.disabled=false; }
    catch { status.textContent="אי אפשר לפתוח את התמונה הזו. בחרו תמונה אחרת."; }
  };
  const photos=await pictures(card,holder,{many:false});
  photos.grid.addEventListener("change",draw);for(const input of [headline,subtitle,format])input.addEventListener("input",draw);
  draw();
}
async function videoCard(card,node,actions,button,status) {
  const [h,headline]=field("כותרת פתיחה",card.headline,60);
  const c=el("label","chat-field","כיתובים, שורה לכל תמונה"),captions=el("textarea");captions.rows=5;captions.value=card.captions.join("\n");c.append(captions);
  const holder=el("div"),canvas=el("canvas","chat-canvas");canvas.hidden=true;const player=el("video","chat-canvas");player.controls=true;player.playsInline=true;player.hidden=true;
  node.append(canvas,player,h,c,holder);
  let made=null;
  const make=button("יצירת הסרטון",true,async()=>{
    const list=[...photos.chosen.values()];
    if (!list.length) { status.textContent="בחרו לפחות תמונה אחת."; return; }
    make.disabled=true;save.hidden=true;player.hidden=true;canvas.hidden=false;canvas.scrollIntoView({block:"center"});
    try {
      const images=await Promise.all(list.map(loadPicture)), seconds=Math.round(videoSeconds(list.length));
      made=await makeVideo(canvas,{media:card.media,headline:headline.value||card.headline,captions:captions.value.split("\n").map(x=>x.trim()).filter(Boolean)},images,p=>{status.textContent=`מכין סרטון של ${seconds} שניות… ${Math.round(p*100)}%. השאירו את המסך פתוח.`;});
      player.src=URL.createObjectURL(made.blob);player.hidden=false;canvas.hidden=true;save.hidden=false;
      status.textContent=made.extension==="mp4"?"הסרטון מוכן. מוזיקה מוסיפים באינסטגרם או בפייסבוק.":"הסרטון מוכן בפורמט WebM, שלא נתמך בכל האפליקציות. בטלפון או ב-Chrome מעודכן יתקבל MP4.";
    } catch(error) { status.textContent=error.message;canvas.hidden=true; } finally { make.disabled=false; }
  });
  const save=button("הורדה או שיתוף",false,()=>deliver(made.blob,`shefa-video.${made.extension}`,status));save.hidden=true;
  if (!canMakeVideo()) { make.disabled=true;status.textContent="הדפדפן הזה לא תומך ביצירת וידאו. נסו ב-Chrome או ב-Safari מעודכן."; }
  const photos=await pictures(card,holder,{many:true});
}

// ---------- the page ----------
function grow() { box.style.height="auto";box.style.height=`${Math.min(box.scrollHeight,180)}px`; }
box.addEventListener("input",grow);
box.addEventListener("keydown",event=>{ if(event.key==="Enter"&&!event.shiftKey&&!event.isComposing&&matchMedia("(pointer:fine)").matches){event.preventDefault();form.requestSubmit();} });
form.addEventListener("submit",event=>{event.preventDefault();ask(box.value);});
for (const b of document.querySelectorAll("[data-start]")) b.addEventListener("click",()=>{ const start=b.dataset.start; if(/\s$/.test(start)||/ ב$/.test(start)){box.value=start;grow();box.focus();box.setSelectionRange(start.length,start.length);}else ask(start); });
const toggle=$("chat-history-open");
function closeDrawer() { drawer.hidden=true;toggle.setAttribute("aria-expanded","false"); }
async function list() {
  const {chats,engine}=await api("/api/office/chat");
  $("chat-engine").textContent={claude:"Claude מחובר",free:"מודל חינמי",none:"עוד לא חובר מודל AI"}[engine];
  drawer.replaceChildren(el("h2","","שיחות קודמות"));
  if (!chats.length) drawer.append(el("p","","עוד אין שיחות."));
  for (const chat of chats) {
    const row=el("div","chat-row"),open=el("button","",chat.title||"שיחה"),remove=el("button","chat-remove","מחיקה");open.type=remove.type="button";remove.setAttribute("aria-label",`מחיקת השיחה ${chat.title}`);
    open.addEventListener("click",async()=>{ if(busy)return; closeDrawer(); try{await show(await api(`/api/office/chat/${chat.id}`));}catch(error){say(error.message);} });
    // The first click asks, the second deletes.
    remove.addEventListener("click",async()=>{ if(!remove.dataset.sure){remove.dataset.sure="1";remove.textContent="למחוק?";setTimeout(()=>{delete remove.dataset.sure;remove.textContent="מחיקה";},4000);return;}
      try{await api(`/api/office/chat/${chat.id}`,{method:"DELETE"});row.remove();if(chat.id===chatId)fresh();}catch(error){say(error.message);} });
    row.append(open,remove);drawer.append(row);
  }
}
toggle.addEventListener("click",()=>{ if(!drawer.hidden)return closeDrawer(); drawer.hidden=false;toggle.setAttribute("aria-expanded","true");list().catch(error=>say(error.message)); });
document.addEventListener("keydown",event=>{if(event.key==="Escape"&&!drawer.hidden){closeDrawer();toggle.focus();}});
$("chat-new").addEventListener("click",fresh);
list().catch(()=>{});
const opened=location.hash.slice(1);
if (/^[0-9a-f-]{36}$/i.test(opened)) api(`/api/office/chat/${opened}`).then(show).catch(()=>history.replaceState(null,"",location.pathname));
