import assert from "node:assert/strict";
import test from "node:test";
import {localDatabase} from "./local-bindings.mjs";
import {parseFeed,parseItem,normalizeItem,parseMadlan,normalizeMadlan,scanListings,morningReport,scoutList,scoutUpdate,scoutAddManual,ownerMessage,waNumber} from "../worker/site-scout.mjs";

const ad=(token,price,adType="private",extra={})=>({token,adType,price,address:{city:{text:"גדרה"},neighborhood:{text:"עמק הנשר"},street:{text:"לילך"},house:{number:15,floor:2}},
  additionalDetails:{property:{text:"דירה"},roomsCount:4,squareMeter:110},metaData:{coverImage:"https://img.yad2.co.il/Pic/a.jpeg"},tags:[{name:"חניה"}],...extra});
const feedHtml=(items,totalPages=2)=>`<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({props:{pageProps:{dehydratedState:{queries:[
  {state:{data:{yad2:items,yad1:{},platinum:[],pagination:{total:items.length,totalPages},lookalike:[]}},queryKey:["realestate-forsale-feed",{}]}]}}}})}</script></html>`;
const itemHtml=(token,name)=>`<script id="__NEXT_DATA__">{"props":{"pageProps":{"dehydratedState":{"queries":[{"state":{"data":{"token":"${token}","adType":"private","searchText":"שם מוכר ${name} תאור לקוח דירה מוארת","customer":{"name":"${name}","id":1},"dates":{"updatedAt":"2026-12-21T10:00:00","createdAt":"2026-12-20T09:30:00"}}},"queryKey":["item","${token}"]}]}}}}</script>`;

test("feed parsing reads every list and keeps only what we need", () => {
  const feed=parseFeed(feedHtml([ad("aaaa1",2000000),ad("bbbb2",1500000,"commercial")],7));
  assert.equal(feed.items.length,2);
  assert.equal(feed.totalPages,7);
  const item=normalizeItem(feed.items[0],"sale");
  assert.equal(item.city,"גדרה"); assert.equal(item.rooms,4); assert.equal(item.floor,2); assert.equal(item.tags,"חניה");
  assert.equal(parseFeed("<html>captcha</html>"),null);
  const info=parseItem(itemHtml("aaaa1","מוטי"));
  assert.equal(info.name,"מוטי"); assert.equal(info.created,"2026-12-20T09:30:00"); assert.match(info.description,/דירה מוארת/);
});

