import test from "node:test";
import assert from "node:assert/strict";
import {localDatabase,localBucket} from "./local-bindings.mjs";
import {collectAssets} from "./build.mjs";
import {makeWorker} from "../worker/index.mjs";
import {withSiteAuth} from "../worker/site-auth.mjs";
import {cleanScenes,usableScenes,MAX_SCENES} from "../worker/property-tours.mjs";
import {softInverse} from "../dist/tour-depth.mjs";

const origin="https://shefa.example";
const site=withSiteAuth(makeWorker(await collectAssets()));
const jpeg=n=>new Blob([Uint8Array.from([0xff,0xd8,0xff,n])],{type:"image/jpeg"});
const png=new Blob([Uint8Array.from([0x89,0x50,0x4e,0x47,1])],{type:"image/png"});
const uuid=()=>crypto.randomUUID();

async function office(status="active") {
  const env={DB:localDatabase(),BUCKET:localBucket(),OFFICE_PASSWORD:"pw"};
  const raw=(path,init={})=>site.fetch(new Request(origin+path,{redirect:"manual",...init}),env);
  const cookie=(await raw("/login",{method:"POST",headers:{Origin:origin},body:new URLSearchParams({password:"pw"})})).headers.get("set-cookie").split(";")[0];
  const call=(path,method="GET",body)=>raw(path,{method,headers:{cookie,Origin:origin,...(body?{"Content-Type":body instanceof Blob?body.type:"application/json"}:{})},body:body instanceof Blob?body:body&&JSON.stringify(body)});
  const home=(await (await call("/api/office/properties","POST",{title:"דירה <b>מוארת</b>",town:"גדרה",deal:"sale",type:"דירה",price:2400000,rooms:4,area:105,verified:true,status,approved:true,address:"הרצל 1",owner:"דוד לוי",ownerPhone:"0521112233"})).json()).id;
  const media=[];
  for (const n of [1,2]) {
    const id=uuid(), key=`m/${id}`;
    await env.BUCKET.put(key,new Uint8Array(await jpeg(n).arrayBuffer()));
    env.DB.prepare("INSERT INTO office_media (id,property_id,object_key,label,mime,public_photo,created_at,already_branded) VALUES (?,?,?,?,'image/jpeg',1,?,1)").bind(id,home,key,`תמונה ${n}`,`2026-01-0${n}`).run();
    media.push(id);
  }
  const file=async blob=>(await (await call(`/api/office/tours/${home}/files`,"POST",blob)).json()).id;
  return {env,raw,call,home,media,file,api:`/api/office/tours/${home}`};
}
const scene=extra=>({id:uuid(),name:"סלון",kind:"photo",look:.5,spots:[],...extra});

