// Facebook groups (/office/groups): the office's list of groups by area, and a record of which property
// was posted where. Facebook has no API for posting to groups (removed April 2024), so a person posts:
// the page copies the text and opens the group. Nothing here contacts Facebook.
import {groupUrl} from "../dist/group-post.mjs";
import {catalog,groupRules,CHECKED} from "./group-catalog.mjs";

const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
const problem=(status,error)=>reply({error},status);
const text=(value,max)=>typeof value==="string"?value.replace(/\s+/g," ").trim().slice(0,max):"";
const ID="([0-9a-f-]{36})";
const LIVE="('active','negotiation')";

function groupInput(data) {
  const url=groupUrl(data?.url), name=text(data?.name,90);
  if (!url) return {error:"הקישור לא נראה כמו קישור לקבוצת פייסבוק. הוא צריך להכיל facebook.com/groups או facebook.com/share/g."};
  if (!name) return {error:"צריך לכתוב את שם הקבוצה."};
  const towns=[...new Set((Array.isArray(data.towns)?data.towns:[]).map(t=>text(t,70)).filter(Boolean))].slice(0,40);
  if (!towns.length&&data.everywhere!==true) return {error:"צריך לסמן לפחות יישוב אחד, או ״כל האזורים״."};
  return {url,name,towns:JSON.stringify(towns),deal:["sale","rent"].includes(data.deal)?data.deal:"",note:text(data.note,300)};
}

