import test from "node:test";
import assert from "node:assert/strict";
import {PDFDocument} from "pdf-lib";
import {localDatabase,localBucket} from "./local-bindings.mjs";
import {collectAssets} from "./build.mjs";
import {makeWorker} from "../worker/index.mjs";
import {withSiteAuth} from "../worker/site-auth.mjs";
import {addMonths} from "../worker/signing.mjs";

const origin="https://shefa.example";
const site=withSiteAuth(makeWorker(await collectAssets()));
const LIVE={VISIT_ENCRYPTION_KEY:"42".repeat(32),BROKERAGE_SIGNING_APPROVED:"1"};
const inDays=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);
const fee={mode:"percent",amount:2,vat:"plus"};
const strokes=[[50,100,150,60,250,140,350,60]];
const person={name:"דנה לוי",identity:"000000018",phone:"0541234567",address:"הרצל 5, גדרה",email:""};
const agreed={explained:true,accepted:true,privacy:true};
async function office(extra=LIVE) {
  const env={DB:localDatabase(),BUCKET:localBucket(),OFFICE_PASSWORD:"pw",...extra};
  const raw=(path,init={})=>site.fetch(new Request(origin+path,{redirect:"manual",...init}),env);
  const cookie=(await raw("/login",{method:"POST",headers:{Origin:origin},body:new URLSearchParams({password:"pw"})})).headers.get("set-cookie").split(";")[0];
  const call=(path,method="GET",body)=>raw(path,{method,headers:{cookie,Origin:origin,...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const json=async(path,method,body,expected=200)=>{const r=await call(path,method,body);const text=await r.text();assert.equal(r.status,expected,text);return JSON.parse(text);};
  const property=async(over={})=>(await json("/api/office/properties","POST",{title:"דירה מוארת",town:"גדרה",deal:"sale",type:"דירה",price:2400000,rooms:4,verified:true,status:"active",approved:true,address:"הרצל 1",distinctProperty:true,...over},201)).id;
  const settings=(over={})=>call("/api/office/signing/settings","PUT",{brokers:[{name:"רועי בדיקה",identity:"000000026",license:"111",phone:"0527504037",address:"סברדלוב 5"}],
    fees:{seller:fee,buyer:fee,landlord:fee,renter:fee},texts:{},...over});
  const request=(body,expected=201)=>json("/api/office/signing/requests","POST",body,expected);
  const open=(token,expected=200)=>raw(`/api/sign/${token}`).then(async r=>{const text=await r.text();assert.equal(r.status,expected,text);return JSON.parse(text);});
  const sign=(token,body,headers={})=>raw(`/api/sign/${token}`,{method:"POST",headers:{Origin:origin,"Content-Type":"application/json",...headers},body:JSON.stringify(body)});
  return {env,raw,call,json,property,settings,request,open,sign};
}
const seller=(id,over={})=>({kind:"seller",broker:0,properties:[{id,address:"הרצל 1, דירה 4",fee}],signers:[{name:person.name,phone:person.phone}],...over});

test("month limits are clamped to the end of the month",()=>{
  assert.equal(addMonths("2026-08-31",6),"2027-02-28");assert.equal(addMonths("2026-12-22",6),"2027-06-22");
});

test("without lawyer approval documents are marked trials with sample details only",async()=>{
  for (const extra of [{},{VISIT_ENCRYPTION_KEY:LIVE.VISIT_ENCRYPTION_KEY}]) {
    const o=await office(extra), id=await o.property();
    assert.equal((await o.request(seller(id))).test,true);
    const {links:[link]}=await o.request(seller(id,{test:false}));
    const shown=await o.open(link.token);
    assert.equal(shown.test,true);assert.equal(shown.customer.identity,"000000018");
    const done=await o.sign(link.token,{...person,name:"אדם אמיתי",address:"כתובת אמיתית",strokes,...agreed});
    assert.equal(done.status,201);
    const copy=await (await o.raw(`/sign/${link.token}/copy`)).text();
    assert.match(copy,/ניסיון בלבד, המסמך אינו מחייב/);assert.doesNotMatch(copy,/אדם אמיתי|כתובת אמיתית/);
    assert.equal((await o.json("/api/office/signing")).requests.every(r=>r.test),true);
  }
});

test("a binding document needs broker settings, and only the office can prepare one",async()=>{
  const o=await office(), id=await o.property();
  await o.request(seller(id),409);
  assert.equal((await o.settings({brokers:[]})).status,400);
  assert.equal((await o.settings({brokers:[{name:"א ב",identity:"123456789",license:"1",phone:"0527504037",address:"x"}]})).status,400);
  assert.equal((await o.settings()).status,200);
  for (const path of ["/api/office/signing","/api/office/signing/doc/"+id]) assert.equal((await o.raw(path)).status,403);
  assert.equal((await o.raw("/office/sign")).headers.get("location"),"/login");
  assert.equal((await o.call("/office/sign")).status,200);
  assert.equal((await o.raw("/api/office/signing/requests",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:"{}"})).status,403);
});

test("seller signs the order and then the separate exclusivity agreement",async()=>{
  const o=await office(), id=await o.property();await o.settings();
  const exclusive={end:inDays(90),actions:["sign","digital"]};
  await o.request(seller(id,{exclusive:{...exclusive,actions:["sign"]}}),400);
  await o.request(seller(id,{exclusive:{...exclusive,end:inDays(200)}}),400);
  const {links}=await o.request(seller(id,{exclusive,properties:[{id,address:"הרצל 1, דירה 4",fee,form:{block:"4321",balcony:"12 מ״ר",directions:["צפון"],notes:"מפתח אצל השכן"}}]}));
  assert.equal(links.length,1);
  const [{token,id:docId}]=links;
  const page=await o.raw(`/sign/${token}`);
  assert.equal(page.status,200);assert.match(page.headers.get("x-robots-tag"),/noindex/);
  let list=(await o.json("/api/office/signing")).requests;
  assert.equal(list.length,2);assert.equal(list.find(r=>r.id===docId).openedAt,null,"loading the page alone (link previews) is not an opening");
  const doc=await o.open(token), text=doc.html;
  assert.match(text,/הרצל 1, דירה 4/);assert.match(text,/א\. מכירה: 2% מהסכום הכולל של העסקה \+ מע״מ/);assert.match(text,/ב\. שכירות: /);assert.match(text,/ווילדורף יזמות בע״מ/);assert.match(text,/רשיון תיווך מס׳.*111/s);assert.match(text,/4321/);assert.match(text,/12 מ״ר/);assert.match(text,/השלמות לפי חוק המתווכים/);assert.doesNotMatch(text,/\{עמלת/);assert.match(text,/2,400,000/);
  assert.doesNotMatch(JSON.stringify(doc),new RegExp(person.phone));
  const body={...person,strokes,...agreed};
  for (const bad of [{accepted:false},{explained:false},{privacy:false},{identity:"123456789"},{phone:"0541234568"},{strokes:[]},{strokes:[[1,1,2,2]]},{strokes:[[1,1,700,2]]},{strokes:"x"},{strokes:[],typed:"מישהו אחר"},{address:""}])
    assert.equal((await o.sign(token,{...body,...bad})).status,400,JSON.stringify(bad));
  assert.equal((await o.sign(token,body,{Origin:"https://evil.example"})).status,403);
  assert.equal((await o.raw(`/sign/${token}/copy`)).status,404);
  const results=await Promise.all([o.sign(token,body,{"cf-connecting-ip":"203.0.113.7","user-agent":"TestPhone"}),o.sign(token,body)]);
  assert.equal(results.filter(r=>r.status===201).length,1);
  const signed=await results.find(r=>r.status===201).json();
  assert.equal(signed.reference,"טופס בעלי הנכס מס׳ 00001");
  assert.ok(signed.next);
  assert.equal((await o.open(token)).status,"signed");
  const second=await o.open(signed.next);
  assert.equal(second.exclusive,true);assert.match(second.html,/באמצעות שילוט על הנכס/);assert.match(second.html,/00001/,"the exclusivity form names the signed order");assert.match(second.html,/א\. מכירה: 2% \+ מע״מ ממחיר העסקה/);assert.match(second.html,/פיצוי מוסכם בשווי 3%/);
  const last=await o.sign(signed.next,{...person,strokes:[],typed:person.name,...agreed});
  assert.equal(last.status,201);assert.equal((await last.json()).next,null);
  assert.equal((await o.open(token)).next,null);
  const copy=await (await o.call(`/api/office/signing/doc/${docId}`)).text();
  assert.match(copy,/<path d="M50 100 L150 60/);assert.match(copy,/טביעת המסמך \(SHA-256\) [0-9a-f]{64}/);assert.match(copy,/000000018/);
  const pdf=await o.raw(`/sign/${token}/copy?format=pdf`);
  assert.equal(pdf.headers.get("content-type"),"application/pdf");
  assert.ok((await PDFDocument.load(await pdf.arrayBuffer())).getPageCount()>=1);
  list=(await o.json("/api/office/signing")).requests;
  assert.equal(list.filter(r=>r.status==="signed").length,2);assert.equal(list.some(r=>r.token),false);
  const stored=JSON.stringify(await o.env.DB.prepare("SELECT * FROM office_sign_requests").bind().all());
  assert.doesNotMatch(stored,new RegExp(`${person.name}|${person.phone}|${token}`));
  await o.env.DB.prepare("UPDATE office_sign_requests SET signed_at=? WHERE id=?").bind(new Date(Date.now()-40*86400000).toISOString(),docId).run();
  assert.equal((await o.raw(`/sign/${token}/copy`)).status,404,"the public copy closes after 30 days");
  assert.equal((await o.call(`/api/office/signing/doc/${docId}`)).status,200);
});

test("signed forms get a running number per binder, without gaps, printed on every page",async()=>{
  const o=await office(), id=await o.property();
  assert.equal((await o.settings({starts:{owner:0}})).status,400);
  await o.settings({starts:{owner:100,exclusive:43}});
  const make=async over=>(await o.request(seller(id,over))).links[0];
  const cancelled=await make(), trial=await make({test:true}), a=await make(), b=await make(), c=await make({kind:"exclusive",exclusive:{end:inDays(60),actions:["sign","digital"]}});
  await o.json(`/api/office/signing/requests/${cancelled.id}`,"PUT",{action:"cancel"});
  const body={...person,strokes,...agreed};
  const done=await Promise.all([trial,a,b,c].map(async l=>(await (await o.sign(l.token,body)).json()).reference));
  assert.match(done[0],/^HT-/);assert.deepEqual(done.slice(1,3).sort(),["טופס בעלי הנכס מס׳ 00100","טופס בעלי הנכס מס׳ 00101"]);assert.equal(done[3],"הזמנה בבלעדיות מס׳ 00043");
  await o.settings({starts:{owner:50}});
  const next=await make();
  assert.equal((await (await o.sign(next.token,body)).json()).reference,"טופס בעלי הנכס מס׳ 00102","a number is never reused");
  assert.deepEqual((await o.json("/api/office/signing/number/00102")).requests.map(r=>r.id),[next.id]);
  const pdf=await o.call(`/api/office/signing/doc/${next.id}?format=pdf`);
  assert.match(pdf.headers.get("content-disposition"),/owner-00102\.pdf/);
  assert.match(await (await o.call(`/api/office/signing/doc/${next.id}`)).text(),/טופס בעלי הנכס<\/strong><b>מס׳ 00102/);
});

test("changed wording applies to new documents only; cancelled, expired and unknown links are closed",async()=>{
  const o=await office(), id=await o.property();await o.settings();
  const make=async()=>(await o.request(seller(id))).links[0];
  const before=await make();
  await o.settings({texts:{seller:"נוסח חדש שאושר"}});
  const after=await make();
  assert.doesNotMatch(JSON.stringify(await o.open(before.token)),/נוסח חדש שאושר/);
  assert.match(JSON.stringify(await o.open(after.token)),/נוסח חדש שאושר/);
  await o.json(`/api/office/signing/requests/${before.id}`,"PUT",{action:"cancel"});
  await o.open(before.token,410);assert.equal((await o.sign(before.token,{...person,strokes,...agreed})).status,410);
  await o.json(`/api/office/signing/requests/${before.id}`,"PUT",{action:"cancel"},409);
  await o.env.DB.prepare("UPDATE office_sign_requests SET expires_at='2020-01-01' WHERE id=?").bind(after.id).run();
  await o.open(after.token,410);
  await o.open("a".repeat(43),404);
});

test("buyer signs for several properties; the tour warning clears and a client card is linked",async()=>{
  const o=await office();await o.settings();
  const a=await o.property(), b=await o.property({title:"בית עם גינה",address:"ויצמן 3"}), rent=await o.property({deal:"rent",price:5000,address:"ביאליק 2"});
  const {id:lead}=await o.json("/api/office/leads","POST",{name:person.name,phone:person.phone,intent:"buy"},201);
  await o.json("/api/office/work","POST",{title:"סיור",kind:"tour",propertyId:b,leadId:lead,assignedTo:"רועי",startsAt:new Date(Date.now()+86400000).toISOString(),endsAt:new Date(Date.now()+90000000).toISOString()},201);
  assert.equal((await o.json("/api/office/signing")).tours.length,1);
  const properties=[a,b].map(id=>({id,address:"גדרה, הרצל",fee}));
  await o.request({kind:"buyer",properties:[...properties,{id:rent,address:"x",fee}],signers:[person]},400);
  await o.request({kind:"buyer",properties:[properties[0],properties[0]],signers:[person]},400);
  const trial=(await o.request({kind:"buyer",test:true,properties,leadId:lead,signers:[person]})).links[0];
  assert.equal((await o.sign(trial.token,{strokes,...agreed})).status,201);
  assert.equal((await o.json("/api/office/signing")).tours.length,1,"a trial does not count as a signature");
  const {links}=await o.request({kind:"buyer",properties,leadId:lead,signers:[person,{name:"בן זוג",phone:"0549999999"}]});
  assert.equal(links.length,2);
  assert.match(JSON.stringify(await o.open(links[1].token)),/פעם אחת עבור כולם יחד/);
  assert.equal((await o.sign(links[0].token,{...person,strokes,...agreed})).status,201);
  assert.equal((await o.json("/api/office/signing")).tours.length,0);
  assert.match(JSON.stringify(await o.json(`/api/office/leads/${lead}/activity`)),/נחתם הזמנת שירותי תיווך לקניית נכס/);
  const walkIn=(await o.request({kind:"renter",properties:[{id:rent,address:"ביאליק 2",fee}],signers:[{name:"שוכר חדש",phone:"0547777777"}]})).links[0];
  assert.equal((await o.sign(walkIn.token,{...person,name:"שוכר חדש",phone:"0547777777",strokes,...agreed})).status,201);
  const card=(await o.json("/api/office/state")).leads.find(l=>l.id===walkIn.id);
  assert.equal(card.intent,"rent");assert.equal(card.phone,"0547777777");
  const backup=await o.json("/api/office/backup");
  assert.equal(backup.tables.office_sign_requests.length,4);assert.equal(backup.tables.office_sign_items.length,7);
});
