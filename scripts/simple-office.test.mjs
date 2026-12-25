import test from "node:test";
import assert from "node:assert/strict";
import {localDatabase,localBucket} from "./local-bindings.mjs";
import {collectAssets} from "./build.mjs";
import {makeWorker} from "../worker/index.mjs";
import {withSiteAuth} from "../worker/site-auth.mjs";
import {readSentence,readModel,understandClient} from "../worker/simple-office.mjs";
import {joinHeard} from "../dist/simple-voice.mjs";

const origin="https://shefa.example";
const assets=await collectAssets();
const site=withSiteAuth(makeWorker(assets));
const office=()=>{
  const env={DB:localDatabase(),BUCKET:localBucket(),OFFICE_PASSWORD:"pw"};
  const raw=(path,init={})=>site.fetch(new Request(origin+path,{redirect:"manual",...init}),env);
  const login=body=>raw("/login",{method:"POST",headers:{Origin:origin},body:new URLSearchParams(body)});
  return {env,raw,login};
};
const maxAge=response=>Number(response.headers.get("set-cookie").match(/Max-Age=(\d+)/)[1]);

test("a spoken sentence becomes client details",()=>{
  const cases=[
    ["דני מחפש 4 חדרים בגדרה עד 2.5 מיליון",{name:"דני",intent:"buy",town:"גדרה",rooms:4,budget:2500000,phone:""}],
    ["לקוחה חדשה בשם רונית כהן מחפשת ארבעה חדרים ביבנה עד שני מיליון וחצי טלפון 052 123 4567",{name:"רונית כהן",phone:"0521234567",town:"יבנה",rooms:4,budget:2500000}],
    ["יוסי לוי רוצה לשכור דירת שלושה חדרים וחצי בגן יבנה עד 5500 שקל",{name:"יוסי לוי",intent:"rent",town:"גן יבנה",rooms:3.5,budget:5500}],
    ["משה אברהם רוצה למכור בית פרטי במזכרת בתיה ב-3,200,000",{intent:"sell",type:"בית פרטי",budget:3200000,rooms:null}],
    ["אבי מחפש דירה בבני עי\"ש עם מעלית וממ\"ד בלי חניה, 2 מיליון ו-300 אלף",{town:"בני עי״ש",features:["lift","shelter"],budget:2300000}],
    ["דוד מחפש מיליון ושמונה מאות גדרה",{budget:1800000,town:"גדרה"}],
    ["נועה רוצה להשכיר דירה בקרית עקרון בחמשת אלפים שקל",{intent:"let",town:"קריית עקרון",budget:5000}],
    ["שרה צריכה 3-4 חדרים בין 2 ל-2.4 מיליון ביום שני",{rooms:3,budget:2400000}],
    ["שלום מה נשמע",{name:"",intent:"",town:"",rooms:null,budget:null}],
  ];
  for (const [said,expected] of cases) {
    const found=readSentence(said);
    for (const [key,value] of Object.entries(expected)) assert.deepEqual(found[key],value,`${key}: ${said}`);
  }
});
test("the model fills gaps, never overrides what was said, and never sees the phone",async()=>{
  let seen="";
  const ask=async(env,{messages})=>{seen=messages[0].content;return '```json\n{"name":"רונית","intent":"rent","town":"חולון","rooms":9,"budget":1500000}\n```';};
  const found=await understandClient({},"רונית מחפשת לקנות 4 חדרים, 052-1234567",ask);
  assert.ok(!/\d{4}/.test(seen));
  assert.equal(found.phone,"0521234567");assert.equal(found.rooms,4);assert.equal(found.intent,"buy");assert.equal(found.budget,1500000);
  assert.equal(found.town,"","a town that was not said is not accepted");
  assert.deepEqual(readModel("אין לי מושג","דני"),{});
  assert.equal(readModel('{"name":"משה"}',"דני מחפש").name,"");
  assert.equal((await understandClient({},"דני מחפש דירה",async()=>{throw Error("down");})).name,"דני");
});
test("dictation that repeats itself is written once",()=>{
  assert.equal(joinHeard(["דני","דני מחפש","דני מחפש 4 חדרים"]),"דני מחפש 4 חדרים");
  assert.equal(joinHeard(["דני מחפש"," 4 חדרים"]),"דני מחפש 4 חדרים");
});
test("the simple screen needs a login, then returns to it",async()=>{
  const {raw,login}=office();
  assert.equal((await raw("/office/simple")).headers.get("location"),"/login?next=simple");
  assert.equal((await raw("/api/office/simple/understand",{method:"POST",headers:{Origin:origin},body:"{}"})).status,403);
  const form=await (await raw("/login?next=simple")).text();
  assert.match(form,/name="stay" value="1" checked/);assert.match(form,/name="next" value="simple"/);
  assert.doesNotMatch(await (await raw("/login?next=https://evil.example")).text(),/evil|name="next"/);
  const wrong=await login({password:"no",next:"simple",stay:"1"});
  assert.equal(wrong.status,401);assert.match(await wrong.text(),/name="next" value="simple"/);
  const inside=await login({password:"pw",next:"simple",stay:"1"});
  assert.equal(inside.headers.get("location"),"/office/simple");assert.equal(maxAge(inside),90*86400);
  const usual=await login({password:"pw"});
  assert.equal(usual.headers.get("location"),"/office");assert.equal(maxAge(usual),12*3600);
});
test("a device that stays signed in is renewed while in use; an ordinary login is not",async t=>{
  const {env,raw,login}=office();
  const start=Date.now();
  t.mock.timers.enable({apis:["Date"],now:start});
  const cookieOf=response=>response.headers.get("set-cookie").split(";")[0];
  const device=cookieOf(await login({password:"pw",stay:"1"})), usual=cookieOf(await login({password:"pw"}));
  const open=cookie=>raw("/office/simple",{headers:{cookie}});
  assert.equal((await open(device)).headers.get("set-cookie"),null);
  assert.equal((await open(usual)).headers.get("set-cookie"),null);
  t.mock.timers.setTime(start+13*3600000);
  assert.equal((await open(usual)).status,303);
  t.mock.timers.setTime(start+60*86400000);
  const renewed=await open(device);
  assert.equal(renewed.status,200);assert.equal(maxAge(renewed),90*86400);
  t.mock.timers.setTime(start+100*86400000);
  assert.equal((await open(device)).status,303);
  assert.equal((await open(cookieOf(renewed))).status,200);
  env.OFFICE_PASSWORD="new"; // changing the password signs every device out
  assert.equal((await open(cookieOf(renewed))).status,303);
});
test("the home-screen icon: a public manifest whose icons exist",async()=>{
  const {raw}=office();
  const response=await raw("/office/simple.webmanifest");
  assert.equal(response.status,200);assert.match(response.headers.get("content-type"),/manifest\+json/);
  const manifest=await response.json();
  assert.equal(manifest.start_url,"/office/simple");
  for (const {src,type} of manifest.icons) { const icon=await raw(src);assert.equal(icon.status,200);assert.equal(icon.headers.get("content-type"),type); }
});
