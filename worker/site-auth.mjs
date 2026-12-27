// Standalone hosting layer (Cloudflare Workers or any host that runs a fetch() worker).
//
// The core app (worker/index.mjs) was written for a platform that authenticated every
// visitor itself and passed the identity in trusted "oai-authenticated-user-*" headers.
// Outside that platform this wrapper takes over that job:
//   * Any incoming "oai-*" header is DROPPED, so nobody can fake an identity.
//   * The office owner logs in at /login with OFFICE_PASSWORD and gets a signed,
//     HttpOnly session cookie; only then are the owner headers injected.
//   * Every other visitor gets a random anonymous visitor id (cookie), so the public
//     site, contact forms and visit forms work without any login.
//   * Login attempts and public inquiries are rate limited per IP.
//   * If no R2 bucket is bound but a KV namespace "FILES" is, files are stored in KV.

import {injectListings,injectSold} from "./site-pages.mjs";
import {remindLeads,weeklyReport,isWeekly} from "./site-cron.mjs";
import {robotsTxt,sitemapXml,aiCopy,aiCopyPath,notFoundPage,publicHtml,publicHeaders,writeCopy,hoodFacts} from "./site-growth.mjs";
import {notifyReady,sendEmail,leadEmail,notifyMatches} from "./site-notify.mjs";
import {whatsappReady,leadWhatsApp,sendWhatsApp} from "./site-whatsapp.mjs";
import {placeLookup} from "./site-places.mjs";
import {countView,statsReport} from "./site-stats.mjs";
import {socialStatus,connectRedirect,connectCallback,updateSocial,publishProperty,autoPublish} from "./site-social.mjs";
import {townSlugs} from "../dist/listings.mjs";
import {simpleOffice,simplePage,simpleManifest,MANIFEST_PATH} from "./simple-office.mjs";
import {scanListings,morningReport,scoutList,scoutUpdate,scoutSaveTemplates,scoutAddManual,SCOUT_DAILY_CRON} from "./site-scout.mjs";
import {describeFromPhotos} from "./site-describe.mjs";
import {officeChat,chatPage} from "./office-chat.mjs";
import {photoFolders,photosPage} from "./photo-folders.mjs";
import {officeTours,officePhoto,tourPage,toursPage} from "./property-tours.mjs";
import {facebookGroups,groupsPage} from "./facebook-groups.mjs";
import {officeTeam,teamPage,webhook,morningTeam,answerForgotten} from "./office-team.mjs";
import {connectPage} from "./meta-messages.mjs";
const slugTowns=Object.fromEntries(Object.entries(townSlugs).map(([town,slug])=>[slug,town]));

const SESSION_COOKIE="shefa_session";
const VISITOR_COOKIE="shefa_visitor";
const SESSION_HOURS=12;
const DEVICE_HOURS=90*24; // "stay signed in on this device"; renewed while the simple screen is in use
const LOGIN_LIMIT={max:5,minutes:15};
const INQUIRY_LIMIT={max:8,minutes:60};
const LEGACY_ORIGIN="https://shefa-nadlan-gedera.roivil13.chatgpt.site";
const DEFAULT_OWNER_EMAIL="owner@shefa-nadlan.local";
const encoder=new TextEncoder();

const b64url=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");

