// Virtual tours: one per property. The office arranges them at /office/tours, clients open /tour/<property>.
// A scene is a photo of the property that is approved for the site, or a file uploaded for the tour only
// (usually a phone panorama). The depth map of a photo is made in the office browser (dist/tour-depth.mjs).
import {brandContacts} from "../dist/brand.mjs";
import {featureNames} from "./model.mjs";

const MAX_FILE=6*1024*1024;
export const MAX_SCENES=30;
const MAX_FILES=120;
const KEEP_UNUSED=24*3600000; // a file uploaded in another tab may not be saved in a tour yet
const ID="([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})";
const LIVE="('active','negotiation')";

const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
const problem=(status,error)=>reply({error},status);
const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const number=new Intl.NumberFormat("he-IL");
const all=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
const first=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const share=value=>typeof value==="number"&&value>=0&&value<=1?Math.round(value*10000)/10000:null;
const isId=value=>typeof value==="string"&&new RegExp(`^${ID}$`).test(value);

const publicPhotos=(db,propertyId)=>all(db,"SELECT id,label FROM office_media WHERE property_id=? AND public_photo=1 ORDER BY created_at,id",propertyId);
const tourFiles=(db,propertyId)=>all(db,"SELECT * FROM property_tour_files WHERE property_id=?",propertyId);

// Checks what the browser sent and keeps only known fields. Returns {scenes} or {error}.
export function cleanScenes(input,photoIds,fileIds) {
  if (!Array.isArray(input)||input.length>MAX_SCENES) return {error:`אפשר לשמור עד ${MAX_SCENES} תמונות בסיור.`};
  const ids=new Set(input.map(s=>s?.id));
  if (ids.size!==input.length) return {error:"נתוני הסיור אינם תקינים."};
  const scenes=[];
  for (const s of input) {
    const name=typeof s?.name==="string"?s.name.replace(/\s+/g," ").trim().slice(0,40):"";
    if (!name) return {error:"יש לתת שם לכל חדר."};
    const media=photoIds.has(s.media)?s.media:null, file=!media&&fileIds.has(s.file)?s.file:null;
    if (!isId(s.id)||!media&&!file) return {error:"אחת התמונות כבר לא נמצאת בנכס. רעננו את הדף."};
    const scene={id:s.id,...(media?{media}:{file}),name,kind:s.kind==="pano"?"pano":"photo",look:share(s.look)??.5,spots:[]};
    const d=s.depth;
    if (scene.kind==="photo"&&d&&fileIds.has(d.file)&&d.far>0&&d.near>d.far&&d.near<=10) scene.depth={file:d.file,near:d.near,far:d.far};
    for (const spot of Array.isArray(s.spots)?s.spots.slice(0,8):[]) {
      const u=share(spot?.u), v=share(spot?.v);
      if (u!==null&&v!==null&&spot.to!==s.id&&ids.has(spot.to)) scene.spots.push({to:spot.to,u,v});
    }
    scenes.push(scene);
  }
  return {scenes};
}

// Photos may leave the site after the tour was saved: such rooms, and the arrows to them, are left out.
export function usableScenes(scenes,photoIds) {
  const kept=scenes.filter(s=>!s.media||photoIds.has(s.media)), ids=new Set(kept.map(s=>s.id));
  return kept.map(s=>({...s,spots:s.spots.filter(spot=>ids.has(spot.to))}));
}
const usedFiles=scenes=>new Set(scenes.flatMap(s=>[s.file,s.depth?.file]).filter(Boolean));

async function removeFiles(env,files) {
  for (const file of files) {
    await env.DB.prepare("DELETE FROM property_tour_files WHERE id=?").bind(file.id).run();
    await env.BUCKET.delete(file.object_key).catch(error=>console.error("tour_file_delete_failed",error?.message));
  }
}

