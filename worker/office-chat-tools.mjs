// What the office chat can do ("המשרד בתוך הצ'אט", /office/chat).
//
// Two kinds of tools:
//   * Reading tools look things up in the office database and return data to the model.
//   * Card tools NEVER change or send anything. They return a card that is shown in the chat, and only the
//     person's click runs it, through the same office endpoints the regular screens use.
// Phone numbers and e-mail addresses are removed from everything the model reads (hideContacts); the
// WhatsApp card gets the number here on the server and passes it only to the office's own browser.
import {matchProperty,propertyStates,leadStates,intents,channels,featureNames,supportedTypes,idPattern} from "./model.mjs";
import {scoutStages,waNumber} from "./site-scout.mjs";
import {socialStatus} from "./site-social.mjs";
import {FOLLOWUP_DAYS,listingLink,sourceName} from "../dist/scout-message.mjs";
import {teamSummary} from "./office-team-state.mjs";
import {estimatePurchase} from "../dist/tax.mjs";
import {withBrandContacts} from "../dist/brand.mjs";

const nis=value=>new Intl.NumberFormat("he-IL").format(Math.round(value||0));
const GONE_DAYS=3;
export class ToolError extends Error {}
const fail=message=>{throw new ToolError(message);};

// ---------- values from the model ----------
const text=(value,max=200)=>typeof value==="string"?value.trim().slice(0,max):"";
const need=(value,max,name)=>text(value,max)||fail(`חסר ערך: ${name}.`);
function number(value,name,{min=0,max=1e9}={}) {
  if (value===undefined||value===null||value==="") return null;
  const n=Number(value);
  if (!Number.isFinite(n)||n<min||n>max) fail(`ערך לא תקין: ${name}.`);
  return n;
}
const one=(set,value,name)=>typeof value==="string"&&Object.hasOwn(set,value)?value:fail(`ערך לא תקין: ${name}. אפשרויות: ${Object.keys(set).join(", ")}.`);
const DEALS={sale:"מכירה",rent:"השכרה"};
const dealOrNull=value=>value?one(DEALS,value,"deal"):null;
const id=(value,name)=>idPattern.test(value||"")?value:fail(`מזהה לא תקין: ${name}. יש להשתמש במזהה שהתקבל מחיפוש.`);