function cookies(request) {
  const result={};
  for (const part of (request.headers.get("cookie")||"").split(";")) {
    const index=part.indexOf("=");
    if (index>0) result[part.slice(0,index).trim()]=part.slice(index+1).trim();
  }
  return result;
}
function cookie(name,value,maxAge,sameSite="Strict") {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=${sameSite}`;
}
async function hmacKey(secret,label) {
  const base=await crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const derived=await crypto.subtle.sign("HMAC",base,encoder.encode(label));
  return crypto.subtle.importKey("raw",derived,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
}
async function sign(secret,label,message) {
  return b64url(await crypto.subtle.sign("HMAC",await hmacKey(secret,label),encoder.encode(message)));
}
function sameText(a,b) {
  if (a.length!==b.length) return false;
  let diff=0;
  for (let i=0;i<a.length;i++) diff|=a.charCodeAt(i)^b.charCodeAt(i);
  return diff===0;
}
async function passwordMatches(env,given) {
  // Compare HMAC digests so the comparison time does not depend on the password.
  const expected=await sign(env.OFFICE_PASSWORD,"shefa-password-v1","password");
  const actual=await sign(typeof given==="string"?given:"","shefa-password-v1","password");
  return sameText(expected,actual);
}
async function sessionCookie(env,hours) {
  const expires=Date.now()+hours*3600*1000;
  return cookie(SESSION_COOKIE,`${expires}.${await sign(env.OFFICE_PASSWORD,"shefa-session-v1",`office:${expires}`)}`,hours*3600);
}
async function validSession(env,value) {
  if (!env.OFFICE_PASSWORD||!value) return false;
  const [expires,signature]=value.split(".");
  if (!/^\d{13}$/.test(expires||"")||Number(expires)<Date.now()) return false;
  return sameText(signature||"",await sign(env.OFFICE_PASSWORD,"shefa-session-v1",`office:${expires}`));
}

async function limited(env,kind,ip,limit) {
  if (!env.DB) return false;
  const since=new Date(Date.now()-limit.minutes*60000).toISOString();
  try {
    const row=await env.DB.prepare("SELECT count(*) AS count FROM site_rate_events WHERE kind=? AND ip=? AND at>?").bind(kind,ip,since).first();
    return (row?.count??0)>=limit.max;
  } catch { return false; }
}
async function record(env,kind,ip) {
  if (!env.DB) return;
  try {
    await env.DB.prepare("INSERT INTO site_rate_events (kind,ip,at) VALUES (?,?,?)").bind(kind,ip,new Date().toISOString()).run();
    if (Math.random()<0.05) await env.DB.prepare("DELETE FROM site_rate_events WHERE at<?").bind(new Date(Date.now()-86400000).toISOString()).run();
  } catch {}
}
async function clearAttempts(env,kind,ip) {
  try { await env.DB?.prepare("DELETE FROM site_rate_events WHERE kind=? AND ip=?").bind(kind,ip).run(); } catch {}
}

export function kvBucket(kv) {
  return {
    async put(key,bytes,options={}) {
      await kv.put(key,bytes,{metadata:{contentType:options.httpMetadata?.contentType||""}});
    },
    async get(key) {
      const value=await kv.get(key,"arrayBuffer");
      return value?{body:value,arrayBuffer:async()=>value}:null;
    },
    async delete(key) { await kv.delete(key); },
  };
}

const escapeHtml=text=>String(text).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function scoutPage() {
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>נכסים ללא תיווך וסטודיו | שפע נדל״ן</title><link rel="icon" href="/media/shefa-round.webp" type="image/webp">
<link rel="stylesheet" href="/styles.css?v=12"><link rel="stylesheet" href="/office.css?v=16"><link rel="stylesheet" href="/scout.css?v=2"><script type="module" src="/scout.mjs?v=4"></script></head>
<body class="office-app scout-app"><a class="skip" href="#scout-main">דילוג לתוכן הראשי</a>
<header class="scout-top"><a class="office-brand" href="/office"><img src="/media/shefa-round.webp" width="40" height="40" alt=""><span><strong>שפע נדל״ן</strong><small>חזרה לניהול המשרד</small></span></a>
<nav class="scout-tabs" aria-label="כלים"><a href="#listings" data-tab="listings">🔎 נכסים ללא תיווך</a><a href="#studio" data-tab="studio">🖼️ תמונות עם לוגו</a><a href="/office/photos">📁 תיקיות נכסים</a><a href="#writer" data-tab="writer">✍️ תיאור מהתמונות</a><a href="#messages" data-tab="messages">💬 נוסחי הודעות</a></nav></header>
<main id="scout-main" class="scout-main" tabindex="-1"><p id="scout-status" role="status" aria-live="polite"></p><div id="scout-view"></div></main></body></html>`;
}
function loginPage({error="",configured=true,simple=false,stay=simple}={}) {
  const message=!configured
    ?`<p class="note" role="alert">הכניסה למשרד עדיין לא הוגדרה. יש להגדיר סיסמה (OFFICE_PASSWORD) בהגדרות השרת.</p>`
    :error?`<p class="note" role="alert">${escapeHtml(error)}</p>`:"";
  return `<!doctype html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>כניסה לאזור המשרד | שפע נדל״ן</title>
<link rel="icon" href="/media/shefa-round.webp">
<style>
@font-face{font-family:Shefa Hebrew;src:url(/media/hebrew-regular.ttf) format("truetype");font-weight:400;font-display:swap}
@font-face{font-family:Shefa Hebrew;src:url(/media/hebrew-bold.ttf) format("truetype");font-weight:700;font-display:swap}
:root{--page:#faf9f5;--ink:#20372e;--forest:#264539;--muted:#53645a;--line:#e1e4db;--sand:#e9d7b3}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px 16px;background:var(--page);color:var(--ink);font-family:"Shefa Hebrew",Arial,sans-serif;line-height:1.55}
main{width:min(420px,100%);background:#fff;border:1px solid var(--line);border-radius:18px;padding:32px 28px;box-shadow:0 12px 40px #253d2e14}
.brand{display:flex;align-items:center;gap:12px;margin-bottom:22px}
.brand img{width:52px;height:52px;border-radius:50%}
.brand strong{display:block;font-size:1.25rem}
.brand span{color:var(--muted);font-size:.95rem}
h1{font-size:1.45rem;margin:0 0 6px}
p{margin:0 0 18px;color:var(--muted)}
label{display:block;font-weight:700;margin-bottom:6px}
input{width:100%;font:inherit;padding:12px 14px;border:1.5px solid #9aa69e;border-radius:10px;background:#fff;color:var(--ink)}
input:focus-visible,button:focus-visible,a:focus-visible{outline:3px solid #a97526;outline-offset:3px}
button{margin-top:18px;width:100%;font:inherit;font-weight:700;padding:13px;border:0;border-radius:10px;background:var(--forest);color:#fff;cursor:pointer}
button:hover{background:#1b3329}
.note{background:#fff4e0;border:1px solid var(--sand);color:#5b3b06;border-radius:10px;padding:10px 12px}
.stay{display:flex;align-items:center;gap:10px;margin:16px 0 0;font-weight:400}
.stay input{width:22px;height:22px;flex:none;accent-color:var(--forest)}
.back{display:inline-block;margin-top:18px;color:var(--forest);font-weight:700}
</style>
</head>
<body>
<main>
  <div class="brand"><img src="/media/shefa-round.webp" alt=""><div><strong>שפע נדל״ן</strong><span>אזור המשרד</span></div></div>
  <h1>כניסה לאזור המשרד</h1>
  <p>האזור מיועד לצוות המשרד בלבד.</p>
  ${message}
  <form method="post" action="/login">
    <label for="password">סיסמה</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required autofocus ${configured?"":"disabled"}>
    <label class="stay"><input type="checkbox" name="stay" value="1" ${stay?"checked":""}> להישאר מחובר במכשיר הזה</label>
    ${simple?'<input type="hidden" name="next" value="simple">':""}
    <button type="submit" ${configured?"":"disabled"}>כניסה</button>
  </form>
  <a class="back" href="/">חזרה לאתר ↩</a>
</main>
</body>
</html>`;
}
const htmlHeaders={"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","X-Robots-Tag":"noindex, nofollow","X-Frame-Options":"DENY"};
const redirect=(location,extra={})=>new Response(null,{status:303,headers:{Location:location,"Cache-Control":"no-store",...extra}});