async function addFile(request,env,propertyId) {
  if ((await first(env.DB,"SELECT count(*) AS n FROM property_tour_files WHERE property_id=?",propertyId)).n>=MAX_FILES) return problem(409,"נשמרו יותר מדי קבצים לסיור הזה. שמרו את הסיור ונסו שוב מחר.");
  if (Number(request.headers.get("content-length"))>MAX_FILE) return problem(413,"התמונה גדולה מדי.");
  const bytes=new Uint8Array(await request.arrayBuffer());
  if (bytes.length>MAX_FILE) return problem(413,"התמונה גדולה מדי.");
  const mime=bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff?"image/jpeg":[0x89,0x50,0x4e,0x47].every((b,i)=>bytes[i]===b)?"image/png":"";
  if (!mime) return problem(415,"הקובץ אינו תמונה תקינה.");
  const id=crypto.randomUUID(), key=`tours/${propertyId}/${id}`;
  await env.BUCKET.put(key,bytes,{httpMetadata:{contentType:mime}});
  try { await env.DB.prepare("INSERT INTO property_tour_files (id,property_id,object_key,mime,created_at) VALUES (?,?,?,?,?)").bind(id,propertyId,key,mime,new Date().toISOString()).run(); }
  catch(error) { await env.BUCKET.delete(key); throw error; }
  return reply({id},201);
}

async function serveFile(env,file,cache) {
  const object=file&&await env.BUCKET.get(file.object_key);
  return object?new Response(object.body,{headers:{"Content-Type":file.mime,"Cache-Control":cache,"X-Content-Type-Options":"nosniff"}}):problem(404,"הקובץ לא נמצא.");
}

// /api/office/tours...  (the caller checked that this is the office)
export async function officeTours(request,env,path) {
  const db=env.DB, method=request.method, rest=path.slice("/api/office/tours".length);
  if (!rest&&method==="GET") return reply({properties:await all(db,`SELECT p.id,p.title,p.town,p.status,t.published,t.property_id IS NOT NULL AS has_tour,
    (SELECT count(*) FROM office_media m WHERE m.property_id=p.id AND m.public_photo=1) AS photos,
    (SELECT id FROM office_media m WHERE m.property_id=p.id AND m.public_photo=1 ORDER BY m.created_at,m.id LIMIT 1) AS cover
    FROM office_properties p LEFT JOIN property_tours t ON t.property_id=p.id WHERE p.status IN ('active','negotiation','draft','pending') ORDER BY p.status IN ${LIVE} DESC,p.updated_at DESC`)});
  const file=rest.match(new RegExp(`^/file/${ID}$`));
  if (file&&method==="GET") return serveFile(env,await first(db,"SELECT * FROM property_tour_files WHERE id=?",file[1]),"private, max-age=86400");
  const one=rest.match(new RegExp(`^/${ID}(/files)?$`));
  if (!one) return problem(404,"הכתובת לא נמצאה.");
  const property=await first(db,"SELECT id,title,town,status FROM office_properties WHERE id=?",one[1]);
  if (!property) return problem(404,"הנכס לא נמצא.");
  if (one[2]) return method==="POST"?addFile(request,env,property.id):problem(405,"הפעולה אינה זמינה.");
  const [photos,files]=await Promise.all([publicPhotos(db,property.id),tourFiles(db,property.id)]);
  const photoIds=new Set(photos.map(p=>p.id));
  if (method==="GET") {
    const tour=await first(db,"SELECT * FROM property_tours WHERE property_id=?",property.id);
    return reply({property:{...property,live:["active","negotiation"].includes(property.status)},photos,tour:tour?{published:Boolean(tour.published),scenes:usableScenes(JSON.parse(tour.scenes_json),photoIds)}:null});
  }
  if (method==="PUT") {
    const data=await request.json().catch(()=>null);
    const {scenes,error}=cleanScenes(data?.scenes,photoIds,new Set(files.map(f=>f.id)));
    if (error) return problem(400,error);
    if (data.published&&!scenes.length) return problem(400,"בוחרים לפחות תמונה אחת לסיור.");
    const at=new Date().toISOString();
    await db.batch([
      db.prepare("INSERT INTO property_tours (property_id,scenes_json,published,created_at,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(property_id) DO UPDATE SET scenes_json=excluded.scenes_json,published=excluded.published,updated_at=excluded.updated_at")
        .bind(property.id,JSON.stringify(scenes),data.published?1:0,at,at),
      db.prepare("INSERT INTO office_audit (id,actor,action,entity_id,at) VALUES (?,?,?,?,?)").bind(crypto.randomUUID(),"office-owner",data.published?"tour.published":"tour.saved",property.id,at),
    ]);
    const used=usedFiles(scenes), before=new Date(Date.now()-KEEP_UNUSED).toISOString();
    await removeFiles(env,files.filter(f=>!used.has(f.id)&&f.created_at<before));
    return reply({ok:true});
  }
  if (method==="DELETE") {
    await db.batch([db.prepare("DELETE FROM property_tours WHERE property_id=?").bind(property.id),
      db.prepare("INSERT INTO office_audit (id,actor,action,entity_id,at) VALUES (?,?,?,?,?)").bind(crypto.randomUUID(),"office-owner","tour.deleted",property.id,new Date().toISOString())]);
    await removeFiles(env,files);
    return reply({ok:true});
  }
  return problem(405,"הפעולה אינה זמינה.");
}

