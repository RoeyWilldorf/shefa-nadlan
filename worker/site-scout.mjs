// "שפע סורק" - private (no-broker) listings for sale and rent in the Gedera-Yavne area on Yad2.
//
//   scanListings  - runs from the 30-minute cron: reads the newest feed pages plus one older page
//                   in rotation (so the whole area is covered every few hours), stores private ads,
//                   tracks price changes and reads the owner's first name for new ads.
//   morningReport - runs every morning: emails (and, if set up, WhatsApps) the office the private
//                   ads that appeared since the last report, and the price drops.
//   ownerMessage  - a ready message to the owner (sale / rent version). Nothing is ever sent to an
//                   owner automatically: the office opens WhatsApp with the text and sends it by hand.
import {sendEmail,notifyReady} from "./site-notify.mjs";
import {sendWhatsApp,whatsappReady} from "./site-whatsapp.mjs";
import {defaultTemplates,FOLLOWUP_DAYS,listingLink,sourceName,scoutSources} from "../dist/scout-message.mjs";
export {ownerMessage,defaultTemplates} from "../dist/scout-message.mjs";

const YAD2="https://www.yad2.co.il";
// Yad2 "אזור גדרה - יבנה והסביבה" (region 2, area 52): Gedera, Yavne, Gan Yavne, Bnei Ayish, Kidron and the moshavim.
export const SCOUT_SOURCES=[
  {deal:"sale",path:"forsale",query:"region=2&area=52",label:"מכירה"},
  {deal:"rent",path:"rent",query:"region=2&area=52",label:"השכרה"},
];
// Madlan city pages (private listings are marked poc.type "private").
export const MADLAN_CITIES=["גדרה","יבנה","גן-יבנה","בני-עיש","קרית-עקרון","מזכרת-בתיה"];
const MADLAN="https://www.madlan.co.il";
const MADLAN_PER_RUN=3;
const MADLAN_PAGE_SIZE=44;
export const SCOUT_DAILY_CRON="0 5 * * *";
const FRESH_PAGES={sale:2,rent:1};
const DEEP_PAGES=3;
const DETAILS_PER_RUN=5;
const GONE_DAYS=3;
const HEADERS={
  "User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Accept":"text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language":"he-IL,he;q=0.9,en;q=0.6",
};
export const scoutStages={new:"חדש",contacted:"נשלחה הודעה / שיחה",interested:"מעוניין - לתאם פגישה",signed:"נחתם הסכם",not_relevant:"לא רלוונטי",optout:"ביקש לא לפנות"};

const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const nis=value=>new Intl.NumberFormat("he-IL").format(value||0);
const num=value=>Number.isFinite(Number(value))&&value!==null&&value!==""?Number(value):null;
export const adLink=token=>`${YAD2}/realestate/item/${encodeURIComponent(token)}`;
export const waNumber=phone=>{const d=String(phone||"").replace(/\D/g,"");return /^05\d{8}$/.test(d)?"972"+d.slice(1):/^9725\d{8}$/.test(d)?d:"";};

// ---------- parsing Yad2 pages ----------

function nextData(html) {
  const m=html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}