test("tours are arranged by the office only",async()=>{
  const {raw,call,home,api}=await office();
  assert.equal((await raw("/office/tours")).headers.get("location"),"/login");
  assert.equal((await raw(`/office/tours/${home}/preview`)).headers.get("location"),"/login");
  assert.equal((await call("/office/tours")).status,200);
  for (const [path,method] of [["/api/office/tours","GET"],[api,"GET"],[api,"PUT"],[api,"DELETE"],[`${api}/files`,"POST"],[`/api/office/tours/photo/${uuid()}`,"GET"]]) assert.equal((await raw(path,{method})).status,403);
});
test("a draft is private, a published tour is public with its files, and unpublishing hides both",async()=>{
  const {raw,call,home,media,file,api}=await office();
  const depth=await file(png), pano=await file(jpeg(7));
  const kitchen=scene({name:"מטבח",media:media[1]}), roof=scene({name:"גג",file:pano,kind:"pano"});
  const living=scene({media:media[0],depth:{file:depth,near:1.5,far:.1},spots:[{to:kitchen.id,u:.25,v:.5},{to:uuid(),u:.1,v:.1}]});
  const save=published=>call(api,"PUT",{scenes:[living,kitchen,roof],published});
  assert.equal((await save(false)).status,200);
  assert.equal((await raw(`/tour/${home}`)).status,404);
  assert.equal((await raw(`/tour-media/${depth}`)).status,404);
  assert.ok(!(await (await raw(`/listing/${home}`)).text()).includes(`/tour/${home}`));
  assert.match(await (await call(`/office/tours/${home}/preview`)).text(),/תצוגה מקדימה/);
  assert.equal((await save(true)).status,200);
  const page=await raw(`/tour/${home}`), html=await page.text();
  assert.equal(page.status,200);assert.match(page.headers.get("x-robots-tag"),/noindex/);
  assert.ok(html.includes("דירה &lt;b&gt;מוארת")&&!html.includes("<b>מוארת"));
  assert.ok(!/דוד לוי|0521112233|הרצל 1/.test(html),"no owner details");
  const shown=JSON.parse(html.match(/id="tour-data">(.*?)<\/script>/s)[1]);
  assert.deepEqual(shown.map(s=>[s.name,s.kind,s.src]),[["סלון","photo",`/listing-media/${media[0]}`],["מטבח","photo",`/listing-media/${media[1]}`],["גג","pano",`/tour-media/${pano}`]]);
  assert.deepEqual(shown[0].spots,[{to:kitchen.id,u:.25,v:.5}]);
  assert.equal((await raw(`/tour-media/${pano}`)).headers.get("content-type"),"image/jpeg");
  assert.equal((await raw(`/tour-media/${depth}`)).headers.get("content-type"),"image/png");
  assert.ok((await (await raw(`/listing/${home}`)).text()).includes(`/tour/${home}`));
  await save(false);
  assert.equal((await raw(`/tour/${home}`)).status,404);assert.equal((await raw(`/tour-media/${pano}`)).status,404);
});
test("a photo that left the site leaves the tour, and a property off the site has no public tour",async()=>{
  const {env,raw,call,home,media,file,api}=await office();
  const a=scene({media:media[0]}), b=scene({name:"מטבח",media:media[1]}), pano=await file(jpeg(1)), c=scene({name:"גג",file:pano,kind:"pano"});
  a.spots=[{to:b.id,u:.5,v:.5}];
  await call(api,"PUT",{scenes:[a,b,c],published:true});
  env.DB.prepare("UPDATE office_media SET public_photo=0 WHERE id=?").bind(media[1]).run();
  const shown=JSON.parse((await (await raw(`/tour/${home}`)).text()).match(/id="tour-data">(.*?)<\/script>/s)[1]);
  assert.deepEqual(shown.map(s=>[s.name,s.spots.length]),[["סלון",0],["גג",0]]);
  assert.equal((await call(`/api/office/tours/photo/${media[1]}`)).status,404);
  env.DB.prepare("UPDATE office_properties SET status='sold' WHERE id=?").bind(home).run();
  assert.equal((await raw(`/tour/${home}`)).status,404);assert.equal((await raw(`/tour-media/${pano}`)).status,404);
});
test("files: only pictures, cleaned after a day out of use, and removed with the tour",async()=>{
  const {env,call,media,file,api}=await office();
  assert.equal((await call(`${api}/files`,"POST",new Blob(["<svg/>"],{type:"image/svg+xml"}))).status,415);
  assert.equal((await call(`${api}/files`,"POST",new Blob([new Uint8Array(6*1024*1024+1)],{type:"image/jpeg"}))).status,413);
  const [used,fresh,old]=[await file(jpeg(1)),await file(jpeg(2)),await file(jpeg(3))];
  env.DB.prepare("UPDATE property_tour_files SET created_at='2026-01-01' WHERE id IN (?,?)").bind(used,old).run();
  await call(api,"PUT",{scenes:[scene({media:media[0]}),scene({name:"גג",file:used,kind:"pano"})],published:true});
  const left=()=>env.DB.prepare("SELECT id FROM property_tour_files").all().results.map(r=>r.id).sort();
  assert.deepEqual(left(),[used,fresh].sort());
  assert.equal((await call(api,"DELETE")).status,200);
  assert.deepEqual(left(),[]);
  assert.equal(env.DB.prepare("SELECT count(*) n FROM office_media").first().n,2);
});
test("scenes are checked before saving",()=>{
  const photo=uuid(), file=uuid(), photos=new Set([photo]), files=new Set([file]);
  const check=list=>cleanScenes(list,photos,files);
  assert.ok(check(null).error);assert.ok(check([scene({media:photo,name:" "})]).error);
  assert.ok(check([scene({media:uuid()})]).error,"a photo of another property");
  assert.ok(check(Array.from({length:MAX_SCENES+1},()=>scene({media:photo}))).error);
  const twin=scene({media:photo});assert.ok(check([twin,twin]).error);
  const [clean]=check([scene({media:photo,look:7,extra:"x",depth:{file:uuid(),near:2,far:1},spots:[{to:"x",u:.1,v:.1}]})]).scenes;
  assert.deepEqual(Object.keys(clean),["id","media","name","kind","look","spots"]);
  assert.equal(clean.look,.5);assert.deepEqual(clean.spots,[]);
  assert.deepEqual(usableScenes([clean],new Set()),[]);
});
test("depth: near objects grow by a pixel, and the range is kept",()=>{
  const depth=new Float32Array(49).fill(5);depth[24]=1;
  const {map,near,far}=softInverse(depth,7,7);
  assert.equal(map[24],1);assert.ok(map[23]>.5);assert.ok(Math.abs(map[0]-.2)<1e-6);
  assert.equal(near,1);assert.ok(Math.abs(far-.2)<1e-6);
});
test("the tour is part of the backup",async()=>{
  const {call,media,api}=await office();
  await call(api,"PUT",{scenes:[scene({media:media[0]})],published:true});
  assert.equal((await (await call("/api/office/backup")).json()).tables.property_tours.length,1);
});
