import test from "node:test";
import assert from "node:assert/strict";
import {localDatabase,localBucket} from "./local-bindings.mjs";
import {collectAssets} from "./build.mjs";
import {makeWorker} from "../worker/index.mjs";
import {withSiteAuth} from "../worker/site-auth.mjs";
import {groupFits,groupUrl,groupState,groupOpening,groupBody,groupExtra,groupMissing,groupsFor,groupWait,postsToday} from "../dist/group-post.mjs";
import {catalog,groupRules} from "../worker/group-catalog.mjs";

const origin="https://shefa.example";
const site=withSiteAuth(makeWorker(await collectAssets()));
async function office() {
  const env={DB:localDatabase(),BUCKET:localBucket(),OFFICE_PASSWORD:"pw"};
  const raw=(path,init={})=>site.fetch(new Request(origin+path,{redirect:"manual",...init}),env);
  const cookie=(await raw("/login",{method:"POST",headers:{Origin:origin},body:new URLSearchParams({password:"pw"})})).headers.get("set-cookie").split(";")[0];
  const call=async(path,method="GET",body)=>{const r=await raw(path,{method,headers:{cookie,Origin:origin,"Content-Type":"application/json"},body:body&&JSON.stringify(body)});return {status:r.status,...await r.json().catch(()=>({}))};};
  const property=async(more={})=>(await call("/api/office/properties","POST",{title:"דירה מוארת",town:"גדרה",deal:"sale",type:"דירה",price:2400000,rooms:4,area:105,verified:true,status:"active",approved:true,address:"הרצל 1",owner:"דוד",ownerPhone:"0521112233",...more})).id;
  return {env,raw,call,property};
}
const G="/api/office/groups", group={url:"https://m.facebook.com/groups/123?ref=share",name:"קבוצה לבדיקה",towns:["גדרה"]};

