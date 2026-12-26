// Is a no-broker listing priced close to the market? Used on /office/scout so the office only
// approaches owners whose asking price is realistic. Two sources, both public:
//  1. Sale deals of similar size in the same town, from the office's GoInfo snapshot (market-data.mjs,
//     ₪ per m², sale only, frozen at sourceAsOf).
//  2. The government real-estate site's quarterly medians by room count for the town and the
//     neighborhood (market.mjs, sale and rent; loaded in the browser).
// Every result says what it is based on, and "no data" is said plainly instead of guessing.
import {get, findTown, findNeighborhood, latest} from "./market.mjs?v=3";

export const MIN_DEALS = 5;
const MONTHS = 24;
const AREA_SPREAD = 0.15;
// Office snapshot keys by town (the scanner's city names).
const snapshotTowns = {"גדרה":"gedera","יבנה":"yavne","בני עי״ש":"bnei-ayish","בני עיש":"bnei-ayish","מזכרת בתיה":"mazkeret","קרית עקרון":"kiryat-ekron"};
const clean = value => String(value || "").replace(/["'״׳-]/g, "").replace(/\s+/g, " ").trim();
const townKey = city => snapshotTowns[city] || Object.entries(snapshotTowns).find(([name]) => clean(name) === clean(city))?.[1] || null;

export const propertyGroup = kind => /מגרש|קרקע|חניה|מחסן|עסק|משרד/.test(kind || "") ? "none" : /בית|קוטג|וילה|משפחתי|משק/.test(kind || "") ? "house" : "apartment";

// Ground-floor, garden, roof and penthouse flats are priced differently from regular ones, and the
// deal data does not tell them apart, so they get no automatic verdict.
export const specialUnit = l => /גן|גג|פנטהאוז|פנטהאוס|דופלקס|קרקע/.test(l.kind || "") || (propertyGroup(l.kind) === "apartment" && l.floor === 0);
const median = values => {
  const sorted = [...values].sort((a, b) => a - b), mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
function monthsBefore(iso, months) {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
}

// Similar-size sale deals in the same town (±15% area, last 24 months of the snapshot).
export function snapshotBasis(l, snapshots, asOf) {
  if (l.deal !== "sale" || !l.price || !l.area) return null;
  const key = townKey(l.city), group = propertyGroup(l.kind);
  if (!key || group === "none") return null;
  const earliest = monthsBefore(asOf, MONTHS);
  const seen = new Set(), rows = [];
  for (const [id, snap] of Object.entries(snapshots)) {
    if (!id.startsWith(key + "-")) continue;
    for (const row of group === "house" ? snap.specific : snap.apartments) {
      const [date, price, area, street, house, block, parcel, sub] = row;
      const id2 = `${block}/${parcel}/${sub}/${date}`;
      if (seen.has(id2) || !price || !area || date < earliest) continue;
      if (Math.abs(area - l.area) > l.area * AREA_SPREAD) continue;
      seen.add(id2); rows.push({date, price, area, street});
    }
  }
  if (!rows.length) return {count: 0, kind: "deals"};
  const perMeter = median(rows.map(r => r.price / r.area));
  const dates = rows.map(r => r.date).sort();
  return {
    kind: "deals", count: rows.length, perMeter: Math.round(perMeter), estimate: Math.round(perMeter * l.area / 1000) * 1000,
    from: dates[0], to: dates.at(-1), sameStreet: l.street ? rows.filter(r => r.street && clean(r.street) === clean(l.street)).length : 0,
    areaFrom: Math.round(l.area * (1 - AREA_SPREAD)), areaTo: Math.round(l.area * (1 + AREA_SPREAD)),
  };
}

// Government medians for the listing's room count (neighborhood first, then town). The site only
// publishes some room counts (in Gedera 3, 4 and 5); a 4.5-room flat gets the mean of 4 and 5.
// With no matching room count there is no comparison: the all-properties median mixes flats and
// houses and is too far off to judge one listing.
export function govBasis(l, town, hood) {
  if (!town || !l.price || propertyGroup(l.kind) !== "apartment") return null;
  const rooms = Number(l.rooms) || 0;
  if (!rooms) return null;
  const want = rooms % 1 ? [Math.floor(rooms), Math.ceil(rooms)] : [rooms];
  const median = (page, key) => {
    const points = want.map(n => (page?.trends?.rooms || []).find(r => Number(r.numRooms) === n && r.hasDeals)).map(r => r && latest(r.graphData, key));
    return points.every(Boolean) ? {price: points.reduce((a, p) => a + p.price, 0) / points.length, when: points[0].when} : null;
  };
  const near = hood && median(hood, "neighborhoodPrice");
  const use = near || median(town, "settlementPrice");
  if (!use) return null;
  return {kind: "gov", price: use.price, when: use.when, rent: l.deal === "rent", place: near ? `שכונת ${hood.neighborhoodName}` : town.settlementName, rooms};
}

const pct = v => `${v > 0 ? "+" : ""}${Math.round(v * 100)}%`;
const nis = v => `${new Intl.NumberFormat("he-IL").format(Math.round(v))} ₪`;
const day = iso => iso.split("-").reverse().join(".");

// The verdict: near (within 10%), a bit high (10-20%), high (over 20%), low (10%+ below), or unknown.
// A room-count median ignores size and condition, so it gets a wider band and is called rough.
export function marketCheck(l, {snap = null, gov = null, asOf = ""} = {}) {
  if (!l.price) return {tone: "unknown", label: "אין מחיר במודעה", basis: []};
  if (propertyGroup(l.kind) === "none") return {tone: "unknown", label: "אין השוואה לסוג נכס זה", basis: []};
  if (specialUnit(l)) return {tone: "unknown", label: "⚪ דירת גן, קרקע או גג: צריך בדיקה נפרדת", basis: ["המחיר של דירות קרקע, גן, גג ופנטהאוז שונה מדירות רגילות, ונתוני העסקאות לא מפרידים ביניהן. כדאי להשוות רק לעסקאות של דירות מאותו סוג, באותו בניין או ברחוב."]};
  const basis = [];
  let ref = null, rough = false;
  if (snap?.count >= MIN_DEALS) {
    ref = snap.estimate;
    basis.push(`${snap.count} עסקאות מכר בשטח ${snap.areaFrom}-${snap.areaTo} מ״ר ב${l.city} (${day(snap.from)} עד ${day(snap.to)})${snap.sameStreet ? `, ${snap.sameStreet} מהן ברחוב` : ""}: חציון ${nis(snap.perMeter)} למ״ר, כלומר כ-${nis(snap.estimate)} ל-${l.area} מ״ר. נתוני עסקאות עד ${day(asOf)}.`);
  } else if (snap) basis.push(snap.count?`רק ${snap.count} עסקאות בשטח דומה ב${l.city} בנתוני המשרד (צריך לפחות ${MIN_DEALS}).`:`אין עסקאות בשטח דומה ב${l.city} בנתוני המשרד.`);
  if (gov) {
    basis.push(`חציון ${gov.rent ? "שכר דירה" : "עסקאות"} ל-${gov.rooms} חדרים ב${gov.place}: ${nis(gov.price)}${gov.rent ? " לחודש" : ""} (${gov.when}, אתר הנדל״ן הממשלתי).`);
    if (!ref) { ref = gov.price; rough = true; }
  }
  if (!ref) return {tone: "unknown", label: "⚪ אין מספיק נתונים להשוואה", basis: [...basis.filter(b => !b.startsWith("אין עסקאות")), `אין עסקאות דומות בנתוני המשרד ואין חציון מתאים מאתר הנדל״ן הממשלתי${l.deal==="rent"?" לשכירות":""}.`]};
  const verdict = (price, wide) => { const d = l.price / price - 1; return {diff: d, tone: d > wide + 0.1 ? "high" : d > wide ? "abit" : d < -wide ? "low" : "near"}; };
  const main = verdict(ref, rough ? 0.15 : 0.1);
  // The office's deal records are a partial sample (they miss some recent sales), so when the
  // government median exists too, a verdict stands only if both sources agree.
  const check = !rough && gov ? verdict(gov.price, 0.15) : null;
  if (check && check.tone !== main.tone) {
    basis.push(`לפי עסקאות המשרד ${pct(main.diff)}, לפי החציון הממשלתי ${pct(check.diff)}. המקורות לא מסכימים, לכן אין כאן קביעה. כדאי לבדוק עסקאות ברחוב באתר הנדל״ן הממשלתי.`);
    return {tone: "unknown", diff: main.diff, rough: true, label: "⚪ המקורות לא מסכימים, צריך בדיקה ידנית", basis};
  }
  const {tone, diff} = main;
  const label = {near: "✅ קרוב למחיר השוק", abit: "🟡 מעט מעל השוק", high: "🔴 גבוה מהשוק", low: "🔵 מתחת לשוק"}[tone];
  return {tone, diff, rough, confirmed: Boolean(check), label: `${label} (${pct(diff)}${rough ? ", השוואה גסה" : check ? ", שני מקורות מסכימים" : ", מקור אחד"})`, basis};
}

// Order for the "send" list: near-market first, then below, unknown, a bit high, high.
export const toneRank = {near: 0, low: 1, unknown: 2, abit: 3, high: 4};

// Loads government medians for the towns and neighborhoods in the list. Failures leave gaps, never errors.
export async function loadGov(listings, limit = 40) {
  const out = new Map();
  let index;
  try { index = await get("index/setl_types.json"); } catch { return out; }
  const towns = new Map();
  let hoods = 0;
  for (const l of listings) {
    if (!l.city || !l.price) continue;
    const kind = l.deal === "rent" ? "rent" : "buy";
    const tkey = `${kind}|${l.city}`;
    if (!towns.has(tkey)) {
      const id = findTown(index, l.city);
      towns.set(tkey, id ? get(`pages/settlement/${kind}/${id}.json`).catch(() => null) : Promise.resolve(null));
    }
    const town = await towns.get(tkey);
    if (!town) continue;
    const hkey = `${tkey}|${l.neighborhood || ""}`;
    if (!out.has(hkey)) {
      const match = l.neighborhood && hoods < limit ? findNeighborhood(town.otherNeighborhoods, l.neighborhood) : null;
      if (match) hoods++;
      const hood = match ? await get(`pages/neighborhood/${kind}/${match.id}.json`).catch(() => null) : null;
      out.set(hkey, {town, hood});
    }
  }
  return out;
}
export const govKey = l => `${l.deal === "rent" ? "rent" : "buy"}|${l.city}|${l.neighborhood || ""}`;