export async function facebookGroups(request,env,path) {
  const db=env.DB, method=request.method, rest=path.slice("/api/office/groups".length), at=new Date().toISOString();
  const all=async(sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
  const first=(sql,...args)=>db.prepare(sql).bind(...args).first();
  const body=()=>request.json().catch(()=>null);

  if (!rest&&method==="GET") {
    const [groups,properties,posts]=await Promise.all([
      all("SELECT * FROM facebook_groups ORDER BY name"),
      all(`SELECT p.*,(SELECT id FROM office_media m WHERE m.property_id=p.id AND m.public_photo=1 AND m.mime LIKE 'image/%' ORDER BY m.created_at,m.id LIMIT 1) AS cover
        FROM office_properties p WHERE p.status IN ${LIVE} ORDER BY p.updated_at DESC`),
      all("SELECT id,group_id,property_id,max(at) AS at FROM facebook_group_posts GROUP BY group_id,property_id"),
    ]);
    // Owner details and the exact address stay out: this page writes public posts.
    const known=new Set(groups.map(g=>g.url));
    return reply({posts,checked:CHECKED,groups:groups.map(({towns_json,...g})=>({...g,towns:JSON.parse(towns_json),rules:groupRules(g.url)})),
      suggested:catalog.filter(g=>!known.has(g.url)).map(({id,name,url,towns,deal,note,joined})=>({id,name,url,towns,deal,note,joined,rules:groupRules(url)})),
      properties:properties.map(p=>({id:p.id,title:p.title,town:p.town,neighborhood:p.neighborhood,deal:p.deal,type:p.property_type,price:p.price,rooms:p.rooms,area:p.area,description:p.description,specs:JSON.parse(p.specs_json||"{}"),cover:p.cover}))});
  }
  // Groups from the checked list: one by its id, or every group the office's account is already a member of.
  if (rest==="/suggested"&&method==="POST") {
    const {id}=await body()??{}, chosen=catalog.filter(g=>id?g.id===id:g.joined);
    if (!chosen.length) return problem(404,"הקבוצה לא נמצאה.");
    const insert=db.prepare("INSERT OR IGNORE INTO facebook_groups (id,name,url,towns_json,deal,note,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)");
    await db.batch(chosen.map(g=>insert.bind(crypto.randomUUID(),g.name,g.url,JSON.stringify(g.towns),g.deal,g.note,at,at)));
    return reply({ok:true},201);
  }
  if (!rest&&method==="POST"||method==="PUT"&&new RegExp(`^/${ID}$`).test(rest)) {
    const input=groupInput(await body()), id=rest.slice(1);
    if (input.error) return problem(400,input.error);
    const twin=await first("SELECT id,name FROM facebook_groups WHERE url=?",input.url);
    if (twin&&twin.id!==id) return problem(409,`הקבוצה הזו כבר ברשימה, בשם ״${twin.name}״.`);
    const values=[input.name,input.url,input.towns,input.deal,input.note,at];
    if (id) {
      const {meta}=await db.prepare("UPDATE facebook_groups SET name=?,url=?,towns_json=?,deal=?,note=?,updated_at=? WHERE id=?").bind(...values,id).run();
      return meta?.changes===0?problem(404,"הקבוצה לא נמצאה."):reply({id});
    }
    const fresh=crypto.randomUUID();
    await db.prepare("INSERT INTO facebook_groups (name,url,towns_json,deal,note,updated_at,id,created_at) VALUES (?,?,?,?,?,?,?,?)").bind(...values,fresh,at).run();
    return reply({id:fresh},201);
  }
  const group=rest.match(new RegExp(`^/${ID}$`));
  if (group&&method==="DELETE") {
    await db.batch([db.prepare("DELETE FROM facebook_group_posts WHERE group_id=?").bind(group[1]),db.prepare("DELETE FROM facebook_groups WHERE id=?").bind(group[1])]);
    return reply({ok:true});
  }
  const photos=rest.match(new RegExp(`^/photos/${ID}$`));
  if (photos&&method==="GET") {
    // The property's public photos, then photos that are only in its folder. All of them carry the logo.
    const [onSite,inFolder]=await Promise.all([
      all("SELECT id,object_key FROM office_media WHERE property_id=? AND public_photo=1 AND mime LIKE 'image/%' ORDER BY created_at,id",photos[1]),
      all("SELECT p.id,p.object_key FROM folder_photos p JOIN photo_folders f ON f.id=p.folder_id WHERE f.property_id=? ORDER BY p.created_at,p.id",photos[1]),
    ]);
    const known=new Set(onSite.map(p=>p.object_key));
    return reply({photos:[...onSite.map(p=>({id:p.id,url:`/listing-media/${p.id}`,small:`/listing-media/${p.id}`})),
      ...inFolder.filter(p=>!known.has(p.object_key)).map(p=>({id:p.id,url:`/api/office/photos/file/${p.id}`,small:`/api/office/photos/file/${p.id}?small`}))]});
  }
  if (rest==="/posts"&&method==="POST") {
    const data=await body(), groupId=text(data?.groupId,36), propertyId=text(data?.propertyId,36);
    if (!await first("SELECT id FROM facebook_groups WHERE id=?",groupId)||!await first("SELECT id FROM office_properties WHERE id=?",propertyId)) return problem(404,"הקבוצה או הנכס לא נמצאו.");
    // A second press, or the same mark from the other phone, is one post.
    const recent=await first("SELECT id,at FROM facebook_group_posts WHERE group_id=? AND property_id=? AND at>? ORDER BY at DESC",groupId,propertyId,new Date(Date.now()-3600000).toISOString());
    if (recent) return reply({post:{...recent,group_id:groupId,property_id:propertyId}});
    const id=crypto.randomUUID();
    await db.prepare("INSERT INTO facebook_group_posts (id,group_id,property_id,at) VALUES (?,?,?,?)").bind(id,groupId,propertyId,at).run();
    return reply({post:{id,group_id:groupId,property_id:propertyId,at}},201);
  }
  const post=rest.match(new RegExp(`^/posts/${ID}$`));
  if (post&&method==="DELETE") {
    await db.prepare("DELETE FROM facebook_group_posts WHERE id=?").bind(post[1]).run();
    return reply({ok:true});
  }
  return problem(404,"הכתובת לא נמצאה.");
}

export function groupsPage() {
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>קבוצות פייסבוק | שפע נדל״ן</title><link rel="icon" href="/media/shefa-round.webp" type="image/webp">
<link rel="stylesheet" href="/styles.css?v=12"><link rel="stylesheet" href="/office.css?v=16"><link rel="stylesheet" href="/scout.css?v=2"><link rel="stylesheet" href="/groups.css?v=2"><script type="module" src="/groups.mjs?v=2"></script></head>
<body class="office-app scout-app"><a class="skip" href="#groups-main">דילוג לתוכן הראשי</a>
<header class="scout-top"><a class="office-brand" href="/office"><img src="/media/shefa-round.webp" width="40" height="40" alt=""><span><strong>שפע נדל״ן</strong><small>חזרה לניהול המשרד</small></span></a>
<nav class="scout-tabs" aria-label="קבוצות פייסבוק"><a href="#" data-tab="post">📣 פרסום נכס</a><a href="#groups" data-tab="groups">👥 הקבוצות שלי</a><a href="#join" data-tab="join">➕ להצטרף</a></nav></header>
<main id="groups-main" class="scout-main groups-main" tabindex="-1"><p id="scout-status" role="status" aria-live="polite"></p><div id="groups-view"></div></main></body></html>`;
}
