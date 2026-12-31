// Office page /office/tours: a virtual tour per property. Choose photos, name the rooms, put arrows between
// rooms and publish. Depth is added while saving, in this browser (tour-depth.mjs).
import {renderPhoto,canvasJpeg} from "./photo-enhance.mjs?v=4";

const view=document.getElementById("tours-view"), status=document.getElementById("scout-status");
const API="/api/office/tours", MOST=30;
const ROOMS=["סלון","מטבח","פינת אוכל","חדר שינה","חדר הורים","חדר ילדים","ממ״ד","חדר עבודה","חדר רחצה","שירותים","מרפסת","חצר","גינה","גג","כניסה","מסדרון","חדר כביסה","לובי הבניין","חניה","חזית הבית"];
const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const say=(text,error=false)=>{status.textContent=text;status.classList.toggle("scout-error",error);};
const route=()=>location.hash.slice(1);

async function api(path="",method="GET",body) {
  const raw=body instanceof Blob;
  let response;
  try { response=await fetch(API+path,{method,cache:"no-store",credentials:"same-origin",...(body?{body:raw?body:JSON.stringify(body),headers:{"Content-Type":raw?body.type:"application/json"}}:{})}); }
  catch { throw Error("אין חיבור לאינטרנט. בדקו את החיבור ונסו שוב."); }
  if (response.status===403) throw Error("החיבור למשרד הסתיים. היכנסו שוב בלשונית אחרת ונסו שוב.");
  const data=await response.json().catch(()=>({}));
  if (!response.ok) throw Error(data.error||"הפעולה נכשלה. נסו שוב.");
  return data;
}

let data=null, scenes=[], published=false, dirty=false, busy=false, arrow=null;
const source=s=>s.media?`${API}/photo/${s.media}`:`${API}/file/${s.file}`;
const room=id=>scenes.find(s=>s.id===id);
const tourUrl=()=>`${location.origin}/tour/${data.property.id}`;

// ---------------- choosing a property ----------------
async function showProperties() {
  data=null;
  const {properties}=await api();
  if (route()) return;
  view.innerHTML=`<h1>סיורים וירטואליים</h1><p>בוחרים נכס, מסדרים את החדרים, ומקבלים קישור לסיור ששולחים ללקוחות.</p>
  ${properties.length?`<ul class="folder-grid">${properties.map(p=>`<li><a class="folder-card" href="#${p.id}"><span class="folder-cover">${p.cover?`<img src="${API}/photo/${p.cover}" alt="" loading="lazy">`:"🏠"}</span><strong>${esc(p.title)}</strong><small>${esc(p.town)} · ${p.published?"הסיור באוויר ✓":p.has_tour?"סיור בטיוטה":p.photos===1?"תמונה אחת":`${p.photos} תמונות`}</small></a></li>`).join("")}</ul>`
    :'<p class="scout-empty">אין עדיין נכסים במערכת. <a href="/office#properties">הוספת נכס</a></p>'}`;
}