test("scan: first cycle is a baseline, later ads are new, price drops are tracked, owner name is read", async () => {
  const env={DB:localDatabase()};
  let saleFeed=[ad("old11",2000000),ad("brok1",1800000,"commercial")];
  const fetched=[];
  const fetchPage=async url=>{
    fetched.push(url);
    if (url.includes("madlan")) return {status:200,html:madlanHtml([],0)};
    if (url.includes("/item/")) { const t=url.split("/item/")[1]; return {status:200,html:itemHtml(t,"דנה")}; }
    if (url.includes("/rent")) return {status:200,html:feedHtml([ad("rent1",5200)],1)};
    return {status:200,html:feedHtml(saleFeed,3)};
  };
  const t0=new Date("2026-12-21T08:00:00Z");
  let run=await scanListings(env,t0,fetchPage);
  assert.equal(run.ok,true); assert.equal(run.baseline,true);
  assert.ok(fetched.every(u=>u.startsWith("https://www.yad2.co.il/realestate/")||u.startsWith("https://www.madlan.co.il/")));
  // run until the rotating cursor has covered every page once
  for (let i=1;i<6;i++) run=await scanListings(env,new Date(t0.getTime()+i*1800000),fetchPage);
  assert.equal(run.baseline,false);
  const base=(await scoutList(env)).listings;
  assert.ok(base.every(l=>l.baseline===1&&l.ad_type==="private"));
  assert.equal(base.find(l=>l.token==="old11").owner_name,"דנה");
  assert.ok(!base.some(l=>l.token==="brok1"),"broker ads are not stored");

  saleFeed=[ad("old11",1850000),ad("new22",2400000)];
  const t1=new Date("2026-12-21T12:00:00Z");
  await scanListings(env,t1,fetchPage);
  const list=(await scoutList(env)).listings;
  const fresh=list.find(l=>l.token==="new22");
  assert.equal(fresh.baseline,0);
  const drop=list.find(l=>l.token==="old11");
  assert.equal(drop.price,1850000); assert.equal(drop.prev_price,2000000);

  const mails=[];
  const realFetch=globalThis.fetch;
  globalThis.fetch=async (url,init)=>{ mails.push(JSON.parse(init.body)); return new Response("{}",{status:200}); };
  try {
    const mailEnv={...env,RESEND_API_KEY:"k",NOTIFY_EMAIL:"office@example.invalid"};
    const report=await morningReport(mailEnv,"https://x.test",new Date("2026-12-22T05:00:00Z"));
    assert.deepEqual([report.sent,report.fresh,report.drops],[true,1,1]);
    assert.match(mails[0].subject,/1 נכסים חדשים ללא תיווך/);
    assert.match(mails[0].html,/realestate\/item\/new22/);
    assert.match(mails[0].html,/ירד מ-/);
    const again=await morningReport(mailEnv,"https://x.test",new Date("2026-12-23T05:00:00Z"));
    assert.equal(again.fresh,0,"each ad is reported once");
  } finally { globalThis.fetch=realFetch; }
  assert.equal((await morningReport({DB:env.DB},"https://x.test")).sent,false);

  await scoutUpdate(env,"new22",{phone:"052-111 2233",stage:"contacted",notes:"לחזור ביום ראשון"});
  const updated=(await scoutList(env)).listings.find(l=>l.token==="new22");
  assert.equal(updated.stage,"contacted"); assert.equal(updated.phone,"052-111 2233");
  assert.equal((await scoutUpdate(env,"nope1",{stage:"new"})).status,404);
});

test("a blocked page stops the scan and is reported", async () => {
  const env={DB:localDatabase()};
  const run=await scanListings(env,new Date(),async()=>({status:403,html:"blocked"}));
  assert.equal(run.ok,false); assert.match(run.error,/403/);
  assert.equal((await scoutList(env)).status.last_run.ok,false);
});

