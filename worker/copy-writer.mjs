// Writes one property text and checks it before the office sees it. Shared by the description from photos
// (site-describe.mjs) and by the copy from a property's details (site-growth.mjs).
// 1. The writer gets the facts and the rules of copy that sells: a specific headline, the strongest reason first.
// 2. The code compares the text with the facts: numbers and features nobody gave, and worn-out phrases.
// 3. If something was found, the writer fixes it once. What is still open comes back as `warnings`.
import {claudeAnswer} from "./office-chat.mjs";

export const MODELS=["@cf/google/gemma-4-26b-a4b-it","@cf/google/gemma-3-12b-it","@cf/meta/llama-3.3-70b-instruct-fp8-fast"];

export const sellingRules=`איך כותבים טקסט שמביא פניות:
- לפני הכתיבה בחר את 3 הסיבות החזקות ביותר לבוא לראות דווקא את הנכס הזה, והתחל מהחזקה שבהן. אל תפתח ב"למכירה דירה" או בשם המשרד.
- היה מוחשי: "סלון מואר עם יציאה למרפסת" ולא "דירה יפה ומרווחת". כל שם תואר צריך פרט שמוכיח אותו.
- חבר כל יתרון למה שהוא נותן ביום-יום, רק כשזה נובע ישירות מהעובדה (אי במטבח = מקום לבשל ולשבת יחד).
- משפטים קצרים, בלי חזרות ובלי ביטויים שחוקים כמו "הזדמנות נדירה", "חייבים לראות", "דירת חלומות", "פנינה".
- תאר את הנכס ולא את מי שאמור לגור בו.
- סיים בקריאה אחת ברורה לתאם ביקור.
- כתוב 3 כותרות שונות זו מזו, עד 12 מילים כל אחת, ובכל אחת סוג הנכס או מספר החדרים ויתרון אחד מוחשי: אחת על היתרון החזק של הנכס, אחת על המיקום, ואחת על העובדות. אם המיקום דל בפרטים, מספיק שם השכונה או היישוב.`;
export const copyFormat=`פורמט התשובה, בלי הסברים ובלי markdown:
כותרת 1: ...
כותרת 2: ...
כותרת 3: ...

(שורה ריקה ואז גוף הטקסט בלבד)`;

