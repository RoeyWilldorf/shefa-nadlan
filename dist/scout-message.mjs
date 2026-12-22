// Messages to private owners (sale / rent). Shared by the Worker and the office page.
// Placeholders: {שם} {סוכן} {נכס} {ברחוב} {עיר} {מחיר} {אתר} {טלפונים} {תאריך} (a week from today, for limited-time offers)
// sale/rent: the first message. followup_sale/followup_rent: one follow-up with an offer, two weeks or more later.
import {brandContactLine} from "./brand.mjs";

const nis=value=>new Intl.NumberFormat("he-IL").format(value||0);
export const defaultTemplates={
  sale:`שלום {שם} 👋
כאן {סוכן} ממשרד שפע נדל״ן בגדרה.
ראיתי את המודעה שלך ב{אתר} על {נכס} למכירה{ברחוב}, ורציתי להציע עזרה במכירה.

אנחנו משרד מקומי שמכיר היטב את גדרה והסביבה, ומה שנעשה בשבילך:
✅ הערכת שווי מקצועית ללא עלות, לפי עסקאות שנסגרו באזור
✅ צילום מקצועי ושיווק רחב: יד2, פייסבוק, אינסטגרם ואתר המשרד
✅ חשיפה ללקוחות שמחפשים עכשיו באזור
✅ סינון מתעניינים רציניים, תיאום ביקורים וניהול משא ומתן
✅ ליווי עד החתימה, יחד עם עורכי הדין

המטרה: למכור מהר יותר, במחיר הנכון, ובלי כאב ראש.
אשמח לשיחה קצרה בלי שום התחייבות 🙏

{טלפונים}
מי שלא מעוניין בפניות נוספות מוזמן להשיב "הסר".`,
  rent:`שלום {שם} 👋
כאן {סוכן} ממשרד שפע נדל״ן בגדרה.
ראיתי את המודעה שלך ב{אתר} על {נכס} להשכרה{ברחוב}, ורציתי להציע עזרה במציאת שוכרים.

מה נעשה בשבילך:
✅ שיווק מהיר לשוכרים שמחפשים עכשיו באזור, כדי שהנכס לא יעמוד ריק
✅ סינון ובדיקת שוכרים: יכולת תשלום, המלצות וביטחונות
✅ תיאום וביצוע הביקורים במקומך, בלי עשרות טלפונים
✅ חוזה שכירות מסודר, ערבויות וצ׳קים כמו שצריך

אשמח לשיחה קצרה בלי שום התחייבות 🙏

{טלפונים}
מי שלא מעוניין בפניות נוספות מוזמן להשיב "הסר".`,
  followup_sale:`שלום {שם}, כאן {סוכן} משפע נדל״ן בגדרה 🙂
פניתי אליך לפני כשבועיים לגבי {נכס} שלך למכירה.

🎁 עד {תאריך} יש לנו הצעה מיוחדת לבעלי נכסים שמצטרפים:
[כתבו כאן את ההטבה, למשל: צילום מקצועי וסרטון רחפן במתנה + קידום ממומן בפייסבוק על חשבוננו]

אם עדיין לא נמכר, אשמח לשיחה קצרה ולהערכת שווי בלי עלות.

{טלפונים}
מי שלא מעוניין בפניות נוספות מוזמן להשיב "הסר".`,
  followup_rent:`שלום {שם}, כאן {סוכן} משפע נדל״ן בגדרה 🙂
פניתי אליך לפני כשבועיים לגבי {נכס} שלך להשכרה.

🎁 עד {תאריך} יש לנו הצעה מיוחדת לבעלי נכסים:
[כתבו כאן את ההטבה, למשל: בדיקת שוכרים וחוזה במתנה]

אם עדיין מחפשים שוכר, אשמח לעזור.

{טלפונים}
מי שלא מעוניין בפניות נוספות מוזמן להשיב "הסר".`,
};
export const FOLLOWUP_DAYS=14;
export const scoutSources={yad2:"יד2",madlan:"מדלן",facebook:"פייסבוק",other:"מקור אחר"};
export const sourceName=l=>scoutSources[l.source]||scoutSources.yad2;
export const listingLink=l=>l.url||(l.source==="yad2"||!l.source?`https://www.yad2.co.il/realestate/item/${encodeURIComponent(l.token)}`:"");

const propertyWord=l=>{
  const kind=(l.kind||"דירה").replace(/\/\s*/g," / ");
  return [kind,l.rooms?`${String(l.rooms).replace(/\.0$/,"")} חד׳`:"",l.city?`ב${l.city}`:""].filter(Boolean).join(" ");
};
export function ownerMessage(listing,templates={},agent="רועי",kind="first",now=new Date()) {
  const key=kind==="followup"?`followup_${listing.deal==="rent"?"rent":"sale"}`:(listing.deal==="rent"?"rent":"sale");
  const template=templates[key]||defaultTemplates[key];
  const until=new Intl.DateTimeFormat("he-IL",{day:"numeric",month:"numeric",timeZone:"Asia/Jerusalem"}).format(new Date(now.getTime()+7*86400000));
  const fill={"{שם}":listing.owner_name||"","{סוכן}":agent,"{נכס}":propertyWord(listing),
    "{ברחוב}":listing.street?` ברחוב ${listing.street}`:"","{עיר}":listing.city||"","{מחיר}":listing.price?`${nis(listing.price)} ₪`:"","{טלפונים}":brandContactLine,"{אתר}":sourceName(listing),"{תאריך}":until};
  let text=template;
  for (const [key,value] of Object.entries(fill)) text=text.split(key).join(value);
  return text.replace(/שלום\s+👋/,"שלום 👋").replace(/[ \t]+\n/g,"\n").trim();
}
