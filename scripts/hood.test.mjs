import assert from "node:assert/strict";
import test from "node:test";
import {hoodFacts as mapFacts,overpassQuery,chosenFacts} from "../dist/hood.mjs";
import {describeFromPhotos} from "../worker/site-describe.mjs";
import {writeCopy,hoodFacts} from "../worker/site-growth.mjs";

const center=[31.8099,34.7803];
const el=(type,id,lat,tags,way=false)=>way?{type,id,center:{lat,lon:center[1]},tags}:{type,id,lat,lon:center[1],tags};
const elements=[
  el("way",3,31.8129,{leisure:"park",name:"גן רחוק"},true),
  el("way",1,31.8109,{leisure:"park",name:"גן רון"},true),
  el("way",2,31.8119,{leisure:"park",name:"גן רון"},true),
  el("way",4,31.8109,{amenity:"school",name:"Pines","name:he":"בית ספר פינס"},true),
  el("way",5,31.8109,{leisure:"park"},true),
  el("node",6,31.8109,{amenity:"place_of_worship",religion:"jewish",name:"ישורון"}),
  el("node",7,31.8109,{highway:"bus_stop",name:"פינס/הזית"}),el("node",8,31.8110,{highway:"bus_stop"}),
];

test("map elements become named, sourced facts, nearest first and without repeats",()=>{
  const facts=mapFacts(elements,center);
  assert.deepEqual(facts.map(f=>f.key),["park","school","synagogue","bus"]);
  assert.equal(facts[0].text,"פארקים וגנים: גן רון, גן רחוק");
  assert.equal(facts[0].places[0].url,"https://www.openstreetmap.org/way/1");
  assert.equal(facts[0].places[0].meters,111);
  assert.equal(facts[1].text,"בתי ספר: בית ספר פינס");
  assert.equal(facts[2].off,true);
  assert.deepEqual(mapFacts([],center),[]);
  assert.match(overpassQuery(center),/around:800,31\.80990,34\.78030/);
});

test("the panel shows a source for every fact, caches, and survives a failing map",async()=>{
  const real={fetch:globalThis.fetch,document:globalThis.document,localStorage:globalThis.localStorage};
  const store=new Map(); let calls=0, broken=true;
  const box=()=>({dataset:{},innerHTML:"",querySelectorAll(){return [...this.innerHTML.matchAll(/value="([^"]+)" checked/g)].map(m=>({value:m[1]}));}});
  globalThis.document={querySelector:()=>null,querySelectorAll:()=>[]};
  globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)};
  globalThis.fetch=async()=>{calls++;return Response.json(broken?{remark:"runtime error: timed out",elements:[]}:{elements});};
  try {
    const b=box();
    assert.deepEqual(await chosenFacts(b,"גדרה","עמק הנשר"),[]);
    assert.match(b.innerHTML,/לא זמינה/); assert.equal(store.size,0,"partial results are not cached");
    broken=false;
    const chosen=await chosenFacts(b,"גדרה","עמק הנשר");
    assert.equal(chosen.length,3); assert.ok(!chosen.some(t=>t.includes("ישורון")));
    assert.match(b.innerHTML,/href="https:\/\/www\.openstreetmap\.org\/way\/1"/);
    await chosenFacts(b,"גדרה","עמק הנשר"); await chosenFacts(box(),"גדרה","עמק הנשר");
    assert.equal(calls,2);
    const missing=box();
    assert.deepEqual(await chosenFacts(missing,"גדרה","אמירי גן"),[]);
    assert.match(missing.innerHTML,/לא נמצאה במפה/); assert.equal(calls,2);
    assert.deepEqual(await chosenFacts(box(),"גדרה",""),[]);
  } finally { Object.assign(globalThis,real); }
});

test("both writers get the neighborhood and only the selected facts",async()=>{
  let sent=[];
  const env={AI:{run:async(model,input)=>{sent=input.messages;return {response:"דירה בעמק הנשר\n\nתיאור מלא של הדירה והשכונה."};}}};
  const data={town:"גדרה",neighborhood:"עמק הנשר",deal:"sale",features:"- סלון מואר",hoodFacts:["פארקים וגנים: גן רון",7,"  "]};
  assert.equal((await describeFromPhotos(env,data)).status,200);
  assert.match(sent[1].content,/שכונה: עמק הנשר/); assert.match(sent[1].content,/- פארקים וגנים: גן רון$/m);
  assert.match(sent[0].content,/אל תציין מרחקים/);
  await writeCopy(env,{...data,property_type:"דירה",price:1,hoodFacts:hoodFacts(data.hoodFacts)});
  assert.match(sent[1].content,/- פארקים וגנים: גן רון$/m);
  await writeCopy(env,{town:"גדרה",neighborhood:"עמק הנשר",property_type:"דירה",price:1});
  assert.doesNotMatch(sent[1].content,/מה יש בשכונה/);
});
