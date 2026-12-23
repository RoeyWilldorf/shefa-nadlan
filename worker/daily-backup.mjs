// Automatic daily backup of the office data (clients, properties, tasks, deals...) and restoring from it.
//   dailyBackup   - runs from the 30-minute cron: the first run of each day (Israel time) saves that day's copy,
//                   so a failed attempt is retried half an hour later
//   backupAlert   - runs from the morning cron: emails the office if today's copy is missing
//   officeBackups - the office API behind the "גיבויים" screen
// Copies hold clients' private details. They are kept only in the private KV namespace FILES, under keys no
// public route reads, and are erased automatically after KEEP_DAYS.
import {officeSnapshot} from "./office-backup.mjs";
import {sendEmail} from "./site-notify.mjs";

export const KEEP_DAYS=90;
const PREFIX="backups/";
const NAME=/^\d{4}-\d{2}-\d{2}(-before-restore-\d{9})?$/;
const CHUNK=700000; // bytes of JSON per bound value (D1 allows 2 MB)
const encoder=new TextEncoder();
const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
export const israelDay=date=>new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Jerusalem",year:"numeric",month:"2-digit",day:"2-digit"}).format(date);

async function save(env,name,at) {
  const snapshot=await officeSnapshot(env.DB,at), count=table=>snapshot.tables[table].length;
  await env.FILES.put(PREFIX+name,JSON.stringify(snapshot),{expirationTtl:KEEP_DAYS*86400,
    metadata:{at,properties:count("office_properties"),clients:count("office_contacts"),leads:count("office_leads")}});
}
async function exists(env,name) {
  return (await env.FILES.list({prefix:PREFIX+name})).keys.some(key=>key.name===PREFIX+name);
}

export async function dailyBackup(env,now=new Date()) {
  if (!env.DB||!env.FILES) return false;
  const day=israelDay(now);
  if (await exists(env,day)) return false;
  await save(env,day,now.toISOString());
  return true;
}

export async function backupAlert(env,origin,now=new Date()) {
  if (!env.DB||!env.FILES||await exists(env,israelDay(now))) return false;
  return sendEmail(env,"הגיבוי היומי של המשרד לא נשמר",`<div dir="rtl" style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6">
    <p>הגיבוי האוטומטי של הלקוחות והנכסים לא נשמר היום. המערכת ממשיכה לנסות כל חצי שעה.</p>
    <p>אפשר לבדוק ולהוריד עותק ידני ב<a href="${origin}/office#backups">מסך הגיבויים</a>.</p></div>`);
}

// Records people edit go back to their saved values. Everything else (price history, signed forms, activity log,
// people who asked not to be contacted) only gets back rows that are missing, so nothing is erased.
// Photo folders and conversations stay as they are: photo files are not in the backup, and a conversation
// that was deleted should stay deleted.
const EDITED={office_properties:["id"],office_contacts:["id"],office_leads:["id"],office_work:["id"],office_marketing:["property_id","channel"],
  office_comparables:["id"],office_visit_settings:["id"],office_prospects:["id"],office_deals:["id"],scout_listings:["token"]};
// Someone who asked not to be contacted stays that way, and only a listing nobody handled takes its saved contact details.
const GUARD={office_prospects:"office_prospects.stage<>'optout'",scout_listings:"scout_listings.stage='new' AND scout_listings.contacted_at IS NULL"};
const SKIPPED=new Set(["photo_folders","folder_photos","office_threads","office_messages"]);

function chunks(rows) {
  const parts=[];
  let part=[], size=0;
  for (const row of rows) {
    const json=JSON.stringify(row), bytes=encoder.encode(json).length;
    if (part.length&&size+bytes>CHUNK) { parts.push(`[${part.join(",")}]`);part=[];size=0; }
    part.push(json);size+=bytes+1;
  }
  if (part.length) parts.push(`[${part.join(",")}]`);
  return parts;
}