export function parseCopy(text) {
  const clean=String(text||"").replace(/<think>[\s\S]*?<\/think>/g,"").replace(/^```[a-z]*\s*|```\s*$/gim,"").trim();
  const tidy=line=>line.replace(/^[#*\s]+|[*\s]+$/g,"").replace(/^(כותרת|title)\s*\d*\s*[:：]\s*/i,"").replace(/^[*\s"״]+|[*\s"״]+$/g,"").slice(0,220);
  const lines=clean.split("\n"), titles=[];
  while (lines.length&&(!lines[0].trim()||/^[#*\s]*(כותרת|title)\s*\d*\s*[:：]/i.test(lines[0]))) {
    const title=tidy(lines.shift());
    if (title&&!titles.includes(title)) titles.push(title);
  }
  if (!titles.length&&lines.length) { const title=tidy(lines.shift()); if (title) titles.push(title); }
  const body=lines.join("\n").trim().replace(/^[*\s]*(תוכן|גוף( הטקסט)?|body)\s*[:：]\s*/i,"").replace(/\*\*(.+?)\*\*/g,"$1").trim();
  return {title:titles[0]||"",titles:titles.slice(0,3),body:body.slice(0,9000)};
}

const plain=text=>String(text||"").replace(/[״”“]/g,'"').replace(/[׳’]/g,"'");
const numbers=text=>[...plain(text).replace(/^\s*\d{1,2}[.)]\s/gm,"").matchAll(/\d[\d,]*(?:\.\d+)?/g)].map(m=>[m[0].replace(/,+$/,""),Number(m[0].replace(/,/g,""))]);
// Features that change what a buyer expects. Each must appear in the facts before it may appear in the text.
const FEATURES=[["חניה",/חני(י)?ה|חניות|חניון/],["מעלית",/מעלית/],["ממ״ד",/ממ"?ד/],["מחסן",/מחסן/],["מרפסת",/מרפס/],["חצר או גינה",/חצר|גינה|גינת/],
  ["נוף",/נוף(?![א-ת])/],["שקט",/שקט/],["שיפוץ",/שופצ|שיפוץ/],["מיזוג",/מיזוג|מזגן|ממוזג/],["יחידת הורים",/יחידת הורים/],["כיווני אוויר",/כיווני אוו?יר/]];
const WORN=/הזדמנות נדירה|הזדמנות חד[- ]פעמית|חייבים לראות|לא תחזור|(?:דירת|בית|נכס) חלומות|פנינ(?:ה|ת)|אל תפספסו|לא לפספס|מיוחד(?:ת)? במינ/g;

// What the text says and the facts don't. `source` is exactly what the writer was given about the property.
export function checkCopy(text,source) {
  const said=plain(text), known=plain(source), given=numbers(source).map(([,n])=>n);
  const same=n=>given.some(g=>g===n||(g>=100000&&n<1000&&Math.abs(n*1e6-g)<=5000)||(g>=1000&&Math.abs(n*1000-g)<=50));
  return {
    unknown:[...new Set([...numbers(said).filter(([,n])=>!same(n)).map(([shown])=>shown),...FEATURES.filter(([,r])=>r.test(said)&&!r.test(known)).map(([name])=>name)])],
    worn:[...new Set(said.match(WORN)||[])].filter(phrase=>!known.includes(phrase)),
  };
}

const said=result=>String(result?.choices?.[0]?.message?.content??result?.response??result?.result?.response??(typeof result==="string"?result:"")).trim();

// Returns {title,titles,body,warnings,model} or null when no model answered.
export async function writeChecked(env,{system,user,source}) {
  const usable=copy=>copy.title&&copy.body.length>15;
  const score=check=>check.unknown.length*10+check.worn.length;
  const review=copy=>checkCopy([...copy.titles,copy.body].join("\n"),source);
  let draft=null, ask=null, model="";
  const claude=await claudeAnswer(env,{system,messages:[{role:"user",content:user}]});
  if (claude&&usable(parseCopy(claude))) { draft=parseCopy(claude); model="claude"; ask=messages=>claudeAnswer(env,{system,messages}); }
  if (!draft&&env.AI) for (const name of MODELS) {
    const run=async messages=>said(await env.AI.run(name,{messages:[{role:"system",content:system},...messages],max_tokens:1800,temperature:0.7}));
    try {
      const copy=parseCopy(await run([{role:"user",content:user}]));
      if (usable(copy)) { draft=copy; model=name; ask=run; break; }
    } catch(error) { console.error("copy_model_failed",name,error?.message); }
  }
  if (!draft) return null;
  let check=review(draft);
  if (score(check)) {
    const fix=[check.unknown.length&&`הטקסט מציין דברים שלא נמסרו: ${check.unknown.join(", ")}. הסר אותם.`,check.worn.length&&`החלף את הביטויים השחוקים בפרט מוחשי: ${check.worn.join(", ")}.`].filter(Boolean).join("\n");
    try {
      const before=`${draft.titles.map((t,i)=>`כותרת ${i+1}: ${t}`).join("\n")}\n\n${draft.body}`;
      const fixed=parseCopy(await ask([{role:"user",content:user},{role:"assistant",content:before},{role:"user",content:`${fix}\nכתוב שוב את הטקסט המלא באותו פורמט, בלי להוסיף עובדות חדשות.`}]));
      if (usable(fixed)&&score(review(fixed))<score(check)) { draft=fixed; check=review(fixed); }
    } catch(error) { console.error("copy_fix_failed",error?.message); }
  }
  return {...draft,warnings:check.unknown,model};
}

// Details buyers look for that nobody filled in yet, most useful first. `answered`: details marked yes or no in the property.
export function missingDetails({type="",area,floor,neighborhood},source,answered=[]) {
  const known=plain(source), has=pattern=>pattern.test(known), land=/מגרש|קרקע/.test(type), house=/בית|קוטג|וילה|דו.?משפחתי/.test(type);
  const missing=[!neighborhood&&"שכונה",!area&&"שטח במ״ר"];
  if (!land) missing.push(!answered.includes("shelter")&&!has(/ממ"?ד|מקלט/)&&"ממ״ד",!answered.includes("parking")&&!has(/חני/)&&"חניה",
    !house&&floor==null&&"קומה",!house&&!answered.includes("lift")&&!has(/מעלית/)&&"מעלית",
    !has(/שופצ|שיפוץ|מצב הנכס|חדש מקבלן/)&&"מצב הנכס ומה שופץ",!has(/כניסה|פינוי/)&&"מועד כניסה",!has(/כיווני אוו?יר/)&&"כיווני אוויר");
  return missing.filter(Boolean).slice(0,5);
}
