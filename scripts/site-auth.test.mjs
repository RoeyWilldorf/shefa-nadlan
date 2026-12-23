import test from "node:test";
import assert from "node:assert/strict";
import {localDatabase,localBucket} from "./local-bindings.mjs";
import {collectAssets} from "./build.mjs";
import {makeWorker} from "../worker/index.mjs";
import {withSiteAuth} from "../worker/site-auth.mjs";

const origin="https://shefa.example";
const env={DB:localDatabase(),BUCKET:localBucket(),OFFICE_PASSWORD:"correct horse",OFFICE_OWNER_EMAIL:"owner@shefa.example"};
const site=withSiteAuth(makeWorker(await collectAssets()));
const call=(path,init={})=>site.fetch(new Request(origin+path,{redirect:"manual",...init}),env);

test("spoofed platform identity headers are ignored",async()=>{
  const response=await call("/api/office/state",{headers:{"oai-authenticated-user-id":"x","oai-authenticated-user-email":"owner@shefa.example"}});
  assert.equal(response.status,403);
});
test("office page redirects anonymous visitors to the login page",async()=>{
  const response=await call("/office");
  assert.equal(response.status,303);
  assert.equal(response.headers.get("location"),"/login");
});
test("public inquiry works without login and gets a visitor cookie",async()=>{
  const response=await call("/api/inquiries",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},
    body:JSON.stringify({name:"בדיקה",phone:"0501234567",propertyId:"gedera-01",intent:"buy",consent:true})});
  assert.equal(response.status,201);
  assert.match(response.headers.get("set-cookie")||"",/shefa_visitor=/);
});
test("wrong password is rejected, right password opens the office",async()=>{
  const form=password=>({method:"POST",headers:{Origin:origin},body:new URLSearchParams({password})});
  assert.equal((await call("/login",form("wrong"))).status,401);
  const ok=await call("/login",form("correct horse"));
  assert.equal(ok.status,303);
  const session=ok.headers.get("set-cookie").split(";")[0];
  assert.equal((await call("/api/office/state",{headers:{cookie:session}})).status,200);
  assert.equal((await call("/api/office/state",{headers:{cookie:session.slice(0,-3)+"abc"}})).status,403);
});
test("canonical links point at the current site",async()=>{
  const html=await (await call("/")).text();
  assert.ok(html.includes(`href="${origin}/"`));
  assert.ok(!html.includes("chatgpt.site"));
});

