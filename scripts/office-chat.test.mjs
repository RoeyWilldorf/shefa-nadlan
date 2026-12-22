import test from "node:test";
import assert from "node:assert/strict";
import {localDatabase,localBucket} from "./local-bindings.mjs";
import {collectAssets} from "./build.mjs";
import {makeWorker} from "../worker/index.mjs";
import {withSiteAuth} from "../worker/site-auth.mjs";
import {fit,fromIsrael,hideContacts,median,mortgage,runTool,TOOLS} from "../worker/office-chat-tools.mjs";
import {fromWorkersAi,runTurn,toOpenAi,userMessage} from "../worker/office-chat.mjs";
import {cover,wrap} from "../dist/chat-media.mjs";

const origin="https://shefa.example";
const site=withSiteAuth(makeWorker(await collectAssets()));
async function office(extra={}) {
  const env={DB:localDatabase(),BUCKET:localBucket(),OFFICE_PASSWORD:"pw",...extra};
  const raw=(path,init={})=>site.fetch(new Request(origin+path,{redirect:"manual",...init}),env);
  const cookie=(await raw("/login",{method:"POST",headers:{Origin:origin},body:new URLSearchParams({password:"pw"})})).headers.get("set-cookie").split(";")[0];
  const call=(path,method="GET",body)=>raw(path,{method,headers:{cookie,Origin:origin,...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const save=async(path,body)=>{const r=await call(path,"POST",body);assert.equal(r.status,201,await r.clone().text());return (await r.json()).id;};
  const property=(over={})=>save("/api/office/properties",{title:"דירה מוארת",town:"גדרה",deal:"sale",type:"דירה",price:2400000,rooms:4,area:105,parking:true,verified:true,status:"active",approved:true,address:"הרצל 1",owner:"דוד",ownerPhone:"0521112233",...over});
  const client=(over={})=>save("/api/office/leads",{name:"יעל כהן",phone:"0541234567",intent:"buy",town:"גדרה",budget:2500000,rooms:4,...over});
  const say=async body=>(await (await call("/api/office/chat","POST",body)).text()).trim().split("\n").map(line=>JSON.parse(line));
  return {env,raw,call,property,client,say};
}
const run=async(env,name,input,now)=>{const out=await runTool(env,name,input,now);return {...out,data:out.is_error?null:JSON.parse(out.content)};};
const toolCall=(name,input)=>({choices:[{message:{content:"",tool_calls:[{id:"x",type:"function",function:{name,arguments:JSON.stringify(input)}}]}}]});
const words=content=>({choices:[{message:{content}}]});

test("Israel time is converted for summer and winter, and bad dates are refused",()=>{
  assert.equal(fromIsrael("2026-12-24T10:00").toISOString(),"2026-12-24T08:00:00.000Z");
  assert.equal(fromIsrael("2026-07-01T10:00").toISOString(),"2026-07-01T07:00:00.000Z");
  assert.throws(()=>fromIsrael("מחר בעשר"));assert.throws(()=>fromIsrael("2026-02-31T10:00"));
});
test("phones and e-mails are hidden from the model, prices and ids are not",()=>{
  assert.doesNotMatch(hideContacts('{"a":"052-750 4037","b":"טל-0527504037","c":"+972 52-7504037","d":"08-8591234","e":"x@y.co.il"}'),/7504037|8591234|x@y/);
  const kept='{"price":2400000,"id":"0a521112-2331-4000-8000-052111223300"}';
  assert.equal(hideContacts(kept),kept);
});
test("matching names the compromises and drops what is too far",()=>{
  const want={deal:"sale",town:"גדרה",budget:2000000,rooms:4,features:["lift"]};
  const home={deal:"sale",town:"גדרה",price:2000000,rooms:4,specs:{lift:true}};
  assert.deepEqual(fit(want,home).gaps,[]);
  assert.match(fit(want,{...home,price:2160000}).gaps[0],/8% מעל/);
  assert.equal(fit(want,{...home,price:2600000}),null);
  assert.equal(fit(want,{...home,deal:"rent"}),null);
  assert.match(fit(want,{...home,specs:{lift:false}}).gaps[0],/אין מעלית/);
  assert.equal(median([3,1,2]),2);assert.equal(median([]),null);
});
test("mortgage figures",()=>{
  const m=mortgage({price:2000000,equity:500000,rate:4.8,years:30,buyer:"single",net_income:24000});
  assert.equal(m.loan,1500000);assert.equal(m.monthly_payment,7870);assert.equal(m.min_equity_needed,500000);assert.equal(m.payment_percent_of_income,33);
  assert.equal(mortgage({price:1200000,equity:900000,rate:0,years:10,buyer:"investor"}).monthly_payment,2500);
  assert.throws(()=>mortgage({price:1000000,equity:1000000,rate:4,years:20,buyer:"single"}));
});
test("every tool has a complete schema and runs on an empty office without crashing",async()=>{
  const env={DB:localDatabase()};
  const sample={deal:"sale",town:"גדרה",from:"2026-12-22",to:"2026-12-23",price:2000000,equity:600000,rate:5,years:25,buyer:"single",kind:"single"};
  for (const t of TOOLS) {
    assert.ok(t.label&&t.description&&t.input_schema.additionalProperties===false);
    for (const key of t.input_schema.required) assert.ok(t.input_schema.properties[key],`${t.name}.${key}`);
    if (t.browser) continue;
    const args=Object.fromEntries(Object.keys(sample).filter(k=>t.input_schema.properties[k]).map(k=>[k,sample[k]]));
    const out=await runTool(env,t.name,args,new Date("2026-12-22T19:00:00Z"));
    assert.notEqual(out.content,"הבדיקה נכשלה בגלל תקלה במערכת.",t.name);
  }
});

test("reading tools: search, details, buyers and private listings",async()=>{
  const {env,property,client}=await office();
  const id=await property(), buyer=await client();
  await client({name:"רחוק מדי",phone:"0541234568",budget:1000000});
  await env.DB.prepare("INSERT INTO scout_listings (token,deal,city,kind,rooms,area,price,first_seen,last_seen,updated_at,phone) VALUES ('ad001','sale','גדרה','דירה',4,100,2300000,?,?,?,'0529998877')").bind(...Array(3).fill(new Date().toISOString())).run();
  assert.equal((await run(env,"search_properties",{query:"הרצל",town:"גדרה"})).data.count,1);
  const details=await run(env,"get_property",{property_id:id});
  assert.deepEqual(details.data.has,["חניה"]);assert.equal(details.data.internal_only.owner_phone_saved,true);assert.doesNotMatch(details.content,/0521112233/);
  const found=(await run(env,"find_buyers",{property_id:id})).data;
  assert.deepEqual(found.matches.map(m=>m.client.name),["יעל כהן"]);assert.equal(found.matches[0].full_match,true);
  const homes=(await run(env,"find_properties_for_client",{client_id:buyer})).data;
  assert.equal(homes.office_properties.length,1);assert.equal(homes.private_owner_listings[0].listing_token,"ad001");
  assert.equal((await run(env,"asking_prices",{deal:"sale",town:"גדרה",rooms:4})).data.similar,2);
  assert.equal((await run(env,"office_overview",{})).data.waiting_clients.length,2);
  assert.equal((await runTool(env,"get_client",{client_id:"nope"})).is_error,true);
  assert.equal((await runTool(env,"get_client",{})).is_error,true);
});

test("cards change nothing by themselves, and their requests are accepted by the office",async()=>{
  const {env,call,property,client}=await office();
  const id=await property(), buyer=await client({features:["lift"],message:"מחפשת קומה גבוהה"}), now=new Date("2026-12-22T19:00:00Z");
  const count=async table=>(await env.DB.prepare(`SELECT count(*) n FROM ${table}`).first()).n;
  const before=await count("office_audit");
  const cards={};
  for (const [name,input] of Object.entries({
    propose_meeting:{title:"סיור עם יעל",property_id:id,client_id:buyer,agent:"רועי",start:"2026-12-24T17:00"},
    propose_task:{title:"להתקשר לבעלים",due:"2026-12-23T09:00",property_id:id},
    propose_new_client:{name:"אבי לוי",phone:"052-7654321",wants:"rent",budget:6000,features:["parking"]},
    propose_client_update:{client_id:buyer,stage:"contacted",note:"דיברנו"},
    propose_property:{title:"קוטג׳",deal:"sale",type:"קוטג׳",town:"יבנה",price:3900000,floor:0,features:["yard"]},
    save_marketing_copy:{property_id:id,channel:"facebook",title:"כותרת",body:"גוף הנוסח"}})) {
    const out=await runTool(env,name,input,now);assert.equal(out.is_error,false,`${name}: ${out.content}`);cards[name]=out.card;
  }
  assert.equal(await count("office_audit"),before,"nothing was written before the click");
  assert.ok(cards.propose_meeting.link.url.includes("20261224T150000Z%2F20261224T154500Z"));
  for (const [name,card] of Object.entries(cards)) for (const r of card.requests) { const response=await call(r.path,r.method,r.body);assert.ok(response.ok,`${name}: ${await response.text()}`); }
  const lead=await env.DB.prepare("SELECT stage,profile_json FROM office_leads WHERE id=?").bind(buyer).first(), profile=JSON.parse(lead.profile_json);
  assert.equal(lead.stage,"contacted");assert.equal(profile.budget,2500000);assert.deepEqual(profile.features,["lift"]);assert.equal(profile.message,"מחפשת קומה גבוהה");
  assert.equal((await env.DB.prepare("SELECT status FROM office_properties WHERE title='קוטג׳'").first()).status,"draft");
  const clash=await runTool(env,"propose_meeting",{title:"עוד סיור",property_id:id,agent:"רועי",start:"2026-12-24T17:30"},now);
  assert.match(clash.content,/התנגשות/);
  assert.match((await runTool(env,"publish_social",{property_id:id,text:"פוסט"})).content,/לא מחוברים/);
});

test("messages: the client's number goes to the card only, and owners are never written to twice",async()=>{
  const {env,client}=await office();
  const buyer=await client(), now=new Date("2026-12-22T19:00:00Z"), at=now.toISOString();
  const message=await runTool(env,"draft_message",{to:"client",client_id:buyer,message:"שלום יעל"},now);
  assert.equal(message.card.whatsapp.phone,"972541234567");assert.doesNotMatch(message.content,/54/);
  const listing=(token,over)=>env.DB.prepare("INSERT INTO scout_listings (token,deal,city,first_seen,last_seen,updated_at,phone,stage,contacted_at) VALUES (?,'sale','גדרה',?,?,?,?,?,?)").bind(token,at,at,at,over.phone??"0521112233",over.stage??"new",over.contacted??null).run();
  await listing("own01",{});await listing("own02",{stage:"optout"});await listing("own03",{contacted:"2026-12-15T10:00:00.000Z"});await listing("own04",{contacted:"2026-12-01T10:00:00.000Z"});await listing("own05",{phone:""});
  const owner=token=>runTool(env,"draft_message",{to:"owner",listing_token:token,message:"שלום"},now);
  const ok=await owner("own01");assert.deepEqual(ok.card.whatsapp.record.body,{sent:"first"});assert.match(ok.card.message,/הסר/);
  assert.equal((await owner("own02")).is_error,true);assert.equal((await owner("own03")).is_error,true);
  assert.deepEqual((await owner("own04")).card.whatsapp.record.body,{sent:"followup"});
  assert.equal((await owner("own05")).card.whatsapp,undefined);
});

test("the chat is for the office only",async()=>{
  const {raw}=await office();
  assert.equal((await raw("/office/chat")).headers.get("location"),"/login");
  assert.equal((await raw("/api/office/chat")).status,403);
  assert.equal((await raw("/api/office/chat",{method:"POST",body:"{}"})).status,403);
});

test("a conversation: tool, card, approval, history and deletion",async()=>{
  const script=[], seen=[];
  const {env,call,property,say}=await office({AI:{run:async(model,input)=>{seen.push(input);return script.shift()(input);}}});
  const id=await property();
  script.push(()=>toolCall("search_properties",{town:"גדרה"}),()=>toolCall("propose_task",{title:"לצלם את הנכס",property_id:id}),()=>words("הכנתי משימה לאישור."));
  const events=await say({text:"תזכיר לי לצלם את הדירה בגדרה"});
  assert.deepEqual(events.map(e=>e.type),["chat","step","step","card","text","done"]);
  const chatId=events[0].id, card=events.find(e=>e.type==="card").card;
  assert.match(seen[1].messages.at(-1).content,/דירה מוארת/);assert.equal(seen[1].messages.at(-1).role,"tool");
  assert.equal((await env.DB.prepare("SELECT count(*) n FROM office_work").first()).n,0);
  assert.equal((await call(`/api/office/chat/${chatId}/cards/${card.id}`,"POST",{})).status,200);
  script.push(()=>words("בשמחה."));
  await say({chatId,text:"תודה"});
  assert.match(seen.at(-1).messages.at(-1).content,/המשתמש אישר: לצלם את הנכס/);
  const shown=await (await call(`/api/office/chat/${chatId}`)).json();
  assert.deepEqual(shown.turns.map(t=>t.role),["user","assistant","user","assistant"]);
  assert.equal(shown.turns[0].text,"תזכיר לי לצלם את הדירה בגדרה");
  assert.equal(shown.turns[1].parts.find(p=>p.type==="card").card.status,"done");
  assert.equal(shown.busy,false);
  assert.equal((await call(`/api/office/chat/${chatId}`,"DELETE")).status,200);
  assert.equal((await call(`/api/office/chat/${chatId}`)).status,404);
});

test("a card approved while the answer is still being written stays approved",async()=>{
  let approve;
  const script=[()=>toolCall("propose_task",{title:"משימה"}),async()=>{await approve();return words("מוכן");}];
  const {env,call,say}=await office({AI:{run:async()=>script.shift()()}});
  approve=async()=>{const row=await env.DB.prepare("SELECT id,cards FROM office_chats").first();await call(`/api/office/chat/${row.id}/cards/${Object.keys(JSON.parse(row.cards))[0]}`,"POST",{});};
  await say({text:"משימה"});
  assert.equal(Object.values(JSON.parse((await env.DB.prepare("SELECT cards FROM office_chats").first()).cards))[0].status,"done");
});

test("government prices run in the browser and the turn continues with them",async()=>{
  const seen=[], script=[()=>toolCall("government_prices",{deal:"sale",town:"גדרה",rooms:4}),()=>words("בערך 2.4 מיליון")];
  const {call,say}=await office({AI:{run:async(m,input)=>{seen.push(input);return script.shift()();}}});
  const first=await say({text:"כמה שווה?"}), chatId=first[0].id, calls=first.find(e=>e.type==="browser").calls;
  assert.equal((await (await call(`/api/office/chat/${chatId}`)).json()).pending.length,1);
  const next=await say({chatId,results:[{id:calls[0].id,data:{median_in_town:2400000}}]});
  assert.ok(next.some(e=>e.type==="text"));assert.match(seen[1].messages.at(-1).content,/2400000/);
  assert.equal((await call("/api/office/chat","POST",{chatId,results:[]})).status,409);
});

test("limits: empty, too long, daily quota, one answer at a time, no model",async()=>{
  const {env,call,say}=await office({CHAT_DAILY_LIMIT:"1"});
  assert.equal((await call("/api/office/chat","POST",{text:" "})).status,400);
  assert.equal((await call("/api/office/chat","POST",{text:"א".repeat(7000)})).status,400);
  const events=await say({text:"שלום"});assert.equal(events[1].type,"error");
  assert.equal((await call("/api/office/chat","POST",{text:"שוב"})).status,429);
  await env.DB.prepare("DELETE FROM site_rate_events").run();
  await env.DB.prepare("UPDATE office_chats SET busy_until='2999-01-01'").run();
  assert.equal((await call("/api/office/chat","POST",{chatId:events[0].id,text:"שוב"})).status,409);
});

// The real Claude client against a recorded-style stream: checks what we send and how we read the answer.
function sse(blocks,stop) {
  const events=[["message_start",{message:{id:"msg_1",type:"message",role:"assistant",model:"claude-opus-5-6",content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:10,output_tokens:1}}}]];
  blocks.forEach((b,index)=>{
    const [start,delta]=b.type==="tool_use"?[{...b,input:{}},{type:"input_json_delta",partial_json:JSON.stringify(b.input)}]:b.type==="thinking"?[{type:"thinking",thinking:"",signature:""},{type:"signature_delta",signature:b.signature}]:[{type:"text",text:""},{type:"text_delta",text:b.text}];
    events.push(["content_block_start",{index,content_block:start}],["content_block_delta",{index,delta}],["content_block_stop",{index}]);
  });
  events.push(["message_delta",{delta:{stop_reason:stop,stop_sequence:null},usage:{output_tokens:20}}],["message_stop",{}]);
  return new Response(events.map(([type,data])=>`event: ${type}\ndata: ${JSON.stringify({type,...data})}\n\n`).join(""),{headers:{"content-type":"text/event-stream"}});
}
test("Claude: request, tool loop, untouched history, and the free model when Claude fails",async()=>{
  const sent=[], answers=[
    ()=>sse([{type:"thinking",signature:"sig"},{type:"tool_use",id:"toolu_1",name:"search_properties",input:{town:"גדרה"}}],"tool_use"),
    ()=>sse([{type:"text",text:"יש נכס אחד."}],"end_turn"),
    ()=>new Response(JSON.stringify({type:"error",error:{type:"authentication_error",message:"invalid x-api-key"}}),{status:401,headers:{"content-type":"application/json"}})];
  const real=globalThis.fetch;
  globalThis.fetch=async(url,init)=>{sent.push({url:String(url),headers:new Headers(init.headers),body:JSON.parse(init.body)});return answers.shift()();};
  try {
    const {property,say}=await office({ANTHROPIC_API_KEY:"sk-test",AI:{run:async()=>words("תשובה חינמית")}});
    await property();
    const events=await say({text:"מה יש בגדרה?"});
    assert.deepEqual(events.map(e=>e.type),["chat","step","text","done"]);
    const [a,b]=sent.map(s=>s.body);
    assert.equal(sent[0].headers.get("authorization"),"Bearer sk-test");assert.match(sent[0].headers.get("anthropic-beta"),/server-side-fallback-2026-07-01/);
    assert.equal(a.model,"claude-opus-5-6");assert.equal(a.stream,true);assert.equal(a.temperature,undefined);
    assert.ok(a.tools.some(t=>t.type==="web_search_20260318"));
    assert.deepEqual(b.messages.slice(0,1),a.messages);assert.equal(b.system,a.system);assert.deepEqual(b.tools,a.tools);
    assert.equal(b.messages[1].content[0].signature,"sig");assert.equal(b.messages[2].content[0].type,"tool_result");
    const failed=await say({chatId:events[0].id,text:"ועוד?"});
    assert.match(failed.find(e=>e.type==="notice").text,/המפתח של Claude/);assert.equal(failed.find(e=>e.type==="text").text,"תשובה חינמית");
  } finally { globalThis.fetch=real; }
});
test("cut-off and declined answers never run a tool",async()=>{
  const env={DB:localDatabase(),ANTHROPIC_API_KEY:"k"};
  for (const stop of ["max_tokens","refusal"]) {
    const chat={messages:[],cards:{},state:{}}, events=[];
    chat.messages.push(userMessage(chat,"שלום"));
    await runTurn(env,chat,e=>events.push(e),async()=>{},{claude:async()=>({stop,content:[{type:"tool_use",id:"t",name:"propose_task",input:{title:"חצי"}}]}),free:async()=>null});
    assert.equal(chat.messages.length,1);assert.deepEqual(chat.cards,{});assert.ok(events.every(e=>e.type!=="card"));
  }
});
test("Workers AI answers are read in both formats",()=>{
  assert.equal(fromWorkersAi({response:"שלום"})[0].text,"שלום");
  assert.deepEqual(fromWorkersAi({tool_calls:[{name:"calendar",arguments:{from:"a"}}]})[0].input,{from:"a"});
  assert.deepEqual(fromWorkersAi({choices:[{message:{content:null,tool_calls:[{function:{name:"calendar",arguments:"{bad"}}]}}]})[0].input,{});
  const out=toOpenAi([{role:"assistant",content:[{type:"thinking",thinking:"",signature:"s"},{type:"text",text:"א"}]}]);
  assert.deepEqual(out[1],{role:"assistant",content:"א"});
});
test("design helpers: photo crop and line wrapping",()=>{
  const c=cover(4000,3000,1080,1920);
  assert.equal(Math.round(c.sh),3000);assert.ok(Math.abs(c.sw/c.sh-1080/1920)<1e-9);
  for (const drift of [-1,1]) { const d=cover(4000,3000,1080,1920,1.1,drift);assert.ok(d.sx>=-1e-6&&d.sx+d.sw<=4000+1e-6); }
  assert.deepEqual(wrap(t=>t.length,"אחת שתיים שלוש",9),["אחת שתיים","שלוש"]);
  assert.equal(wrap(t=>t.length,"א ב ג ד",1,2).length,2);
});
test("the MP4 writer is served to the video card and makes one-piece files",async()=>{
  const code=(await collectAssets())["/mp4.mjs"].text;
  const lib=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
  for (const name of ["Output","Mp4OutputFormat","BufferTarget","CanvasSource","canEncodeVideo","Input","BlobSource","MP4","Conversion"]) assert.ok(lib[name],name);
  assert.equal((await site.fetch(new Request("https://site.test/mp4.mjs"),{})).status,200);
});