// ---------------- one tour ----------------
async function showTour(id) {
  const loaded=await api(`/${id}`);
  if (route()!==id) return;
  data=loaded; scenes=data.tour?.scenes??[]; published=Boolean(data.tour?.published); dirty=false;
  render();
}
function render() {
  const used=new Set(scenes.map(s=>s.media)), left=data.photos.filter(p=>!used.has(p.id));
  view.innerHTML=`<p><a href="#">→ כל הנכסים</a></p><h1>סיור: ${esc(data.property.title)}</h1>
  <p><span class="tour-state ${published?"on":""}">${published?"הסיור באוויר":data.tour?"טיוטה":"סיור חדש"}</span></p>
  ${published&&data.property.live?`<div class="tour-link"><bdi dir="ltr">${esc(tourUrl())}</bdi><button class="button outline" type="button" data-act="copy">העתקת הקישור</button><a class="button outline" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`סיור וירטואלי: ${data.property.title}\n${tourUrl()}`)}">שליחה ב־WhatsApp</a></div>`:""}
  ${published&&!data.property.live?'<p class="tour-link"><b>לקוחות עדיין לא רואים את הסיור,</b> כי הנכס עצמו לא פעיל באתר.</p>':""}
  ${scenes.length?`<h2>החדרים בסיור (${scenes.length})</h2><datalist id="room-names">${ROOMS.map(r=>`<option value="${r}">`).join("")}</datalist>
  <ol class="tour-rooms">${scenes.map((s,i)=>`<li class="tour-room"><img src="${source(s)}" alt="" loading="lazy"><div>
    <label class="field"><span>שם החדר</span><input data-name="${s.id}" list="room-names" maxlength="40" autocomplete="off" value="${esc(s.name)}" placeholder="לדוגמה: סלון"></label>
    <p>${s.kind==="pano"?"פנורמה":s.depth?"תלת־ממד ✓":"תלת־ממד יתווסף בשמירה"} · ${s.spots.length?`חצים אל: ${s.spots.map(x=>esc(room(x.to)?.name||"חדר בלי שם")).join(", ")}`:"אין חצים"}</p>
    <div class="office-actions"><button class="button outline" type="button" data-act="arrows" data-id="${s.id}">חצים לחדרים אחרים</button>
      <button class="button outline" type="button" data-act="up" data-id="${s.id}" ${i?"":"disabled"} aria-label="הזזת החדר למעלה">↑</button><button class="button outline" type="button" data-act="down" data-id="${s.id}" ${i<scenes.length-1?"":"disabled"} aria-label="הזזת החדר למטה">↓</button>
      <button class="button outline danger" type="button" data-act="remove" data-id="${s.id}">הוצאה מהסיור</button></div></div></li>`).join("")}</ol>`:""}
  ${left.length?`<h2>תמונות הנכס שלא בסיור</h2><p>לוחצים על תמונה כדי להוסיף אותה.</p><div class="tour-left">${left.map(p=>`<button type="button" data-act="add" data-id="${p.id}"><img src="${API}/photo/${p.id}" alt="${esc(p.label)}" loading="lazy"><span>הוספה</span></button>`).join("")}</div>`
    :scenes.length?"":'<p class="scout-empty">אין עדיין תמונות מאושרות לאתר בנכס הזה. אפשר להעלות כאן, או להוסיף מ<a href="/office/photos">תיקיות התמונות</a>.</p>'}
  <label class="scout-drop" tabindex="0"><input type="file" accept="image/*" multiple hidden name="files"><b>📷 העלאת פנורמות או תמונות לסיור</b><span>בטלפון: מצב ״פנורמה״ במצלמה, מאמצע החדר. התמונות יופיעו רק בסיור.</span></label>
  <div class="tour-save"><button class="button primary" type="button" data-act="publish" ${scenes.length?"":"disabled"}>${published?"שמירת השינויים":"פרסום הסיור"}</button>
    ${published?'<button class="button outline" type="button" data-act="draft">הורדה מהאתר</button>':`<button class="button outline" type="button" data-act="draft" ${scenes.length?"":"disabled"}>שמירה כטיוטה</button>`}
    ${data.tour?.scenes.length?`<a class="button outline" href="/office/tours/${data.property.id}/preview" target="_blank" rel="noopener">תצוגה מקדימה</a><button class="button outline danger" type="button" data-act="delete">מחיקת הסיור</button>`:""}</div>
  <dialog id="arrow-dialog" aria-labelledby="arrow-title"></dialog>`;
}
const changed=()=>{ dirty=true; render(); };
const newScene=extra=>({id:crypto.randomUUID(),name:"",kind:"photo",look:.5,spots:[],...extra});

// ---------------- arrows ----------------
function drawArrows() {
  const box=document.getElementById("arrow-dialog"), s=room(arrow.id), free=scenes.filter(x=>x.id!==s.id&&!s.spots.some(p=>p.to===x.id));
  const pin=(p,name,fresh)=>`<span class="arrow-pin ${fresh?"new":""}" style="left:${p.u*100}%;top:${p.v*100}%">${esc(name)}</span>`;
  box.innerHTML=`<h2 id="arrow-title">חצים מ${s.name?`״${esc(s.name)}״`:"החדר"}</h2>
  <p>${!free.length?"כבר יש חץ לכל חדר אחר.":arrow.spot?"לאן מוביל החץ?":"לחצו על הדלת או הפתח שרואים בתמונה. מוסיפים חץ רק למקום שבאמת מוביל לחדר."}</p>
  <div class="arrow-photo ${s.kind==="pano"?"wide":""}" dir="ltr"><div><img src="${source(s)}" alt="תמונת החדר" data-place>${s.spots.map(p=>pin(p,room(p.to)?.name||"חדר בלי שם")).join("")}${arrow.spot?pin(arrow.spot,"?",true):""}</div></div>
  ${arrow.spot?`<div class="office-actions">${free.map(x=>`<button class="button outline" type="button" data-act="target" data-id="${x.id}">${esc(x.name||`חדר ${scenes.indexOf(x)+1}`)}</button>`).join("")}</div>`:""}
  ${s.spots.length?`<div class="office-actions">${s.spots.map(p=>`<button class="button outline danger" type="button" data-act="unarrow" data-id="${p.to}">מחיקת החץ אל ${esc(room(p.to)?.name||"חדר בלי שם")}</button>`).join("")}</div>`:""}
  <div class="office-actions"><button class="button primary" type="button" data-act="arrows-done">סיום</button></div>`;
}

// ---------------- pictures ----------------
async function picture(url) {
  const image=new Image();
  image.src=url;
  try { await image.decode(); } catch { throw Error("אחת התמונות לא נטענה. בדקו את החיבור ונסו שוב."); }
  return image;
}
let worker=null, turn=0;
function estimate(pixels,width,height) {
  worker??=new Worker("/tour-depth.mjs?v=1",{type:"module"});
  const id=++turn;
  return new Promise((resolve,reject)=>{
    const done=()=>{worker?.removeEventListener("message",message);worker?.removeEventListener("error",failed);};
    const message=({data:d})=>{ if (d.id!==id) return; done(); d.error?reject(Error(d.error)):resolve(d); };
    const failed=()=>{ done(); worker?.terminate(); worker=null; reject(Error("worker")); };
    worker.addEventListener("message",message); worker.addEventListener("error",failed);
    worker.postMessage({id,width,height,pixels},[pixels.buffer]);
  });
}
async function addDepth(s) {
  const image=await picture(source(s)), w=image.naturalWidth, h=image.naturalHeight;
  // The model wants sides that divide by 14, and a short side near 518.
  const k=Math.min(518/Math.min(w,h),924/Math.max(w,h)), width=Math.max(14,Math.round(w*k/14)*14), height=Math.max(14,Math.round(h*k/14)*14);
  const canvas=document.createElement("canvas");
  canvas.width=width; canvas.height=height;
  const ctx=canvas.getContext("2d",{willReadFrequently:true});
  ctx.imageSmoothingQuality="high"; ctx.drawImage(image,0,0,width,height);
  const {map,near,far}=await estimate(ctx.getImageData(0,0,width,height).data,width,height);
  if (!(near>far*1.01)) return;
  const out=ctx.createImageData(width,height);
  for (let i=0;i<map.length;i++) { const v=Math.round(255*(map[i]-far)/(near-far)); out.data.set([v,v,v,255],i*4); }
  ctx.putImageData(out,0,0);
  const small=document.createElement("canvas"), ratio=Math.min(1,512/Math.max(width,height));
  small.width=Math.round(width*ratio); small.height=Math.round(height*ratio);
  small.getContext("2d").drawImage(canvas,0,0,small.width,small.height);
  const png=await new Promise(resolve=>small.toBlob(resolve,"image/png"));
  s.depth={file:(await api(`/${data.property.id}/files`,"POST",png)).id,near,far};
}
async function upload(files) {
  if (busy||!data) return;
  busy=true;
  const id=data.property.id; let bad=0, added=0;
  try {
    for (const [i,file] of files.entries()) {
      if (scenes.length>=MOST) { say(`אפשר לשמור עד ${MOST} תמונות בסיור.`,true); break; }
      say(`מעלה ${i+1} מתוך ${files.length}…`);
      let canvas;
      try { canvas=await renderPhoto(file,{corner:"auto",scale:.13,maxSide:4096}); } catch { bad++; continue; }
      const pano=canvas.width/canvas.height>1.7, jpeg=await canvasJpeg(canvas,.85);
      canvas.width=0; // iPhone frees canvas memory only this way
      const saved=await api(`/${id}/files`,"POST",jpeg);
      if (data?.property.id!==id) return;
      scenes.push(newScene({file:saved.id,kind:pano?"pano":"photo"})); added++;
    }
    if (bad) say(`${bad===1?"תמונה אחת לא נפתחה":`${bad} תמונות לא נפתחו`} בדפדפן הזה.`,true);
    else if (added) say("ההעלאה הסתיימה. תנו שם לכל חדר ושמרו.");
  } catch(error) { say(error.message,true); }
  finally { busy=false; if (added&&data?.property.id===id) changed(); }
}

async function save(publish) {
  const unnamed=scenes.find(s=>!s.name.trim());
  if (unnamed) { const input=view.querySelector(`[data-name="${unnamed.id}"]`); input.focus(); return say("חסר שם לאחד החדרים.",true); }
  busy=true;
  let flat=0;
  try {
    const todo=scenes.filter(s=>s.kind==="photo"&&!s.depth);
    for (const [i,s] of todo.entries()) {
      say(`מוסיף תלת־ממד: תמונה ${i+1} מתוך ${todo.length}.${worker?"":" בפעם הראשונה זה לוקח יותר זמן."}`);
      try { await addDepth(s); } catch(error) { console.error("tour_depth_failed",error); flat=todo.length-i; break; }
    }
    const sent=scenes.map(s=>({...s,name:s.name.trim()}));
    await api(`/${data.property.id}`,"PUT",{scenes:sent,published:publish});
    data.tour={published:publish,scenes:sent}; scenes=sent; published=publish; dirty=false;
    render();
    say((publish?"הסיור באוויר ✓":"נשמר כטיוטה ✓")+(flat?" חלק מהתמונות נשמרו בלי תלת־ממד. אפשר לשמור שוב כדי לנסות להוסיף.":""));
  } finally { busy=false; }
}

const move=(id,by)=>{ const i=scenes.findIndex(s=>s.id===id), [s]=scenes.splice(i,1); scenes.splice(i+by,0,s); changed(); };
const actions={
  add(id) { if (scenes.length>=MOST) return say(`אפשר לשמור עד ${MOST} תמונות בסיור.`,true); const label=data.photos.find(p=>p.id===id).label; scenes.push(newScene({media:id,name:ROOMS.includes(label)?label:""})); changed(); },
  remove(id) { scenes=scenes.filter(s=>s.id!==id).map(s=>({...s,spots:s.spots.filter(p=>p.to!==id)})); changed(); },
  up(id) { move(id,-1); }, down(id) { move(id,1); },
  arrows(id) { if (scenes.length<2) return say("כדי להוסיף חץ צריך לפחות שני חדרים בסיור.",true); arrow={id,spot:null}; drawArrows(); document.getElementById("arrow-dialog").showModal(); },
  target(id) { room(arrow.id).spots.push({to:id,...arrow.spot}); arrow.spot=null; dirty=true; drawArrows(); },
  unarrow(id) { const s=room(arrow.id); s.spots=s.spots.filter(p=>p.to!==id); dirty=true; drawArrows(); },
  "arrows-done"() { document.getElementById("arrow-dialog").close(); render(); },
  publish() { return save(true); }, draft() { return save(false); },
  async copy() { try { await navigator.clipboard.writeText(tourUrl()); say("הקישור הועתק ✓"); } catch { say("לא הצלחנו להעתיק. סמנו את הקישור והעתיקו אותו.",true); } },
  async delete() { if (!confirm("למחוק את הסיור? תמונות הנכס יישארו, ופנורמות שהועלו רק לסיור יימחקו.")) return; await api(`/${data.property.id}`,"DELETE"); dirty=false; await showTour(data.property.id); say("הסיור נמחק ✓"); },
};
view.addEventListener("click",async event=>{
  if (event.target.matches("[data-place]")) { // the photo is always read left to right
    const s=room(arrow.id), box=event.target.getBoundingClientRect();
    if (s.spots.length>=Math.min(8,scenes.length-1)) return;
    arrow.spot={u:(event.clientX-box.left)/box.width,v:(event.clientY-box.top)/box.height};
    const scroll=view.querySelector(".arrow-photo").scrollLeft;
    drawArrows(); view.querySelector(".arrow-photo").scrollLeft=scroll; return;
  }
  const button=event.target.closest("[data-act]");
  if (!button) return;
  if (busy) return say("עוד רגע, הפעולה הקודמת עדיין רצה.");
  button.disabled=true;
  try { await actions[button.dataset.act](button.dataset.id); } catch(error) { say(error.message,true); }
  button.disabled=false;
});
view.addEventListener("input",event=>{ const id=event.target.dataset.name; if (id) { room(id).name=event.target.value; dirty=true; } });
view.addEventListener("change",event=>{ if (event.target.name==="files") { const files=[...event.target.files]; event.target.value=""; upload(files); } });
view.addEventListener("dragover",event=>{ if (event.target.closest(".scout-drop")) event.preventDefault(); });
view.addEventListener("drop",event=>{ if (!event.target.closest(".scout-drop")) return; event.preventDefault(); upload([...event.dataTransfer.files]); });
view.addEventListener("keydown",event=>{ if (event.target.classList.contains("scout-drop")&&(event.key==="Enter"||event.key===" ")) { event.preventDefault(); event.target.querySelector("input").click(); } });
window.addEventListener("beforeunload",event=>{ if (busy||dirty) event.preventDefault(); });

let shown="";
async function show() {
  const id=route();
  if (dirty&&id!==shown&&!confirm("יש שינויים שלא נשמרו. לצאת בלי לשמור?")) { history.replaceState(null,"",`#${shown}`); return; }
  dirty=false; shown=id;
  try { await (id?showTour(id):showProperties()); } catch(error) { say(error.message,true); }
}
window.addEventListener("hashchange",()=>{ if (!busy) say(""); show(); });
show();