// A file is public only while a published tour of a listed property shows it.
export async function tourMedia(env,id) {
  const file=await first(env.DB,`SELECT f.*,t.scenes_json FROM property_tour_files f JOIN property_tours t ON t.property_id=f.property_id AND t.published=1
    JOIN office_properties p ON p.id=f.property_id AND p.status IN ${LIVE} WHERE f.id=?`,id);
  return serveFile(env,file&&usedFiles(JSON.parse(file.scenes_json)).has(id)?file:null,"public, max-age=3600");
}

export async function hasTour(db,propertyId,photoIds) {
  const tour=await first(db,"SELECT scenes_json FROM property_tours WHERE property_id=? AND published=1",propertyId);
  return Boolean(tour)&&usableScenes(JSON.parse(tour.scenes_json),photoIds).length>0;
}

// The page clients see. In a preview the office also sees a tour, or a property, that is not public yet.
export async function tourPage(env,propertyId,origin,{preview=false}={}) {
  const row=await first(env.DB,`SELECT p.id,p.title,p.town,p.neighborhood,p.deal,p.price,p.rooms,p.area,p.specs_json,t.scenes_json FROM office_properties p
    JOIN property_tours t ON t.property_id=p.id WHERE p.id=? ${preview?"":`AND t.published=1 AND p.status IN ${LIVE}`}`,propertyId);
  const scenes=row?usableScenes(JSON.parse(row.scenes_json),new Set((await publicPhotos(env.DB,propertyId)).map(p=>p.id))):[];
  const headers={"Content-Type":"text/html; charset=utf-8","Cache-Control":"private, no-store","X-Robots-Tag":"noindex, nofollow"};
  if (!scenes.length) return new Response("הסיור אינו זמין.",{status:404,headers:{...headers,"Content-Type":"text/plain; charset=utf-8"}});
  const fileUrl=id=>preview?`/api/office/tours/file/${id}`:`/tour-media/${id}`;
  const src=s=>s.media?`/listing-media/${s.media}`:fileUrl(s.file);
  // An unlisted property's photos are not served at /listing-media, so the preview reads them through the office.
  const photo=s=>preview&&s.media?`/api/office/tours/photo/${s.media}`:src(s);
  const data=scenes.map(s=>({id:s.id,name:s.name,kind:s.kind,look:s.look,spots:s.spots,src:photo(s),depth:s.depth&&{map:fileUrl(s.depth.file),near:s.depth.near,far:s.depth.far}}));
  const specs=JSON.parse(row.specs_json);
  const price=`${number.format(row.price)} ₪${row.deal==="rent"?" לחודש":""}`;
  const floor=specs.floor==null?"":specs.floor===0?"קומת קרקע":`קומה ${specs.floor}${specs.floorCount?` מתוך ${specs.floorCount}`:""}`;
  const facts=[row.rooms&&`${row.rooms} חדרים`,row.area&&`${number.format(row.area)} מ״ר`,floor].filter(Boolean).join(", ");
  const amenities=Object.entries(featureNames).filter(([key])=>specs[key]===true).map(([,label])=>label).join(", ");
  const place=[row.neighborhood,row.town].filter(Boolean).join(", ");
  const listing=`${origin}/listing/${row.id}`;
  const message=encodeURIComponent(`שלום, ראיתי את הסיור הווירטואלי: ${row.title}, ${row.town}. אשמח לתאם ביקור.\n${listing}`);
  const cover=scenes.find(s=>s.media)||scenes[0];
  return new Response(`<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>סיור וירטואלי: ${esc(row.title)} | שפע נדל״ן גדרה</title>
<meta property="og:type" content="website"><meta property="og:site_name" content="שפע נדל״ן גדרה"><meta property="og:locale" content="he_IL"><meta property="og:title" content="סיור וירטואלי: ${esc(row.title)}"><meta property="og:description" content="${esc([place,facts,price].join(" · "))}"><meta property="og:image" content="${esc(origin+src(cover))}">
<link rel="icon" href="/media/shefa-round.webp" type="image/webp"><link rel="stylesheet" href="/tour.css?v=1"><script type="module" src="/tour.mjs?v=1"></script></head>
<body class="tour"><h1 class="sr-only">סיור וירטואלי: ${esc(row.title)}</h1>
<main id="stage" tabindex="0" role="group" aria-label="תמונת החדר. חצים ימינה ושמאלה להסתכלות מסביב, חצים למעלה ולמטה כדי להתקרב ולהתרחק">
<canvas id="cv" aria-hidden="true"></canvas>
<div class="tour-top"><img src="/media/shefa-round.webp" width="46" height="46" alt=""><p><strong>${esc(row.title)}</strong><span>${preview?"תצוגה מקדימה למשרד":"שפע נדל״ן גדרה"}</span></p><button type="button" id="play" aria-pressed="false">סיור אוטומטי</button></div>
<div id="spots"></div><p id="hint">טוען את הסיור…</p><p id="room" aria-live="polite"></p><button type="button" id="back" hidden>צעד אחורה</button></main>
<nav id="rooms" aria-label="חדרים"></nav>
<footer><p><b>${esc(price)}</b>${esc(facts)}</p><div class="acts"><button type="button" class="btn" id="more">פרטי הנכס</button><a class="btn go" href="https://wa.me/${brandContacts[0].tel.slice(1)}?text=${message}" target="_blank" rel="noopener">תיאום ביקור</a></div></footer>
<dialog id="info" aria-labelledby="info-title"><h2 id="info-title">${esc(row.title)}</h2>
<dl><dt>מיקום</dt><dd>${esc(place)}</dd><dt>מחיר</dt><dd>${esc(price)}</dd>${facts?`<dt>פרטים</dt><dd>${esc(facts)}</dd>`:""}${amenities?`<dt>בנכס</dt><dd>${esc(amenities)}</dd>`:""}</dl>
<p>ביקורים בתיאום מראש: ${brandContacts.map(c=>`${c.name} <a href="tel:${c.tel}"><bdi>${c.display}</bdi></a>`).join(", ")}</p>
<p class="small">מתווכים מורשים: שרל וילדורף, רישיון <bdi>30826114</bdi>. רועי וילדורף, רישיון <bdi>3211578</bdi>. העומק בסיור מחושב מהתמונות ואינו מדידה.</p>
<a class="btn go" href="/listing/${row.id}">לדף הנכס המלא</a><button type="button" class="btn" id="close">חזרה לסיור</button></dialog>
<script type="application/json" id="tour-data">${JSON.stringify(data).replace(/</g,"\\u003c")}</script></body></html>`,{headers});
}