// The feed object is {"yad2":[...],"yad1":...,"platinum":[...],...,"pagination":{...},...}. Parsing only that
// slice keeps the Worker's CPU time low; the full page JSON is the fallback.
export function parseFeed(html) {
  let data=null;
  const start=html.indexOf('{"yad2":[');
  const cut=start>=0?html.indexOf(',"pagination":{',start):-1;
  if (cut>0) {
    try { data=JSON.parse(html.slice(start,cut)+"}"); } catch { data=null; }
    const p=html.slice(cut,cut+120).match(/"total":(\d+),"totalPages":(\d+)/);
    if (data&&p) data.pagination={total:Number(p[1]),totalPages:Number(p[2])};
  }
  if (!data) {
    const queries=nextData(html)?.props?.pageProps?.dehydratedState?.queries||[];
    data=queries.find(q=>/-feed"/.test(JSON.stringify(q.queryKey))&&q.state?.data?.yad2)?.state.data||null;
  }
  if (!data) return null;
  const items=[];
  for (const [key,list] of Object.entries(data)) if (Array.isArray(list)&&key!=="lookalike") items.push(...list);
  return {items,totalPages:Number(data.pagination?.totalPages)||1};
}

const norm=v=>String(v??"").normalize("NFKC").replace(/["'׳״\\]/g,"").replace(/\s+/g," ").trim();
export const matchKey=i=>i.city&&i.street&&i.house?[i.deal,norm(i.city),norm(i.street),norm(i.house),i.rooms??""].join("|"):"";

export function normalizeItem(item,deal) {
  if (!item||typeof item.token!=="string"||!/^[\w-]{4,20}$/.test(item.token)) return null;
  const a=item.address||{}, d=item.additionalDetails||{};
  return {token:item.token,deal,adType:item.adType==="private"?"private":"commercial",
    city:a.city?.text||"",neighborhood:a.neighborhood?.text||"",street:a.street?.text||"",
    house:a.house?.number!=null?String(a.house.number):"",floor:num(a.house?.floor),
    kind:d.property?.text||"",rooms:num(d.roomsCount),area:num(d.squareMeter),price:num(item.price)||null,
    image:typeof item.metaData?.coverImage==="string"&&item.metaData.coverImage.startsWith("https://")?item.metaData.coverImage:"",
    tags:(item.tags||[]).map(t=>t?.name).filter(Boolean).join(", "),source:"yad2",url:adLink(item.token)};
}

// ---------- Madlan ----------

// The search results sit in window.__SSR_HYDRATED_CONTEXT__ as searchPoiV2.poi; only that array is parsed.
function sliceArray(text,from) {
  let depth=0,inString=false;
  for (let i=from;i<text.length;i++) {
    const c=text.charCodeAt(i);
    if (inString) { if (c===92) i++; else if (c===34) inString=false; continue; }
    if (c===34) inString=true;
    else if (c===91||c===123) depth++;
    else if ((c===93||c===125)&&--depth===0) return text.slice(from,i+1);
  }
  return null;
}
export function parseMadlan(html) {
  const at=html.indexOf('"searchPoiV2":{');
  if (at<0) return null;
  const total=Number(html.slice(at,at+60).match(/"total":(\d+)/)?.[1]||0);
  const start=html.indexOf('"poi":[',at);
  if (start<0) return {items:[],total};
  // Fast path: the array is closed by the result type name; the bracket walk is the fallback.
  const end=html.indexOf('],"__typename":"PoiSearchResult"',start);
  let raw=end>0?html.slice(start+6,end+1):null;
  try { if (raw) return {items:JSON.parse(raw),total}; } catch {}
  raw=sliceArray(html,start+6);
  if (!raw) return null;
  try { return {items:JSON.parse(raw),total}; } catch { return null; }
}
const madlanKinds={flat:"דירה",gardenapartment:"דירת גן",penthouseapp:"פנטהאוז",duplex:"דופלקס",roofflat:"דירת גג",cottage:"בית פרטי/ קוטג׳",dualcottage:"דו משפחתי",serialcottage:"קוטג׳ טורי",villa:"וילה",land:"מגרש",studio:"סטודיו"};
export function normalizeMadlan(b) {
  if (!b||b.type!=="bulletin"||typeof b.id!=="string"||!/^[\w-]{6,20}$/.test(b.id)) return null;
  const a=b.addressDetails||{};
  const image=b.images?.[0]?.imageUrl;
  return {token:"md_"+b.id,deal:b.dealType==="unitRent"?"rent":"sale",adType:b.poc?.type==="private"?"private":"commercial",
    city:(a.city||"").replace(/\\$/,""),neighborhood:a.neighbourhood||"",street:a.streetName||"",house:a.streetNumber?String(a.streetNumber):"",
    floor:num(b.floor),kind:madlanKinds[String(b.buildingClass||"").toLowerCase()]||"",rooms:num(b.beds),area:num(b.area),price:num(b.price)||null,
    image:typeof image==="string"&&/^[\w./-]+$/.test(image)?`https://images2.madlan.co.il/t:nonce:v=5;resize:height=640,width=640,fit=outside,withoutEnlargement=true;convert:type=webp/${image}`:"",
    tags:"",source:"madlan",url:`${MADLAN}/listings/${b.id}`,posted:typeof b.firstTimeSeen==="string"?b.firstTimeSeen.slice(0,19):null};
}
const madlanLists=()=>MADLAN_CITIES.flatMap(city=>[["for-sale",city],["for-rent",city]]);

const jsonString=(html,re)=>{const m=html.match(re);if(!m) return "";try{return JSON.parse(`"${m[1]}"`);}catch{return "";}};
export function parseItem(html) {
  const name=jsonString(html,/"customer":\{"name":"((?:[^"\\]|\\.)*)"/);
  const created=html.match(/"createdAt":"(\d{4}-\d\d-\d\dT[\d:]+)"/)?.[1]||null;
  let description=jsonString(html,/"description":"((?:[^"\\]|\\.)*)"/);
  if (!description) description=jsonString(html,/"searchText":"((?:[^"\\]|\\.)*)"/).replace(/^.*?תאור לקוח\s*/,"");
  return {name:name.slice(0,60),description:description.slice(0,1500),created};
}

