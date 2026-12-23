// Listing copy written from the photos themselves (Workers AI).
// Step 1: a vision model lists only what can be seen in the photos (kitchen, light, balcony, finish...).
// Step 2: the Hebrew copywriter writes the ad from the office's facts + those observations.
// The office sees the observations and can fix them before writing again, so nothing invented gets published.
import {MODELS,channelGuide,toneGuide,parseCopy,hoodFacts,hoodLines,hoodRule} from "./site-growth.mjs";

const VISION_MODELS=["@cf/google/gemma-4-26b-a4b-it","@cf/google/gemma-3-12b-it","@cf/meta/llama-4-scout-17b-16e-instruct"];
const LEGACY_VISION="@cf/meta/llama-3.2-11b-vision-instruct";
const MAX_IMAGES=6;
const MAX_IMAGE_CHARS=700000; // ~500KB per photo after base64 (the page sends ~1024px JPEGs)

const text=(value,max)=>typeof value==="string"?value.trim().slice(0,max):"";
const number=value=>Number.isFinite(Number(value))&&value!==""&&value!==null?Number(value):null;
const answer=result=>String(result?.choices?.[0]?.message?.content??result?.response??result?.result?.response??(typeof result==="string"?result:"")).trim();

const VISION_PROMPT=`אלה תמונות של נכס נדל״ן שמשרד תיווך עומד לפרסם. כתוב בעברית רשימה של 6 עד 12 נקודות קצרות על מה שרואים בתמונות בפועל ויכול לעניין קונה או שוכר:
חללים (סלון, מטבח, חדרי שינה, מרפסת, חצר, גג), תאורה טבעית וחלונות, גודל ומרווח, סגנון ורמת גימור (ריצוף, ארונות, אי במטבח, מיזוג, פרקט), נוף, מצב תחזוקה.
כללים: רק מה שנראה בבירור. בלי ניחושים על מיקום, שטח במ״ר, מחיר או דברים שלא בתמונה. בלי הקדמה. כל נקודה בשורה נפרדת שמתחילה ב"- ".`;

function cleanImages(images) {
  return (Array.isArray(images)?images:[]).filter(src=>typeof src==="string"&&/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(src)&&src.length<=MAX_IMAGE_CHARS).slice(0,MAX_IMAGES);
}
const bullets=raw=>raw.split("\n").map(l=>l.replace(/^[\s*•\-–\d.)]+/,"").trim()).filter(l=>l.length>2&&l.length<200).slice(0,14).map(l=>"- "+l).join("\n");

export async function seePhotos(env,images) {
  let lastError;
  for (const model of VISION_MODELS) {
    try {
      const content=[{type:"text",text:VISION_PROMPT},...images.map(url=>({type:"image_url",image_url:{url}}))];
      const out=bullets(answer(await env.AI.run(model,{messages:[{role:"user",content}],max_tokens:700,temperature:0.3})));
      if (out.split("\n").length>=2) return {features:out,model};
    } catch(error) { lastError=error; }
  }
  // Older single-image model: one short look per photo, then merged.
  try {
    await env.AI.run(LEGACY_VISION,{prompt:"agree"}).catch(()=>null);
    const notes=[];
    for (const url of images.slice(0,4)) {
      const bytes=Uint8Array.from(atob(url.split(",")[1]),c=>c.charCodeAt(0));
      const out=answer(await env.AI.run(LEGACY_VISION,{messages:[{role:"user",content:VISION_PROMPT}],image:[...bytes],max_tokens:300}));
      if (out) notes.push(out);
    }
    const out=bullets(notes.join("\n"));
    if (out) return {features:out,model:LEGACY_VISION};
  } catch(error) { lastError=error; }
  console.error("vision_failed",lastError?.message);
  return null;
}

function factLines(f) {
  const nis=new Intl.NumberFormat("he-IL");
  return [`סוג עסקה: ${f.deal==="rent"?"להשכרה":"למכירה"}`,f.type&&`סוג נכס: ${f.type}`,f.town&&`יישוב: ${f.town}`,f.neighborhood&&`שכונה: ${f.neighborhood}`,
    f.rooms&&`חדרים: ${f.rooms}`,f.area&&`שטח: ${f.area} מ״ר`,f.floor!=null&&`קומה: ${f.floor}`,f.price&&`מחיר: ${nis.format(f.price)} ₪${f.deal==="rent"?" לחודש":""}`,
    f.notes&&`הערות מהמשרד: ${f.notes}`,hoodLines(f.hoodFacts)].filter(Boolean).join("\n");
}

export async function describeFromPhotos(env,data) {
  const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
  if (!env.AI) return reply({error:"כתיבה עם AI עדיין לא הופעלה בשרת."},503);
  const facts={deal:data?.deal==="rent"?"rent":"sale",type:text(data?.type,40),town:text(data?.town,70),neighborhood:text(data?.neighborhood,90),
    rooms:number(data?.rooms),area:number(data?.area),floor:number(data?.floor),price:number(data?.price),notes:text(data?.notes,800),hoodFacts:hoodFacts(data?.hoodFacts)};
  let features=text(data?.features,2500), visionModel=null;
  if (!features) {
    const images=cleanImages(data?.images);
    if (!images.length) return reply({error:"יש לבחור לפחות תמונה אחת של הנכס."},400);
    const seen=await seePhotos(env,images);
    if (!seen) return reply({error:"ניתוח התמונות לא הצליח כרגע. נסו שוב בעוד רגע, או כתבו בעצמכם מה רואים בתמונות."},502);
    ({features,model:visionModel}=seen);
  }
  const channel=Object.hasOwn(channelGuide,data?.channel)?data.channel:"site";
  const tone=Object.hasOwn(toneGuide,data?.tone)?data.tone:"warm";
  const system=`אתה קופירייטר נדל״ן ישראלי מנוסה שכותב עבור משרד התיווך "שפע נדל״ן". כתוב בעברית תקנית, טבעית ושיווקית.
כללים מחייבים:
- השתמש רק בעובדות שנמסרו ובמה שנראה בתמונות. אסור להמציא פרטים שלא הופיעו.
${hoodRule}
- הבלט את היתרונות שרואים בתמונות (אור, מרחב, גימור, מטבח, מרפסת, נוף) כי הם מה שמוכר את הנכס.
- אל תציין כתובת מדויקת, שם בעלים או טלפונים. בלי הבטחות ובלי הגזמות.
- פורמט: בשורה הראשונה כותרת קצרה (עד 12 מילים), שורה ריקה, ואחריה גוף הטקסט בלבד. בלי markdown.`;
  const user=`ערוץ: ${channelGuide[channel]}\nטון: ${toneGuide[tone]}\n\nפרטי הנכס:\n${factLines(facts)}\n\nמה רואים בתמונות:\n${features}`;
  for (const model of MODELS) {
    try {
      const copy=parseCopy(answer(await env.AI.run(model,{messages:[{role:"system",content:system},{role:"user",content:user}],max_tokens:1800,temperature:0.7})));
      if (copy.title&&copy.body.length>15) return reply({...copy,features,model,visionModel});
    } catch {}
  }
  return reply({features,error:"התמונות נותחו, אבל כתיבת הטקסט לא הצליחה כרגע. לחצו שוב על ״כתיבה מחדש״."},502);
}