// A photo of the property for the office preview, also when the property is not listed yet.
export async function officePhoto(env,id) {
  const media=await first(env.DB,"SELECT object_key,mime FROM office_media WHERE id=? AND public_photo=1",id);
  return serveFile(env,media,"private, max-age=3600");
}

export function toursPage() {
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>סיורים וירטואליים | שפע נדל״ן</title><link rel="icon" href="/media/shefa-round.webp" type="image/webp">
<link rel="stylesheet" href="/styles.css?v=12"><link rel="stylesheet" href="/office.css?v=16"><link rel="stylesheet" href="/scout.css?v=1"><link rel="stylesheet" href="/photos.css?v=2"><link rel="stylesheet" href="/tours.css?v=1"><script type="module" src="/tours.mjs?v=1"></script></head>
<body class="office-app scout-app"><a class="skip" href="#tours-main">דילוג לתוכן הראשי</a>
<header class="scout-top"><a class="office-brand" href="/office"><img src="/media/shefa-round.webp" width="40" height="40" alt=""><span><strong>שפע נדל״ן</strong><small>חזרה לניהול המשרד</small></span></a></header>
<main id="tours-main" class="scout-main" tabindex="-1"><p id="scout-status" role="status" aria-live="polite"></p><div id="tours-view"></div></main></body></html>`;
}
