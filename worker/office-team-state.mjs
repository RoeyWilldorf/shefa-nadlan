// The team's settings and a summary of it. Separate from office-team.mjs because the chat's tools read it too.
import {whatsappConnected} from "./meta-messages.mjs";
import {saved} from "./site-social.mjs";

// The workers that act on their own. "modes": the first one is the default.
export const WORKERS={
  outreach:{name:"עובד פניות",job:"מוצא אנשים שכדאי לפנות אליהם וכותב להם הודעה. פעם אחת לכל אדם.",modes:{on:"מכין פניות לאישור",off:"כבוי"}},
  replies:{name:"עובד מענה",job:"עונה ללקוחות שכתבו בוואטסאפ ובפייסבוק, ומעביר אליכם כשצריך אדם.",modes:{auto:"עונה לבד",draft:"מכין תשובה לאישור",off:"כבוי"}},
  marketing:{name:"עובד שיווק ותוכן",job:"כותב כל יום פוסט לנכס שמזמן לא פורסם, לעמוד הפייסבוק ולאינסטגרם.",modes:{on:"מכין פוסטים לאישור",off:"כבוי"}},
};
export async function workerModes(db) {
  const {results}=await db.prepare("SELECT id,mode FROM office_workers").all(), set=new Map(results.map(r=>[r.id,r.mode]));
  return Object.fromEntries(Object.entries(WORKERS).map(([id,w])=>[id,Object.hasOwn(w.modes,set.get(id)??"")?set.get(id):Object.keys(w.modes)[0]]));
}
export async function connections(env) {
  const page=env.FB_APP_ID&&env.FB_APP_SECRET?await saved(env):null;
  const listening=(await env.DB.prepare("SELECT mode FROM office_workers WHERE id='page_listening'").first())?.mode;
  return {whatsapp:whatsappConnected(env),facebook:Boolean(page),messenger:Boolean(page&&listening===page.page_id),page};
}
export async function teamSummary(env) {
  const [modes,link,{results:waiting},{results:people}]=await Promise.all([workerModes(env.DB),connections(env),
    env.DB.prepare("SELECT kind,count(*) n FROM office_outbox WHERE status='waiting' GROUP BY kind").all(),
    env.DB.prepare("SELECT channel,name,needs_person FROM office_threads WHERE needs_person<>'' ORDER BY updated_at DESC LIMIT 10").all()]);
  return {workers:Object.entries(WORKERS).map(([id,w])=>({name:w.name,job:w.job,state:w.modes[modes[id]]})),whatsapp_connected:link.whatsapp,facebook_page_connected:link.facebook,facebook_replies_connected:link.messenger,
    waiting_for_approval:Object.fromEntries(waiting.map(w=>[w.kind,w.n])),conversations_that_need_a_person:people,yad2_chat:"אין דרך מותרת לענות אוטומטית ביד2. מדביקים כאן את ההודעה ומקבלים תשובה מוכנה."};
}