// One D1 batch, so a restore either succeeds completely or changes nothing.
export async function restoreSnapshot(db,snapshot,at) {
  if (snapshot?.version!==1||!snapshot.tables) throw Error("unsupported_snapshot");
  const statements=[], counted=[];
  for (const [table,saved] of Object.entries(snapshot.tables)) {
    // First messages come back, so nobody gets a second one. Replies belong to their conversation.
    const rows=table==="office_outbox"?saved.filter(row=>row.kind!=="reply"):saved;
    if (SKIPPED.has(table)||!rows.length) continue;
    const columns=Object.keys(rows[0]), keys=EDITED[table];
    if (![table,...columns].every(name=>/^[a-z_]+$/.test(name))) throw Error("unsupported_snapshot");
    const values=columns.map(name=>`json_extract(value,'$.${name}')`).join(",");
    for (const json of chunks(rows)) {
      const add=(sql,...rest)=>statements.push(db.prepare(sql).bind(json,...rest));
      if (!keys) { add(`INSERT OR IGNORE INTO ${table} (${columns.join(",")}) SELECT ${values} FROM json_each(?) WHERE true`);continue; }
      if (table==="office_properties") {
        // A price or status that goes back is itself a change, and is written to the property's history.
        const changed=`FROM json_each(?1) JOIN office_properties p ON p.id=json_extract(value,'$.id') WHERE p.price<>json_extract(value,'$.price')`;
        add(`INSERT INTO property_prices (property_id,version,price,recorded_at) SELECT p.id,p.version+1,json_extract(value,'$.price'),?2 ${changed}`,at);
        add(`INSERT INTO office_property_changes (property_id,version,old_status,new_status,old_price,new_price,reason,actor,at)
          SELECT p.id,p.version+1,p.status,json_extract(value,'$.status'),p.price,json_extract(value,'$.price'),'שחזור מגיבוי','office-owner',?2
          ${changed} OR p.status<>json_extract(value,'$.status')`,at);
      }
      // Tours are checked for overlaps row by row, even against their own current row: release the ones that changed
      // before the saved times return, and pass over the ones that didn't.
      if (table==="office_work") add(`UPDATE office_work SET status='cancelled' WHERE kind='tour' AND status='open' AND EXISTS (SELECT 1 FROM json_each(?)
        WHERE json_extract(value,'$.id')=office_work.id AND json_extract(value,'$.updated_at')<>office_work.updated_at)`);
      const edited=columns.filter(name=>!keys.includes(name)&&name!=="version");
      const set=edited.map(name=>`${name}=excluded.${name}`);
      // The version only moves forward, so a form left open on the newer record can't overwrite the restored one.
      if (columns.includes("version")) set.push(`version=${table}.version+1`);
      const differs=edited.map(name=>`${table}.${name} IS NOT excluded.${name}`).join(" OR ");
      const source=table==="office_work"?"NOT EXISTS (SELECT 1 FROM office_work w WHERE w.id=json_extract(value,'$.id') AND w.updated_at=json_extract(value,'$.updated_at'))":"true";
      counted.push(statements.length);
      add(`INSERT INTO ${table} (${columns.join(",")}) SELECT ${values} FROM json_each(?) WHERE ${source}
        ON CONFLICT(${keys.join(",")}) DO UPDATE SET ${set.join(",")} WHERE (${differs})${GUARD[table]?` AND ${GUARD[table]}`:""}`);
    }
  }
  statements.push(db.prepare("INSERT INTO office_audit (id,actor,action,entity_id,at) VALUES (?,'office-owner','backup.restored',?,?)").bind(crypto.randomUUID(),snapshot.createdAt,at));
  const results=await db.batch(statements);
  return counted.reduce((sum,index)=>sum+(results[index].meta?.changes??0),0);
}

export async function officeBackups(request,env,path,now=new Date()) {
  if (!env.DB||!env.FILES) return reply({error:"האחסון של הגיבויים לא מחובר."},503);
  const [name,action]=path.slice("/api/office/backups".length).split("/").filter(Boolean);
  const method=request.method;
  if (!name&&method==="GET") {
    const {keys}=await env.FILES.list({prefix:PREFIX});
    return reply({keepDays:KEEP_DAYS,today:israelDay(now),backups:keys.map(key=>({name:key.name.slice(PREFIX.length),...key.metadata})).sort((a,b)=>b.at.localeCompare(a.at))});
  }
  if (!NAME.test(name??"")) return reply({error:"הגיבוי לא נמצא."},404);
  const body=await env.FILES.get(PREFIX+name);
  if (!body) return reply({error:"הגיבוי לא נמצא."},404);
  if (!action&&method==="GET") return new Response(body,{headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"private, no-store",
    "Content-Disposition":`attachment; filename=shefa-backup-${name}.json`}});
  if (action==="restore"&&method==="POST") {
    const at=now.toISOString(), before=`${israelDay(now)}-before-restore-${at.slice(11,23).replace(/\D/g,"")}`;
    await save(env,before,at); // the way back, if the wrong day was chosen
    try { return reply({restored:await restoreSnapshot(env.DB,JSON.parse(body),at),before}); }
    catch(error) {
      console.error("restore_failed",error?.message);
      return reply({error:String(error?.message).includes("schedule_conflict")
        ?"סיור שנקבע אחרי הגיבוי חופף לסיור שחוזר ממנו. בטלו או הזיזו את הסיור החדש ונסו שוב. שום נתון לא השתנה."
        :"השחזור לא הושלם, ושום נתון לא השתנה."},409);
    }
  }
  return reply({error:"הפעולה לא נמצאה."},404);
}
