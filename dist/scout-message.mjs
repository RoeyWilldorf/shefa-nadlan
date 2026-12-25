// Messages to private owners (sale / rent). Shared by the Worker and the office page.
// Placeholders: {שם} {סוכן} {נכס} {ברחוב} {עיר} {מחיר} {אתר} {טלפונים} {תאריך} (a week from today, for limited-time offers)
// sale/rent: the first message, ending with an easy yes/no question. followup_sale/followup_rent: one follow-up, 14 days later.
// reply_yes/reply_no_broker: answers to copy when the owner writes back.
import {brandContactLine} from "./brand.mjs";

const nis=value=>new Intl.NumberFormat("he-IL").format(value||0);
export const defaultTemplates={
  sale:`היי {שם}, כאן {סוכן}, מתווך משפע נדל״ן בגדרה 👋
ראיתי את המודעה שלך ב{אתר} על {נכס} למכירה{ברחוב}. היא עדיין רלוונטית?
אשמח להכין לך הערכת מחיר לפי עסקאות שנסגרו באזור, בלי עלות ובלי התחייבות. לשלוח לך?
אם זה לא מתאים, כתבו לי ולא אפנה שוב.`,
  rent:`היי {שם}, כאן {סוכן}, מתווך משפע נדל״ן בגדרה 👋
ראיתי את המודעה שלך ב{אתר} על {נכס} להשכרה{ברחוב}. היא עדיין רלוונטית?
אשמח לעזור למצוא שוכר מתאים ולסנן את הפניות בשבילך. רוצה שאשלח פרטים?
אם זה לא מתאים, כתבו לי ולא אפנה שוב.`,
  followup_sale:`היי {שם}, {סוכן} משפע נדל״ן. רק בודק אם {נכס}{ברחוב} עדיין למכירה.
ההצעה להערכת מחיר בלי עלות עדיין עומדת. אם לא רלוונטי, לא אטריד יותר.`,
  followup_rent:`היי {שם}, {סוכן} משפע נדל״ן. רק בודק אם {נכס}{ברחוב} עדיין להשכרה.
אשמח לעזור למצוא שוכר מתאים. אם לא רלוונטי, לא אטריד יותר.`,
  reply_yes:`מעולה. כדי לדייק אני צריך לראות את הנכס, 15 דקות וזהו. נוח לך ביום ראשון או שני?`,
  reply_no_broker:`מובן לגמרי, אפשר להמשיך לפרסם לבד. אשמח בכל זאת לתת לך הערכת מחיר, ואם תרצה עזרה בהמשך, אני כאן.`,
};
// Short answers to copy once the owner writes back.
export const replyTemplates={reply_yes:"כשעונים ״כן״",reply_no_broker:"כשעונים ״בלי תיווך״"};
export const FOLLOWUP_DAYS=14;
export const scoutSources={yad2:"יד2",madlan:"מדלן",facebook:"פייסבוק",other:"מקור אחר"};
export const sourceName=l=>scoutSources[l.source]||scoutSources.yad2;
export const listingLink=l=>l.url||(l.source==="yad2"||!l.source?`https://www.yad2.co.il/realestate/item/${encodeURIComponent(l.token)}`:"");

const propertyWord=l=>{
  const kind=(l.kind||"דירה").replace(/\/\s*/g," / ");
  return [kind,l.rooms?`${String(l.rooms).replace(/\.0$/,"")} חד׳`:"",l.city?`ב${l.city}`:""].filter(Boolean).join(" ");
};
export function ownerMessage(listing,templates={},agent="רועי",kind="first",now=new Date()) {
  const key=Object.hasOwn(replyTemplates,kind)?kind:kind==="followup"?`followup_${listing.deal==="rent"?"rent":"sale"}`:(listing.deal==="rent"?"rent":"sale");
  const template=templates[key]||defaultTemplates[key];
  const until=new Intl.DateTimeFormat("he-IL",{day:"numeric",month:"numeric",timeZone:"Asia/Jerusalem"}).format(new Date(now.getTime()+7*86400000));
  const fill={"{שם}":listing.owner_name||"","{סוכן}":agent,"{נכס}":propertyWord(listing),
    "{ברחוב}":listing.street?` ברחוב ${listing.street}`:"","{עיר}":listing.city||"","{מחיר}":listing.price?`${nis(listing.price)} ₪`:"","{טלפונים}":brandContactLine,"{אתר}":sourceName(listing),"{תאריך}":until};
  let text=template;
  // Two openings in turn, so a day of messages doesn't read like one copy-paste.
  const hash=[...String(listing.token||"")].reduce((h,c)=>(h*31+c.charCodeAt(0))>>>0,7);
  if (hash%2&&/^היי/.test(text)) text=text.replace(/^היי/,"שלום");
  for (const [key,value] of Object.entries(fill)) text=text.split(key).join(value);
  return text.replace(/(שלום|היי) +([,👋])/g,"$1$2").replace(/(שלום|היי),\s*👋/,"$1 👋").replace(/[ \t]+\n/g,"\n").trim();
}