async function getPage(url) {
  const response=await fetch(url,{headers:HEADERS,redirect:"follow"});
  const html=await response.text();
  return {status:response.status,html};
}

// ---------- state ----------

async function getState(db,key,fallback=null) {
  const row=await db.prepare("SELECT value FROM scout_state WHERE key=?").bind(key).first();
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return fallback; }
}
const putState=(db,key,value)=>db.prepare("INSERT INTO scout_state (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(key,JSON.stringify(value));

function upsert(db,item,at,baseline) {
  return db.prepare(`INSERT INTO scout_listings (token,source,url,match_key,deal,ad_type,city,neighborhood,street,house,floor,kind,rooms,area,price,first_price,image,tags,posted_at,detailed,baseline,first_seen,last_seen,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(token) DO UPDATE SET last_seen=excluded.last_seen,city=excluded.city,neighborhood=excluded.neighborhood,street=excluded.street,house=excluded.house,
      floor=excluded.floor,kind=excluded.kind,rooms=excluded.rooms,area=excluded.area,image=excluded.image,tags=excluded.tags,match_key=excluded.match_key,
      prev_price=CASE WHEN excluded.price IS NOT NULL AND scout_listings.price IS NOT NULL AND excluded.price<>scout_listings.price THEN scout_listings.price ELSE scout_listings.prev_price END,
      price_changed_at=CASE WHEN excluded.price IS NOT NULL AND scout_listings.price IS NOT NULL AND excluded.price<>scout_listings.price THEN excluded.last_seen ELSE scout_listings.price_changed_at END,
      price=COALESCE(excluded.price,scout_listings.price)`)
    .bind(item.token,item.source||"yad2",item.url||"",matchKey(item),item.deal,item.adType,item.city,item.neighborhood,item.street,item.house,item.floor,item.kind,item.rooms,item.area,item.price,item.price,item.image,item.tags,
      item.posted||null,item.source==="yad2"?0:1,baseline?1:0,at,at,at);
}
// The same flat advertised on Yad2 and on Madlan: the later copy points to the first (Yad2 wins a tie).
const markDuplicates=(db,at)=>db.prepare(`UPDATE scout_listings SET dup_of=(SELECT o.token FROM scout_listings o WHERE o.match_key=scout_listings.match_key AND o.source<>scout_listings.source
    AND o.dup_of IS NULL AND (o.first_seen<scout_listings.first_seen OR (o.first_seen=scout_listings.first_seen AND o.source='yad2')) ORDER BY o.first_seen LIMIT 1)
  WHERE dup_of IS NULL AND match_key<>'' AND first_seen=?`).bind(at);

// ---------- the scan ----------

export async function scanListings(env,now=new Date(),fetchPage=getPage) {
  if (!env.DB) return null;
  const db=env.DB, at=now.toISOString();
  const cursor=await getState(db,"cursor",{deal:"sale",page:FRESH_PAGES.sale+1,cycles:0});
  const totals=await getState(db,"totals",{sale:40,rent:5});
  const baseline=!(cursor.cycles>0);
  const targets=[];
  for (const source of SCOUT_SOURCES) for (let page=1;page<=FRESH_PAGES[source.deal];page++) targets.push({source,page});
  for (let k=0;k<DEEP_PAGES;k++) targets.push({deep:true});

  let found=0,fresh=0,failed=null,pages=0;
  const before=(await db.prepare("SELECT count(*) AS n FROM scout_listings").first())?.n||0;
  for (const target of targets) {
    let {source,page}=target;
    if (target.deep) {
      source=SCOUT_SOURCES.find(s=>s.deal===cursor.deal)||SCOUT_SOURCES[0];
      page=cursor.page;
      // advance the rotating cursor to the next older page (and to the next source at the end)
      cursor.page++;
      if (cursor.page>(totals[source.deal]||1)) {
        const index=SCOUT_SOURCES.indexOf(source);
        const next=SCOUT_SOURCES[(index+1)%SCOUT_SOURCES.length];
        cursor.deal=next.deal; cursor.page=FRESH_PAGES[next.deal]+1;
        if (index===SCOUT_SOURCES.length-1) cursor.cycles=(cursor.cycles||0)+1;
      }
      if (page>(totals[source.deal]||1)) continue;
    }
    const url=`${YAD2}/realestate/${source.path}?${source.query}${page>1?`&page=${page}`:""}`;
    let result;
    try { result=await fetchPage(url); } catch(error) { failed=`network: ${error.message}`.slice(0,160); break; }
    const feed=result.status===200?parseFeed(result.html):null;
    if (!feed) { failed=result.status===200?"התקבל דף ללא מודעות (ייתכן שיד2 חסם את הבקשה)":`יד2 החזיר שגיאה ${result.status}`; break; }
    pages++;
    if (page===1) totals[source.deal]=Math.min(feed.totalPages,80);
    const items=feed.items.map(item=>normalizeItem(item,source.deal)).filter(item=>item&&item.adType==="private");
    found+=items.length;
    if (items.length) await db.batch(items.map(item=>upsert(db,item,at,baseline)));
  }
  const yad2Error=failed;
  // Madlan: a few city pages per run, in rotation (newest first on each city's first page).
  const mc=await getState(db,"madlan_cursor",{list:0,page:1,cycles:0});
  const mpages=await getState(db,"madlan_pages",{});
  const lists=madlanLists();
  const madlanBaseline=!(mc.cycles>0);
  let madlanError=null,madlanPages=0;
  for (let k=0;k<MADLAN_PER_RUN;k++) {
    const [kind,city]=lists[mc.list%lists.length];
    const page=mc.page;
    const key=kind+"/"+city;
    const url=`${MADLAN}/${kind}/${encodeURIComponent(city+"-ישראל")}${page>1?`?page=${page}`:""}`;
    mc.page++;
    const advance=()=>{ mc.page=1; mc.list++; if (mc.list>=lists.length) { mc.list=0; mc.cycles=(mc.cycles||0)+1; } };
    let result;
    try { result=await fetchPage(url); } catch(error) { madlanError=`network: ${error.message}`.slice(0,160); advance(); break; }
    const feed=result.status===200?parseMadlan(result.html):null;
    if (!feed) { madlanError=result.status===200?"התקבל דף ללא מודעות (ייתכן שמדלן חסם את הבקשה)":`מדלן החזיר שגיאה ${result.status}`; advance(); break; }
    madlanPages++;
    if (page===1) mpages[key]=Math.min(Math.ceil(feed.total/MADLAN_PAGE_SIZE)||1,15);
    if (mc.page>(mpages[key]||1)||!feed.items.length) advance();
    const items=feed.items.map(normalizeMadlan).filter(item=>item&&item.adType==="private");
    found+=items.length;
    if (items.length) await db.batch(items.map(item=>upsert(db,item,at,madlanBaseline)));
  }
  await markDuplicates(db,at).run();
  failed=[yad2Error&&`יד2: ${yad2Error}`,madlanError&&`מדלן: ${madlanError}`].filter(Boolean).join(" · ")||null;
  const after=(await db.prepare("SELECT count(*) AS n FROM scout_listings").first())?.n||0;
  fresh=after-before;

  // Owner's first name, the ad's text and its real publish date, for new ads first.
  let detailed=0;
  if (!yad2Error) {
    const {results}=await db.prepare("SELECT token FROM scout_listings WHERE detailed=0 AND source='yad2' ORDER BY baseline, first_seen DESC LIMIT ?").bind(DETAILS_PER_RUN).all();
    for (const {token} of results) {
      try {
        const page=await fetchPage(adLink(token));
        if (page.status===404) { await db.prepare("UPDATE scout_listings SET detailed=-1 WHERE token=?").bind(token).run(); continue; }
        if (page.status!==200||!page.html.includes(token)) break;
        const info=parseItem(page.html);
        await db.prepare("UPDATE scout_listings SET detailed=1,owner_name=?,description=?,posted_at=? WHERE token=?")
          .bind(info.name,info.description,info.created,token).run();
        detailed++;
      } catch { break; }
    }
  }
  const status={at,ok:!failed,error:failed,pages:pages+madlanPages,found,fresh,detailed,baseline:baseline||madlanBaseline,
    sources:{yad2:{ok:!yad2Error,error:yad2Error,pages},madlan:{ok:!madlanError,error:madlanError,pages:madlanPages}}};
  await db.batch([putState(db,"cursor",cursor),putState(db,"totals",totals),putState(db,"madlan_cursor",mc),putState(db,"madlan_pages",mpages),putState(db,"last_run",status),
    ...(yad2Error&&madlanError?[]:[putState(db,"last_ok",at)])]);
  return status;
}

// ---------- owner messages ----------

// ---------- office API ----------

// Digits of a stored phone in SQL, so "052-111 2233" and "0521112233" are the same owner.
const PHONE=t=>`replace(replace(replace(${t}.phone,'-',''),' ',''),'+972','0')`;
const followupDue=now=>new Date(now.getTime()-FOLLOWUP_DAYS*86400000).toISOString();

export async function scoutList(env,{days=30}={}) {
  const db=env.DB;
  const since=new Date(Date.now()-days*86400000).toISOString();
  const gone=new Date(Date.now()-GONE_DAYS*86400000).toISOString();
  const {results}=await db.prepare(`SELECT l.*, CASE WHEN l.last_seen<? THEN 1 ELSE 0 END AS gone,
    (SELECT max(o.contacted_at) FROM scout_listings o WHERE o.token<>l.token AND ${PHONE("o")}<>'' AND ${PHONE("o")}=${PHONE("l")}) AS phone_contacted_at,
    (SELECT max(o.followup_at) FROM scout_listings o WHERE o.token<>l.token AND ${PHONE("o")}<>'' AND ${PHONE("o")}=${PHONE("l")}) AS phone_followup_at,
    EXISTS(SELECT 1 FROM scout_listings o WHERE o.token<>l.token AND ${PHONE("o")}<>'' AND ${PHONE("o")}=${PHONE("l")} AND o.stage='optout') AS phone_optout,
    (SELECT group_concat(d.source||' '||d.url,'\n') FROM scout_listings d WHERE d.dup_of=l.token) AS also
    FROM scout_listings l
    WHERE l.ad_type='private' AND l.dup_of IS NULL AND (l.first_seen>=? OR l.stage<>'new' OR l.contacted_at IS NOT NULL OR (l.price_changed_at IS NOT NULL AND l.price_changed_at>=?))
    ORDER BY l.baseline, COALESCE(l.posted_at,l.first_seen) DESC LIMIT 600`).bind(gone,since,since).all();
  const [last_run,last_ok,templates,reported,cursor]=await Promise.all(["last_run","last_ok","templates","reported_at","cursor"].map(key=>getState(db,key)));
  const total=(await db.prepare("SELECT count(*) AS n FROM scout_listings WHERE ad_type='private' AND dup_of IS NULL AND last_seen>=?").bind(gone).first())?.n||0;
  return {listings:results,status:{last_run,last_ok,reported,total,cycles:cursor?.cycles||0,email:notifyReady(env),whatsapp:whatsappReady(env)},
    templates:{...defaultTemplates,...(templates||{})},stages:scoutStages,followupDays:FOLLOWUP_DAYS};
}

export async function scoutUpdate(env,token,data,now=new Date()) {
  const db=env.DB, at=now.toISOString();
  const row=await db.prepare("SELECT * FROM scout_listings WHERE token=?").bind(token).first();
  if (!row) return {error:"המודעה לא נמצאה.",status:404};
  // One first message per owner, and one follow-up after FOLLOWUP_DAYS. Recorded when WhatsApp is opened.
  if (data.sent==="first"||data.sent==="followup") {
    const same=row.phone?(await db.prepare(`SELECT max(contacted_at) AS contacted, max(followup_at) AS followed, max(stage='optout') AS optout FROM scout_listings o WHERE ${PHONE("o")}=? AND ${PHONE("o")}<>''`)
      .bind(row.phone.replace(/[-\s]/g,"").replace(/^\+972/,"0")).first()):{};
    if (row.stage==="optout"||same?.optout) return {error:"בעל הנכס ביקש לא לפנות אליו.",status:409};
    if (data.sent==="first") {
      if (row.contacted_at||same?.contacted) return {error:"כבר נשלחה הודעה לבעל הנכס הזה.",status:409};
      await db.prepare("UPDATE scout_listings SET contacted_at=?,stage=CASE WHEN stage='new' THEN 'contacted' ELSE stage END,updated_at=? WHERE token=?").bind(at,at,token).run();
    } else {
      const first=row.contacted_at||same?.contacted;
      if (!first) return {error:"עוד לא נשלחה הודעה ראשונה.",status:409};
      if (row.followup_at||same?.followed) return {error:"כבר נשלחה הודעת המשך לבעל הנכס הזה.",status:409};
      if (Date.parse(first)>Date.parse(followupDue(now))) return {error:`הודעת המשך אפשר לשלוח ${FOLLOWUP_DAYS} יום אחרי ההודעה הראשונה.`,status:409};
      await db.prepare("UPDATE scout_listings SET followup_at=?,updated_at=? WHERE token=?").bind(at,at,token).run();
    }
    return {ok:true,at};
  }
  const stage=Object.hasOwn(scoutStages,data.stage)?data.stage:null;
  const phone=typeof data.phone==="string"?data.phone.replace(/[^\d+\-\s]/g,"").trim().slice(0,20):null;
  const notes=typeof data.notes==="string"?data.notes.trim().slice(0,1000):null;
  const name=typeof data.ownerName==="string"?data.ownerName.trim().slice(0,60):null;
  await db.prepare(`UPDATE scout_listings SET stage=COALESCE(?,stage),phone=COALESCE(?,phone),notes=COALESCE(?,notes),owner_name=COALESCE(?,owner_name),updated_at=? WHERE token=?`)
    .bind(stage,phone,notes,name,at,token).run();
  return {ok:true};
}

// A private listing found by hand (Facebook groups, Marketplace, signs, WhatsApp groups).
export async function scoutAddManual(env,data,now=new Date()) {
  const text=(v,max)=>typeof v==="string"?v.trim().slice(0,max):"";
  const source=["facebook","other"].includes(data?.source)?data.source:"facebook";
  let url=text(data?.url,500);
  if (url) { try { const u=new URL(url); if (u.protocol!=="https:") throw Error(); url=u.href; } catch { return {error:"הקישור למודעה צריך להתחיל ב-https://",status:400}; } }
  const item={token:`${source==="facebook"?"fb":"ot"}_${crypto.randomUUID().replace(/-/g,"").slice(0,12)}`,source,url,deal:data?.deal==="rent"?"rent":"sale",adType:"private",
    city:text(data?.city,60),neighborhood:"",street:text(data?.street,80),house:text(data?.house,10),floor:num(data?.floor),kind:text(data?.kind,40),
    rooms:num(data?.rooms),area:num(data?.area),price:num(String(data?.price??"").replace(/\D/g,""))||null,image:"",tags:""};
  if (!item.city) return {error:"יש למלא יישוב.",status:400};
  const at=now.toISOString();
  await env.DB.batch([upsert(env.DB,item,at,false),
    env.DB.prepare("UPDATE scout_listings SET owner_name=?,phone=?,description=?,detailed=1 WHERE token=?")
      .bind(text(data?.ownerName,60),text(data?.phone,20).replace(/[^\d+\-\s]/g,""),text(data?.description,1500),item.token)]);
  return {ok:true,token:item.token};
}

export async function scoutSaveTemplates(env,data) {
  const clean=value=>typeof value==="string"&&value.trim().length>20?value.trim().slice(0,3000):null;
  const templates={};
  for (const key of Object.keys(defaultTemplates)) if (clean(data?.[key])) templates[key]=clean(data[key]);
  if (data?.reset===true) { await env.DB.prepare("DELETE FROM scout_state WHERE key='templates'").run(); return {...defaultTemplates}; }
  await putState(env.DB,"templates",templates).run();
  return {...defaultTemplates,...templates};
}

// ---------- the morning report ----------

const line=l=>[l.kind||"נכס",l.rooms?`${l.rooms} חד׳`:"",l.area?`${l.area} מ״ר`:"",l.floor!=null&&l.floor!==""?`קומה ${l.floor}`:""].filter(Boolean).join(" · ");
const place=l=>[l.street&&`${l.street}${l.house?" "+l.house:""}`,l.neighborhood,l.city].filter(Boolean).join(", ");
const priceText=l=>l.price?`${nis(l.price)} ₪${l.deal==="rent"?" לחודש":""}`:"מחיר לא צוין";

function card(l,origin,drop=false) {
  return `<tr><td style="padding:10px 0;border-bottom:1px solid #e6e1d6;vertical-align:top;width:110px">${l.image?`<a href="${esc(listingLink(l))}"><img src="${esc(l.image)}" width="100" height="75" style="object-fit:cover;border-radius:6px;display:block" alt=""></a>`:""}</td>
    <td style="padding:10px 10px 10px 0;border-bottom:1px solid #e6e1d6;vertical-align:top">
    <b>${esc(line(l))}</b><br>${esc(place(l))}<br>
    <span style="color:#153562;font-weight:bold">${esc(priceText(l))}</span>${drop&&l.prev_price?` <span style="color:#b3261e">(ירד מ-${nis(l.prev_price)} ₪)</span>`:""}
    ${l.owner_name?`<br>בעלים: ${esc(l.owner_name)}`:""}<br>
    ${listingLink(l)?`<a href="${esc(listingLink(l))}">למודעה ב${esc(sourceName(l))}</a> &nbsp;|&nbsp; `:""} <a href="${origin}/office/scout#${esc(l.token)}">להודעה מוכנה לבעלים</a></td></tr>`;
}

export async function morningReport(env,origin,now=new Date()) {
  if (!env.DB) return {sent:false};
  const db=env.DB;
  const since=(await getState(db,"reported_at"))||new Date(now.getTime()-86400000).toISOString();
  const until=now.toISOString();
  const [{results:fresh},{results:drops}]=await Promise.all([
    db.prepare("SELECT * FROM scout_listings WHERE ad_type='private' AND dup_of IS NULL AND baseline=0 AND first_seen>? AND first_seen<=? ORDER BY deal, first_seen DESC LIMIT 80").bind(since,until).all(),
    db.prepare("SELECT * FROM scout_listings WHERE ad_type='private' AND dup_of IS NULL AND price_changed_at>? AND price_changed_at<=? AND price<prev_price AND stage NOT IN ('optout','not_relevant') ORDER BY deal LIMIT 40").bind(since,until).all(),
  ]);
  const {results:due}=await db.prepare(`SELECT * FROM scout_listings WHERE ad_type='private' AND dup_of IS NULL AND contacted_at IS NOT NULL AND contacted_at<=? AND followup_at IS NULL
    AND stage='contacted' AND last_seen>=? ORDER BY contacted_at LIMIT 40`).bind(followupDue(now),new Date(now.getTime()-GONE_DAYS*86400000).toISOString()).all();
  const waiting=(await db.prepare(`SELECT count(*) AS n FROM scout_listings l WHERE l.ad_type='private' AND l.dup_of IS NULL AND l.city='גדרה' AND l.contacted_at IS NULL
    AND l.stage NOT IN ('optout','not_relevant','signed') AND l.last_seen>=?
    AND NOT EXISTS(SELECT 1 FROM scout_listings o WHERE ${PHONE("o")}<>'' AND ${PHONE("o")}=${PHONE("l")} AND (o.contacted_at IS NOT NULL OR o.stage='optout'))`).bind(new Date(now.getTime()-GONE_DAYS*86400000).toISOString()).first())?.n||0;
  const lastRun=await getState(db,"last_run");
  const lastOk=await getState(db,"last_ok");
  const stale=!lastOk||Date.parse(lastOk)<now.getTime()-6*3600000;
  const sales=fresh.filter(l=>l.deal==="sale"), rents=fresh.filter(l=>l.deal==="rent");
  const section=(title,list,drop)=>list.length?`<h3 style="margin:20px 0 4px">${title} (${list.length})</h3><table style="border-collapse:collapse;width:100%">${list.map(l=>card(l,origin,drop)).join("")}</table>`:"";
  const warning=stale?`<p style="background:#fdecea;color:#8a1c14;padding:10px 12px;border-radius:8px">⚠️ הסורק לא הצליח לקרוא את יד2 ב-6 השעות האחרונות${lastRun?.error?` (${esc(lastRun.error)})`:""}. ייתכן שחסרים נכסים בדוח.</p>`:"";
  const body=`${warning}<p style="font-size:17px"><b>${fresh.length}</b> נכסים חדשים ללא תיווך · <b>${sales.length}</b> למכירה · <b>${rents.length}</b> להשכרה${drops.length?` · <b>${drops.length}</b> ירידות מחיר`:""}</p>
    ${waiting?`<p>💬 <b>${waiting}</b> בעלי נכסים פרטיים בגדרה עוד לא קיבלו הודעה. ההודעות מוכנות בכפתור ״הודעות מוכנות לכל הנכסים בגדרה״.</p>`:""}
    ${fresh.length||drops.length||due.length?"":"<p>לא עלו נכסים פרטיים חדשים באזור מאז הדוח הקודם.</p>"}
    ${section("🏠 חדשים למכירה",sales)}${section("🔑 חדשים להשכרה",rents)}${section("📉 בעלים שהורידו מחיר",drops,true)}${section(`🔁 לא ענו: הגיע הזמן להודעת המשך (עברו ${FOLLOWUP_DAYS} יום מהפנייה)`,due)}
    <p style="color:#53645a;margin-top:16px">טלפון הבעלים מופיע במודעה (ביד2 ובמדלן הוא מוסתר עד לחיצה). במסך הסורק מדביקים אותו ולוחצים על WhatsApp. ההודעה המותאמת (מכירה או השכרה) נפתחת מוכנה, ושולחים אותה בעצמכם.</p>`;
  const html=`<div dir="rtl" style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#20372e;max-width:640px">
    <h2 style="margin:0 0 12px;color:#153562">☀️ בוקר טוב! נכסים ללא תיווך בגדרה והסביבה (יד2 + מדלן)</h2>${body}
    <p style="margin-top:22px"><a href="${origin}/office/scout" style="background:#153562;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:bold">לכל הנכסים במערכת</a></p>
    <p style="color:#888;font-size:12px;margin-top:18px">דוח אוטומטי של שפע נדל״ן</p></div>`;
  const subject=`☀️ ${fresh.length} נכסים חדשים ללא תיווך${drops.length?` + ${drops.length} ירידות מחיר`:""} · גדרה והסביבה`;
  const mail=notifyReady(env)?await sendEmail(env,subject,html):false;
  let wa=false;
  if (whatsappReady(env)) {
    const short=fresh.slice(0,12).map(l=>`• ${line(l)} · ${l.city}${l.street?` (${l.street})`:""} · ${priceText(l)}${l.deal==="rent"?" · להשכרה":""}`);
    const text=[`☀️ בוקר טוב! ${fresh.length} נכסים חדשים ללא תיווך (${sales.length} מכירה, ${rents.length} השכרה)${drops.length?`, ${drops.length} ירידות מחיר`:""}.`,
      ...short,fresh.length>12?`ועוד ${fresh.length-12}…`:"",due.length?`🔁 ${due.length} בעלים מחכים להודעת המשך.`:"",waiting?`💬 ${waiting} בעלים בגדרה עוד לא קיבלו הודעה (ההודעות מוכנות במערכת).`:"",stale?"⚠️ הסורק לא הצליח לקרוא את יד2 לאחרונה.":"",`לפרטים והודעות מוכנות לבעלים: ${origin}/office/scout`].filter(Boolean).join("\n");
    wa=await sendWhatsApp(env,text).catch(()=>false);
  }
  if (mail||wa) await putState(db,"reported_at",until).run();
  return {sent:Boolean(mail||wa),mail:Boolean(mail),whatsapp:Boolean(wa),fresh:fresh.length,drops:drops.length,followups:due.length,waiting};
}
