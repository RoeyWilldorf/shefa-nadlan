// Office page /office/photos: a folder per property. Every photo is enhanced and stamped with the
// office logo in the browser, and only the finished picture is uploaded.
import {brandCorners} from "./brand.mjs";
import {renderPhoto,canvasJpeg} from "./photo-enhance.mjs?v=2";
import {zipStore} from "./zip-store.mjs";

const view=document.getElementById("photos-view");
const status=document.getElementById("scout-status");
const API="/api/office/photos";
const OPTIONS_KEY="shefa-photo-options";
const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const say=(text,error=false)=>{status.textContent=text;status.classList.toggle("scout-error",error);};
const countText=n=>n===1?"תמונה אחת":`${n} תמונות`;
const fileUrl=(id,small)=>`${API}/file/${id}${small?"?small":""}`;

async function api(path="",method="GET",body) {
  const form=body instanceof FormData;
  const response=await fetch(API+path,{method,credentials:"same-origin",...(body?{body:form?body:JSON.stringify(body),headers:form?{}:{"Content-Type":"application/json"}}:{})});
  if (response.status===403) throw Object.assign(Error("החיבור למשרד הסתיים. היכנסו שוב בלשונית אחרת ונסו שוב."),{stop:true});
  const data=await response.json().catch(()=>({}));
  if (!response.ok) throw Object.assign(Error(data.error||"הפעולה נכשלה. נסו שוב."),{stop:response.status===409});
  return data;
}

let options={watermark:true,corner:"bottom-right"};
try { options={...options,...JSON.parse(localStorage.getItem(OPTIONS_KEY)||"{}")}; } catch {}

let properties=[], current=null, selected=new Set(), failed=[], busy=false, shareFiles=null;
const propertyOptions=chosen=>`<option value="">ללא שיוך</option>`+properties.map(p=>`<option value="${esc(p.id)}" ${p.id===chosen?"selected":""}>${esc(p.title)} · ${esc(p.town)}</option>`).join("");

// ---------------- all folders ----------------
async function showFolders() {
  current=null;
  const data=await api();
  properties=data.properties;
  view.innerHTML=`<h1>תמונות נכסים</h1>
  <p>פותחים תיקייה לכל נכס ומעלים אליה תמונות. כל תמונה משתפרת ומקבלת את הלוגו של המשרד לפני השמירה.</p>
  <form class="folder-new" id="new-folder"><div class="scout-fields">
    <label class="field"><span>שם התיקייה</span><input name="name" maxlength="90" required placeholder="לדוגמה: הרצל 12, גדרה"></label>
    <label class="field"><span>נכס במערכת (לא חובה)</span><select name="propertyId">${propertyOptions("")}</select></label>
    <button class="button primary" type="submit">פתיחת תיקייה</button></div></form>
  ${data.folders.length?`<ul class="folder-grid">${data.folders.map(f=>`<li><a class="folder-card" href="#${f.id}"><span class="folder-cover">${f.cover?`<img src="${fileUrl(f.cover,true)}" alt="" loading="lazy">`:"📁"}</span><strong>${esc(f.name)}</strong><small>${f.photos?countText(f.photos):"תיקייה ריקה"}</small></a></li>`).join("")}</ul>`
    :`<p class="scout-empty">עדיין אין תיקיות. תנו שם לנכס הראשון ופתחו לו תיקייה.</p>`}`;
}

// ---------------- one folder ----------------
async function showFolder(id) {
  const [data,all]=await Promise.all([api(`/${id}`),properties.length?null:api()]);
  if (all) properties=all.properties;
  if (location.hash.slice(1)!==id) return;
  if (current?.folder.id!==id) { selected=new Set(); failed=[]; }
  current=data; shareFiles=null;
  renderFolder();
}

