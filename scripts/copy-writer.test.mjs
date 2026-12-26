import assert from "node:assert/strict";
import test from "node:test";
import {parseCopy,checkCopy,writeChecked,missingDetails} from "../worker/copy-writer.mjs";
import {writeCopy} from "../worker/site-growth.mjs";

test("three headlines are read, and a plain answer still works",()=>{
  const copy=parseCopy('**כותרת 1:** דירה א\nכותרת 2: "דירה ב"\n\nכותרת 3: דירה ג\n\nגוף: שורה ראשונה\nשורה שנייה');
  assert.deepEqual(copy.titles,["דירה א","דירה ב","דירה ג"]);
  assert.equal(copy.title,"דירה א"); assert.equal(copy.body,"שורה ראשונה\nשורה שנייה");
  assert.deepEqual(parseCopy("כותרת פשוטה\n\nהטקסט"),{title:"כותרת פשוטה",titles:["כותרת פשוטה"],body:"הטקסט"});
});

test("numbers, features and worn phrases that nobody gave are found",()=>{
  const source='חדרים: 4\nשטח: 110 מ״ר\nמחיר: 2,450,000 ₪\nמאפיינים: ממ״ד';
  assert.deepEqual(checkCopy('4 חדרים, 110 מ"ר וממ"ד, ב-2.45 מיליון ₪ (2,450,000).\n1. סלון מואר',source),{unknown:[],worn:[]});
  assert.deepEqual(checkCopy("חנייה, נוף פתוח ומרכז נופש, 120 מ״ר. הזדמנות נדירה!",source),{unknown:["120","חניה","נוף"],worn:["הזדמנות נדירה"]});
});

test("a claim without a source is sent back once, and what stays is reported",async()=>{
  const answers=["כותרת 1: דירה עם חניה\n\nדירת 4 חדרים עם חניה ומעלית.","כותרת 1: דירת 4 חדרים\n\nדירת 4 חדרים עם מעלית וסלון מואר."];
  const asked=[];
  const env={AI:{run:async(model,input)=>{asked.push(input.messages);return {response:answers.shift()};}}};
  const copy=await writeChecked(env,{system:"s",user:"u",source:"חדרים: 4\nסלון מואר"});
  assert.equal(asked.length,2); assert.match(asked[1].at(-1).content,/חניה, מעלית/);
  assert.equal(copy.title,"דירת 4 חדרים"); assert.deepEqual(copy.warnings,["מעלית"]);
  answers.push("כותרת\n\nדירת 4 חדרים עם סלון מואר.");
  assert.deepEqual((await writeChecked(env,{system:"s",user:"u",source:"חדרים: 4\nסלון מואר"})).warnings,[]);
  assert.equal(asked.length,3,"a clean text is not rewritten");
  assert.equal(await writeChecked({},{system:"s",user:"u",source:""}),null);
});

test("missing details: what was answered with no is not asked again",async()=>{
  assert.deepEqual(missingDetails({type:"דירה",area:100,floor:2,neighborhood:"המושבה"},"ממ״ד, כניסה גמישה, משופצת",["parking"]),["מעלית","כיווני אוויר"]);
  assert.deepEqual(missingDetails({type:"מגרש",area:500,neighborhood:"המושבה"},""),[]);
  const env={AI:{run:async()=>({response:"כותרת\n\nטקסט על הדירה בגדרה."})}};
  const copy=await writeCopy(env,{town:"גדרה",property_type:"דירה",price:1,specs:{parking:false,shelter:null}});
  assert.ok(copy.missing.includes("ממ״ד")&&!copy.missing.includes("חניה"));
});