test("robots.txt and sitemap.xml are served",async()=>{
  const robots=await (await call("/robots.txt")).text();
  assert.match(robots,/Disallow: \/office/);
  assert.match(robots,new RegExp(`Sitemap: ${origin}/sitemap.xml`));
  const sitemap=await (await call("/sitemap.xml")).text();
  assert.match(sitemap,/<urlset/);
  assert.ok(sitemap.includes(`<loc>${origin}/</loc>`));
});
test("public pages are indexable, demo and office pages are not",async()=>{
  const home=await call("/");
  assert.equal(home.headers.get("x-robots-tag"),null);
  assert.ok(!(await home.text()).includes('content="noindex'));
  const demo=await call("/properties/gedera-01.html");
  assert.equal(demo.status,303,"old sample listings redirect to the real ones");
  assert.equal(demo.headers.get("location"),"/#listings");
  const login=await call("/login");
  assert.match(login.headers.get("x-robots-tag")||"",/noindex/);
});
test("unknown pages get a friendly 404 page",async()=>{
  const response=await call("/no-such-page");
  assert.equal(response.status,404);
  assert.match(await response.text(),/העמוד שחיפשתם לא נמצא/);
});
test("AI copy is owner-only and uses only the property's facts",async()=>{
  const form={method:"POST",headers:{Origin:origin},body:new URLSearchParams({password:"correct horse"})};
  const session=(await call("/login",form)).headers.get("set-cookie").split(";")[0];
  const draft={title:"דירת בדיקה",town:"אשדוד",neighborhood:"מרכז",price:1990000,deal:"sale",type:"דירה",status:"draft",rooms:4,area:100,
    address:"רחוב סודי 1",owner:"בעל נכס",ownerPhone:"0501234567",agent:"סוכן",notes:"פנימי",parking:true,description:"דירה מוארת"};
  const created=await call("/api/office/properties",{method:"POST",headers:{cookie:session,Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(draft)});
  const {id}=await created.json();
  let prompt="";
  env.AI={run:async(model,input)=>{prompt=JSON.stringify(input);return {response:"כותרת: דירה מוארת באשדוד\n\nגוף הנוסח לבדיקה עם מספיק טקסט."};}};
  const anonymous=await call(`/api/office/properties/${id}/ai-copy`,{method:"POST",headers:{Origin:origin},body:"{}"});
  assert.equal(anonymous.status,403);
  const response=await call(`/api/office/properties/${id}/ai-copy`,{method:"POST",headers:{cookie:session,Origin:origin,"Content-Type":"application/json"},body:JSON.stringify({channel:"facebook"})});
  assert.equal(response.status,200);
  const copy=await response.json();
  assert.equal(copy.title,"דירה מוארת באשדוד");
  assert.ok(prompt.includes("אשדוד")&&prompt.includes("חניה"));
  assert.ok(!prompt.includes("רחוב סודי")&&!prompt.includes("0501234567"),"private details must not reach the AI");
  delete env.AI;
});

test("office gets an email for a new lead and for leads matching a newly published property",async()=>{
  const sent=[];
  const realFetch=globalThis.fetch;
  globalThis.fetch=async(url,init)=>{ if(String(url).startsWith("https://api.resend.com")){sent.push(JSON.parse(init.body));return new Response("{}",{status:200});} return realFetch(url,init); };
  env.RESEND_API_KEY="re_test"; env.NOTIFY_EMAIL="office@example.com";
  const waits=[]; const ctx={waitUntil:p=>waits.push(p)};
  const fetchSite=(path,init={})=>site.fetch(new Request(origin+path,{redirect:"manual",...init}),env,ctx);
  try {
    const lead=await fetchSite("/api/inquiries",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},
      body:JSON.stringify({name:"דנה כהן",phone:"0541234567",intent:"buy",town:"רחובות",budget:3000000,rooms:"4",consent:true,message:"ביקש/ה עדכון כשיעלה נכס מתאים"})});
    assert.equal(lead.status,201);
    await Promise.all(waits);
    assert.equal(sent.length,1);
    assert.match(sent[0].subject,/בקשה לעדכון על נכס · רחובות · דנה כהן/);
    assert.ok(sent[0].html.includes("wa.me/972541234567"));

    const login=await fetchSite("/login",{method:"POST",headers:{Origin:origin},body:new URLSearchParams({password:"correct horse"})});
    const cookie=login.headers.get("set-cookie").split(";")[0];
    const json={cookie,Origin:origin,"Content-Type":"application/json"};
    const draft={title:"דירת 5 חדרים",town:"רחובות",neighborhood:"",price:2500000,deal:"sale",type:"דירה",status:"draft",rooms:5,area:120,
      address:"x",owner:"y",ownerPhone:"0501234567",agent:"a",notes:"n",description:"תיאור"};
    const {id}=await (await fetchSite("/api/office/properties",{method:"POST",headers:json,body:JSON.stringify(draft)})).json();
    await Promise.all(waits.splice(0));
    assert.equal(sent.length,1,"a draft property must not notify anyone");
    const publish={...draft,status:"active",verified:true,approved:true,distinctProperty:true,version:1,changeReason:"פרסום הנכס באתר"};
    assert.equal((await fetchSite(`/api/office/properties/${id}`,{method:"PUT",headers:json,body:JSON.stringify(publish)})).status,200);
    await Promise.all(waits.splice(0));
    assert.equal(sent.length,2);
    assert.match(sent[1].subject,/מתאים ל-2 לקוחות/); // includes the earlier general buy lead
    assert.ok(sent[1].html.includes("דנה כהן"));
    const again={...publish,price:2490000,version:2,changeReason:"עדכון מחיר"};
    await fetchSite(`/api/office/properties/${id}`,{method:"PUT",headers:json,body:JSON.stringify(again)});
    await Promise.all(waits.splice(0));
    assert.equal(sent.length,2,"each property notifies only once");
  } finally {
    globalThis.fetch=realFetch; delete env.RESEND_API_KEY; delete env.NOTIFY_EMAIL;
  }
});

test("visitor page views are counted (not bots, not the office) and reported to the owner",async()=>{
  const waits=[]; const ctx={waitUntil:p=>waits.push(p)};
  const visit=(path,headers={})=>site.fetch(new Request(origin+path,{headers}),env,ctx);
  await visit("/?utm_source=facebook");
  await visit("/areas/rehovot.html",{referer:"https://www.google.com/"});
  await visit("/areas/rehovot.html",{"user-agent":"Googlebot/2.1"});
  await visit("/login");
  await Promise.all(waits);
  const login=await call("/login",{method:"POST",headers:{Origin:origin},body:new URLSearchParams({password:"correct horse"})});
  const cookie=login.headers.get("set-cookie").split(";")[0];
  assert.equal((await call("/api/office/site-stats")).status,403);
  const report=await (await call("/api/office/site-stats?days=7",{headers:{cookie}})).json();
  const rehovot=report.pages.find(p=>p.path==="/areas/rehovot.html");
  assert.equal(rehovot.views,1,"bots are not counted");
  assert.equal(rehovot.label,"אזור: רחובות");
  assert.ok(!report.pages.some(p=>p.path==="/login"));
  assert.ok(report.sources.some(s=>s.source==="Google"));
  assert.ok(report.sources.some(s=>s.source==="Facebook"));
});