test("owner messages differ for sale and rent and fill in the details", () => {
  const sale=ownerMessage({deal:"sale",owner_name:"מוטי",kind:"דירה",rooms:4,city:"גדרה",street:"לילך"},{},"שרל");
  assert.match(sale,/^(היי|שלום) מוטי, כאן שרל/); assert.match(sale,/דירה 4 חד׳ בגדרה למכירה ברחוב לילך\. היא עדיין רלוונטית\?/); assert.match(sale,/הערכת מחיר/); assert.match(sale,/ולא אפנה שוב/);
  const rent=ownerMessage({deal:"rent",kind:"דירה",city:"יבנה"});
  assert.match(rent,/^(היי|שלום), כאן רועי/); assert.match(rent,/שוכר/); assert.doesNotMatch(rent,/\{/);
  const openings=new Set(["aaaa1","bbbb2","cccc3","dddd4","eeee5"].map(token=>ownerMessage({token,deal:"sale",city:"גדרה"}).split(",")[0]));
  assert.equal(openings.size,2,"two openings in turn");
  assert.match(ownerMessage({deal:"sale"},{},"רועי","reply_yes"),/15 דקות/);
  assert.match(ownerMessage({deal:"sale"},{},"רועי","reply_no_broker"),/בלי תיווך|לפרסם לבד/);
  assert.equal(waNumber("052-750 4037"),"972527504037"); assert.equal(waNumber("08-123"),"");
});

test("one first message per owner (also by phone across ads), one follow-up after two weeks, reminded in the morning report", async () => {
  const env={DB:localDatabase()};
  const fetchPage=async url=>url.includes("madlan")?{status:200,html:madlanHtml([],0)}:url.includes("/item/")?{status:404,html:""}:{status:200,html:feedHtml([ad("own01",2000000),ad("own02",1900000)],1)};
  for (let i=0;i<4;i++) await scanListings(env,new Date(Date.UTC(2026,11,1,8,i*30)),fetchPage);
  await scoutUpdate(env,"own01",{phone:"052-111 2233"});
  await scoutUpdate(env,"own02",{phone:"0521112233"});
  const t0=new Date("2026-12-01T10:00:00Z");
  assert.equal((await scoutUpdate(env,"own01",{sent:"followup"},t0)).status,409,"no follow-up before a first message");
  assert.equal((await scoutUpdate(env,"own01",{sent:"first"},t0)).ok,true);
  assert.equal((await scoutUpdate(env,"own01",{sent:"first"},t0)).status,409,"second first message is blocked");
  assert.equal((await scoutUpdate(env,"own02",{sent:"first"},t0)).status,409,"same owner phone on another ad is blocked");
  const listed=(await scoutList(env,{days:400})).listings;
  assert.equal(listed.find(l=>l.token==="own02").phone_contacted_at,t0.toISOString());
  assert.equal(listed.find(l=>l.token==="own01").stage,"contacted");
  assert.equal((await scoutUpdate(env,"own01",{sent:"followup"},new Date("2026-12-10T10:00:00Z"))).status,409,"too early for the follow-up");

  const mails=[];
  const realFetch=globalThis.fetch;
  globalThis.fetch=async (url,init)=>{ mails.push(JSON.parse(init.body)); return new Response("{}",{status:200}); };
  try {
    await env.DB.prepare("UPDATE scout_listings SET last_seen=?").bind("2026-12-16T04:00:00Z").run();
    const report=await morningReport({...env,RESEND_API_KEY:"k",NOTIFY_EMAIL:"o@example.invalid"},"https://x.test",new Date("2026-12-16T05:00:00Z"));
    assert.equal(report.followups,1);
    assert.equal(report.waiting,0,"own02 has the same phone as own01, who was contacted");
    assert.match(mails[0].html,/הודעת המשך/);
  } finally { globalThis.fetch=realFetch; }

  assert.equal((await scoutUpdate(env,"own01",{sent:"followup"},new Date("2026-12-16T10:00:00Z"))).ok,true);
  assert.equal((await scoutUpdate(env,"own01",{sent:"followup"},new Date("2026-12-20T10:00:00Z"))).status,409,"only one follow-up");
  assert.equal((await scoutUpdate(env,"own02",{sent:"followup"},new Date("2026-12-20T10:00:00Z"))).status,409,"only one follow-up per phone");
  await scoutUpdate(env,"own02",{stage:"optout"});
  assert.equal((await scoutUpdate(env,"own01",{sent:"followup"})).status,409,"opt-out on the same phone blocks everything");
  const follow=ownerMessage({deal:"sale",owner_name:"דנה",kind:"דירה",city:"גדרה"},{},"רועי","followup",new Date("2026-12-16T10:00:00Z"));
  assert.match(follow,/רק בודק אם דירה בגדרה עדיין למכירה/); assert.match(follow,/לא אטריד יותר/);
  assert.match(ownerMessage({deal:"sale"},{followup_sale:"מבצע עד {תאריך} לבעלי נכסים שמצטרפים"},"רועי","followup",new Date("2026-12-16T10:00:00Z")),/עד 23\.12/);
});

const bulletin=(id,price,type="private",extra={})=>({id,type:"bulletin",firstTimeSeen:"2026-12-20T17:37:52.000Z",dealType:"unitBuy",
  addressDetails:{city:"גדרה",streetName:"לילך",streetNumber:"15",neighbourhood:"עמק הנשר"},beds:4,floor:"2",area:110,price,buildingClass:"flat",
  poc:{type,__typename:type==="private"?"BulletinPrivate":"BulletinAgent"},images:[{imageUrl:"bulletins/1-a.jpg"}],description:"טקסט עם \"מרכאות\" ו-[סוגריים]",...extra});
const madlanHtml=(poi,total=40,typed=true)=>`<script>window.__SSR_HYDRATED_CONTEXT__=${JSON.stringify({reduxInitialState:{domainData:{searchList:{data:{searchPoiV2:{total,cursor:{},poi,...(typed?{__typename:"PoiSearchResult"}:{})}}}}}})}</script>`;

test("Madlan: private bulletins are read, and a flat on both sites shows once", async () => {
  const feed=parseMadlan(madlanHtml([bulletin("tMyaaQWt8JY",2000000),bulletin("agent00001",1500000,"agent"),{type:"project",id:"p1"}]));
  assert.equal(feed.items.length,3); assert.equal(feed.total,40);
  const m=normalizeMadlan(feed.items[0]);
  assert.deepEqual([m.token,m.deal,m.adType,m.city,m.rooms,m.floor,m.kind,m.source],["md_tMyaaQWt8JY","sale","private","גדרה",4,2,"דירה","madlan"]);
  assert.equal(m.url,"https://www.madlan.co.il/listings/tMyaaQWt8JY");
  assert.equal(normalizeMadlan(feed.items[2]),null);
  assert.equal(parseMadlan("<html>blocked</html>"),null);
  assert.equal(parseMadlan(madlanHtml([bulletin("aaaaaaa1",1)],1,false)).items.length,1,"bracket walk fallback");

  const env={DB:localDatabase()};
  const fetchPage=async url=>{
    if (url.includes("madlan")) return {status:200,html:madlanHtml(url.includes("for-sale/%D7%92%D7%93%D7%A8%D7%94")?[bulletin("tMyaaQWt8JY",2000000),bulletin("onlymadln1",900000,"private",{addressDetails:{city:"גדרה",streetName:"הרצל",streetNumber:"3"}})]:[],10)};
    if (url.includes("/item/")) return {status:404,html:""};
    return {status:200,html:feedHtml(url.includes("/rent")?[]:[ad("yad2same",2000000)],1)};
  };
  const run=await scanListings(env,new Date("2026-12-21T08:00:00Z"),fetchPage);
  assert.equal(run.sources.madlan.ok,true); assert.equal(run.sources.yad2.ok,true);
  const list=(await scoutList(env)).listings;
  assert.deepEqual(list.map(l=>l.token).sort(),["md_onlymadln1","yad2same"]);
  assert.match(list.find(l=>l.token==="yad2same").also,/^madlan https:\/\/www\.madlan\.co\.il\/listings\/tMyaaQWt8JY/);
  assert.match(ownerMessage(list.find(l=>l.token==="md_onlymadln1")),/המודעה שלך במדלן/);

  const blocked=await scanListings({DB:localDatabase()},new Date(),async url=>url.includes("madlan")?{status:403,html:""}:{status:200,html:feedHtml([ad("x1x1x1",1)],1)});
  assert.equal(blocked.sources.yad2.ok,true); assert.match(blocked.error,/מדלן/);
});

test("listings from Facebook are added by hand and get the same message and tracking", async () => {
  const env={DB:localDatabase()};
  assert.equal((await scoutAddManual(env,{city:""})).status,400);
  assert.equal((await scoutAddManual(env,{city:"גדרה",url:"http://x"})).status,400);
  const {token}=await scoutAddManual(env,{source:"facebook",deal:"rent",city:"גדרה",street:"הבנים",rooms:"3",price:"5,500",ownerName:"שירן",phone:"054-1234567",url:"https://www.facebook.com/groups/1/posts/2"});
  const l=(await scoutList(env)).listings.find(x=>x.token===token);
  assert.deepEqual([l.source,l.price,l.owner_name,l.baseline],["facebook",5500,"שירן",0]);
  assert.match(ownerMessage(l),/המודעה שלך בפייסבוק על דירה 3 חד׳ בגדרה להשכרה ברחוב הבנים/);
  assert.equal((await scoutUpdate(env,token,{sent:"first"})).ok,true);
});