function renderFolder() {
  const {folder,photos}=current;
  view.innerHTML=`<p><a href="#">→ כל התיקיות</a></p><h1>📁 ${esc(folder.name)}</h1>
  <label class="scout-drop" tabindex="0"><input type="file" accept="image/*" multiple hidden name="files"><b>📷 הוספת תמונות</b><span>אפשר לבחור כמה בבת אחת או לגרור לכאן</span></label>
  <div class="scout-fields">
    <label class="office-check"><input type="checkbox" name="watermark" ${options.watermark?"checked":""}> לוגו שקוף גם במרכז התמונה (מקשה על חיתוך הלוגו)</label>
    <label class="field"><span>מיקום הלוגו בפינה</span><select name="corner">${Object.entries(brandCorners).map(([k,v])=>`<option value="${k}" ${k===options.corner?"selected":""}>${v}</option>`).join("")}</select></label>
  </div>
  <p class="office-small">ההגדרות חלות על תמונות חדשות. נשמרת רק התמונה עם הלוגו, לכן כדאי לשמור את המקור אצלכם.</p>
  <div id="upload-state">${uploadState()}</div>
  <div class="studio-grid">${photos.map(p=>`<figure class="photo-pick"><label><input type="checkbox" data-pick="${p.id}" aria-label="בחירת ${esc(p.name)}" ${selected.has(p.id)?"checked":""}></label>${p.published?`<span class="on-site">בנכס</span>`:""}<a href="${fileUrl(p.id)}" target="_blank" rel="noopener"><img src="${fileUrl(p.id,true)}" alt="${esc(p.name)}" loading="lazy"></a></figure>`).join("")}</div>
  ${photos.length?`<div class="photo-bar" id="photo-bar">${bar()}</div>`:`<p class="scout-empty">התיקייה ריקה.</p>`}
  <details class="scout-manual"><summary>שם התיקייה, שיוך לנכס ומחיקה</summary><form id="edit-folder"><div class="scout-fields">
    <label class="field"><span>שם התיקייה</span><input name="name" maxlength="90" required value="${esc(folder.name)}"></label>
    <label class="field"><span>נכס במערכת</span><select name="propertyId">${propertyOptions(folder.property_id)}</select></label></div>
    <div class="office-actions"><button class="button primary" type="submit">שמירה</button><button class="button outline danger" type="button" data-act="delete-folder">מחיקת התיקייה</button></div></form></details>`;
}
// Actions work on the ticked photos, or on the whole folder when nothing is ticked.
const chosen=()=>selected.size?current.photos.filter(p=>selected.has(p.id)):current.photos;
function bar() {
  const what=selected.size?`(${selected.size})`:"(הכל)";
  return `<button class="button primary" type="button" data-act="zip">הורדה ${what}</button>
    ${navigator.canShare?`<button class="button outline" type="button" data-act="share">${shareFiles?"מוכן, לחצו לשיתוף":`שיתוף ${what}`}</button>`:""}
    <button class="button outline" type="button" data-act="publish">הוספה לנכס באתר ${what}</button>
    ${selected.size?`<button class="button outline danger" type="button" data-act="delete">מחיקה ${what}</button><button class="button outline" type="button" data-act="none">ביטול הבחירה</button>`:""}`;
}
const redrawBar=()=>{const node=document.getElementById("photo-bar");if(node)node.innerHTML=bar();};
const uploadState=()=>failed.length?`<div class="photo-failed" role="alert"><b>${countText(failed.length)} לא ${failed.length===1?"נשמרה":"נשמרו"}:</b> ${failed.map(f=>`${esc(f.file.name)} (${esc(f.reason)})`).join(", ")}<div class="office-actions"><button class="button outline" type="button" data-act="retry">ניסיון נוסף</button></div></div>`:"";