function sameOrigin(request) {
  const origin=request.headers.get("origin");
  return !origin||origin===new URL(request.url).origin;
}

// Applies the SQL files from drizzle/ to a fresh database, once, in order. Each file runs in
// one D1 batch (a transaction) together with its bookkeeping row, so two instances starting
// at the same moment cannot apply the same file twice.
let migrated=null;
async function migrate(db,migrations) {
  await db.prepare("CREATE TABLE IF NOT EXISTS _site_migrations (name TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL)").run();
  const done=new Set((await db.prepare("SELECT name FROM _site_migrations").all()).results.map(row=>row.name));
  for (const {name,sql} of migrations) {
    if (done.has(name)) continue;
    const parts=sql.split("--> statement-breakpoint").map(part=>part.trim()).filter(Boolean);
    try {
      await db.batch([db.prepare("INSERT INTO _site_migrations (name,applied_at) VALUES (?,?)").bind(name,new Date().toISOString()),
        ...parts.map(part=>db.prepare(part))]);
    } catch(error) {
      const again=await db.prepare("SELECT name FROM _site_migrations WHERE name=?").bind(name).first();
      if (!again) throw error;
    }
  }
}

export function withSiteAuth(worker,{migrations=[],guides=[]}={}) {
  return {async fetch(request,env,ctx) {
    if (!env.BUCKET&&env.FILES) env={...env,BUCKET:kvBucket(env.FILES)};
    if (env.DB&&migrations.length) {
      migrated??=migrate(env.DB,migrations).catch(error=>{migrated=null;throw error;});
      await migrated;
    }
    const url=new URL(request.url);
    // One public address: once PRIMARY_HOST is set (e.g. sf-shefa.co.il), the workers.dev address
    // and www. answer page requests with a permanent redirect, so Google indexes a single site.
    const primary=env.PRIMARY_HOST;
    if (primary&&url.hostname!==primary&&(url.hostname.endsWith(".workers.dev")||url.hostname===`www.${primary}`)&&["GET","HEAD"].includes(request.method)) {
      return new Response(null,{status:301,headers:{Location:`https://${primary}${url.pathname}${url.search}`,"Cache-Control":"public, max-age=3600"}});
    }
    const path=url.pathname;
    const method=request.method;
    const ip=request.headers.get("cf-connecting-ip")||request.headers.get("x-forwarded-for")?.split(",")[0].trim()||"local";
    const jar=cookies(request);
    const owner=await validSession(env,jar[SESSION_COOKIE]);
    const setCookies=[];

    // WhatsApp and Facebook deliver messages here. Signed by Meta, checked in office-team.mjs.
    const verify=()=>sign(env.OFFICE_PASSWORD||"","shefa-webhook-v1","meta");
    if (path==="/webhooks/meta") {
      if (!env.OFFICE_PASSWORD) return new Response("not configured",{status:503});
      return webhook(request,env,ctx,{url,verify:await verify(),loadCatalog:()=>worker.fetch(new Request(new URL("/api/catalog",url)),env,ctx)});
    }

    if (path==="/login") {
      if (method==="GET"||method==="HEAD") {
        const simple=url.searchParams.get("next")==="simple";
        if (owner) return redirect(simple?"/office/simple":"/office");
        return new Response(method==="HEAD"?null:loginPage({configured:Boolean(env.OFFICE_PASSWORD),simple}),{headers:htmlHeaders});
      }
      if (method==="POST") {
        if (!env.OFFICE_PASSWORD) return new Response(loginPage({configured:false}),{status:503,headers:htmlHeaders});
        if (!sameOrigin(request)) return new Response(loginPage({error:"מקור הבקשה לא אושר."}),{status:403,headers:htmlHeaders});
        if (await limited(env,"login",ip,LOGIN_LIMIT)) {
          return new Response(loginPage({error:"יותר מדי ניסיונות כניסה. נסו שוב בעוד כרבע שעה."}),{status:429,headers:htmlHeaders});
        }
        const form=await request.formData().catch(()=>null);
        const simple=form?.get("next")==="simple", stay=form?.get("stay")==="1";
        if (await passwordMatches(env,form?.get("password"))) {
          await clearAttempts(env,"login",ip);
          return redirect(simple?"/office/simple":"/office",{"Set-Cookie":await sessionCookie(env,stay?DEVICE_HOURS:SESSION_HOURS)});
        }
        await record(env,"login",ip);
        return new Response(loginPage({error:"הסיסמה שגויה.",simple,stay}),{status:401,headers:htmlHeaders});
      }
      return new Response("Method not allowed",{status:405});
    }
    if (path==="/logout") {
      if (method!=="POST"||!sameOrigin(request)) return new Response("Method not allowed",{status:405});
      return redirect("/",{"Set-Cookie":cookie(SESSION_COOKIE,"",0)});
    }
    if (!owner&&(path==="/office"||path==="/office/"||path==="/office.html")&&(method==="GET"||method==="HEAD")) {
      return redirect("/login");
    }
    if (path==="/api/inquiries"&&method==="POST"&&!owner) {
      if (await limited(env,"inquiry",ip,INQUIRY_LIMIT)) {
        return new Response(JSON.stringify({error:"נשלחו יותר מדי פניות. נסו שוב מאוחר יותר או התקשרו אלינו."}),
          {status:429,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
      }
      await record(env,"inquiry",ip);
    }

    // Rebuild the identity headers from scratch: never trust what the client sent.
    const headers=new Headers();
    for (const [name,value] of request.headers) if (!name.toLowerCase().startsWith("oai-")) headers.append(name,value);
    if (owner) {
      headers.set("oai-authenticated-user-id","office-owner");
      headers.set("oai-authenticated-user-email",(env.OFFICE_OWNER_EMAIL||DEFAULT_OWNER_EMAIL).trim().toLowerCase());
    } else {
      let visitor=jar[VISITOR_COOKIE];
      if (!/^[0-9a-f-]{36}$/.test(visitor||"")) {
        visitor=crypto.randomUUID();
        setCookies.push(cookie(VISITOR_COOKIE,visitor,365*86400,"Lax"));
      }
      headers.set("oai-authenticated-user-id",`visitor-${visitor}`);
    }
    const innerEnv=env.OFFICE_OWNER_EMAIL?env:{...env,OFFICE_OWNER_EMAIL:DEFAULT_OWNER_EMAIL};
    const innerHeaders=new Headers(headers); innerHeaders.delete("content-length"); innerHeaders.delete("content-type");
    const inner=(target,init2={})=>worker.fetch(new Request(new URL(target,url),{method:"GET",headers:innerHeaders,redirect:"manual",...init2}),innerEnv,ctx);

    // Old sample-listing pages: send visitors to the real listings.
    if (/^\/properties\/[\w-]+\.html$/.test(path)&&(method==="GET"||method==="HEAD")) return redirect("/#listings",{"Cache-Control":"public, max-age=3600"});
    if (path==="/robots.txt"&&method==="GET") return robotsTxt(url);
    if (path==="/api/place"&&method==="GET") return placeLookup(env,url);
    if (path==="/sitemap.xml"&&method==="GET") return sitemapXml(url,guides,()=>inner("/api/catalog"));
    // ---- Facebook / Instagram publishing ----
    const forbidden=()=>new Response(JSON.stringify({error:"אזור המשרד זמין לבעל האתר לאחר התחברות."}),{status:403,headers:{"Content-Type":"application/json; charset=utf-8"}});
    if (path==="/office/social/connect"&&method==="GET") {
      if (!owner) return redirect("/login");
      if (!env.FB_APP_ID||!env.FB_APP_SECRET) return redirect("/office#marketing");
      const messages=url.searchParams.get("messages")==="1", state=(messages?"m-":"")+crypto.randomUUID();
      return redirect(connectRedirect(env,url.origin,state,{messages}),{"Set-Cookie":cookie("shefa_oauth",state,600,"Lax")});
    }
    if (path==="/office/social/callback"&&method==="GET") {
      const state=url.searchParams.get("state");
      if (!owner) {
        // The office session cookie is SameSite=Strict, so browsers leave it out when Facebook sends the owner back here.
        // Reload once from our own page: that request is same-site and carries the session.
        const code=url.searchParams.get("code");
        if (!code||!state||state!==jar.shefa_oauth||url.searchParams.has("again")) return redirect("/login");
        const next=`/office/social/callback?${new URLSearchParams({code,state,again:"1"})}`.replaceAll("&","&amp;");
        return new Response(`<!doctype html><html lang="he" dir="rtl"><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${next}"><title>מחברים את פייסבוק</title><p><a href="${next}">מחברים את פייסבוק. אם הדף לא מתקדם, לחצו כאן</a></p></html>`,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"same-origin"}});
      }
      if (!state||state!==jar.shefa_oauth||!url.searchParams.get("code")) return redirect("/office?social=error#marketing");
      if (state.startsWith("m-")) {
        const back=query=>redirect(`/office/team?${query}`,{"Set-Cookie":cookie("shefa_oauth","",0,"Lax")});
        try {
          const page=await connectCallback(env,url.origin,url.searchParams.get("code"));
          await connectPage(env,url.origin,await verify(),{page_id:page.id,page_token:page.token});
          await env.DB.prepare("INSERT INTO office_workers (id,mode,updated_at) VALUES ('page_listening',?,?) ON CONFLICT(id) DO UPDATE SET mode=excluded.mode,updated_at=excluded.updated_at").bind(page.id,new Date().toISOString()).run();
          return back("facebook=ok");
        } catch(error) { console.error("page_connect_failed",error.message); return back(`facebook=error&reason=${encodeURIComponent(error.message.slice(0,150))}`); }
      }
      try { await connectCallback(env,url.origin,url.searchParams.get("code")); return redirect("/office?social=ok#marketing",{"Set-Cookie":cookie("shefa_oauth","",0,"Lax")}); }
      catch(error) { console.error("social_connect_failed",error.message); return redirect(`/office?social=error&reason=${encodeURIComponent(error.message.slice(0,150))}#marketing`); }
    }
    if (path==="/api/office/social") {
      if (!owner) return forbidden();
      if (method==="GET") return new Response(JSON.stringify(await socialStatus(env)),{headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
      if (method==="POST"&&sameOrigin(request)) return updateSocial(env,await request.json().catch(()=>({})));
    }
    const socialPost=path.match(/^\/api\/office\/properties\/([0-9a-f-]{36})\/social-post$/i);
    if (socialPost&&method==="POST") {
      if (!owner||!sameOrigin(request)) return forbidden();
      const {text:own}=await request.json().catch(()=>({}))||{};
      const result=await publishProperty(env,socialPost[1],()=>inner(`/api/office/properties/${socialPost[1]}`),url.origin,{force:true,text:typeof own==="string"?own.trim().slice(0,1900):""});
      return new Response(JSON.stringify(result),{status:result.skipped==="not_connected"?409:200,headers:{"Content-Type":"application/json; charset=utf-8"}});
    }
    if (path==="/api/office/site-stats"&&method==="GET") {
      if (!owner) return new Response(JSON.stringify({error:"אזור המשרד זמין לבעל האתר לאחר התחברות."}),{status:403,headers:{"Content-Type":"application/json; charset=utf-8"}});
      const days=[7,30,90].includes(Number(url.searchParams.get("days")))?Number(url.searchParams.get("days")):30;
      return new Response(JSON.stringify(await statsReport(env,days,()=>inner("/api/catalog"),slugTowns)),{headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
    }
    // Importing listings: the office can pull photos of its own Yad2 listings through the server.
    if (path==="/api/office/import-image"&&method==="GET") {
      if (!owner) return forbidden();
      let target;
      try { target=new URL(url.searchParams.get("url")); } catch { return new Response("bad url",{status:400}); }
      if (target.protocol!=="https:"||!/(^|\.)yad2\.co\.il$/.test(target.hostname)) return new Response("host not allowed",{status:400});
      const upstream=await fetch(target,{headers:{"User-Agent":"Mozilla/5.0 (compatible; ShefaNadlanImport/1.0)"}});
      const type=upstream.headers.get("content-type")||"";
      if (!upstream.ok||!type.startsWith("image/")) return new Response("image not available",{status:502});
      return new Response(upstream.body,{headers:{"Content-Type":type,"Cache-Control":"no-store"}});
    }
    // "המשרד בצ'אט": one conversation over everything in the office.
    if ((path==="/office/chat"||path==="/office/chat/")&&(method==="GET"||method==="HEAD")) {
      if (!owner) return redirect("/login");
      return new Response(method==="HEAD"?null:chatPage(),{headers:htmlHeaders});
    }
    if (path==="/api/office/chat"||path.startsWith("/api/office/chat/")) {
      if (!owner||(method!=="GET"&&!sameOrigin(request))) return forbidden();
      if (!env.DB) return new Response(JSON.stringify({error:"מסד הנתונים לא מחובר."}),{status:503,headers:{"Content-Type":"application/json; charset=utf-8"}});
      return officeChat(request,env,ctx,path);
    }
    // Photo folders: a folder per property, photos already enhanced and stamped with the logo.
    if ((path==="/office/photos"||path==="/office/photos/")&&(method==="GET"||method==="HEAD")) {
      if (!owner) return redirect("/login");
      return new Response(method==="HEAD"?null:photosPage(),{headers:htmlHeaders});
    }
    if (path==="/api/office/photos"||path.startsWith("/api/office/photos/")) {
      if (!owner||(method!=="GET"&&!sameOrigin(request))) return forbidden();
      if (!env.DB||!env.BUCKET) return new Response(JSON.stringify({error:"האחסון של המשרד לא מחובר."}),{status:503,headers:{"Content-Type":"application/json; charset=utf-8"}});
      const result=await photoFolders(request,env,path,url);
      if (result.ok&&path.endsWith("/publish")) { // same follow-up as a photo uploaded from the property screen
        const {added,propertyId}=await result.clone().json();
        const task=added?autoPublish(env,propertyId,()=>inner(`/api/office/properties/${propertyId}`),url.origin).catch(error=>console.error("notify_error",error?.message)):null;
        if (task&&ctx?.waitUntil) ctx.waitUntil(task);
      }
      return result;
    }
    // Virtual tours: arranged here, opened by clients at /tour/<property> (worker/index.mjs).
    if ((path==="/office/tours"||path==="/office/tours/")&&(method==="GET"||method==="HEAD")) {
      if (!owner) return redirect("/login");
      return new Response(method==="HEAD"?null:toursPage(),{headers:htmlHeaders});
    }
    const tourPreview=path.match(/^\/office\/tours\/([0-9a-f-]{36})\/preview$/);
    if (tourPreview&&method==="GET") return owner?tourPage(env,tourPreview[1],url.origin,{preview:true}):redirect("/login");
    if (path==="/api/office/tours"||path.startsWith("/api/office/tours/")) {
      if (!owner||(method!=="GET"&&!sameOrigin(request))) return forbidden();
      if (!env.DB||!env.BUCKET) return new Response(JSON.stringify({error:"האחסון של המשרד לא מחובר."}),{status:503,headers:{"Content-Type":"application/json; charset=utf-8"}});
      const photo=path.match(/^\/api\/office\/tours\/photo\/([0-9a-f-]{36})$/);
      return photo&&method==="GET"?officePhoto(env,photo[1]):officeTours(request,env,path);
    }
    // Facebook groups by area. A person posts; the office keeps the list and the record.
    if ((path==="/office/groups"||path==="/office/groups/")&&(method==="GET"||method==="HEAD")) {
      if (!owner) return redirect("/login");
      return new Response(method==="HEAD"?null:groupsPage(),{headers:htmlHeaders});
    }
    if (path==="/api/office/groups"||path.startsWith("/api/office/groups/")) {
      if (!owner||(method!=="GET"&&!sameOrigin(request))) return forbidden();
      if (!env.DB) return new Response(JSON.stringify({error:"מסד הנתונים לא מחובר."}),{status:503,headers:{"Content-Type":"application/json; charset=utf-8"}});
      return facebookGroups(request,env,path);
    }
    // The simple screen: four big buttons over the same data, installed as an icon on the phone.
    if (path===MANIFEST_PATH&&(method==="GET"||method==="HEAD")) return simpleManifest();
    if ((path==="/office/simple"||path==="/office/simple/")&&(method==="GET"||method==="HEAD")) {
      if (!owner) return redirect("/login?next=simple");
      const left=Number(jar[SESSION_COOKIE].split(".")[0])-Date.now(); // only a "stay signed in" session is renewed
      const renew=left>SESSION_HOURS*3600000&&left<(DEVICE_HOURS-24)*3600000;
      return new Response(method==="HEAD"?null:simplePage(),{headers:{...htmlHeaders,...(renew?{"Set-Cookie":await sessionCookie(env,DEVICE_HOURS)}:{})}});
    }
    if (path.startsWith("/api/office/simple/")) {
      if (!owner||(method!=="GET"&&!sameOrigin(request))) return forbidden();
      return simpleOffice(request,env,path);
    }
    // "הצוות": the workers under the chat's manager.
    if ((path==="/office/team"||path==="/office/team/")&&(method==="GET"||method==="HEAD")) {
      if (!owner) return redirect("/login");
      return new Response(method==="HEAD"?null:teamPage(),{headers:htmlHeaders});
    }
    if (path==="/api/office/team"||path.startsWith("/api/office/team/")) {
      if (!owner||(method!=="GET"&&!sameOrigin(request))) return forbidden();
      if (!env.DB) return new Response(JSON.stringify({error:"מסד הנתונים לא מחובר."}),{status:503,headers:{"Content-Type":"application/json; charset=utf-8"}});
      const activity=new Headers(innerHeaders);activity.set("content-type","application/json");activity.set("origin",url.origin);
      return officeTeam(request,env,path,{origin:url.origin,verify:await verify(),loadProperty:id=>inner(`/api/office/properties/${id}`),
        note:(lead,text)=>inner(`/api/office/leads/${lead}/activity`,{method:"POST",headers:activity,body:JSON.stringify({requestId:crypto.randomUUID(),note:text.slice(0,1300)})}).then(r=>{if(!r.ok)console.error("lead_note_failed",r.status);},error=>console.error("lead_note_failed",error.message))});
    }
    // "שפע סורק": private listings from Yad2, ready owner messages, photo studio and copy from photos.
    if ((path==="/office/scout"||path==="/office/scout/")&&(method==="GET"||method==="HEAD")) {
      if (!owner) return redirect("/login");
      return new Response(method==="HEAD"?null:scoutPage(),{headers:htmlHeaders});
    }
    if (path.startsWith("/api/office/scout")) {
      const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
      if (!owner) return reply({error:"אזור המשרד זמין לבעל האתר לאחר התחברות."},403);
      if (method!=="GET"&&!sameOrigin(request)) return forbidden();
      if (!env.DB) return reply({error:"מסד הנתונים לא מחובר."},503);
      if (path==="/api/office/scout"&&method==="GET") return reply(await scoutList(env,{days:Number(url.searchParams.get("days"))||30}));
      if (path==="/api/office/scout/run"&&method==="POST") return reply(await scanListings(env));
      if (path==="/api/office/scout/report"&&method==="POST") return reply(await morningReport(env,url.origin));
      if (path==="/api/office/scout/templates"&&method==="POST") return reply(await scoutSaveTemplates(env,await request.json().catch(()=>({}))));
      if (path==="/api/office/scout/describe"&&method==="POST") return describeFromPhotos(env,await request.json().catch(()=>({})));
      if (path==="/api/office/scout/manual"&&method==="POST") { const result=await scoutAddManual(env,await request.json().catch(()=>({}))); return reply(result,result.status||201); }
      const one=path.match(/^\/api\/office\/scout\/listings\/([\w-]{4,24})$/);
      if (one&&method==="POST") { const result=await scoutUpdate(env,one[1],await request.json().catch(()=>({}))); return reply(result,result.status||200); }
      return reply({error:"not found"},404);
    }
    if (path==="/api/office/ai-describe"&&method==="POST") {
      if (!owner||!sameOrigin(request)) return forbidden();
      if (!env.AI) return new Response(JSON.stringify({error:"כתיבה עם AI עדיין לא הופעלה בשרת."}),{status:503,headers:{"Content-Type":"application/json; charset=utf-8"}});
      const d=await request.json().catch(()=>({}));
      const text=(value,max)=>typeof value==="string"?value.trim().slice(0,max):"";
      const number=value=>Number.isFinite(Number(value))&&value!==""?Number(value):null;
      const specs={additionalArea:number(d.additionalArea),lotArea:number(d.lotArea),floor:number(d.floor),floorCount:number(d.floorCount),condition:text(d.condition,90),availableOn:text(d.availableOn,20)};
      for (const key of ["lift","parking","shelter","balcony","storage","yard"]) specs[key]=d[key]==="yes";
      const property={deal:d.deal==="rent"?"rent":"sale",property_type:text(d.type,40),town:text(d.town,70),neighborhood:text(d.neighborhood,95),
        rooms:number(d.rooms),area:number(d.area),price:number(d.price)||0,description:text(d.description,3000),hoodFacts:hoodFacts(d.hoodFacts),specs,status:"draft"};
      if (!property.town) return new Response(JSON.stringify({error:"יש למלא לפחות יישוב לפני שיפור התיאור."}),{status:400,headers:{"Content-Type":"application/json; charset=utf-8"}});
      const copy=await writeCopy(env,property,"site","warm","");
      return new Response(JSON.stringify(copy??{error:"שירות ה-AI לא החזיר טקסט כרגע. נסו שוב בעוד רגע."}),{status:copy?200:502,headers:{"Content-Type":"application/json; charset=utf-8"}});
    }
    const ai=path.match(aiCopyPath);
    if (ai&&method==="POST") {
      if (!owner||!sameOrigin(request)) return new Response(JSON.stringify({error:"אזור המשרד זמין לבעל האתר לאחר התחברות."}),{status:403,headers:{"Content-Type":"application/json; charset=utf-8"}});
      const data=await request.json().catch(()=>({}));
      return aiCopy(env,data,()=>inner(`/api/office/properties/${ai[1]}`),url.origin);
    }

    const init={method,headers,redirect:"manual"};
    // New inquiries are read here first so the office can be emailed about them.
    const inquiryText=path==="/api/inquiries"&&method==="POST"&&(notifyReady(env)||whatsappReady(env))?await request.text():null;
    if (inquiryText!==null) init.body=inquiryText;
    else if (method!=="GET"&&method!=="HEAD") {init.body=request.body; init.duplex="half";}
    let response=await worker.fetch(new Request(request.url,init),innerEnv,ctx);
    const later=promise=>{const task=promise.catch(error=>console.error("notify_error",error?.message)); if (ctx?.waitUntil) ctx.waitUntil(task); return task;};
    if (inquiryText!==null&&response.status===201) {
      try {
        const lead=JSON.parse(inquiryText);
        if (notifyReady(env)) { const {subject,html}=leadEmail(lead,url.origin); later(sendEmail(env,subject,html)); }
        if (whatsappReady(env)) later(sendWhatsApp(env,leadWhatsApp(lead,url.origin)));
      } catch {}
    }
    const savedProperty=owner&&response.ok&&path.match(/^\/api\/office\/properties(?:\/([0-9a-f-]{36}))?$/i);
    if (savedProperty&&(method==="POST"||method==="PUT")) {
      const id=savedProperty[1]||(await response.clone().json().catch(()=>({}))).id;
      if (id&&notifyReady(env)) later(notifyMatches(env,id,()=>inner("/api/office/state"),url.origin));
      if (id) later(autoPublish(env,id,()=>inner(`/api/office/properties/${id}`),url.origin));
    }
    const uploaded=owner&&response.status===201&&method==="POST"&&url.searchParams.get("public")==="1"&&path.match(/^\/api\/office\/properties\/([0-9a-f-]{36})\/files$/i);
    if (uploaded) later(autoPublish(env,uploaded[1],()=>inner(`/api/office/properties/${uploaded[1]}`),url.origin));

    const type=response.headers.get("content-type")||"";
    if (response.status===404&&(method==="GET"||method==="HEAD")&&!path.startsWith("/api/")&&!/\.(webp|jpg|png|svg|ttf|css|m?js|txt)$/.test(path)) {
      response=new Response(method==="HEAD"?null:notFoundPage(),{status:404,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}});
    } else if (type.startsWith("text/html")||type.includes("xml")) {
      // The pages were written for the old address; point canonical/OG links at this site.
      let text=publicHtml((await response.text()).replaceAll(LEGACY_ORIGIN,url.origin),path,env);
      if (method==="GET"&&response.status===200&&!owner) text=await injectSold(await injectListings(text,()=>inner("/api/catalog"),url.origin),()=>inner("/api/sold"));
      response=new Response(method==="HEAD"?null:text,response);
    }
    response=new Response(response.body,response);
    for (const value of setCookies) response.headers.append("Set-Cookie",value);
    const h=response.headers;
    h.set("X-Content-Type-Options","nosniff");
    h.set("Referrer-Policy","strict-origin-when-cross-origin");
    h.set("Permissions-Policy","camera=(), microphone=(), geolocation=(), interest-cohort=()");
    if ((h.get("content-type")||"").startsWith("text/html")) h.set("X-Frame-Options","SAMEORIGIN");
    if (url.protocol==="https:") h.set("Strict-Transport-Security","max-age=31536000");
    publicHeaders(response,path,env);
    if (!owner&&response.status===200&&(response.headers.get("content-type")||"").startsWith("text/html")) later(countView(env,request,url));
    return response;
  },
  // Cron Triggers (wrangler.toml): hourly lead reminders, weekly report on Sunday morning.
  async scheduled(event,env,ctx) {
    if (!env.BUCKET&&env.FILES) env={...env,BUCKET:kvBucket(env.FILES)};
    if (env.DB&&migrations.length) {
      migrated??=migrate(env.DB,migrations).catch(error=>{migrated=null;throw error;});
      await migrated;
    }
    const origin=env.SITE_ORIGIN||"https://shefa-nadlan.roivil13.workers.dev";
    const loadCatalog=()=>worker.fetch(new Request(`${origin}/api/catalog`),env,ctx);
    if (event.cron===SCOUT_DAILY_CRON) {
      await morningReport(env,origin).catch(error=>console.error("report_failed",error?.message));
      if (env.DB) await morningTeam(env,origin);
    }
    else if (isWeekly(event.cron)) await weeklyReport(env,origin,loadCatalog,slugTowns);
    else {
      await remindLeads(env,origin).catch(error=>console.error("reminders_failed",error?.message));
      if (env.DB) await answerForgotten(env,{origin,loadCatalog}).catch(error=>console.error("answers_failed",error?.message));
      const scan=await scanListings(env).catch(error=>({ok:false,error:error?.message}));
      if (scan&&!scan.ok) console.error("scout_scan_failed",scan.error);
    }
  }};
}
