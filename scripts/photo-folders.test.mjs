import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {localDatabase,localBucket} from "./local-bindings.mjs";
import {collectAssets} from "./build.mjs";
import {makeWorker} from "../worker/index.mjs";
import {withSiteAuth} from "../worker/site-auth.mjs";
import {MAX_PHOTOS} from "../worker/photo-folders.mjs";
import {liftShadows,calmCorner,fitScale} from "../dist/photo-enhance.mjs";
import {socialLayout,socialSizes} from "../dist/social-size.mjs";
import {zipStore} from "../dist/zip-store.mjs";

const origin="https://shefa.example";
const site=withSiteAuth(makeWorker(await collectAssets()));
const jpeg=(...rest)=>new Blob([Uint8Array.from([0xff,0xd8,0xff,...rest])],{type:"image/jpeg"});
async function office() {
  const env={DB:localDatabase(),BUCKET:localBucket(),OFFICE_PASSWORD:"pw"};
  const raw=(path,init={})=>site.fetch(new Request(origin+path,{redirect:"manual",...init}),env);
  const cookie=(await raw("/login",{method:"POST",headers:{Origin:origin},body:new URLSearchParams({password:"pw"})})).headers.get("set-cookie").split(";")[0];
  const call=(path,method="GET",body)=>raw(path,{method,headers:{cookie,Origin:origin,...(body&&!(body instanceof FormData)?{"Content-Type":"application/json"}:{})},body:body instanceof FormData?body:body&&JSON.stringify(body)});
  const add=(folder,photo=jpeg(1,2,3),thumb=jpeg(9),name="סלון")=>{const form=new FormData();form.set("photo",photo,"a.jpg");form.set("thumb",thumb,"b.jpg");form.set("name",name);return call(`/api/office/photos/${folder}/photos`,"POST",form);};
  const folder=async(body={name:"הרצל 12"})=>(await (await call("/api/office/photos","POST",body)).json()).id;
  const property=async()=>(await (await call("/api/office/properties","POST",{title:"דירה מוארת",town:"גדרה",deal:"sale",type:"דירה",price:2400000,rooms:4,area:105,verified:true,status:"active",approved:true,address:"הרצל 1",owner:"דוד",ownerPhone:"0521112233"})).json()).id;
  return {env,raw,call,add,folder,property};
}