test("photo enhancement brightens dark, flat photos without breaking pixels",async()=>{
  const {enhancePixels}=await import("../dist/photo-enhance.mjs");
  const n=5000,d=new Uint8ClampedArray(n*4);
  for(let i=0;i<n;i++){const v=40+(i%60);d.set([v,v+5,v+20,255],i*4);}
  const mean=()=>{let s=0;for(let i=0;i<d.length;i+=4)s+=d[i]+d[i+1]+d[i+2];return s/n/3;};
  const before=mean(); enhancePixels(d); const after=mean();
  assert.ok(after>before+20,`expected brighter (${before} -> ${after})`);
  for(let i=3;i<d.length;i+=4) assert.equal(d[i],255);
});

test("Facebook/Instagram: connect stores the page token server-side and publishing posts to both",async()=>{
  const calls=[]; const realFetch=globalThis.fetch;
  globalThis.fetch=async(url,init)=>{
    const u=String(url);
    if(!u.startsWith("https://graph.facebook.com")) return realFetch(url,init);
    calls.push({u,body:init?.body?String(init.body):""});
    const reply=data=>new Response(JSON.stringify(data),{status:200});
    if(u.includes("/oauth/access_token")) return reply({access_token:"user-token"});
    if(u.includes("/me/accounts")) return reply({data:[{id:"111",name:"שפע נדל״ן",access_token:"page-token",instagram_business_account:{id:"222",username:"shefanadlan"}}]});
    if(u.includes("/111/photos")) return reply({id:"p1",post_id:"111_p1"});
    if(u.includes("/222/media_publish")) return reply({id:"ig-post"});
    if(u.includes("/222/media")) return reply({id:"container"});
    if(u.includes("/container?")) return reply({status_code:"FINISHED"});
    return reply({});
  };
  env.FB_APP_ID="app"; env.FB_APP_SECRET="secret";
  try {
    const login=await call("/login",{method:"POST",headers:{Origin:origin},body:new URLSearchParams({password:"correct horse"})});
    const cookie=login.headers.get("set-cookie").split(";")[0];
    const start=await call("/office/social/connect",{headers:{cookie}});
    assert.equal(start.status,303);
    assert.match(start.headers.get("location"),/facebook\.com\/v\d+\.\d+\/dialog\/oauth.*pages_manage_posts/);
    const state=start.headers.get("set-cookie").match(/shefa_oauth=([^;]+)/)[1];
    env.FB_LOGIN_CONFIG_ID="cfg9";
    const byConfig=new URL((await call("/office/social/connect?messages=1",{headers:{cookie}})).headers.get("location")).searchParams;
    delete env.FB_LOGIN_CONFIG_ID;
    assert.deepEqual([byConfig.get("config_id"),byConfig.get("scope")],["cfg9",null]);
    assert.equal((await call(`/office/social/callback?code=abc&state=wrong`,{headers:{cookie:`${cookie}; shefa_oauth=${state}`}})).headers.get("location"),"/office?social=error#marketing");
    // Coming back from Facebook the browser omits the Strict session cookie, so the page reloads itself once.
    const returned=await call(`/office/social/callback?code=abc&state=${state}`,{headers:{cookie:`shefa_oauth=${state}`}});
    assert.equal(returned.status,200);
    const again=(await returned.text()).match(/url=([^"]+)"/)[1].replaceAll("&amp;","&");
    assert.equal(again,`/office/social/callback?code=abc&state=${state}&again=1`);
    assert.equal((await call(again,{headers:{cookie:`shefa_oauth=${state}`}})).headers.get("location"),"/login","reloads only once");
    assert.equal((await call(`/office/social/callback?code=abc&state=${state}`)).headers.get("location"),"/login","a visitor without the state cookie gets the login page");
    const done=await call(again,{headers:{cookie:`${cookie}; shefa_oauth=${state}`}});
    assert.equal(done.headers.get("location"),"/office?social=ok#marketing");
    const status=await (await call("/api/office/social",{headers:{cookie}})).json();
    assert.equal(status.page,"שפע נדל״ן"); assert.equal(status.instagram,"shefanadlan"); assert.equal(status.auto,false,"nothing is published without approval until it is switched on");
    assert.ok(!JSON.stringify(status).includes("page-token"),"the token never goes to the browser");

    const json={cookie,Origin:origin,"Content-Type":"application/json"};
    const draft={title:"דירה לבדיקת רשתות",town:"גדרה",neighborhood:"",price:1500000,deal:"sale",type:"דירה",status:"draft",rooms:3,area:80,address:"x",owner:"y",ownerPhone:"0501234567",agent:"a",notes:"n",description:"תיאור"};
    const {id}=await (await call("/api/office/properties",{method:"POST",headers:json,body:JSON.stringify(draft)})).json();
    const png=Uint8Array.from([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,1,0,0,0,1,8,2,0,0,0]);
    await call(`/api/office/properties/${id}/files?label=photo&public=1&branded=1`,{method:"POST",headers:{cookie,Origin:origin},body:png});
    await call(`/api/office/properties/${id}`,{method:"PUT",headers:json,body:JSON.stringify({...draft,status:"active",verified:true,approved:true,distinctProperty:true,version:1,changeReason:"פרסום"})});
    const post=await (await call(`/api/office/properties/${id}/social-post`,{method:"POST",headers:{cookie,Origin:origin}})).json();
    assert.deepEqual(post.results.map(r=>[r.network,r.error]),[["facebook",null],["instagram",null]]);
    const fb=calls.find(c=>c.u.includes("/111/photos"));
    assert.ok(fb.body.includes("access_token=page-token"));
    assert.ok(decodeURIComponent(fb.body).includes(`/listing/${id}`));
  } finally { globalThis.fetch=realFetch; delete env.FB_APP_ID; delete env.FB_APP_SECRET; }
});

test("AI description helper works from unsaved form values and is owner-only",async()=>{
  let prompt=""; env.AI={run:async(model,input)=>{prompt=JSON.stringify(input);return {response:"דירת 4 חדרים בגדרה\n\nתיאור משופר ומפורט של הדירה."};}};
  try {
    const body=JSON.stringify({town:"גדרה",deal:"sale",type:"דירה",rooms:"4",area:"100",price:"2000000",parking:"yes",description:"דירה יפה",owner:"סודי",ownerPhone:"0501234567"});
    assert.equal((await call("/api/office/ai-describe",{method:"POST",headers:{Origin:origin},body})).status,403);
    const login=await call("/login",{method:"POST",headers:{Origin:origin},body:new URLSearchParams({password:"correct horse"})});
    const cookie=login.headers.get("set-cookie").split(";")[0];
    const result=await (await call("/api/office/ai-describe",{method:"POST",headers:{cookie,Origin:origin,"Content-Type":"application/json"},body})).json();
    assert.equal(result.title,"דירת 4 חדרים בגדרה");
    assert.ok(prompt.includes("חניה")&&prompt.includes("דירה יפה"));
    assert.ok(!prompt.includes("סודי")&&!prompt.includes("0501234567"));
  } finally { delete env.AI; }
});

test("listing import image proxy is owner-only and limited to Yad2 hosts",async()=>{
  const realFetch=globalThis.fetch;
  globalThis.fetch=async(u,i)=>String(u).startsWith("https://img.yad2.co.il/")?new Response(new Uint8Array([1,2,3]),{headers:{"Content-Type":"image/jpeg"}}):realFetch(u,i);
  try {
    const q="/api/office/import-image?url="+encodeURIComponent("https://img.yad2.co.il/Pic/1.jpg");
    assert.equal((await call(q)).status,403);
    const login=await call("/login",{method:"POST",headers:{Origin:origin},body:new URLSearchParams({password:"correct horse"})});
    const cookie=login.headers.get("set-cookie").split(";")[0];
    const ok=await call(q,{headers:{cookie}});
    assert.equal(ok.status,200); assert.equal(ok.headers.get("content-type"),"image/jpeg");
    assert.equal((await call("/api/office/import-image?url="+encodeURIComponent("https://evil.example/x.jpg"),{headers:{cookie}})).status,400);
  } finally { globalThis.fetch=realFetch; }
});

test("redirects other addresses to the primary domain once it is set", async () => {
  const {withSiteAuth} = await import("../worker/site-auth.mjs");
  const site = withSiteAuth({fetch: async () => new Response("ok")}, {migrations: [], guides: []});
  const r = await site.fetch(new Request("https://shefa-nadlan.roivil13.workers.dev/areas/gedera.html?x=1"), {PRIMARY_HOST: "sf-shefa.co.il"}, {});
  assert.equal(r.status, 301);
  assert.equal(r.headers.get("Location"), "https://sf-shefa.co.il/areas/gedera.html?x=1");
  const www = await site.fetch(new Request("https://www.sf-shefa.co.il/"), {PRIMARY_HOST: "sf-shefa.co.il"}, {});
  assert.equal(www.headers.get("Location"), "https://sf-shefa.co.il/");
  const none = await site.fetch(new Request("https://shefa-nadlan.roivil13.workers.dev/robots.txt"), {}, {});
  assert.notEqual(none.status, 301);
});