test("the groups are for the office only",async()=>{
  const {raw}=await office();
  assert.equal((await raw("/office/groups")).headers.get("location"),"/login");
  for (const [path,method] of [["","GET"],["","POST"],["/posts","POST"]]) assert.equal((await raw(G+path,{method})).status,403);
});
test("group links from the app, the browser and a sentence",()=>{
  assert.equal(groupUrl("https://m.facebook.com/groups/123?ref=share"),"https://www.facebook.com/groups/123");
  assert.equal(groupUrl("הצטרפו: facebook.com/groups/gedera.homes/permalink/9"),"https://www.facebook.com/groups/gedera.homes");
  assert.equal(groupUrl("https://www.facebook.com/share/g/AbC1/?mibextid=x"),"https://www.facebook.com/share/g/AbC1");
  for (const bad of ["","https://facebook.com/shefa","https://notfacebook.com/groups/1","https://evil.com/groups/1","https://www.facebook.com/groups/feed/","javascript:alert(1)"]) assert.equal(groupUrl(bad),"",bad);
});
test("groups are matched by town and kind of deal",()=>{
  const p={town:"קריית עקרון",deal:"sale"};
  assert.ok(groupFits({towns:["קרית עקרון"],deal:""},p));
  assert.ok(groupFits({towns:["בני עי\"ש"],deal:"rent"},{town:"בני עי״ש",deal:"rent"}));
  assert.ok(groupFits({towns:[],deal:"sale"},p));
  assert.ok(!groupFits({towns:["קרית עקרון"],deal:"rent"},p));
  assert.ok(!groupFits({towns:["יבנה"],deal:""},{town:"גן יבנה",deal:"sale"}));
});
test("adding, editing, refusing duplicates and removing a group",async()=>{
  const {call,property}=await office();
  assert.equal((await call(G,"POST",{...group,url:"https://example.com"})).status,400);
  assert.equal((await call(G,"POST",{...group,towns:[]})).status,400);
  const {id,status}=await call(G,"POST",group);
  assert.equal(status,201);
  assert.equal((await call(G,"POST",{...group,name:"שוב"})).status,409);
  assert.equal((await call(`${G}/${id}`,"PUT",{...group,name:"שם חדש",towns:[],everywhere:true})).status,200);
  assert.equal((await call(`${G}/${crypto.randomUUID()}`,"PUT",{...group,url:"facebook.com/groups/9"})).status,404);
  const [saved]=(await call(G)).groups;
  assert.deepEqual([saved.name,saved.url,saved.towns],["שם חדש","https://www.facebook.com/groups/123",[]]);
  await call(`${G}/posts`,"POST",{groupId:id,propertyId:await property()});
  assert.equal((await call(`${G}/${id}`,"DELETE")).status,200);
  const after=await call(G);
  assert.deepEqual([after.groups,after.posts],[[],[]]);
});
test("a post is recorded once, can be undone, and backups include it",async()=>{
  const {call,property}=await office();
  const {id}=await call(G,"POST",group), home=await property();
  const one=await call(`${G}/posts`,"POST",{groupId:id,propertyId:home}), two=await call(`${G}/posts`,"POST",{groupId:id,propertyId:home});
  assert.equal(one.status,201);assert.equal(two.post.id,one.post.id);
  assert.equal((await call(`${G}/posts`,"POST",{groupId:id,propertyId:crypto.randomUUID()})).status,404);
  const {tables}=await call("/api/office/backup");
  assert.equal(tables.facebook_groups.length,1);assert.equal(tables.facebook_group_posts.length,1);
  await call(`${G}/posts/${one.post.id}`,"DELETE");
  assert.deepEqual((await call(G)).posts,[]);
});
test("the page gets live properties only, without the address or the owner",async()=>{
  const {call,property}=await office();
  await property(); await property({status:"draft",title:"טיוטה"});
  const data=await call(G);
  assert.deepEqual(data.properties.map(p=>p.title),["דירה מוארת"]);
  assert.doesNotMatch(JSON.stringify(data.properties),/הרצל|דוד|0521112233/);
});
test("photos of the site and of the property's folder, each once",async()=>{
  const {env,call,property}=await office(), home=await property();
  const media=env.DB.prepare("INSERT INTO office_media (id,property_id,object_key,label,mime,public_photo,created_at,already_branded) VALUES (?,?,?,'x','image/jpeg',?,'2026',1)");
  await media.bind("m1",home,"k1",1).run(); await media.bind("m2",home,"k2",0).run();
  await env.DB.prepare("INSERT INTO photo_folders VALUES ('f1','תיקייה',?,'2026','2026')").bind(home).run();
  for (const n of [1,3]) await env.DB.prepare("INSERT INTO folder_photos VALUES (?,'f1',?,'x',1,'2026')").bind(`p${n}`,`k${n}`).run();
  assert.deepEqual((await call(`${G}/photos/${home}`)).photos.map(p=>p.id),["m1","p3"]);
});
test("the same property returns to a group after two weeks",()=>{
  const now=Date.parse("2026-12-25T12:00:00Z"), at=days=>new Date(now-days*86400000).toISOString(), posts=[{group_id:"g",property_id:"p",at:at(13)},{group_id:"g",property_id:"q",at:at(15)},{group_id:"h",property_id:"q",at:at(.5)}];
  assert.equal(groupState(posts,"g","p",now).posted,true);
  assert.equal(groupState(posts,"g","q",now).posted,false);
  assert.ok(groupState(posts,"g","q",now).last);
  assert.equal(groupState(posts,"x","p",now).last,null);
  assert.equal(postsToday(posts,now),1);
});
test("the post states only what the property card says",()=>{
  const p={title:"דירה מוארת",town:"גדרה",neighborhood:"",deal:"rent",type:"דירה",price:5500,rooms:4,area:null,description:"",specs:{lift:true,parking:false,floor:0}};
  const body=groupBody(p);
  assert.match(body,/4 חדרים \| קומת קרקע/);assert.match(body,/5,500 ₪ לחודש/);assert.match(body,/מעלית/);assert.match(body,/052-7504037/);
  assert.doesNotMatch(body,/חניה|null|undefined|מ״ר/);
  assert.equal(new Set([0,1,2].map(i=>groupOpening(p,i))).size,3);
  assert.equal(groupOpening(p,3),groupOpening(p,0));
});
test("the checked groups are well formed",()=>{
  assert.equal(new Set(catalog.map(g=>g.url)).size,catalog.length);
  for (const g of catalog) {
    assert.equal(groupUrl(g.url),g.url);
    assert.ok(g.name.length<=90&&g.note.length<=300&&["","sale","rent"].includes(g.deal)&&g.members>0&&g.posts>0,g.name);
  }
});
test("one press adds the checked groups the office is a member of, once, and the rest one by one",async()=>{
  const {call}=await office(), joined=catalog.filter(g=>g.joined), more=catalog.find(g=>!g.joined);
  await call(G,"POST",{...group,url:joined[0].url,name:"השם שלי"});
  assert.equal((await call(`${G}/suggested`,"POST",{})).status,201);
  await call(`${G}/suggested`,"POST",{});
  let data=await call(G);
  assert.equal(data.groups.length,joined.length);
  assert.ok(data.groups.some(g=>g.name==="השם שלי"));
  assert.ok(data.suggested.every(g=>!g.joined));
  assert.equal((await call(`${G}/suggested`,"POST",{id:more.id})).status,201);
  assert.equal((await call(`${G}/suggested`,"POST",{id:"nothing"})).status,404);
  data=await call(G);
  assert.equal(data.groups.length,joined.length+1);
  assert.deepEqual(data.groups.find(g=>g.url===more.url).rules.members,more.members);
});
const all=catalog.map(g=>({...g,rules:groupRules(g.url)}));
test("suggestions follow the town, the neighbourhood and the deal, bigger and more active first",()=>{
  const ids=p=>groupsFor(all,p).map(g=>g.id), green="203976049943215";
  const gedera=groupsFor(all,{town:"גדרה",neighborhood:"גולדה",deal:"sale"});
  assert.ok(gedera.every(g=>!g.towns.length||g.towns.includes("גדרה")));
  assert.ok(gedera[0].members>50000&&gedera.at(-1).id==="shfelahomes");
  assert.ok(ids({town:"יבנה",neighborhood:"שכונת נאות רבין",deal:"sale"}).includes(green));
  assert.ok(!ids({town:"יבנה",neighborhood:"נאות אשכול",deal:"sale"}).includes(green));
  assert.ok(!ids({town:"יבנה",neighborhood:"",deal:"sale"}).includes("yavnegroup"));
  assert.ok(ids({town:"רחובות",deal:"rent"}).includes("467588006737420"));
  assert.ok(!ids({town:"רחובות",deal:"sale"}).includes("467588006737420"));
});
test("a group's own rules decide when to post",()=>{
  const now=Date.parse("2026-12-25T12:00:00Z"), ago=days=>[{group_id:"g",property_id:"other",at:new Date(now-days*86400000).toISOString()}];
  const weekly={id:"g",rules:{every:7}}, market={id:"m",rules:{days:["Mon","Thu"],until:20}};
  assert.match(groupWait(weekly,ago(6),now),/השבוע/);
  assert.equal(groupWait(weekly,ago(8),now),"");
  assert.match(groupWait({id:"g",rules:{every:1}},ago(.5),now),/ביממה/);
  assert.match(groupWait(market,[],now),/שני וחמישי עד 20:00/);
  assert.equal(groupWait(market,[],Date.parse("2026-12-28T17:59:00Z")),"");
  assert.ok(groupWait(market,[],Date.parse("2026-12-28T18:00:00Z")));
  const sunday={id:"s",rules:{days:["Sun"],from:16,until:22}};
  assert.match(groupWait(sunday,[],Date.parse("2026-12-27T13:00:00Z")),/ראשון בין 16:00 ל-22:00/);
  assert.equal(groupWait(sunday,[],Date.parse("2026-12-27T14:30:00Z")),"");
  assert.equal(groupWait({id:"x",rules:null},ago(0),now),"");
  assert.equal(groupState(ago(30),"g","other",now,true).posted,true);
});
test("a neighbourhood is found also when it was typed as the town, and a group's required details are checked",()=>{
  const ids=p=>groupsFor(all,p).map(g=>g.id);
  assert.ok(ids({town:"קרית גת",neighborhood:"כרמי גת צפון",deal:"sale"}).includes("403245140138651"));
  assert.ok(ids({town:"כרמי גת",neighborhood:"",deal:"sale"}).includes("403245140138651"));
  assert.ok(!ids({town:"קריית גת",neighborhood:"גליקסון",deal:"sale"}).includes("403245140138651"));
  assert.ok(!ids({town:"אשדוד",neighborhood:"רובע ח",deal:"sale"}).includes("391205415385671"));
  const flat={type:"דירה",rooms:4,area:null,specs:{lift:false,parking:null,floor:0,availableOn:"2027-03-01"}}, g={rules:{needs:["rooms","area","floor","lift","parking","availableOn"],broker:true}};
  assert.deepEqual(groupMissing(g,flat),["שטח","חניה"]);
  assert.equal(groupExtra(g,flat),"אין מעלית | כניסה: 01.03.2027 | המפרסם הוא משרד תיווך");
  assert.deepEqual(groupMissing({rules:{needs:["floor","lift"]}},{type:"בית פרטי",specs:{}}),[]);
  assert.equal(groupExtra({rules:null},flat),"");
  for (const x of all) assert.ok(groupMissing(x,{type:"דירה",specs:{}}).every(Boolean),x.name);
});