test("photo folders are for the office only",async()=>{
  const {raw,call,folder}=await office();
  const id=await folder();
  assert.equal((await raw("/office/photos")).headers.get("location"),"/login");
  assert.equal((await call("/office/photos")).status,200);
  for (const [path,method] of [["","GET"],["","POST"],[`/${id}`,"GET"],[`/${id}`,"DELETE"],[`/file/${id}`,"GET"]]) assert.equal((await raw("/api/office/photos"+path,{method})).status,403);
});
test("upload, preview, full photo and deletion",async()=>{
  const {env,call,add,folder}=await office();
  const id=await folder();
  assert.equal((await call("/api/office/photos","POST",{name:"  "})).status,400);
  const {id:photo}=await (await add(id)).json();
  assert.deepEqual([...new Uint8Array(await (await call(`/api/office/photos/file/${photo}`)).arrayBuffer())],[0xff,0xd8,0xff,1,2,3]);
  assert.deepEqual([...new Uint8Array(await (await call(`/api/office/photos/file/${photo}?small`)).arrayBuffer())],[0xff,0xd8,0xff,9]);
  const list=await (await call("/api/office/photos")).json();
  assert.equal(list.folders[0].photos,1);assert.equal(list.folders[0].cover,photo);
  assert.equal((await add(id,new Blob(["<svg/>"]))).status,415);
  assert.equal((await add(id,jpeg(1),new Blob([new Uint8Array(90000)]))).status,413);
  const key=env.DB.prepare("SELECT object_key FROM folder_photos").first().object_key;
  assert.equal((await call(`/api/office/photos/${id}`,"DELETE")).status,200);
  assert.equal(await env.BUCKET.get(key),null);
  assert.equal(env.DB.prepare("SELECT count(*) n FROM folder_photo_thumbs").first().n,0);
  assert.equal((await call(`/api/office/photos/${id}`)).status,404);
});
test("a folder holds a limited number of photos",async()=>{
  const {env,add,folder}=await office();
  const id=await folder();
  for (let i=0;i<MAX_PHOTOS;i++) env.DB.prepare("INSERT INTO folder_photos VALUES (?,?,?,?,?,?)").bind(`p${i}`,id,`k${i}`,"x",1,"2026").run();
  assert.equal((await add(id)).status,409);
});
test("chosen photos join the property on the website once, in order, and survive the folder",async()=>{
  const {raw,call,add,folder,property}=await office();
  const loose=await folder();
  const {id:other}=await (await add(loose)).json();
  assert.equal((await call(`/api/office/photos/${loose}/publish`,"POST",{photos:[other]})).status,409);
  const home=await property(), id=await folder({name:"הרצל 1",propertyId:home}), ids=[];
  for (const n of [1,2,3]) ids.push((await (await add(id,jpeg(n),jpeg(9),`תמונה ${n}`)).json()).id);
  const publish=async photos=>(await (await call(`/api/office/photos/${id}/publish`,"POST",{photos})).json()).added;
  assert.equal(await publish([ids[2],ids[0],other]),2);
  assert.equal(await publish([ids[0]]),0);
  assert.deepEqual((await (await call(`/api/office/photos/${id}`)).json()).photos.map(p=>p.published),[1,0,1]);
  const files=(await (await call(`/api/office/properties/${home}`)).json()).files;
  assert.deepEqual(files.map(f=>[f.label,f.public_photo,f.already_branded]),[["תמונה 1",1,1],["תמונה 3",1,1]]);
  await call(`/api/office/photos/${id}`,"DELETE");
  const shown=await raw(`/listing-media/${files[0].id}`);
  assert.equal(shown.status,200);
  assert.deepEqual([...new Uint8Array(await shown.arrayBuffer())],[0xff,0xd8,0xff,1]);
});
test("backups restore with folders, and older backups still restore",async()=>{
  const {call,add,folder}=await office();
  await add(await folder());
  const snapshot=await (await call("/api/office/backup")).json();
  assert.equal(snapshot.tables.folder_photos.length,1);
  const dir=mkdtempSync(join(tmpdir(),"shefa-"));
  const restore=name=>{writeFileSync(join(dir,name),JSON.stringify(snapshot));return JSON.parse(execFileSync(process.execPath,["scripts/restore-office.mjs",join(dir,name),join(dir,name+".sqlite")],{encoding:"utf8",stdio:["ignore","pipe","ignore"]})).rows;};
  try {
    assert.equal(restore("new").photo_folders,1);
    delete snapshot.tables.photo_folders;delete snapshot.tables.folder_photos;
    assert.equal(restore("old").photo_folders,0);
  } finally { rmSync(dir,{recursive:true}); }
});
test("dark areas are lifted, bright areas stay",()=>{
  const width=128,height=64,data=new Uint8ClampedArray(width*height*4);
  for (let i=0;i<data.length;i+=4) data.fill((i/4)%width<64?40:220,i,i+3);
  liftShadows(data,width,height);
  assert.ok(data[0]>48&&data[0]<70);
  assert.equal(data[(width-1)*4],220);
});
test("the ZIP opens in a standard tool",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"shefa-")), path=join(dir,"a.zip");
  try {
    const zip=await zipStore([new File(["first"],"shefa-01.jpg"),new File(["second"],"סלון.jpg")]);
    writeFileSync(path,new Uint8Array(await zip.arrayBuffer()));
    const out=execFileSync("python3",["-I","-c","import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);print(z.testzip(),[z.read(n).decode() for n in z.namelist()],z.namelist()[1].encode())",path],{encoding:"utf8"});
    assert.match(out,/^None \['first', 'second'\]/);
  } finally { rmSync(dir,{recursive:true}); }
});

test("the logo goes to the calm corner, and grows on a panorama",()=>{
  const width=200,height=150, photo=busy=>{const d=new Uint8ClampedArray(width*height*4);for(let y=0;y<height;y++)for(let x=0;x<width;x++)d.fill(busy(x,y)&&(x+y)%2?255:90,(y*width+x)*4,(y*width+x)*4+4);return d;};
  assert.equal(calmCorner(photo(()=>false),width,height),"bottom-right");
  assert.equal(calmCorner(photo(()=>true),width,height),"bottom-right");
  assert.equal(calmCorner(photo((x,y)=>y>75),width,height),"top-right");
  assert.equal(calmCorner(photo((x,y)=>x>100),width,height),"bottom-left");
  assert.equal(fitScale(1200,800,.15),.15);assert.ok(fitScale(3000,800,.15)>.2);assert.ok(fitScale(9000,800,.15)<=.24);
});

test("social sizes keep the whole photo inside the part the apps leave visible",()=>{
  for (const [w,h] of [[2000,1500],[1500,2000],[2000,600],[600,2000],[1000,1000]]) for (const [format,size] of Object.entries(socialSizes)) {
    const box=socialLayout(w,h,format);
    assert.ok(Math.abs(box.w/box.h-w/h)<.02*w/h,"not stretched");
    assert.ok(box.x>=36&&box.x+box.w<=size.width-36&&box.y>=size.top&&box.y+box.h+box.strip<=size.height-size.bottom,`${format} ${w}x${h}`);
  }
});
