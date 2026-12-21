// Messages to private owners (sale / rent). Shared by the Worker and the office page.
// Placeholders: {שם} {סוכן} {נכס} {ברחוב} {עיר} {מחיר} {טלפונים}
import {brandContactLine} from "./brand.mjs";

const nis=value=>new Intl.NumberFormat("he-IL").format(value||0);
export const defaultTemplates={
  sale:`שלום {שם} 👋
כאן {סוכן} ממשרד שפע נדל״ן בגדרה.
ראיתי את המודעה שלך ביד2 על {נכס} למכירה{ברחוב}, ורציתי להציע עזרה במכירה.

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
ראיתי את המודעה שלך ביד2 על {נכס} להשכרה{ברחוב}, ורציתי להציע עזרה במציאת שוכרים.

מה נעשה בשבילך:
✅ שיווק מהיר לשוכרים שמחפשים עכשיו באזור, כדי שהנכס לא יעמוד ריק
✅ סינון ובדיקת שוכרים: יכולת תשלום, המלצות וביטחונות
✅ תיאום וביצוע הביקורים במקומך, בלי עשרות טלפונים
✅ חוזה שכירות מסודר, ערבויות וצ׳קים כמו שצריך

אשמח לשיחה קצרה בלי שום התחייבות 🙏

{טלפונים}
מי שלא מעוניין בפניות נוספות מוזמן להשיב "הסר".`,
};

const propertyWord=l=>{
  const kind=(l.kind||"דירה").replace(/\/\s*/g," / ");
  return [kind,l.rooms?`${String(l.rooms).replace(/\.0$/,"")} חד׳`:"",l.city?`ב${l.city}`:""].filter(Boolean).join(" ");
};
export function ownerMessage(listing,templates={},agent="רועי") {
  const template=(templates[listing.deal]||defaultTemplates[listing.deal]||defaultTemplates.sale);
  const fill={"{שם}":listing.owner_name||"","{סוכן}":agent,"{נכס}":propertyWord(listing),
    "{ברחוב}":listing.street?` ברחוב ${listing.street}`:"","{עיר}":listing.city||"","{מחיר}":listing.price?`${nis(listing.price)} ₪`:"","{טלפונים}":brandContactLine};
  let text=template;
  for (const [key,value] of Object.entries(fill)) text=text.split(key).join(value);
  return text.replace(/שלום\s+👋/,"שלום 👋").replace(/[ \t]+\n/g,"\n").trim();
}
