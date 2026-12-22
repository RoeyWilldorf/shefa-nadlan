// WhatsApp (Cloud API), Messenger and Facebook comments: sending, and reading what Meta delivers.
//
// Settings in Cloudflare: FB_APP_ID and FB_APP_SECRET (the Meta app), and for WhatsApp also
// WHATSAPP_TOKEN (Secret, a system user's permanent token), WHATSAPP_PHONE_ID and WHATSAPP_WABA_ID.
// The Facebook Page token is saved by the login in site-social.mjs.
const version=env=>env.META_GRAPH_VERSION||"v23.0";
const graph=env=>`https://graph.facebook.com/${version(env)}`;
export const TEMPLATE="shefa_personal_update";
const TEMPLATE_BODY=`שלום {{1}}, כאן משרד התיווך שפע נדל״ן בגדרה.\n{{2}}\n\nלא מעוניינים בהודעות נוספות? השיבו "הסר".`;

export class MetaError extends Error {} // Meta answered and refused, so nothing was sent.
export const whatsappConnected=env=>Boolean(env.WHATSAPP_TOKEN&&env.WHATSAPP_PHONE_ID&&env.FB_APP_SECRET);

async function call(url,token,body,method=body?"POST":"GET") {
  const response=await fetch(url,{method,headers:{...(token?{Authorization:`Bearer ${token}`}:{}),...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const data=await response.json().catch(()=>null);
  if (data?.error||(response.status>=400&&response.status<500)) throw new MetaError(data?.error?.error_user_msg||data?.error?.message||`Meta ${response.status}`);
  if (!response.ok||!data) throw Error(`Meta ${response.status}`);
  return data;
}

// ---------- sending ----------
export const oneLine=value=>String(value).replace(/\s+/g," ").trim();
export const templateText=(name,text)=>TEMPLATE_BODY.replace("{{1}}",()=>oneLine(name)||"לך").replace("{{2}}",()=>oneLine(text));

export async function sendWhatsAppText(env,to,text) {
  const data=await call(`${graph(env)}/${env.WHATSAPP_PHONE_ID}/messages`,env.WHATSAPP_TOKEN,{messaging_product:"whatsapp",recipient_type:"individual",to,type:"text",text:{body:text.slice(0,4000),preview_url:true}});
  return data.messages?.[0]?.id||null;
}
// The first message to a person, or any message more than 24 hours after they last wrote, must be an approved template.
export async function sendWhatsAppTemplate(env,to,name,text) {
  const data=await call(`${graph(env)}/${env.WHATSAPP_PHONE_ID}/messages`,env.WHATSAPP_TOKEN,{messaging_product:"whatsapp",to,type:"template",
    template:{name:TEMPLATE,language:{code:"he"},components:[{type:"body",parameters:[oneLine(name)||"לך",oneLine(text)].map(value=>({type:"text",text:value}))}]}});
  return data.messages?.[0]?.id||null;
}
export async function sendMessenger(env,page,to,text) {
  const data=await call(`${graph(env)}/${page.page_id}/messages`,page.page_token,{recipient:to,messaging_type:"RESPONSE",message:{text:text.slice(0,1900)}});
  return data.message_id||null;
}
export const replyToComment=(env,page,comment,text)=>call(`${graph(env)}/${comment}/comments`,page.page_token,{message:text});
export const messengerName=async(env,page,id)=>(await call(`${graph(env)}/${id}?fields=first_name,last_name`,page.page_token).then(p=>[p.first_name,p.last_name].filter(Boolean).join(" "),()=>""));

// ---------- connecting ----------
const appToken=env=>`${env.FB_APP_ID}|${env.FB_APP_SECRET}`;
const listen=(env,origin,verify,object,fields)=>call(`${graph(env)}/${env.FB_APP_ID}/subscriptions`,appToken(env),{object,callback_url:`${origin}/webhooks/meta`,verify_token:verify,fields});

export async function connectWhatsApp(env,origin,verify,pin) {
  const waba=`${graph(env)}/${env.WHATSAPP_WABA_ID}`, steps=[];
  const step=async(label,run)=>{ try { steps.push({label,ok:true,note:await run()||""}); } catch(error) { steps.push({label,ok:false,note:error.message}); } };
  if (/^\d{6}$/.test(pin||"")) await step("הפעלת המספר",async()=>{await call(`${graph(env)}/${env.WHATSAPP_PHONE_ID}/register`,env.WHATSAPP_TOKEN,{messaging_product:"whatsapp",pin});});
  await step("קבלת הודעות נכנסות",async()=>{ await listen(env,origin,verify,"whatsapp_business_account","messages"); await call(`${waba}/subscribed_apps`,env.WHATSAPP_TOKEN,{}); });
  await step("נוסח הפנייה הראשונה",async()=>{
    const found=(await call(`${waba}/message_templates?name=${TEMPLATE}&fields=name,status`,env.WHATSAPP_TOKEN)).data?.find(t=>t.name===TEMPLATE);
    const status=found?.status||(await call(`${waba}/message_templates`,env.WHATSAPP_TOKEN,{name:TEMPLATE,language:"he",category:"MARKETING",
      components:[{type:"BODY",text:TEMPLATE_BODY,example:{body_text:[["יעל","עלתה דירת 4 חדרים בגדרה שמתאימה למה שחיפשת. רוצה לשמוע פרטים?"]]}}]})).status;
    if (status==="REJECTED") throw Error("וואטסאפ דחה את הנוסח");
    return status==="APPROVED"?"מאושר":"ממתין לאישור של וואטסאפ";
  });
  return steps;
}
export async function connectPage(env,origin,verify,page) {
  await listen(env,origin,verify,"page","messages,message_echoes,feed");
  await call(`${graph(env)}/${page.page_id}/subscribed_apps`,page.page_token,{subscribed_fields:["messages","message_echoes","feed"]});
}

// ---------- receiving ----------
export async function signedByMeta(env,raw,header) {
  const hex=/^sha256=([0-9a-f]{64})$/i.exec(header||"")?.[1];
  if (!hex||!env.FB_APP_SECRET) return false;
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(env.FB_APP_SECRET),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
  return crypto.subtle.verify("HMAC",key,Uint8Array.from(hex.match(/../g),b=>parseInt(b,16)),raw);
}
// One flat list of what happened: in = a person wrote, echo = the office answered from the phone, failed = not delivered.
export function readEvents(body,{phoneId,pageId,appId}) {
  const events=[], list=value=>Array.isArray(value)?value:[];
  for (const entry of list(body?.entry)) {
    if (body.object==="whatsapp_business_account") for (const {field,value} of list(entry.changes)) {
      if (!phoneId||value?.metadata?.phone_number_id!==String(phoneId)) continue;
      if (field==="smb_message_echoes") for (const m of list(value.message_echoes)) events.push({type:"echo",channel:"whatsapp",contact:m.to,id:m.id,text:m.text?.body||"[קובץ]"});
      if (field!=="messages") continue;
      for (const m of list(value.messages)) {
        if (m.type==="reaction"||m.type==="system") continue;
        const text=m.text?.body||m.button?.text||m.interactive?.button_reply?.title||m.interactive?.list_reply?.title||m.image?.caption||m.video?.caption||m.document?.caption||"";
        events.push({type:"in",channel:"whatsapp",contact:m.from,id:m.id,name:list(value.contacts).find(c=>c.wa_id===m.from)?.profile?.name||"",text:text||"[התקבל קובץ או הודעה קולית]",media:!["text","button","interactive"].includes(m.type)});
      }
      for (const s of list(value.statuses)) if (s.status==="failed") events.push({type:"failed",id:s.id,error:s.errors?.[0]?.title||"לא נמסרה"});
    }
    if (body.object==="page"&&pageId&&entry.id===pageId) {
      for (const m of list(entry.messaging)) {
        if (!m.message?.mid||m.message.is_deleted) continue;
        const text=m.message.text||"[התקבל קובץ]";
        if (m.message.is_echo) { if (String(m.message.app_id||"")!==String(appId)) events.push({type:"echo",channel:"messenger",contact:m.recipient?.id,id:m.message.mid,text}); }
        else events.push({type:"in",channel:"messenger",contact:m.sender?.id,id:m.message.mid,name:"",text,media:!m.message.text});
      }
      for (const {field,value} of list(entry.changes)) {
        if (field!=="feed"||value?.item!=="comment"||value.verb!=="add"||!value.message||!value.from?.id||value.from.id===pageId) continue;
        events.push({type:"in",channel:"comment",contact:value.comment_id,id:value.comment_id,name:value.from.name||"",text:value.message});
      }
    }
  }
  return events.filter(e=>e.type==="failed"?e.id:e.contact&&e.id);
}
