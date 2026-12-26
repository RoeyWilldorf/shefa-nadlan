// The rules of /office/groups, shared by the page and the server: which Facebook groups fit a property,
// when it may be posted there again, and what the post says.
import {featureNames} from "./office-model.mjs";
import {withBrandContacts} from "./brand.mjs";

export const REPEAT_DAYS=14; // the same property in the same group
export const DAY_LIMIT=8;    // posts in 24 hours before the page suggests stopping. Facebook publishes no number; this is our caution.
const DAY=86400000;

const same=town=>String(town??"").replace(/[^א-תa-z0-9]/gi,"").replace(/^קרית/,"קריית").toLowerCase();
// A group with no towns covers every area.
export const groupFits=(group,property)=>(!group.deal||group.deal===property.deal)&&(!group.towns.length||group.towns.some(t=>same(t)===same(property.town)));

// Accepts whatever the Facebook app or the address bar gives, also inside a sentence.
export function groupUrl(text) {
  const found=String(text??"").match(/(?<![\w-])(?:https?:\/\/)?(?:[a-z-]+\.)?(?:facebook|fb)\.com\/(groups|share\/g)\/([\w.%-]+)/i);
  if (!found||["feed","discover","joins","create"].includes(found[2].toLowerCase())) return "";
  return `https://www.facebook.com/${found[1].toLowerCase()}/${found[2]}`;
}

export function groupState(posts,groupId,propertyId,now=Date.now()) {
  const last=posts.filter(p=>p.group_id===groupId&&p.property_id===propertyId).sort((a,b)=>b.at.localeCompare(a.at))[0];
  if (!last) return {posted:false,last:null};
  return {posted:now-Date.parse(last.at)<REPEAT_DAYS*DAY,last};
}
export const postsToday=(posts,now=Date.now())=>posts.filter(p=>now-Date.parse(p.at)<DAY).length;

// Only facts from the property card. The opening changes from group to group, because identical posts look like spam.
const kind=p=>["אחר","מסחרי"].includes(p.type)?"נכס":p.type;
const openings=[
  p=>`${kind(p)} ${p.deal==="rent"?"להשכרה":"למכירה"} ב${p.town} 🏡`,
  p=>`מחפשים ${kind(p)} ב${p.town}? 👇`,
  p=>`${p.deal==="rent"?"להשכרה":"למכירה"} ב${[p.town,p.neighborhood].filter(Boolean).join(", ")}: ${p.title}`,
];
export const groupOpening=(property,index)=>openings[index%openings.length](property);
export function groupBody(p) {
  const number=new Intl.NumberFormat("he-IL");
  const facts=[[p.town,p.neighborhood].filter(Boolean).join(", "),p.rooms&&`${p.rooms} חדרים`,p.area&&`${number.format(p.area)} מ״ר`,p.specs?.floor!=null&&p.specs.floor!==""&&(Number(p.specs.floor)===0?"קומת קרקע":`קומה ${p.specs.floor}`)].filter(Boolean).join(" | ");
  const features=Object.entries(featureNames).filter(([key])=>p.specs?.[key]===true).map(([,label])=>label).join(", ");
  const price=`מחיר: ${number.format(p.price)} ₪${p.deal==="rent"?" לחודש":""}`;
  return withBrandContacts([facts,features,price,p.description,"לפרטים ולתיאום ביקור, שפע נדל״ן:"].filter(Boolean).join("\n\n"));
}
export const listingLink=(origin,id)=>`${origin}/listing/${id}?utm_source=facebook-group&utm_medium=social`;