// ---------------- upload: enhance, stamp, save (one at a time, so a phone keeps up) ----------------
async function finished(file) {
  let canvas;
  try { canvas=await renderPhoto(file,{corner:options.corner,scale:.15,watermark:options.watermark?.2:0}); }
  catch { throw Error("הדפדפן לא מצליח לפתוח את הקובץ"); }
  const photo=await canvasJpeg(canvas);
  const small=document.createElement("canvas"), ratio=Math.min(1,440/Math.max(canvas.width,canvas.height));
  small.width=Math.round(canvas.width*ratio); small.height=Math.round(canvas.height*ratio);
  const ctx=small.getContext("2d"); ctx.imageSmoothingQuality="high"; ctx.drawImage(canvas,0,0,small.width,small.height);
  const thumb=await canvasJpeg(small,.75);
  canvas.width=small.width=0; // iPhone frees canvas memory only this way
  return {photo,thumb};
}
async function upload(files) {
  if (busy||!current) return;
  const folderId=current.folder.id, list=[...files];
  if (!list.length) return;
  busy=true; failed=[];
  const here=()=>current?.folder.id===folderId;
  let done=0, stop="";
  for (const file of list) {
    const node=here()&&document.getElementById("upload-state");
    if (node) node.innerHTML=`<progress class="photo-progress" max="${list.length}" value="${done}"></progress>`;
    done++;
    if (stop) { failed.push({file,reason:stop}); continue; }
    say(`משפר ומוסיף לוגו: תמונה ${done} מתוך ${list.length}`);
    try {
      const {photo,thumb}=await finished(file);
      const form=new FormData();
      form.set("photo",photo,"photo.jpg"); form.set("thumb",thumb,"thumb.jpg"); form.set("name",file.name.replace(/\.[^.]+$/,""));
      await api(`/${folderId}/photos`,"POST",form);
    } catch(error) {
      const reason=error instanceof TypeError?"אין חיבור לאינטרנט":error.message;
      failed.push({file,reason});
      if (error.stop) stop=reason;
    }
  }
  busy=false;
  const saved=list.length-failed.length;
  say(saved?`${countText(saved)} ${saved===1?"נשמרה":"נשמרו"} עם לוגו ✓`:"אף תמונה לא נשמרה.",!saved);
  if (here()) await showFolder(folderId); else failed=[];
}

// ---------------- actions ----------------
async function loadFiles(photos) {
  const files=[];
  for (const [i,p] of photos.entries()) {
    say(`מכין ${i+1} מתוך ${photos.length}…`);
    const response=await fetch(fileUrl(p.id),{credentials:"same-origin"});
    if (!response.ok) throw Error("לא הצלחנו לטעון את אחת התמונות.");
    files.push(new File([await response.blob()],`shefa-${String(i+1).padStart(2,"0")}.jpg`,{type:"image/jpeg"}));
  }
  say("");
  return files;
}
function save(blob,name) {
  const link=document.createElement("a");
  link.href=URL.createObjectURL(blob); link.download=name; link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),10000);
}
const actions={
  async zip() {
    const files=await loadFiles(chosen());
    if (files.length===1) return save(files[0],files[0].name);
    save(await zipStore(files),`${current.folder.name.replace(/[\\/:*?"<>|]/g,"-")}.zip`);
  },
  async share() {
    const files=shareFiles||await loadFiles(chosen());
    shareFiles=null;
    if (!navigator.canShare({files})) return say("אי אפשר לשתף כל כך הרבה תמונות יחד. סמנו פחות תמונות או השתמשו בהורדה.",true);
    try { await navigator.share({files}); }
    catch(error) {
      // Loading took longer than the browser allows after a click: keep the files and ask for one more click.
      if (error.name==="NotAllowedError") { shareFiles=files; say("התמונות מוכנות. לחצו שוב על כפתור השיתוף."); }
      else if (error.name!=="AbortError") throw error;
    }
    redrawBar();
  },
  async publish() {
    if (!current.folder.property_id) { view.querySelector("details").open=true; view.querySelector("#edit-folder select").focus(); return say("קודם בוחרים לאיזה נכס התיקייה שייכת, ושומרים.",true); }
    const photos=chosen().filter(p=>!p.published);
    if (!photos.length) return say("התמונות האלה כבר נמצאות בנכס.");
    const name=properties.find(p=>p.id===current.folder.property_id)?.title||"הנכס";
    if (!confirm(`להוסיף ${countText(photos.length)} ל"${name}"? אם הנכס פעיל, זה יופיע באתר מיד.`)) return;
    const {added}=await api(`/${current.folder.id}/publish`,"POST",{photos:photos.map(p=>p.id)});
    selected.clear(); await showFolder(current.folder.id); say(`${countText(added)} ${added===1?"נוספה":"נוספו"} לנכס ✓`);
  },
  async delete() {
    const ids=[...selected];
    if (!confirm(`למחוק ${countText(ids.length)} מהתיקייה? אי אפשר לשחזר.`)) return;
    try { for (const id of ids) { await api(`/file/${id}`,"DELETE"); selected.delete(id); } }
    finally { await showFolder(current.folder.id); }
    say("נמחק ✓");
  },
  async "delete-folder"() {
    if (!confirm(`למחוק את התיקייה "${current.folder.name}" עם ${countText(current.photos.length)}? אי אפשר לשחזר. תמונות שכבר נוספו לנכס יישארו בו.`)) return;
    await api(`/${current.folder.id}`,"DELETE");
    history.replaceState(null,"",location.pathname); await showFolders(); say("התיקייה נמחקה ✓");
  },
  none() { selected.clear(); shareFiles=null; renderFolder(); },
  retry() { return upload(failed.map(f=>f.file)); },
};

