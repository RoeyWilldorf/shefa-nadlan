// Photo folders (/office/photos): one folder per property, holding photos that the browser already
// enhanced and stamped with the office logo (dist/photo-enhance.mjs). The original never reaches the server.
// The full JPEG is one object in BUCKET; the small preview sits in D1 so a photo costs a single KV write.

const MAX_PHOTO=6*1024*1024;
const MAX_THUMB=80*1024;
export const MAX_PHOTOS=60;
const ID="([0-9a-f-]{36})";

const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
const problem=(status,error)=>reply({error},status);
const text=(value,max)=>typeof value==="string"?value.replace(/\s+/g," ").trim().slice(0,max):"";
const isJpeg=bytes=>bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff;
const all=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
const first=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const audit=(db,action,id,at)=>db.prepare("INSERT INTO office_audit (id,actor,action,entity_id,at) VALUES (?,?,?,?,?)").bind(crypto.randomUUID(),"office-owner",action,id,at);

function base64(bytes) {
  let out="";
  for (let i=0;i<bytes.length;i+=24576) out+=String.fromCharCode(...bytes.subarray(i,i+24576));
  return btoa(out);
}

async function folderInput(db,data) {
  const name=text(data?.name,90);
  if (!name) return {error:"יש לתת שם לתיקייה."};
  const propertyId=data.propertyId||null;
  if (propertyId&&!(typeof propertyId==="string"&&await first(db,"SELECT id FROM office_properties WHERE id=?",propertyId))) return {error:"הנכס לא נמצא."};
  return {name,propertyId};
}

// A photo that was added to the website shares its stored object with office_media, so the object stays.
async function removeObjects(env,keys) {
  for (const key of keys) {
    if (await first(env.DB,"SELECT id FROM office_media WHERE object_key=?",key)) continue;
    await env.BUCKET.delete(key).catch(error=>console.error("photo_delete_failed",error?.message));
  }
}

async function addPhoto(request,env,folderId) {
  const {count}=await first(env.DB,"SELECT count(*) AS count FROM folder_photos WHERE folder_id=?",folderId);
  if (count>=MAX_PHOTOS) return problem(409,`אפשר לשמור עד ${MAX_PHOTOS} תמונות בתיקייה.`);
  if (Number(request.headers.get("content-length"))>MAX_PHOTO+MAX_THUMB+4096) return problem(413,"התמונה גדולה מדי.");
  const form=await request.formData().catch(()=>null);
  const photo=form?.get("photo"), thumb=form?.get("thumb");
  if (typeof photo?.arrayBuffer!=="function"||typeof thumb?.arrayBuffer!=="function") return problem(400,"לא התקבלה תמונה.");
  if (photo.size>MAX_PHOTO||thumb.size>MAX_THUMB) return problem(413,"התמונה גדולה מדי.");
  const bytes=new Uint8Array(await photo.arrayBuffer()), small=new Uint8Array(await thumb.arrayBuffer());
  if (!isJpeg(bytes)||!isJpeg(small)) return problem(415,"הקובץ אינו תמונת JPG תקינה.");
  const id=crypto.randomUUID(), key=`photos/${folderId}/${id}`, at=new Date().toISOString();
  const name=text(form.get("name"),110)||"תמונה";
  await env.BUCKET.put(key,bytes,{httpMetadata:{contentType:"image/jpeg"}});
  try {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO folder_photos (id,folder_id,object_key,name,bytes,created_at) VALUES (?,?,?,?,?,?)").bind(id,folderId,key,name,bytes.length,at),
      env.DB.prepare("INSERT INTO folder_photo_thumbs (photo_id,jpeg) VALUES (?,?)").bind(id,base64(small)),
      env.DB.prepare("UPDATE photo_folders SET updated_at=? WHERE id=?").bind(at,folderId),
    ]);
  } catch(error) { await env.BUCKET.delete(key); throw error; }
  return reply({id,name,bytes:bytes.length,published:0},201);
}

async function photoFile(env,id,small) {
  const photo=await first(env.DB,"SELECT p.object_key,t.jpeg FROM folder_photos p LEFT JOIN folder_photo_thumbs t ON t.photo_id=p.id WHERE p.id=?",id);
  if (!photo) return problem(404,"התמונה לא נמצאה.");
  const headers={"Content-Type":"image/jpeg","Cache-Control":"private, max-age=86400","X-Content-Type-Options":"nosniff"};
  if (small&&photo.jpeg) return new Response(Uint8Array.from(atob(photo.jpeg),c=>c.charCodeAt(0)),{headers});
  const object=await env.BUCKET.get(photo.object_key);
  return object?new Response(object.body,{headers}):problem(404,"התמונה לא נמצאה.");
}

// Adds folder photos to the linked property, approved for the public catalog. Photos already there are skipped.
async function publish(env,folder,data) {
  if (!folder.property_id) return problem(409,"יש לשייך את התיקייה לנכס לפני ההוספה לאתר.");
  const wanted=new Set(Array.isArray(data?.photos)?data.photos:[]);
  const photos=(await all(env.DB,`SELECT * FROM folder_photos WHERE folder_id=? AND object_key NOT IN (SELECT object_key FROM office_media) ORDER BY created_at,id`,folder.id)).filter(p=>wanted.has(p.id));
  if (!photos.length) return reply({added:0});
  const start=Date.now();
  await env.DB.batch(photos.flatMap((p,i)=>{
    const id=crypto.randomUUID(), at=new Date(start+i).toISOString(); // the site shows photos by created_at
    return [env.DB.prepare("INSERT INTO office_media (id,property_id,object_key,label,mime,public_photo,created_at,already_branded) VALUES (?,?,?,?,'image/jpeg',1,?,1)").bind(id,folder.property_id,p.object_key,p.name,at),
      audit(env.DB,"media.uploaded",id,at)];
  }));
  return reply({added:photos.length,propertyId:folder.property_id});
}

