// The rules of /office/groups, shared by the page and the server: which Facebook groups fit a property,
// when it may be posted there again, and what the post says.
import {featureNames} from "./office-model.mjs";
import {withBrandContacts} from "./brand.mjs";

export const REPEAT_DAYS=14; // the same property in the same group
export const DAY_LIMIT=8;    // posts in 24 hours before the page suggests stopping. Facebook publishes no number; this is our caution.
const DAY=86400000;

const same=town=>String(town??"").replace(/[^א-תa-z0-9]/gi,"").replace(/^קרית/,"קריית").toLowerCase();
const inHood=(hoods,property)=>hoods.some(h=>[property.neighborhood,property.town].some(x=>same(x).includes(same(h))));
// A group with no towns covers every area. A neighbourhood group takes only properties of its neighbourhoods.
export const groupFits=(group,property)=>(!group.deal||group.deal===property.deal)&&(!group.towns.length||group.towns.some(t=>same(t)===same(property.town)))
  &&(!group.rules?.hoods||inHood(group.rules.hoods,property));

// Best first by reach, which is members and posts together. Then what makes readers likelier to be buyers counts:
// a property group, a group of this town only, and most of all a group of this neighbourhood. Country-wide groups count less.
export function groupsFor(groups,property) {
  const score=g=>Math.sqrt((g.rules?.members??5000)*(g.rules?.posts??500))*(g.rules?.general?1:2)*(g.rules?.hoods?3:!g.towns.length?.3:g.towns.length<=3?1.5:1);
  return groups.filter(g=>groupFits(g,property)).sort((a,b)=>score(b)-score(a)||a.name.localeCompare(b.name,"he"));
}

// Why the group's own rules do not allow a post right now, or "".
const dayNames={Sun:"ראשון",Mon:"שני",Tue:"שלישי",Wed:"רביעי",Thu:"חמישי",Fri:"שישי",Sat:"שבת"};
export function groupWait(group,posts,now=Date.now()) {
  const {days,from=0,until=24,every}=group.rules??{};
  if (days) {
    const parts=Object.fromEntries(new Intl.DateTimeFormat("en-US",{timeZone:"Asia/Jerusalem",weekday:"short",hour:"2-digit",hourCycle:"h23"}).formatToParts(now).map(p=>[p.type,p.value]));
    if (!days.includes(parts.weekday)||Number(parts.hour)<from||Number(parts.hour)>=until) return `אפשר לפרסם בה רק בימי ${days.map(d=>dayNames[d]).join(" ו")}${from?` בין ${from}:00 ל-${until}:00`:until<24?` עד ${until}:00`:""}.`;
  }
  const last=every&&Math.max(0,...posts.filter(p=>p.group_id===group.id).map(p=>Date.parse(p.at)));
  if (last&&now-last<every*DAY) return `כבר פרסמתם בה ${every===1?"ביממה האחרונה":"השבוע"}. אפשר שוב ב-${new Intl.DateTimeFormat("he-IL",{timeZone:"Asia/Jerusalem",day:"numeric",month:"numeric",hour:"2-digit",minute:"2-digit"}).format(last+every*DAY)}.`;
  return "";
}

// Accepts whatever the Facebook app or the address bar gives, also inside a sentence.
export function groupUrl(text) {
  const found=String(text??"").match(/(?<![\w-])(?:https?:\/\/)?(?:[a-z-]+\.)?(?:facebook|fb)\.com\/(groups|share\/g)\/([\w.%-]+)/i);
  if (!found||["feed","discover","joins","create"].includes(found[2].toLowerCase())) return "";
  return `https://www.facebook.com/${found[1].toLowerCase()}/${found[2]}`;
}

export function groupState(posts,groupId,propertyId,now=Date.now(),once=false) {
  const last=posts.filter(p=>p.group_id===groupId&&p.property_id===propertyId).sort((a,b)=>b.at.localeCompare(a.at))[0];
  if (!last) return {posted:false,last:null};
  return {posted:once||now-Date.parse(last.at)<REPEAT_DAYS*DAY,last};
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

// What a group requires beyond the usual post: lines to add, and what the property card does not say yet.
const needNames={rooms:"מספר חדרים",area:"שטח",floor:"קומה",lift:"מעלית",parking:"חניה",availableOn:"תאריך כניסה"};
const needValue=(p,key)=>key==="rooms"||key==="area"?p[key]:p.specs?.[key];
const inBuilding=p=>["דירה","דירת גן","פנטהאוז","דופלקס"].includes(p.type);
const needsOf=(group,p)=>(group?.rules?.needs??[]).filter(key=>!["floor","lift"].includes(key)||inBuilding(p));
export const groupMissing=(group,p)=>needsOf(group,p).filter(key=>[null,undefined,""].includes(needValue(p,key))).map(key=>needNames[key]);
export function groupExtra(group,p) {
  const needs=needsOf(group,p), date=String(p.specs?.availableOn??"");
  return [needs.includes("lift")&&p.specs?.lift===false&&"אין מעלית",needs.includes("parking")&&p.specs?.parking===false&&"אין חניה",
    needs.includes("availableOn")&&date&&`כניסה: ${date.split("-").reverse().join(".")}`,group?.rules?.broker&&"המפרסם הוא משרד תיווך"].filter(Boolean).join(" | ");
}
export const listingLink=(origin,id)=>`${origin}/listing/${id}?utm_source=facebook-group&utm_medium=social`;