export function hideContacts(value) {
  return String(value)
    .replace(/(?<!\w)(?<![0-9a-f]-)(?:\+?972[-\s]?|0)(?:5\d|7\d|[23489])[-\s]?\d{3}[-\s]?\d{4}(?!\w)/g,"[טלפון שמור במערכת]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g,"[מייל שמור במערכת]");
}

// ---------- Israel time ----------
const zone="Asia/Jerusalem";
export const israelTime=(date=new Date())=>new Intl.DateTimeFormat("he-IL",{timeZone:zone,weekday:"long",day:"numeric",month:"numeric",year:"numeric",hour:"2-digit",minute:"2-digit"}).format(new Date(date));
export const israelDay=(date=new Date())=>new Intl.DateTimeFormat("en-CA",{timeZone:zone}).format(new Date(date));
export function fromIsrael(local) {
  const m=/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(String(local||""));
  if (!m) fail("שעה לא תקינה. הפורמט: YYYY-MM-DDTHH:MM לפי שעון ישראל.");
  const guess=new Date(`${m[1]}T${m[2]}:00Z`);
  if (!Number.isFinite(+guess)||guess.toISOString().slice(0,10)!==m[1]) fail("תאריך לא תקין.");
  const offsetAt=date=>{
    const name=new Intl.DateTimeFormat("en",{timeZone:zone,timeZoneName:"longOffset"}).formatToParts(date).find(p=>p.type==="timeZoneName").value;
    const o=/GMT([+-])(\d{2}):(\d{2})/.exec(name);
    return o?(o[1]==="-"?-1:1)*(Number(o[2])*60+Number(o[3])):0;
  };
  const first=new Date(+guess-offsetAt(guess)*60000);
  return new Date(+guess-offsetAt(first)*60000);
}

// ---------- database helpers ----------
const rows=async(db,sql,...params)=>(await db.prepare(sql).bind(...params).all()).results;
const first=(db,sql,...params)=>db.prepare(sql).bind(...params).first();
const parse=value=>{try{return JSON.parse(value||"{}");}catch{return {};}};
// D1 refuses LIKE patterns above 50 bytes, and a Hebrew letter takes two.
const like=value=>`%${value.slice(0,20).replace(/[\\%_]/g,"")}%`;
const LIVE="('active','negotiation')";
const leadSql="SELECT l.*,c.name,c.phone FROM office_leads l JOIN office_contacts c ON c.id=l.contact_id";

const propertyRow=p=>({property_id:p.id,title:p.title,town:p.town,neighborhood:p.neighborhood||undefined,deal:p.deal,type:p.property_type,price:p.price,
  rooms:p.rooms??undefined,area_sqm:p.area??undefined,status:propertyStates[p.status]});
const clientRow=l=>{
  const profile=parse(l.profile_json);
  return {client_id:l.id,name:l.name,wants:intents[l.intent],stage:leadStates[l.stage],source:l.source,agent:l.assigned_to||undefined,property_id:l.property_id||undefined,
    town:profile.town||undefined,budget:profile.budget||undefined,min_rooms:profile.rooms||undefined,min_area:profile.area||undefined,property_type:profile.propertyType||undefined,
    must_have:profile.features?.length?profile.features.map(f=>featureNames[f]||f):undefined,created:israelDay(l.created_at),updated:israelDay(l.updated_at)};
};
const listingRow=l=>({listing_token:l.token,source:sourceName(l),deal:l.deal,type:l.kind||undefined,town:l.city,neighborhood:l.neighborhood||undefined,street:l.street||undefined,rooms:l.rooms??undefined,
  area_sqm:l.area??undefined,floor:l.floor??undefined,price:l.price??undefined,price_before:l.price_changed_at&&l.prev_price>l.price?l.prev_price:undefined,owner_name:l.owner_name||undefined,
  first_seen:israelDay(l.first_seen),posted:l.posted_at?String(l.posted_at).slice(0,10):undefined,outreach:scoutStages[l.stage],owner_phone_saved:Boolean(l.phone),link:listingLink(l)||undefined});

async function property(db,value) {
  const row=await first(db,"SELECT * FROM office_properties WHERE id=?",id(value,"property_id"));
  return row||fail("הנכס לא נמצא במערכת.");
}
async function client(db,value) {
  const row=await first(db,`${leadSql} WHERE l.id=?`,id(value,"client_id"));
  return row||fail("הלקוח לא נמצא במערכת.");
}

// ---------- matching ----------
export const leadDeal=(lead,linked)=>["rent"].includes(lead.intent)?"rent":["buy","invest"].includes(lead.intent)?"sale":linked||null;
// How well a home fits what a client wants. null = not worth showing. "gaps" are the compromises to mention.
export function fit(want,home) {
  if (want.deal&&want.deal!==home.deal) return null;
  const good=[],gaps=[];
  let score=20;
  if (want.town) { if (want.town.trim()===home.town.trim()) {score+=25;good.push("ביישוב המבוקש");} else gaps.push(`ב${home.town} ולא ב${want.town}`); }
  if (want.budget&&home.price) {
    const over=home.price/want.budget-1;
    if (over<=0) {score+=25;good.push("בתקציב");}
    else if (over<=.12) {score+=8;gaps.push(`${Math.max(1,Math.round(over*100))}% מעל התקציב`);}
    else return null;
  }
  if (want.rooms) {
    if (!home.rooms) gaps.push("מספר החדרים לא ידוע");
    else if (home.rooms>=want.rooms) {score+=15;good.push("מספיק חדרים");}
    else if (home.rooms>=want.rooms-1) gaps.push(`${home.rooms} חדרים במקום ${want.rooms}`);
    else return null;
  }
  if (want.area) {
    if (!home.area) gaps.push("השטח לא ידוע");
    else if (home.area>=want.area) {score+=10;good.push("שטח מתאים");}
    else if (home.area>=want.area*.85) gaps.push(`${home.area} מ״ר במקום ${want.area}`);
    else return null;
  }
  if (want.type&&home.type) { if (home.type.includes(want.type)||want.type.includes(home.type)) score+=5; else gaps.push(`סוג הנכס: ${home.type}`); }
  for (const key of want.features||[]) {
    if (home.specs?.[key]===true) score+=3;
    else gaps.push(home.specs?`${home.specs[key]===false?"אין":"לא צוין"} ${featureNames[key]||key}`:`לבדוק: ${featureNames[key]||key}`);
  }
  return gaps.length>3?null:{score:score-gaps.length*6,good,gaps};
}
const wantOf=(lead,linkedDeal)=>{const p=parse(lead.profile_json);return {deal:leadDeal(lead,linkedDeal),town:p.town,budget:p.budget,rooms:p.rooms,area:p.area,type:p.propertyType,features:p.features};};
const homeOf=p=>({deal:p.deal,town:p.town,price:p.price,rooms:p.rooms,area:p.area,type:p.property_type,specs:parse(p.specs_json)});
const privateHome=l=>({deal:l.deal,town:l.city,price:l.price,rooms:l.rooms,area:l.area,type:l.kind});

export function median(list) {
  const values=list.filter(v=>Number.isFinite(v)&&v>0).sort((a,b)=>a-b);
  if (!values.length) return null;
  const mid=values.length>>1;
  return Math.round(values.length%2?values[mid]:(values[mid-1]+values[mid])/2);
}
const seenSince=()=>new Date(Date.now()-GONE_DAYS*86400000).toISOString();

// ---------- the tools ----------
const S=(description,extra={})=>({type:"string",description,...extra});
const N=description=>({type:"number",description});
const deal=S("sale = מכירה, rent = השכרה",{enum:["sale","rent"]});
const propertyId=S("property_id של נכס במשרד, כפי שהתקבל מכלי אחר");
const clientId=S("client_id של לקוח, כפי שהתקבל מכלי אחר");
const tool=(name,label,description,properties,required,run)=>({name,label,description,input_schema:{type:"object",properties,required,additionalProperties:false},run});

const card=(data,note)=>({card:data,result:{shown:true,note:note||"הכרטיס מוצג למשתמש. שום דבר עוד לא נשמר ולא נשלח, זה יקרה רק אם המשתמש ילחץ על הכפתור בכרטיס."}});

export const TOOLS=[
  tool("office_overview","מצב המשרד","תמונת מצב של המשרד: נכסים פעילים, פניות חדשות שמחכות לטיפול, הפגישות של היום ומחר, משימות פתוחות ונכסים פרטיים חדשים. להתחלת יום או לשאלה 'מה יש לי היום'.",{},[],
    async({db,now})=>{
      const today=israelDay(now), start=fromIsrael(`${today}T00:00`).toISOString(), end=new Date(Date.parse(start)+2*86400000).toISOString();
      const [counts,leads,meetings,tasks,fresh]=await Promise.all([
        first(db,`SELECT (SELECT count(*) FROM office_properties WHERE status IN ${LIVE} AND deal='sale') for_sale,(SELECT count(*) FROM office_properties WHERE status IN ${LIVE} AND deal='rent') for_rent,
          (SELECT count(*) FROM office_properties WHERE status='draft') drafts,(SELECT count(*) FROM office_leads WHERE stage NOT IN ('closed','lost')) open_clients,
          (SELECT count(*) FROM office_leads WHERE stage='new') new_clients,(SELECT count(*) FROM office_work WHERE kind='task' AND status='open') open_tasks`),
        rows(db,`${leadSql} WHERE l.stage='new' ORDER BY l.created_at LIMIT 10`),
        rows(db,"SELECT * FROM office_work WHERE kind='tour' AND status='open' AND starts_at>=? AND starts_at<? ORDER BY starts_at",start,end),
        rows(db,"SELECT * FROM office_work WHERE kind='task' AND status='open' ORDER BY starts_at IS NULL, starts_at LIMIT 10"),
        first(db,"SELECT count(*) n FROM scout_listings WHERE ad_type='private' AND dup_of IS NULL AND baseline=0 AND first_seen>=?",new Date(+now-86400000).toISOString()),
      ]);
      const work=w=>({title:w.title,when:w.starts_at?israelTime(w.starts_at):undefined,agent:w.assigned_to||undefined,property_id:w.property_id||undefined,client_id:w.lead_id||undefined,late:w.kind==="task"&&w.starts_at&&w.starts_at<now.toISOString()||undefined});
      return {counts,waiting_clients:leads.map(clientRow),meetings_today_and_tomorrow:meetings.map(work),tasks:tasks.map(work),new_private_listings_last_24h:fresh?.n||0};
    }),

  tool("team_status","בדיקת הצוות","מצב העובדים הדיגיטליים: מי פועל, כמה פניות ופוסטים מחכים לאישור, ואילו שיחות עם לקוחות דורשות אדם. לשאלות על הצוות, על פניות אוטומטיות ועל מענה.",{},[],
    async({env})=>teamSummary(env)),

  tool("search_properties","חיפוש בנכסי המשרד","חיפוש בנכסים של המשרד (לא במודעות פרטיות). בלי פרמטרים מוחזרים הנכסים שעודכנו לאחרונה.",
    {query:S("מילים מהכותרת, השכונה, הכתובת או התיאור"),deal,town:S("יישוב"),max_price:N("מחיר מרבי"),min_rooms:N("מינימום חדרים"),status:S("ברירת המחדל: כל הסטטוסים חוץ מארכיון",{enum:Object.keys(propertyStates)})},[],
    async({db},a)=>{
      const where=[],params=[];
      const add=(sql,...values)=>{where.push(sql);params.push(...values);};
      if (text(a.query)) for (const word of text(a.query,80).split(/\s+/).slice(0,5)) add("(title||' '||town||' '||neighborhood||' '||description||' '||coalesce(json_extract(internal_json,'$.address'),'')) LIKE ?",like(word));
      if (dealOrNull(a.deal)) add("deal=?",a.deal);
      if (text(a.town)) add("town LIKE ?",like(text(a.town,60)));
      if (number(a.max_price,"max_price")) add("price<=?",number(a.max_price,"max_price"));
      if (number(a.min_rooms,"min_rooms")) add("rooms>=?",number(a.min_rooms,"min_rooms"));
      if (a.status) add("status=?",one(propertyStates,a.status,"status")); else add("status<>'archived'");
      const found=await rows(db,`SELECT * FROM office_properties WHERE ${where.join(" AND ")} ORDER BY status IN ${LIVE} DESC, updated_at DESC LIMIT 25`,...params);
      return {count:found.length,properties:found.map(propertyRow)};
    }),

  tool("get_property","פתיחת כרטיס נכס","כל הפרטים של נכס אחד במשרד: תיאור, מאפיינים, כתובת, בעלים, היסטוריית מחיר, מספר תמונות, נוסחי שיווק שמורים ועסקאות להשוואה. יש לקרוא לו לפני כתיבת תוכן על נכס.",{property_id:propertyId},["property_id"],
    async({db},a)=>{
      const p=await property(db,a.property_id), specs=parse(p.specs_json), internal=parse(p.internal_json);
      const [prices,photos,drafts,deals]=await Promise.all([
        rows(db,"SELECT price,recorded_at FROM property_prices WHERE property_id=? ORDER BY version DESC LIMIT 8",p.id),
        first(db,"SELECT count(*) total, coalesce(sum(public_photo),0) approved FROM office_media WHERE property_id=? AND mime LIKE 'image/%'",p.id),
        rows(db,"SELECT channel,title,body,status FROM office_marketing WHERE property_id=?",p.id),
        rows(db,"SELECT deal_date,price,area,rooms,area_label FROM office_comparables WHERE property_id=? AND archived_at IS NULL ORDER BY deal_date DESC LIMIT 12",p.id),
      ]);
      return {...propertyRow(p),description:p.description,floor:specs.floor??undefined,floors_in_building:specs.floorCount??undefined,extra_area:specs.additionalArea??undefined,lot_area:specs.lotArea??undefined,
        condition:specs.condition||undefined,available_on:specs.availableOn||undefined,
        has:Object.keys(featureNames).filter(k=>specs[k]===true).map(k=>featureNames[k]),has_not:Object.keys(featureNames).filter(k=>specs[k]===false).map(k=>featureNames[k]),
        internal_only:{address:internal.address||undefined,owner_name:internal.owner||undefined,owner_phone_saved:Boolean(internal.ownerPhone),agent:internal.agent||undefined,notes:internal.notes||undefined},
        price_history:prices.map(x=>({price:x.price,date:israelDay(x.recorded_at)})),photos:photos.total,photos_approved_for_marketing:photos.approved,
        saved_marketing:drafts,comparable_deals:deals,in_catalog_since:p.published_at?israelDay(p.published_at):undefined};
    }),

  tool("search_clients","חיפוש לקוחות","חיפוש לקוחות ופניות: קונים, שוכרים, מוכרים ומשכירים. בלי פרמטרים מוחזרים הלקוחות הפתוחים שעודכנו לאחרונה.",
    {name:S("שם הלקוח או חלק ממנו"),wants:S("מה הלקוח מחפש",{enum:Object.keys(intents)}),stage:S("שלב הטיפול",{enum:Object.keys(leadStates)}),town:S("יישוב מבוקש"),not_updated_days:N("רק לקוחות שלא טופלו כבר מספר ימים כזה")},[],
    async({db,now},a)=>{
      const where=[],params=[];
      const add=(sql,...values)=>{where.push(sql);params.push(...values);};
      if (text(a.name)) add("c.name LIKE ?",like(text(a.name,60)));
      if (a.wants) add("l.intent=?",one(intents,a.wants,"wants"));
      if (a.stage) add("l.stage=?",one(leadStates,a.stage,"stage")); else if (!text(a.name)) add("l.stage NOT IN ('closed','lost')");
      if (text(a.town)) add("json_extract(l.profile_json,'$.town') LIKE ?",like(text(a.town,60)));
      const days=number(a.not_updated_days,"not_updated_days",{max:3650});
      if (days) add("l.updated_at<?",new Date(+now-days*86400000).toISOString());
      const found=await rows(db,`${leadSql}${where.length?` WHERE ${where.join(" AND ")}`:""} ORDER BY l.updated_at DESC LIMIT 30`,...params);
      return {count:found.length,clients:found.map(clientRow)};
    }),

  tool("get_client","פתיחת כרטיס לקוח","הפרטים המלאים של לקוח: מה הוא מחפש, הודעות, תיעוד שיחות ופגישות.",{client_id:clientId},["client_id"],
    async({db},a)=>{
      const l=await client(db,a.client_id), profile=parse(l.profile_json);
      const [events,work]=await Promise.all([
        rows(db,"SELECT e.kind,e.summary,e.at FROM office_lead_events e JOIN office_leads x ON x.id=e.lead_id WHERE x.contact_id=? ORDER BY e.at DESC LIMIT 25",l.contact_id),
        rows(db,"SELECT w.title,w.kind,w.status,w.starts_at,w.property_id FROM office_work w JOIN office_leads x ON x.id=w.lead_id WHERE x.contact_id=? ORDER BY w.updated_at DESC LIMIT 15",l.contact_id),
      ]);
      return {...clientRow(l),message:profile.message||undefined,move_in:profile.moveIn||undefined,asked_to_visit:profile.selectedProperties,preferred_visit_day:profile.visitDay||undefined,
        history:events.map(e=>({date:israelDay(e.at),text:e.summary})),work:work.map(w=>({...w,starts_at:w.starts_at?israelTime(w.starts_at):undefined}))};
    }),

  tool("find_buyers","התאמת קונים לנכס","מתאים קונים או שוכרים: עובר על כל הלקוחות הפתוחים ומחזיר מי מתאים לנכס של המשרד, בציון ועם הפשרות שצריך לדבר עליהן.",{property_id:propertyId},["property_id"],
    async({db},a)=>{
      const p=await property(db,a.property_id), home=homeOf(p);
      const leads=await rows(db,`${leadSql} WHERE l.stage NOT IN ('closed','lost') AND l.intent IN ('buy','rent','invest','visit','general','returning') ORDER BY l.updated_at DESC LIMIT 1000`);
      const linked=Object.fromEntries((await rows(db,"SELECT id,deal FROM office_properties")).map(x=>[x.id,x.deal]));
      const asked=x=>x.property_id===p.id||(parse(x.profile_json).selectedProperties||[]).includes(p.id);
      const matches=leads.map(l=>{
        const want=wantOf(l,linked[l.property_id]);
        const match=want.deal?fit(want,home):null;
        const known=[want.town,want.budget,want.rooms].filter(Boolean).length;
        return match&&known?{client:clientRow(l),score:match.score,fits:match.good,compromises:match.gaps,full_match:Boolean(matchProperty({...l,profile:parse(l.profile_json)},{...p,specs:home.specs})),already_asked_about_it:asked(l)||undefined}:null;
      }).filter(Boolean).sort((x,y)=>y.score-x.score);
      return {property:propertyRow(p),checked_clients:leads.length,matches:matches.slice(0,15),more:Math.max(0,matches.length-15)};
    }),

  tool("find_properties_for_client","חיפוש נכסים ללקוח","מוצא נכסים שמתאימים ללקוח, גם מנכסי המשרד וגם ממודעות של בעלים פרטיים ביד2 ובמדלן. אפשר לתת client_id, או דרישות של לקוח שעוד לא במערכת.",
    {client_id:clientId,deal,town:S("יישוב"),budget:N("תקציב בשקלים (בשכירות: לחודש)"),rooms:N("מינימום חדרים"),area:N("מינימום מ״ר")},[],
    async({db},a)=>{
      let want={};
      if (a.client_id) {
        const l=await client(db,a.client_id);
        const linked=l.property_id?await first(db,"SELECT deal FROM office_properties WHERE id=?",l.property_id):null;
        want=wantOf(l,linked?.deal);
      }
      for (const [key,value] of Object.entries({deal:dealOrNull(a.deal),town:text(a.town,60),budget:number(a.budget,"budget"),rooms:number(a.rooms,"rooms"),area:number(a.area,"area")})) if (value) want[key]=value;
      if (!want.deal) fail("לא ידוע אם הלקוח מחפש לקנות או לשכור. יש לשאול את המשתמש ולהעביר deal.");
      const [own,ads]=await Promise.all([
        rows(db,`SELECT * FROM office_properties WHERE status IN ${LIVE} AND deal=?`,want.deal),
        rows(db,"SELECT * FROM scout_listings WHERE ad_type='private' AND dup_of IS NULL AND deal=? AND last_seen>=? AND stage NOT IN ('optout','not_relevant') ORDER BY first_seen DESC LIMIT 800",want.deal,seenSince()),
      ]);
      const rank=(list,home,view)=>list.map(x=>({x,match:fit(want,home(x))})).filter(m=>m.match).sort((m,n)=>n.match.score-m.match.score).slice(0,8).map(({x,match})=>({...view(x),score:match.score,fits:match.good,compromises:match.gaps}));
      return {looking_for:want,office_properties:rank(own,homeOf,propertyRow),private_owner_listings:rank(ads,privateHome,listingRow),
        note:"נכסים של בעלים פרטיים אינם בטיפול המשרד. לפני שמציעים אותם ללקוח צריך הסכמה של הבעלים."};
    }),

  tool("search_private_listings","חיפוש ביד2 ובמדלן","מודעות של בעלים פרטיים (ללא תיווך) שהמערכת אוספת מיד2, ממדלן ומהוספה ידנית מפייסבוק, בגדרה והסביבה.",
    {deal,town:S("יישוב"),min_price:N("מחיר מזערי"),max_price:N("מחיר מרבי"),min_rooms:N("מינימום חדרים"),new_days:N("רק מודעות שהופיעו במספר הימים האחרונים"),price_drops:{type:"boolean",description:"רק מודעות שהמחיר בהן ירד"},followup_due:{type:"boolean",description:`רק בעלים שקיבלו הודעה לפני ${FOLLOWUP_DAYS} יום ויותר ועוד לא קיבלו הודעת המשך`}},[],
    async({db,now},a)=>{
      const where=["ad_type='private'","dup_of IS NULL","last_seen>=?","stage NOT IN ('optout','not_relevant')"],params=[seenSince()];
      const add=(sql,...values)=>{where.push(sql);params.push(...values);};
      if (dealOrNull(a.deal)) add("deal=?",a.deal);
      if (text(a.town)) add("city LIKE ?",like(text(a.town,60)));
      if (number(a.min_price,"min_price")) add("price>=?",number(a.min_price,"min_price"));
      if (number(a.max_price,"max_price")) add("price<=?",number(a.max_price,"max_price"));
      if (number(a.min_rooms,"min_rooms")) add("rooms>=?",number(a.min_rooms,"min_rooms"));
      const days=number(a.new_days,"new_days",{max:365});
      if (days) add("baseline=0 AND first_seen>=?",new Date(+now-days*86400000).toISOString());
      if (a.price_drops===true) add("price<prev_price");
      if (a.followup_due===true) add("contacted_at<=? AND followup_at IS NULL AND stage='contacted'",new Date(+now-FOLLOWUP_DAYS*86400000).toISOString());
      const total=await first(db,`SELECT count(*) n FROM scout_listings WHERE ${where.join(" AND ")}`,...params);
      const found=await rows(db,`SELECT * FROM scout_listings WHERE ${where.join(" AND ")} ORDER BY COALESCE(price_changed_at,first_seen) DESC LIMIT 25`,...params);
      const scan=parse((await first(db,"SELECT value FROM scout_state WHERE key='last_run'"))?.value);
      return {total:total.n,listings:found.map(listingRow),last_scan:scan.at?israelTime(scan.at):"הסריקה עוד לא רצה",scan_problem:scan.error||undefined};
    }),

  tool("calendar","בדיקת היומן","הפגישות, הסיורים והמשימות עם מועד ביומן המשרד, בטווח תאריכים. לבדוק לפני שמציעים מועד לפגישה.",{from:S("תאריך התחלה YYYY-MM-DD"),to:S("תאריך סיום YYYY-MM-DD, כולל")},["from","to"],
    async({db},a)=>{
      const start=fromIsrael(`${a.from}T00:00`), end=new Date(+fromIsrael(`${a.to}T00:00`)+86400000);
      const found=await rows(db,`SELECT w.*,p.title AS property,c.name AS client FROM office_work w LEFT JOIN office_properties p ON p.id=w.property_id LEFT JOIN office_leads l ON l.id=w.lead_id LEFT JOIN office_contacts c ON c.id=l.contact_id
        WHERE w.status='open' AND w.starts_at>=? AND w.starts_at<? ORDER BY w.starts_at LIMIT 80`,start.toISOString(),end.toISOString());
      return {items:found.map(w=>({title:w.title,kind:w.kind==="tour"?"פגישה/סיור":"משימה",starts:israelTime(w.starts_at),ends:w.ends_at?israelTime(w.ends_at):undefined,agent:w.assigned_to||undefined,property:w.property||undefined,client:w.client||undefined}))};
    }),

  tool("asking_prices","בדיקת מחירי מודעות","מחירים מבוקשים היום ביישוב, לפי המודעות הפרטיות ונכסי המשרד: חציון, טווח ומחיר למ״ר, ודוגמאות דומות. אלה מחירי בקשה, לא מחירי עסקאות. להערכת מחיר יש להשתמש גם ב-government_prices.",
    {deal,town:S("יישוב"),rooms:N("מספר חדרים"),area:N("שטח במ״ר")},["deal","town"],
    async({db},a)=>{
      one(DEALS,a.deal,"deal");
      const town=like(need(a.town,60,"town")), rooms=number(a.rooms,"rooms"), area=number(a.area,"area");
      const [ads,own]=await Promise.all([
        rows(db,"SELECT * FROM scout_listings WHERE ad_type='private' AND dup_of IS NULL AND deal=? AND city LIKE ? AND last_seen>=? AND price>0 LIMIT 800",a.deal,town,seenSince()),
        rows(db,`SELECT * FROM office_properties WHERE deal=? AND town LIKE ? AND status IN ('active','negotiation','sold','rented')`,a.deal,town),
      ]);
      const all=[...ads.map(l=>({price:l.price,area:l.area,rooms:l.rooms,what:l.kind,where:[l.street,l.neighborhood].filter(Boolean).join(", "),from:sourceName(l)})),
        ...own.map(p=>({price:p.price,area:p.area,rooms:p.rooms,what:p.property_type,where:p.neighborhood,from:`המשרד (${propertyStates[p.status]})`}))];
      const near=all.filter(x=>(!rooms||x.rooms&&Math.abs(x.rooms-rooms)<=.5)&&(!area||x.area&&Math.abs(x.area/area-1)<=.25));
      const prices=near.map(x=>x.price).sort((x,y)=>x-y);
      return {similar:near.length,all_in_town:all.length,median_price:median(prices),lowest:prices[0],highest:prices.at(-1),median_price_per_sqm:median(near.filter(x=>x.area).map(x=>x.price/x.area)),
        examples:near.slice(0,12),warning:near.length<5?"פחות מ-5 נכסים דומים, המדגם קטן מדי למסקנה.":undefined};
    }),

  // Runs in the office's browser: the government server refuses requests from hosting servers outside Israel.
  {...tool("government_prices","עסקאות אמיתיות מאתר הממשלה","מחיר חציוני של עסקאות שנסגרו ודווחו לרשות המסים (אתר הנדל״ן הממשלתי), ביישוב ובשכונה, לפי מספר חדרים, עם השינוי בשנה האחרונה. הבסיס להערכת מחיר.",
    {deal,town:S("יישוב"),neighborhood:S("שכונה, אם ידועה"),rooms:N("מספר חדרים")},["deal","town"],null),browser:true},

  tool("mortgage","חישוב משכנתא","סוכן מימון: החזר חודשי, הון עצמי נדרש ומקסימום נכס לפי הכנסה. חישוב בריבית קבועה (שפיצר), להמחשה בלבד.",
    {price:N("מחיר הנכס"),equity:N("הון עצמי"),rate:N("ריבית שנתית באחוזים. אם המשתמש לא נתן, להניח ולומר זאת במפורש"),years:N("תקופה בשנים, עד 30"),buyer:S("single = דירה יחידה (מימון עד 75%), upgrade = משפרי דיור (עד 70%), investor = דירה להשקעה (עד 50%)",{enum:["single","upgrade","investor"]}),net_income:N("הכנסה חודשית נטו של משק הבית, אם ידועה")},["price","equity","rate","years","buyer"],
    async(_,a)=>mortgage(a)),

  tool("purchase_tax","חישוב מס רכישה","מס רכישה לתושב ישראל לפי המדרגות שבמחשבון האתר.",{price:N("מחיר הנכס"),kind:S("single = דירה יחידה או מחליפה, additional = דירה נוספת",{enum:["single","additional"]})},["price","kind"],
    async({now},a)=>{
      const price=number(a.price,"price",{min:1})||fail("חסר מחיר.");
      try {
        const {total,bands}=estimatePurchase({price,percent:100,kind:a.kind,date:israelDay(now)});
        return {tax:Math.round(total),bands:bands.map(b=>({rate_percent:+(b.rate*100).toFixed(1),on:Math.round(b.base),tax:Math.round(b.tax)})),note:"אומדן. הקלות מיוחדות (עולה, נכות ועוד) לא נכללות. לאימות מול עורך דין או רשות המסים."};
      } catch(error) { fail(error.message); }
    }),

  tool("market_trends","זיהוי טרנדים","טרנדים בשוק המקומי לפי המודעות הפרטיות: כמה מודעות חדשות בכל שבוע, כמה ירידות מחיר ומה המחירים המבוקשים בכל יישוב.",{deal},["deal"],
    async({db,now},a)=>{
      one(DEALS,a.deal,"deal");
      const list=await rows(db,"SELECT city,price,prev_price,area,rooms,first_seen,price_changed_at,baseline,last_seen FROM scout_listings WHERE ad_type='private' AND dup_of IS NULL AND deal=? AND first_seen>=? LIMIT 5000",a.deal,new Date(+now-180*86400000).toISOString());
      const live=list.filter(l=>l.last_seen>=seenSince()), week=date=>Math.floor((+now-Date.parse(date))/(7*86400000));
      const drops=list.filter(l=>l.price_changed_at&&l.price<l.prev_price);
      const weeks=Array.from({length:8},(_,i)=>({weeks_ago:i,new_listings:list.filter(l=>!l.baseline&&week(l.first_seen)===i).length,price_drops:drops.filter(l=>week(l.price_changed_at)===i).length}));
      const towns={};
      for (const l of live) (towns[l.city||"לא ידוע"]??=[]).push(l);
      const began=(await first(db,"SELECT min(first_seen) at FROM scout_listings"))?.at;
      return {live_listings:live.length,by_week:weeks,average_drop_percent:drops.length?+(drops.reduce((s,l)=>s+(1-l.price/l.prev_price)*100,0)/drops.length).toFixed(1):undefined,
        towns:Object.entries(towns).map(([town,x])=>({town,live:x.length,median_price:median(x.map(l=>l.price)),median_price_per_sqm:median(x.filter(l=>l.area).map(l=>l.price/l.area))})).sort((x,y)=>y.live-x.live).slice(0,15),
        collecting_since:began?israelDay(began):"עוד לא נאספו נתונים"};
    }),

  tool("marketing_results","בדיקת תוצאות השיווק","כמה נכנסו לאתר, מאיפה הגיעו, אילו נכסים נצפו הכי הרבה, מאיפה הגיעו הלידים ומה פורסם בפייסבוק ובאינסטגרם.",{days:N("מספר ימים אחורה, ברירת המחדל 30")},[],
    async({db,env,now},a)=>{
      const days=number(a.days,"days",{min:1,max:365})||30, since=new Date(+now-days*86400000).toISOString(), day=since.slice(0,10);
      const [sources,pages,leads,social]=await Promise.all([
        rows(db,"SELECT source,sum(views) views FROM site_sources WHERE day>=? GROUP BY source ORDER BY views DESC LIMIT 10",day),
        rows(db,"SELECT v.path,sum(v.views) views,p.title,p.id AS property_id FROM site_page_views v LEFT JOIN office_properties p ON v.path='/listing/'||p.id WHERE v.day>=? GROUP BY v.path ORDER BY views DESC LIMIT 12",day),
        rows(db,"SELECT source,count(*) n FROM office_leads WHERE created_at>=? GROUP BY source ORDER BY n DESC LIMIT 10",since),
        socialStatus(env),
      ]);
      return {days,visits_by_source:sources,top_pages:pages.map(p=>({page:p.title||p.path,property_id:p.property_id||undefined,views:p.views})),leads_by_source:leads,
        social:{connected:social.connected,page:social.page||undefined,instagram:social.instagram||undefined,recent_posts:social.posts.slice(0,8).map(p=>({property_id:p.property_id,network:p.network,date:israelDay(p.at),failed:p.error||undefined}))}};
    }),

  // ---------- cards: shown to the person, run only by their click ----------
  tool("propose_meeting","הכנת פגישה","מתאם פגישות: מציג כרטיס של סיור בנכס לאישור ושמירה ביומן. יש לבדוק קודם את calendar.",
    {title:S("כותרת קצרה"),property_id:propertyId,client_id:clientId,agent:S("מי מגיע מהמשרד: רועי או שרל"),start:S("מועד התחלה לפי שעון ישראל, YYYY-MM-DDTHH:MM"),minutes:N("משך בדקות, ברירת המחדל 45"),notes:S("הערות")},["title","property_id","agent","start"],
    async({db,now},a)=>{
      const p=await property(db,a.property_id), l=a.client_id?await client(db,a.client_id):null;
      const start=fromIsrael(a.start), end=new Date(+start+(number(a.minutes,"minutes",{min:10,max:480})||45)*60000), agent=need(a.agent,60,"agent");
      if (start<now) fail("המועד כבר עבר.");
      const clash=await first(db,"SELECT title,starts_at FROM office_work WHERE kind='tour' AND status='open' AND starts_at<? AND ends_at>? AND (assigned_to=? OR property_id=?)",end.toISOString(),start.toISOString(),agent,p.id);
      if (clash) fail(`יש התנגשות ביומן: ${clash.title}, ${israelTime(clash.starts_at)}. יש להציע מועד אחר.`);
      const requestId=crypto.randomUUID(), internal=parse(p.internal_json);
      const stamp=date=>date.toISOString().replace(/[-:]|\.\d{3}/g,"");
      const google=`https://calendar.google.com/calendar/render?${new URLSearchParams({action:"TEMPLATE",text:text(a.title,150),dates:`${stamp(start)}/${stamp(end)}`,location:[internal.address,p.town].filter(Boolean).join(", "),details:[p.title,l&&`לקוח: ${l.name}`,text(a.notes,500)].filter(Boolean).join("\n")})}`;
      return card({kind:"meeting",title:need(a.title,150,"title"),lines:[israelTime(start),`נכס: ${p.title}, ${p.town}`,l&&`לקוח: ${l.name}`,`מהמשרד: ${agent}`,text(a.notes,500)].filter(Boolean),
        button:"שמירה ביומן",done:"נשמר ביומן המשרד",link:{label:"הוספה ל-Google Calendar",url:google},
        requests:[{method:"POST",path:"/api/office/work",body:{requestId,title:text(a.title,150),kind:"tour",status:"open",propertyId:p.id,leadId:l?.id,assignedTo:agent,startsAt:start.toISOString(),endsAt:end.toISOString(),notes:text(a.notes,1500)}}]});
    }),

  tool("propose_task","הכנת משימה","מציג כרטיס של משימה או תזכורת לאישור ושמירה.",{title:S("מה צריך לעשות"),due:S("מועד לפי שעון ישראל, YYYY-MM-DDTHH:MM"),agent:S("אחראי: רועי או שרל"),property_id:propertyId,client_id:clientId,notes:S("הערות")},["title"],
    async({db},a)=>{
      const p=a.property_id?await property(db,a.property_id):null, l=a.client_id?await client(db,a.client_id):null, due=a.due?fromIsrael(a.due):null;
      return card({kind:"task",title:need(a.title,150,"title"),lines:[due&&israelTime(due),p&&`נכס: ${p.title}`,l&&`לקוח: ${l.name}`,text(a.agent,60)&&`אחראי: ${text(a.agent,60)}`,text(a.notes,500)].filter(Boolean),button:"שמירת המשימה",done:"המשימה נשמרה",
        requests:[{method:"POST",path:"/api/office/work",body:{requestId:crypto.randomUUID(),title:text(a.title,150),kind:"task",status:"open",propertyId:p?.id,leadId:l?.id,assignedTo:text(a.agent,60),startsAt:due?.toISOString(),notes:text(a.notes,1500)}}]});
    }),

  tool("propose_new_client","הכנת כרטיס לקוח","מציג כרטיס של לקוח חדש לאישור ושמירה, למשל אחרי שיחת טלפון שהמשתמש מספר עליה. חובה שם וטלפון שהמשתמש כתב.",
    {name:S("שם מלא"),phone:S("טלפון ישראלי"),wants:S("מה הלקוח רוצה",{enum:["buy","rent","sell","let","invest","general"]}),town:S("יישוב מבוקש"),budget:N("תקציב"),rooms:N("מינימום חדרים"),area:N("מינימום מ״ר"),type:S("סוג נכס",{enum:supportedTypes}),features:{type:"array",items:{type:"string",enum:Object.keys(featureNames)},description:"מה חייב להיות בנכס"},notes:S("סיכום השיחה"),agent:S("אחראי: רועי או שרל")},["name","phone","wants"],
    async(_,a)=>{
      const phone=text(a.phone,30).replace(/[\s().-]/g,"").replace(/^\+972/,"0");
      if (!/^0[2-9]\d{7,8}$/.test(phone)) fail("הטלפון לא תקין. יש לבקש אותו מהמשתמש.");
      const wants=one(intents,a.wants,"wants"), features=(Array.isArray(a.features)?a.features:[]).filter(f=>Object.hasOwn(featureNames,f));
      const body={requestId:crypto.randomUUID(),name:need(a.name,80,"name"),phone,intent:wants,source:"צ׳אט המשרד",town:text(a.town,70),budget:number(a.budget,"budget"),rooms:number(a.rooms,"rooms",{max:100}),area:number(a.area,"area",{max:100000}),type:text(a.type,60),features,message:text(a.notes,1600),assignedTo:text(a.agent,60)};
      return card({kind:"client",title:`לקוח חדש: ${body.name}`,lines:[phone,intents[wants],[body.town,body.type,body.rooms&&`${body.rooms} חד׳ ומעלה`,body.budget&&`עד ${nis(body.budget)} ₪`].filter(Boolean).join(" · "),features.map(f=>featureNames[f]).join(", "),body.message].filter(Boolean),
        button:"שמירת הלקוח",done:"הלקוח נשמר",requests:[{method:"POST",path:"/api/office/leads",body}]});
    }),

  tool("propose_client_update","הכנת עדכון ללקוח","מציג כרטיס לעדכון שלב הטיפול בלקוח ו/או לתיעוד שיחה.",{client_id:clientId,stage:S("השלב החדש",{enum:Object.keys(leadStates)}),note:S("תיעוד לשמירה בכרטיס הלקוח")},["client_id"],
    async({db},a)=>{
      const l=await client(db,a.client_id), requests=[], lines=[], note=text(a.note,1300);
      if (a.stage) {
        one(leadStates,a.stage,"stage");
        const p=parse(l.profile_json);
        requests.push({method:"PUT",path:`/api/office/leads/${l.id}`,body:{version:l.version,stage:a.stage,assignedTo:l.assigned_to,town:p.town||"",budget:p.budget??null,rooms:p.rooms??null,area:p.area??null,moveIn:p.moveIn||null,type:p.propertyType||"",features:p.features||[],message:p.message||""}});
        lines.push(`שלב: ${leadStates[l.stage]} ← ${leadStates[a.stage]}`);
      }
      if (note) { requests.push({method:"POST",path:`/api/office/leads/${l.id}/activity`,body:{requestId:crypto.randomUUID(),note}}); lines.push(note); }
      if (!requests.length) fail("אין מה לעדכן. יש לתת שלב או תיעוד.");
      return card({kind:"client",title:`עדכון לקוח: ${l.name}`,lines,button:"שמירת העדכון",done:"העדכון נשמר",requests});
    }),

  tool("propose_property","הכנת טיוטת נכס","מציג כרטיס של נכס חדש לשמירה כטיוטה במערכת (לא מתפרסם באתר). רק עם פרטים שהמשתמש נתן.",
    {title:S("כותרת"),deal,type:S("סוג נכס",{enum:supportedTypes}),town:S("יישוב"),neighborhood:S("שכונה"),address:S("כתובת, פנימי למשרד"),price:N("מחיר בשקלים שלמים"),rooms:N("חדרים"),area:N("מ״ר"),floor:N("קומה"),features:{type:"array",items:{type:"string",enum:Object.keys(featureNames)}},description:S("תיאור שיווקי"),owner_name:S("שם הבעלים, פנימי"),notes:S("הערות פנימיות")},["title","deal","type","town","price"],
    async(_,a)=>{
      const price=number(a.price,"price",{min:1})||fail("חסר מחיר.");
      if (!supportedTypes.includes(a.type)) fail(`סוג נכס לא נתמך. אפשרויות: ${supportedTypes.join(", ")}.`);
      const features=(Array.isArray(a.features)?a.features:[]).filter(f=>Object.hasOwn(featureNames,f));
      const body={requestId:crypto.randomUUID(),status:"draft",title:need(a.title,130,"title"),deal:one(DEALS,a.deal,"deal"),type:a.type,town:need(a.town,70,"town"),neighborhood:text(a.neighborhood,95),address:text(a.address,200),price:Math.round(price),
        rooms:number(a.rooms,"rooms",{max:100}),area:number(a.area,"area",{max:100000}),floor:number(a.floor,"floor",{min:-10,max:200}),description:text(a.description,4500),owner:text(a.owner_name,100),notes:text(a.notes,3000),...Object.fromEntries(features.map(f=>[f,true]))};
      return card({kind:"property",title:`נכס חדש: ${body.title}`,lines:[`${DEALS[body.deal]} · ${body.type} · ${[body.town,body.neighborhood].filter(Boolean).join(", ")}`,[body.rooms&&`${body.rooms} חד׳`,body.area&&`${body.area} מ״ר`,body.floor!=null&&`קומה ${body.floor}`,`${nis(body.price)} ₪`].filter(Boolean).join(" · "),features.map(f=>featureNames[f]).join(", "),body.description].filter(Boolean),
        button:"שמירה כטיוטה",done:"הנכס נשמר כטיוטה. תמונות ופרסום: במסך הנכסים",link:{label:"למסך הנכסים",url:"/office#properties"},requests:[{method:"POST",path:"/api/office/properties",body}]});
    }),

  tool("draft_message","כתיבת הודעה","מציג הודעה מוכנה. client = WhatsApp ללקוח קיים, owner = WhatsApp לבעל מודעה פרטית, group = טקסט לקבוצות, reply = תגובה לפוסט או להודעה ברשתות. ההודעה נשלחת רק ביד של המשתמש.",
    {to:S("למי ההודעה",{enum:["client","owner","group","reply"]}),client_id:clientId,listing_token:S("listing_token של מודעה פרטית, כש-to=owner"),message:S("נוסח ההודעה המלא, מוכן לשליחה")},["to","message"],
    async({db,now},a)=>{
      const message=need(a.message,3500,"message");
      if (a.to==="client") {
        const l=await client(db,a.client_id);
        return card({kind:"message",title:`הודעה ל${l.name}`,message,whatsapp:{phone:waNumber(l.phone),record:{path:`/api/office/leads/${l.id}/activity`,body:{requestId:crypto.randomUUID(),note:"נפתחה הודעת WhatsApp מהצ׳אט"},noteText:true}},
          missing:waNumber(l.phone)?undefined:"אין ללקוח מספר נייד תקין במערכת. אפשר להעתיק את ההודעה."});
      }
      if (a.to==="owner") {
        const token=/^[\w-]{4,24}$/.test(a.listing_token||"")?a.listing_token:fail("חסר listing_token תקין.");
        const l=await first(db,"SELECT * FROM scout_listings WHERE token=?",token)||fail("המודעה לא נמצאה.");
        if (l.stage==="optout") fail("בעל הנכס ביקש לא לפנות אליו. אסור להכין לו הודעה.");
        if (l.followup_at) fail("בעל הנכס כבר קיבל הודעה ראשונה והודעת המשך. לא שולחים יותר.");
        if (l.contacted_at&&Date.parse(l.contacted_at)>+now-FOLLOWUP_DAYS*86400000) fail(`בעל הנכס כבר קיבל הודעה. הודעת המשך אחת אפשרית ${FOLLOWUP_DAYS} יום אחריה.`);
        const place=[l.kind,l.city].filter(Boolean).join(", "), page={label:"פתיחה במסך הנכסים הפרטיים",url:`/office/scout#${token}`};
        if (!waNumber(l.phone)) return card({kind:"message",title:`הודעה לבעל הנכס: ${place}`,message,link:page,missing:"עוד אין טלפון של הבעלים. מעתיקים אותו מהמודעה למסך הנכסים הפרטיים, ושולחים משם."});
        return card({kind:"message",title:`הודעה לבעל הנכס: ${l.owner_name||place}`,message:/הסר/.test(message)?message:`${message}\n\nמי שלא מעוניין בפניות נוספות מוזמן להשיב "הסר".`,link:page,
          whatsapp:{phone:waNumber(l.phone),record:{path:`/api/office/scout/listings/${token}`,body:{sent:l.contacted_at?"followup":"first"},mustSucceed:true}}});
      }
      if (a.to==="group") return card({kind:"message",title:"טקסט לקבוצות",message:withBrandContacts(message),whatsapp:{phone:""}});
      if (a.to==="reply") return card({kind:"message",title:"תגובה לרשתות",message});
      fail("ערך לא תקין: to.");
    }),

  tool("save_marketing_copy","כתיבת נוסח שיווקי","כותב תוכן: מציג נוסח פרסום לנכס, לערוץ אחד, לאישור ושמירה בסטודיו השיווק. רק עובדות שמופיעות בכרטיס הנכס, בלי כתובת מדויקת ובלי שם הבעלים.",
    {property_id:propertyId,channel:S("ערוץ הפרסום",{enum:Object.keys(channels)}),title:S("כותרת"),body:S("הנוסח המלא. פרטי הקשר של המשרד מתווספים לבד")},["property_id","channel","title","body"],
    async({db},a)=>{
      const p=await property(db,a.property_id), channel=one(channels,a.channel,"channel"), title=need(a.title,200,"title"), body=withBrandContacts(need(a.body,8000,"body"));
      const old=await first(db,"SELECT status FROM office_marketing WHERE property_id=? AND channel=?",p.id,channel);
      return card({kind:"copy",title:`${channels[channel]}: ${p.title}`,message:`${title}\n\n${body}`,button:"שמירה בסטודיו השיווק",done:"הנוסח נשמר כטיוטה",warning:old?`כבר שמור נוסח ל${channels[channel]}${old.status==="approved"?" (מאושר)":""}. השמירה תחליף אותו.`:undefined,
        requests:[{method:"POST",path:`/api/office/properties/${p.id}/marketing`,body:{channel,title,body,status:"draft"}}]});
    }),

  tool("publish_social","הכנת פרסום ברשתות","משווק דיגיטלי: מציג פוסט לפרסום בעמוד הפייסבוק ובאינסטגרם של המשרד. הפרסום קורה רק בלחיצה של המשתמש, ורק לנכס שמופיע באתר.",{property_id:propertyId,text:S("נוסח הפוסט המלא")},["property_id","text"],
    async({db,env},a)=>{
      const p=await property(db,a.property_id), social=await socialStatus(env);
      if (!social.connected) fail("פייסבוק ואינסטגרם עדיין לא מחוברים למערכת. מחברים בסטודיו השיווק (/office#marketing). בינתיים אפשר להכין נוסח עם save_marketing_copy.");
      if (!["active","negotiation"].includes(p.status)) fail("הנכס לא מפורסם באתר, ולכן אי אפשר לפרסם אותו ברשתות.");
      const before=await first(db,"SELECT max(at) at FROM site_social_posts WHERE property_id=? AND error IS NULL",p.id);
      return card({kind:"social",title:`פרסום ב${[social.page&&"פייסבוק",social.instagram&&"אינסטגרם"].filter(Boolean).join(" וב")}: ${p.title}`,message:withBrandContacts(need(a.text,1700,"text")),button:"פרסום עכשיו",done:"פורסם",
        warning:`הפוסט יופיע לכולם מיד אחרי הלחיצה, עם התמונה הראשונה של הנכס וקישור לאתר.${before?.at?` הנכס כבר פורסם ב-${israelDay(before.at)}.`:""}`,
        requests:[{method:"POST",path:`/api/office/properties/${p.id}/social-post`,body:{text:withBrandContacts(text(a.text,1700))}}]});
    }),

  tool("create_design","עיצוב גרפי","מעצב גרפי: מכין תמונה מעוצבת לפרסום נכס, עם תמונת הנכס, כותרת, מחיר, לוגו וטלפונים. המשתמש בוחר תמונה בכרטיס ומוריד.",
    {property_id:propertyId,format:S("story = סטורי 9:16, post = פוסט אנכי 4:5, square = ריבוע",{enum:["story","post","square"]}),headline:S("כותרת קצרה וחזקה, עד 6 מילים"),subtitle:S("משפט קצר, עד 10 מילים")},["property_id","headline"],
    async({db},a)=>{
      const p=await property(db,a.property_id);
      return card({kind:"design",title:`עיצוב: ${p.title}`,media:mediaInfo(p),format:["story","post","square"].includes(a.format)?a.format:"post",headline:need(a.headline,60,"headline"),subtitle:text(a.subtitle,90)},"הכרטיס מוצג למשתמש, והעיצוב מוכן בדפדפן שלו להורדה.");
    }),

  tool("create_video","עריכת וידאו","עורך וידאו: מכין סרטון אנכי קצר (רילס/סטורי) מתמונות הנכס, עם תנועה, כיתובים, לוגו וטלפונים. המשתמש בוחר תמונות בכרטיס, לוחץ ומוריד. אין מוזיקה בסרטון, מוסיפים באינסטגרם.",
    {property_id:propertyId,headline:S("כותרת הפתיחה, עד 6 מילים"),captions:{type:"array",items:{type:"string"},description:"3 עד 6 כיתובים קצרים, עד 5 מילים כל אחד, לפי עובדות מהכרטיס"}},["property_id","headline","captions"],
    async({db},a)=>{
      const p=await property(db,a.property_id), captions=(Array.isArray(a.captions)?a.captions:[]).map(c=>text(c,45)).filter(Boolean).slice(0,6);
      return card({kind:"video",title:`סרטון: ${p.title}`,media:mediaInfo(p),headline:need(a.headline,60,"headline"),captions},"הכרטיס מוצג למשתמש. הסרטון נוצר בדפדפן שלו אחרי לחיצה.");
    }),
];

const mediaInfo=p=>({property_id:p.id,deal:p.deal,place:[p.neighborhood,p.town].filter(Boolean).join(", "),price:p.price,facts:[p.rooms&&`${p.rooms} חד׳`,p.area&&`${p.area} מ״ר`,p.property_type].filter(Boolean)});

export function mortgage(a) {
  const price=number(a.price,"price",{min:1})||fail("חסר מחיר."), equity=number(a.equity,"equity")??0, rate=number(a.rate,"rate",{max:25})??fail("חסרה ריבית."), years=number(a.years,"years",{min:1,max:30})||fail("חסרה תקופה.");
  const limit={single:.75,upgrade:.7,investor:.5}[a.buyer]??fail("ערך לא תקין: buyer.");
  if (equity>=price) fail("ההון העצמי מכסה את כל המחיר, אין צורך במשכנתא.");
  const n=years*12, r=rate/1200, factor=r?r/(1-Math.pow(1+r,-n)):1/n, loan=price-equity, monthly=loan*factor, needed=Math.ceil(price*(1-limit));
  const income=number(a.net_income,"net_income");
  return {loan:Math.round(loan),financing_percent:Math.round(loan/price*100),monthly_payment:Math.round(monthly),total_interest:Math.round(monthly*n-loan),max_financing_percent:limit*100,min_equity_needed:needed,equity_missing:Math.max(0,needed-equity)||undefined,
    ...(income?{payment_percent_of_income:Math.round(monthly/income*100),comfortable_payment_third_of_income:Math.round(income/3),max_price_at_third_of_income:Math.round(Math.min(equity+income/3/factor,equity/(1-limit)))}:{}),
    assumptions:`ריבית קבועה ${rate}%, ${years} שנים, בלי הצמדה.`,note:"חישוב להמחשה. אישור עקרוני ותנאים נקבעים בבנק."};
}

const byName=new Map(TOOLS.map(t=>[t.name,t]));
export const toolByName=name=>byName.get(name);
export const toolSchemas=TOOLS.map(({name,description,input_schema})=>({name,description,input_schema}));

// Runs one reading/card tool. Always resolves: {content, is_error, card?}. Content is what the model reads.
export async function runTool(env,name,input,now=new Date()) {
  const chosen=byName.get(name);
  if (!chosen||!chosen.run) return {content:"הכלי לא קיים.",is_error:true};
  try {
    const args=input&&typeof input==="object"&&!Array.isArray(input)?input:{};
    const missing=chosen.input_schema.required.filter(key=>args[key]===undefined||args[key]===null||args[key]==="");
    if (missing.length) fail(`חסרים פרטים: ${missing.join(", ")}.`);
    const out=await chosen.run({db:env.DB,env,now},args);
    const made=out?.card?out:null;
    return {content:hideContacts(JSON.stringify(made?made.result:out)).slice(0,24000),is_error:false,card:made?.card};
  } catch(error) {
    if (!(error instanceof ToolError)) console.error("chat_tool_failed",name,error?.message);
    return {content:error instanceof ToolError?hideContacts(error.message):"הבדיקה נכשלה בגלל תקלה במערכת.",is_error:true};
  }
}