export async function photoFolders(request,env,path,url) {
  const db=env.DB, method=request.method, rest=path.slice("/api/office/photos".length);
  const body=()=>request.json().catch(()=>null);
  const at=new Date().toISOString();
  if (!rest&&method==="GET") {
    const [folders,properties]=await Promise.all([
      all(db,`SELECT f.*,(SELECT count(*) FROM folder_photos p WHERE p.folder_id=f.id) AS photos,
        (SELECT id FROM folder_photos p WHERE p.folder_id=f.id ORDER BY created_at,id LIMIT 1) AS cover FROM photo_folders f ORDER BY f.updated_at DESC`),
      all(db,"SELECT id,title,town,status FROM office_properties ORDER BY updated_at DESC"),
    ]);
    return reply({folders,properties});
  }
  if (!rest&&method==="POST") {
    const input=await folderInput(db,await body());
    if (input.error) return problem(400,input.error);
    const id=crypto.randomUUID();
    await db.prepare("INSERT INTO photo_folders (id,name,property_id,created_at,updated_at) VALUES (?,?,?,?,?)").bind(id,input.name,input.propertyId,at,at).run();
    return reply({id},201);
  }
  const file=rest.match(new RegExp(`^/file/${ID}$`));
  if (file&&method==="GET") return photoFile(env,file[1],url.searchParams.has("small"));
  if (file&&method==="DELETE") {
    const photo=await first(db,"SELECT object_key FROM folder_photos WHERE id=?",file[1]);
    if (!photo) return problem(404,"התמונה לא נמצאה.");
    await db.batch([db.prepare("DELETE FROM folder_photo_thumbs WHERE photo_id=?").bind(file[1]),db.prepare("DELETE FROM folder_photos WHERE id=?").bind(file[1])]);
    await removeObjects(env,[photo.object_key]);
    return reply({ok:true});
  }
  const one=rest.match(new RegExp(`^/${ID}(/photos|/publish)?$`));
  if (!one) return problem(404,"הכתובת לא נמצאה.");
  const folder=await first(db,"SELECT * FROM photo_folders WHERE id=?",one[1]);
  if (!folder) return problem(404,"התיקייה לא נמצאה.");
  if (one[2]==="/photos"&&method==="POST") return addPhoto(request,env,folder.id);
  if (one[2]==="/publish"&&method==="POST") return publish(env,folder,await body());
  if (one[2]) return problem(405,"הפעולה אינה זמינה.");
  if (method==="GET") {
    const photos=await all(db,"SELECT id,name,bytes,EXISTS(SELECT 1 FROM office_media m WHERE m.object_key=p.object_key) AS published FROM folder_photos p WHERE folder_id=? ORDER BY created_at,id",folder.id);
    return reply({folder,photos});
  }
  if (method==="PUT") {
    const input=await folderInput(db,await body());
    if (input.error) return problem(400,input.error);
    await db.prepare("UPDATE photo_folders SET name=?,property_id=?,updated_at=? WHERE id=?").bind(input.name,input.propertyId,at,folder.id).run();
    return reply({ok:true});
  }
  if (method==="DELETE") {
    const photos=await all(db,"SELECT object_key FROM folder_photos WHERE folder_id=?",folder.id);
    await db.batch([
      db.prepare("DELETE FROM folder_photo_thumbs WHERE photo_id IN (SELECT id FROM folder_photos WHERE folder_id=?)").bind(folder.id),
      db.prepare("DELETE FROM folder_photos WHERE folder_id=?").bind(folder.id),
      db.prepare("DELETE FROM photo_folders WHERE id=?").bind(folder.id),
      audit(db,"photos.folder_deleted",folder.id,at),
    ]);
    await removeObjects(env,photos.map(p=>p.object_key));
    return reply({ok:true});
  }
  return problem(405,"הפעולה אינה זמינה.");
}

export function photosPage() {
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>תמונות נכסים | שפע נדל״ן</title><link rel="icon" href="/media/shefa-round.webp" type="image/webp">
<link rel="stylesheet" href="/styles.css?v=12"><link rel="stylesheet" href="/office.css?v=16"><link rel="stylesheet" href="/scout.css?v=1"><link rel="stylesheet" href="/photos.css?v=1"><script type="module" src="/photos.mjs?v=2"></script></head>
<body class="office-app scout-app"><a class="skip" href="#photos-main">דילוג לתוכן הראשי</a>
<header class="scout-top"><a class="office-brand" href="/office"><img src="/media/shefa-round.webp" width="40" height="40" alt=""><span><strong>שפע נדל״ן</strong><small>חזרה לניהול המשרד</small></span></a></header>
<main id="photos-main" class="scout-main" tabindex="-1"><p id="scout-status" role="status" aria-live="polite"></p><div id="photos-view"></div></main></body></html>`;
}
