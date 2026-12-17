// WhatsApp alerts to the office about new website leads, via CallMeBot (https://www.callmebot.com),
// a free service that sends WhatsApp messages to your own number.
// Setup per phone: send "I allow callmebot to send me messages" from WhatsApp to +34 694 25 79 52 and
// keep the API key it replies with. Then add the Secret WHATSAPP_ALERTS in the Cloudflare dashboard:
//   972527504037:KEY1,972527504034:KEY2
// Without it nothing is sent and the site works exactly the same.
import {leadKind} from "./site-notify.mjs";

const digits=value=>String(value||"").replace(/\D/g,"");
const intl=phone=>digits(phone).replace(/^0/,"972");

export function whatsappTargets(env) {
  return String(env.WHATSAPP_ALERTS||"").split(",").map(item=>{
    const at=item.indexOf(":");
    if (at<0) return null;
    const phone=intl(item.slice(0,at)), apikey=item.slice(at+1).trim();
    return /^972\d{8,9}$/.test(phone)&&/^[\w-]{4,64}$/.test(apikey)?{phone,apikey}:null;
  }).filter(Boolean);
}
export const whatsappReady=env=>whatsappTargets(env).length>0;

export function leadWhatsApp(data,origin) {
  const kind=leadKind(data);
  const greeting=`שלום ${data.name}, כאן שפע נדל״ן - קיבלנו את הפנייה שלך מהאתר.`;
  const lines=[`🔔 ליד חדש מהאתר: ${kind}${data.town?` · ${data.town}`:""}`,
    `שם: ${data.name}`,`טלפון: ${data.phone}`,
    data.budget&&`תקציב: ${new Intl.NumberFormat("he-IL").format(data.budget)} ₪`,
    data.rooms&&`חדרים: ${data.rooms}`,
    data.message&&`הודעה: ${String(data.message).replace(/\s+/g," ").slice(0,300)}`,
    data.propertyId&&/^[0-9a-f-]{36}$/i.test(data.propertyId)&&`נכס: ${origin}/listing/${data.propertyId}`,
    "",`לענות ללקוח ב-WhatsApp: https://wa.me/${intl(data.phone)}?text=${encodeURIComponent(greeting)}`,
    `אזור המשרד: ${origin}/office#leads`];
  return lines.filter(line=>line!==undefined&&line!==null&&line!==false&&line!==0).join("\n");
}

export async function sendWhatsApp(env,text) {
  const results=await Promise.all(whatsappTargets(env).map(async ({phone,apikey})=>{
    const url=`https://api.callmebot.com/whatsapp.php?${new URLSearchParams({phone:`+${phone}`,text,apikey})}`;
    const response=await fetch(url);
    if (!response.ok) console.error("whatsapp_failed",phone.slice(-4),response.status);
    return response.ok;
  }));
  return results.some(Boolean);
}
