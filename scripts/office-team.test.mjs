import {test} from "node:test";
import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import {collectAssets} from "./build.mjs";
import {localDatabase,localBucket} from "./local-bindings.mjs";
import {makeWorker} from "../worker/index.mjs";
import {withSiteAuth} from "../worker/site-auth.mjs";
import {receive,readAnswer,answerForgotten,preparePost} from "../worker/office-team.mjs";
import {templateText} from "../worker/meta-messages.mjs";

const origin="https://shefa.example", site=withSiteAuth(makeWorker(await collectAssets()));
const META={FB_APP_ID:"app1",FB_APP_SECRET:"s3cret",WHATSAPP_TOKEN:"tok",WHATSAPP_PHONE_ID:"555",WHATSAPP_WABA_ID:"777"};
async function office(extra={}) {
  const env={DB:localDatabase(),BUCKET:localBucket(),OFFICE_PASSWORD:"pw",...extra};
  const raw=(path,init={})=>site.fetch(new Request(origin+path,{redirect:"manual",...init}),env);
  const cookie=(await raw("/login",{method:"POST",headers:{Origin:origin},body:new URLSearchParams({password:"pw"})})).headers.get("set-cookie").split(";")[0];
  const call=async(path,method="GET",body)=>{const r=await raw(path,{method,headers:{cookie,Origin:origin,...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()};};
  const property=async(over={})=>(await call("/api/office/properties","POST",{title:"דירה מוארת",town:"גדרה",deal:"sale",type:"דירה",price:2400000,rooms:4,area:105,verified:true,status:"active",approved:true,address:"הרצל 1",owner:"דוד סודי",ownerPhone:"0521112233",...over})).data.id;
  const client=async(over={})=>(await call("/api/office/leads","POST",{name:"יעל כהן",phone:"0541234567",intent:"buy",town:"גדרה",budget:2500000,rooms:4,...over})).data.id;
  const team=()=>call("/api/office/team").then(r=>r.data);
  const act=(id,body)=>call(`/api/office/team/outbox/${id}`,"POST",body);
  return {env,raw,call,property,client,team,act};
}
// Records what would be sent to Meta.
async function withMeta(run,answer=()=>({messages:[{id:`wamid.${Math.random()}`}],message_id:`m_${Math.random()}`,id:"c_9"})) {
  const real=globalThis.fetch, sent=[];
  globalThis.fetch=async(url,init={})=>{ const u=String(url); if(!u.startsWith("https://graph.facebook.com/"))throw Error(`unexpected ${u}`); const body=init.body?JSON.parse(init.body):null; if(init.method==="POST")sent.push({url:u,body}); const out=await answer(u,body); return out instanceof Response?out:Response.json(out); };
  try { await run(sent); } finally { globalThis.fetch=real; }
}
const ai=text=>({run:async(model,input)=>{ai.last=input;return {choices:[{message:{content:typeof text==="function"?text(input):text}}]};}});
let n=0;
const whatsapp=(text,{from="972541234567",id=`in${++n}`,type="text",phone="555"}={})=>({object:"whatsapp_business_account",entry:[{changes:[{field:"messages",value:{metadata:{phone_number_id:phone},contacts:[{wa_id:from,profile:{name:"יעל"}}],messages:[{from,id,type,...(type==="text"?{text:{body:text}}:{})}]}}]}]});
const tools={origin,loadCatalog:async()=>Response.json({properties:[{id:"p1",title:"דירה מוארת",deal:"sale",type:"דירה",town:"גדרה",price:2400000,rooms:4}]}),wait:0};

test("team pages and settings are only for the office",async()=>{
  const o=await office();
  assert.equal((await o.raw("/office/team")).status,303);
  assert.equal((await o.raw("/api/office/team")).status,403);
  assert.equal((await o.raw("/api/office/team/run",{method:"POST"})).status,403);
  assert.equal((await o.call("/api/office/team/workers/replies","POST",{mode:"draft"})).status,200);
  assert.equal((await o.call("/api/office/team/workers/replies","POST",{mode:"wild"})).status,400);
  assert.equal((await o.call("/api/office/team/workers/constructor","POST",{mode:"on"})).status,400);
  assert.equal((await o.team()).workers.find(w=>w.id==="replies").mode,"draft");
});
test("outreach: one draft per person, nothing leaves before approval, and a rejected person is never offered again",async()=>{
  const o=await office(META);
  await o.property();await o.client();await o.client({name:"יעל שוב",intent:"invest"});await o.client({name:"לא מתאים",phone:"0549999999",budget:900000});
  await withMeta(async sent=>{
    assert.equal((await o.call("/api/office/team/run","POST",{})).data.outreach,1);
    assert.equal((await o.call("/api/office/team/run","POST",{})).data.outreach,0);
    assert.equal(sent.length,0);
    const [w]=(await o.team()).waiting;
    assert.equal(w.kind,"client");assert.equal(w.system_sends,true);
    // Any of the clicks may arrive first; exactly one may send.
    const clicks=await Promise.all(Array.from({length:8},()=>o.act(w.id,{action:"approve",text:"שורה\nשנייה"})));
    assert.deepEqual(clicks.map(r=>r.status).sort(),[200,...Array(7).fill(409)]);
    assert.equal(sent.length,1);
    assert.equal(sent[0].body.type,"template");assert.equal(sent[0].body.to,"972541234567");
    assert.equal(sent[0].body.template.components[0].parameters[1].text,"שורה שנייה");
    assert.equal((await o.call("/api/office/team/run","POST",{})).data.outreach,0);
  });
  const p=await office();await p.property();await p.client();await p.call("/api/office/team/run","POST",{});
  await p.act((await p.team()).waiting[0].id,{action:"reject"});
  assert.equal((await p.call("/api/office/team/run","POST",{})).data.outreach,0);
});
test("outreach without WhatsApp opens a ready message; owners from ads are never messaged by the system",async()=>{
  const o=await office();await o.property();await o.client();
  await o.call("/api/office/team/run","POST",{});
  const out=await o.act((await o.team()).waiting[0].id,{action:"approve"});
  assert.match(out.data.open,/^https:\/\/wa\.me\/972541234567\?text=/);
  const c=await office(META);
  await c.call("/api/office/scout/manual","POST",{city:"גדרה",deal:"sale",price:"2000000",ownerName:"משה",phone:"052-222 3333"});
  await withMeta(async sent=>{
    await c.call("/api/office/team/run","POST",{});
    const [w]=(await c.team()).waiting;
    assert.equal(w.kind,"owner");assert.equal(w.system_sends,false);
    assert.match((await c.act(w.id,{action:"approve"})).data.open,/972522223333/);
    assert.equal(sent.length,0);
  });
  assert.ok((await c.env.DB.prepare("SELECT contacted_at FROM scout_listings").first()).contacted_at);
});
test("a refusal by Meta can be retried, a lost connection cannot",async()=>{
  const o=await office(META);await o.property();await o.client();await o.call("/api/office/team/run","POST",{});
  const id=(await o.team()).waiting[0].id;
  await withMeta(async()=>assert.equal((await o.act(id,{action:"approve"})).status,502),()=>Response.json({error:{message:"template missing"}},{status:400}));
  assert.match((await o.team()).waiting[0].error,/template missing/);
  await withMeta(async()=>assert.equal((await o.act(id,{action:"approve"})).status,502),()=>{throw Error("network");});
  assert.equal((await o.team()).waiting.length,0);
  assert.equal((await o.act(id,{action:"approve"})).status,409);
});
test("webhook: Meta's check, the signature, and foreign numbers",async()=>{
  const o=await office({...META,AI:ai("שלום")});
  assert.equal((await o.raw("/webhooks/meta?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=7")).status,403);
  const body=JSON.stringify(whatsapp("היי",{phone:"other"})), post=sig=>o.raw("/webhooks/meta",{method:"POST",headers:{"x-hub-signature-256":sig},body});
  assert.equal((await post("sha256=00")).status,403);
  assert.equal((await post(`sha256=${createHmac("sha256","s3cret").update(body).digest("hex")}`)).status,200);
  assert.equal((await o.team()).threads.length,0);
});
test("connecting WhatsApp registers a verify token that the webhook accepts",async()=>{
  const o=await office(META);
  await withMeta(async sent=>{
    const {data}=await o.call("/api/office/team/connect/whatsapp","POST",{pin:"123456"});
    assert.ok(data.steps.every(s=>s.ok),JSON.stringify(data));
    const token=sent.find(s=>s.url.includes("/subscriptions")).body.verify_token;
    const r=await o.raw(`/webhooks/meta?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(token)}&hub.challenge=42`);
    assert.equal(await r.text(),"42");
  },(u,b)=>u.includes("message_templates")?(b?{id:"1",status:"PENDING"}:{data:[]}):{success:true});
});
test("replies: answers once, says it is digital, knows only public data",async()=>{
  const o=await office({...META,AI:ai("יש לנו דירת 4 חדרים.")});
  await withMeta(async sent=>{
    const first=whatsapp("יש 4 חדרים בגדרה?");
    await receive(o.env,first,tools);await receive(o.env,first,tools);
    assert.equal(sent.length,1);
    assert.match(sent[0].body.text.body,/העוזר הדיגיטלי[\s\S]*יש לנו דירת 4 חדרים/);
    await receive(o.env,whatsapp("ומה המחיר?"),tools);
    assert.doesNotMatch(sent[1].body.text.body,/העוזר הדיגיטלי/);
    assert.deepEqual(ai.last.messages.slice(1).map(m=>m.role),["user","assistant","user"]);
    assert.doesNotMatch(JSON.stringify(ai.last),/דוד סודי|1112233|הרצל/);
  });
});
test("replies: handing over to a person stops the automatic answers until the office gives them back",async()=>{
  const o=await office({...META,AI:ai("[[HUMAN]] רועי יחזור אליך.")});
  await withMeta(async sent=>{
    await receive(o.env,whatsapp("רוצה לדבר עם מישהו"),tools);
    assert.doesNotMatch(sent[0].body.text.body,/HUMAN/);
    await receive(o.env,whatsapp("הלו?"),tools);
    assert.equal(sent.length,1);
    const [t]=(await o.team()).threads;
    assert.ok(t.needs_person);
    assert.equal((await o.call(`/api/office/team/threads/${t.id}`,"POST",{text:"היי, כאן רועי"})).status,200);
    assert.equal(sent.length,2);
    await o.call(`/api/office/team/threads/${t.id}`,"POST",{mode:"auto"});
    await receive(o.env,whatsapp("תודה"),tools);
    assert.equal(sent.length,3);
  });
});
test("replies: draft mode waits for approval, off only reports, files go to a person",async()=>{
  const o=await office({...META,AI:ai("תשובה")});
  await withMeta(async sent=>{
    await o.call("/api/office/team/workers/replies","POST",{mode:"draft"});
    await receive(o.env,whatsapp("שאלה"),tools);await receive(o.env,whatsapp("עוד שאלה"),tools);
    assert.equal(sent.length,0);
    const {waiting}=await o.team();
    assert.equal(waiting.length,1);
    assert.equal((await o.act(waiting[0].id,{action:"approve"})).status,200);
    assert.equal(sent.length,1);
    await o.call("/api/office/team/workers/replies","POST",{mode:"off"});
    await receive(o.env,whatsapp("שוב"),tools);
    assert.equal(sent.length,1);
    await o.call("/api/office/team/workers/replies","POST",{mode:"auto"});
    await receive(o.env,whatsapp("",{type:"audio",from:"972540000001"}),tools);
    assert.match(sent[1].body.text.body,/יחזרו אליך/);
  });
});
test("asking to be removed stops messages everywhere, and is not guessed from other sentences",async()=>{
  const o=await office({...META,AI:ai("בסדר")});await o.property();await o.client();
  await o.call("/api/office/team/run","POST",{});
  const id=(await o.team()).waiting[0].id;
  await withMeta(async sent=>{
    await receive(o.env,whatsapp("לא להסיר אותי בבקשה"),tools);
    assert.equal((await o.env.DB.prepare("SELECT count(*) n FROM office_optouts").first()).n,0);
    await receive(o.env,whatsapp("הסר"),tools);
    assert.match(sent.at(-1).body.text.body,/הוסרת/);
    const before=sent.length;
    assert.equal((await o.act(id,{action:"approve"})).status,409);
    assert.equal(sent.length,before);
  });
});
test("24 hours after the client's last message the office is told why it cannot answer",async()=>{
  const o=await office({...META,AI:ai("כן")});
  await withMeta(async sent=>{
    await receive(o.env,whatsapp("היי"),tools);
    await o.env.DB.prepare("UPDATE office_threads SET last_in_at='2020-01-01T00:00:00.000Z'").run();
    const [t]=(await o.team()).threads, r=await o.call(`/api/office/team/threads/${t.id}`,"POST",{text:"היי"});
    assert.equal(r.status,502);assert.match(r.data.error,/24/);assert.equal(sent.length,1);
  });
});
test("Facebook: a comment gets a private answer and a short public one; a complaint only reaches the office",async()=>{
  let text="הדירה עולה 2.4 מיליון.";
  const o=await office({...META,AI:ai(()=>text)});
  await o.env.DB.prepare("INSERT INTO site_social (id,page_id,page_name,page_token,ig_id,ig_username,pages_json,auto,connected_at) VALUES ('meta','pg','שפע','ptok','','','[]',1,'x')").run();
  const comment=(id,message,from="u1")=>({object:"page",entry:[{id:"pg",changes:[{field:"feed",value:{item:"comment",verb:"add",comment_id:id,message,from:{id:from,name:"דנה"}}}]}]});
  await withMeta(async sent=>{
    await receive(o.env,comment("pg_1","כמה עולה?"),tools);
    assert.deepEqual(sent[0].body.recipient,{comment_id:"pg_1"});assert.match(sent[1].url,/pg_1\/comments$/);
    await receive(o.env,comment("pg_2","תודה לכולם","pg"),tools);
    assert.equal(sent.length,2);
    text="[[HUMAN]] נחזור אליך";
    await receive(o.env,comment("pg_3","שירות גרוע"),tools);
    assert.equal(sent.length,2);
    assert.equal((await o.team()).waiting[0].kind,"reply");
  });
});
test("Messenger: the Page's own instant reply does not silence the assistant, but a person's answer does",async()=>{
  const o=await office({...META,AI:ai("יש דירה מתאימה.")});
  await o.env.DB.prepare("INSERT INTO site_social (id,page_id,page_name,page_token,ig_id,ig_username,pages_json,auto,connected_at) VALUES ('meta','pg','שפע','ptok','','','[]',0,'x')").run();
  const event=(id,text,echo)=>({object:"page",entry:[{id:"pg",messaging:[{sender:{id:echo?"pg":"u9"},recipient:{id:echo?"u9":"pg"},message:{mid:id,text,...(echo?{is_echo:true,app_id:263902037430900}:{})}}]}]});
  const start=Date.now(), at=seconds=>({...tools,now:()=>new Date(start+seconds*1000)}), sent=async()=>(await o.env.DB.prepare("SELECT count(*) n FROM office_messages WHERE author='bot'").first()).n;
  await withMeta(async()=>{
    // The instant reply lands while the answer is still being prepared.
    const answering=receive(o.env,event("a1","היי"),{...at(0),wait:50});
    await new Promise(resolve=>setTimeout(resolve,20));
    await receive(o.env,event("a2","תודה שפניתם",true),at(4));
    await answering;
    assert.equal(await sent(),1);
    await receive(o.env,event("a3","ומה המחיר?"),at(60));
    assert.equal(await sent(),2);
    await receive(o.env,event("a4","כאן רועי, אני מטפל",true),at(120));
    await receive(o.env,event("a5","תודה"),at(180));
    assert.equal(await sent(),2);
  });
});
test("a message left without an answer is picked up later",async()=>{
  const o=await office({...META,AI:ai("הנה תשובה")}), old=new Date(Date.now()-600000);
  await withMeta(async sent=>{
    await receive(o.env,whatsapp("היי"),{...tools,now:()=>old,loadCatalog:tools.loadCatalog});
    await o.env.DB.prepare("DELETE FROM office_messages WHERE author='bot'").run();
    assert.equal(await answerForgotten(o.env,tools),1);
    assert.equal(sent.length,2);
    assert.equal(await answerForgotten(o.env,tools),0);
  });
});
test("marketing: one waiting post, for a listing with a photo; without Facebook it is marked by hand",async()=>{
  const o=await office(), id=await o.property();
  assert.equal(await preparePost(o.env),0);
  await o.env.DB.prepare("INSERT INTO office_media (id,property_id,object_key,label,mime,public_photo,created_at,already_branded) VALUES ('m1',?,'k','x','image/webp',1,'2026-01-01',0)").bind(id).run();
  assert.equal(await preparePost(o.env),1);assert.equal(await preparePost(o.env),0);
  const [w]=(await o.team()).waiting;
  assert.equal(w.system_sends,false);assert.doesNotMatch(w.text,/הרצל|דוד סודי/);
  assert.equal((await o.act(w.id,{action:"posted"})).status,200);
  assert.equal(await preparePost(o.env),0);
});
test("small helpers",()=>{
  assert.deepEqual(readAnswer("**שלום** [[HUMAN]]"),{human:true,text:"שלום"});
  assert.match(templateText("$& דן","$1 מיליון"),/שלום \$& דן[\s\S]*\$1 מיליון/);
});