view.addEventListener("click",async event=>{
  const button=event.target.closest("[data-act]");
  if (!button) return;
  if (busy) return say("עוד רגע, התמונות עדיין נשמרות.");
  button.disabled=true;
  try { await actions[button.dataset.act](); } catch(error) { say(error.message,true); }
  button.disabled=false;
});
view.addEventListener("submit",async event=>{
  event.preventDefault();
  const form=event.target, input=Object.fromEntries(new FormData(form)), button=form.querySelector("[type=submit]");
  button.disabled=true;
  try {
    if (form.id==="new-folder") location.hash=(await api("","POST",input)).id;
    else { await api(`/${current.folder.id}`,"PUT",input); await showFolder(current.folder.id); say("נשמר ✓"); }
  } catch(error) { say(error.message,true); }
  button.disabled=false;
});
// Picking an existing property names the folder after it.
view.addEventListener("change",event=>{
  const {name,value,checked,dataset,form}=event.target;
  if (name==="files") { const files=[...event.target.files]; event.target.value=""; upload(files); }
  else if (name==="watermark"||name==="corner") { options[name]=name==="corner"?value:checked; try { localStorage.setItem(OPTIONS_KEY,JSON.stringify(options)); } catch {} }
  else if (dataset.pick) { selected[checked?"add":"delete"](dataset.pick); shareFiles=null; redrawBar(); }
  else if (name==="propertyId"&&form.id==="new-folder"&&value&&!form.elements.name.value.trim()) form.elements.name.value=properties.find(p=>p.id===value).title.slice(0,90);
});
view.addEventListener("dragover",event=>{ if (event.target.closest(".scout-drop")) event.preventDefault(); });
view.addEventListener("drop",event=>{ if (!event.target.closest(".scout-drop")) return; event.preventDefault(); upload([...event.dataTransfer.files]); });
view.addEventListener("keydown",event=>{ if (event.target.classList.contains("scout-drop")&&(event.key==="Enter"||event.key===" ")) { event.preventDefault(); event.target.querySelector("input").click(); } });
window.addEventListener("beforeunload",event=>{ if (busy) event.preventDefault(); });

async function show() {
  const id=location.hash.slice(1);
  try { await (id?showFolder(id):showFolders()); } catch(error) { say(error.message,true); }
}
window.addEventListener("hashchange",()=>{ if (!busy) say(""); show(); });
show();
