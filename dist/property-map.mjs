// Property maps: the homepage (all results), area pages (that area's listings) and each
// property page (approximate area only). Exact addresses are never shown: every marker sits
// at the neighborhood or town center, nudged by a fixed offset derived from the listing id.
import {neighborhoodFor, letters} from "./seo-areas.mjs";

// Town centers (OpenStreetMap). Gedera neighborhoods are keyed by their page slug.
const towns = {
  "גדרה": [31.8113, 34.7769], "יבנה": [31.8787, 34.7366], "בני עי״ש": [31.7889, 34.7590], "מזכרת בתיה": [31.8535, 34.8460],
  "קריית עקרון": [31.8614, 34.8240], "גן יבנה": [31.7878, 34.7123], "רחובות": [31.8921, 34.8005], "יישובי גדרות": [31.8243, 34.7429],
  "אשדוד": [31.7958, 34.6489], "אשקלון": [31.6739, 34.5752], "קריית גת": [31.6094, 34.7712], "ראשון לציון": [31.9713, 34.7915],
  "בת ים": [32.0156, 34.7496], "תל אביב": [32.0853, 34.7818], "בניה": [31.8435, 34.7536], "לוד": [31.9498, 34.8880],
  "קדרון": [31.8151, 34.7977], "זכרון יעקב": [32.5730, 34.9512],
};
const hoods = {
  "gedera-golda": [31.8021, 34.7904], "gedera-german-colony": [31.8109, 34.7708], "gedera-emek-hanesher": [31.8099, 34.7803],
  "gedera-hatseira": [31.8027, 34.7853], "gedera-moshava": [31.8147, 34.7733], "giv'at-ha-iriyot": [31.8070, 34.7759],
};
const extraHoods = {[letters("גבעת העיריות")]: "giv'at-ha-iriyot"};
const townKey = name => letters(name).replace(/י+/g, "י").replace(/ו+/g, "ו");
const townIndex = Object.fromEntries(Object.entries(towns).map(([name, point]) => [townKey(name), point]));

const nis = new Intl.NumberFormat("he-IL");
const safe = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));

function hash(text) {
  let h = 2166136261;
  for (const c of String(text)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return h >>> 0;
}
// Fixed offset in meters so markers in one neighborhood don't sit on top of each other.
function nudge([lat, lng], id, min, max) {
  const h = hash(id);
  const angle = (h % 3600) / 3600 * 2 * Math.PI;
  const meters = min + ((h >>> 12) % 1000) / 1000 * (max - min);
  return [lat + meters * Math.cos(angle) / 111320, lng + meters * Math.sin(angle) / (111320 * Math.cos(lat * Math.PI / 180))];
}

const remote = new Map();
async function lookup(town, neighborhood) {
  const key = `${town}|${neighborhood}`;
  if (!remote.has(key)) {
    remote.set(key, fetch(`/api/place?${new URLSearchParams({town, neighborhood})}`)
      .then(r => r.ok ? r.json() : null).then(p => p && Number.isFinite(p.lat) ? p : null).catch(() => null));
  }
  return remote.get(key);
}

// Returns {center, point, precise} or null when the place is unknown.
export async function locate(property) {
  const hood = neighborhoodFor(property);
  const hoodSlug = hood?.slug || (property.town === "גדרה" ? extraHoods[letters(property.neighborhood)] : null);
  let center = hoodSlug && hoods[hoodSlug];
  let precise = Boolean(center);
  if (!center && property.neighborhood && !hood) {
    const found = await lookup(property.town, property.neighborhood);
    if (found?.kind === "neighborhood") { center = [found.lat, found.lng]; precise = true; }
  }
  center ||= townIndex[townKey(property.town)];
  if (!center) {
    const found = await lookup(property.town, "");
    if (found) center = [found.lat, found.lng];
  }
  if (!center) return null;
  return {center, precise, point: nudge(center, property.id, precise ? 90 : 250, precise ? 320 : 700)};
}

let leaflet;
function loadLeaflet() {
  leaflet ||= new Promise((resolve, reject) => {
    const css = document.createElement("link");
    css.rel = "stylesheet"; css.href = "/vendor/leaflet/leaflet.css";
    document.head.append(css);
    const script = document.createElement("script");
    script.src = "/vendor/leaflet/leaflet.js";
    script.onload = () => resolve(window.L);
    script.onerror = () => { leaflet = null; reject(Error("map")); };
    document.head.append(script);
  });
  return leaflet;
}

function shortPrice(p) {
  if (p.deal === "rent") return `${nis.format(p.price)} ₪`;
  if (p.price >= 1e6) return `${(p.price / 1e6).toFixed(p.price >= 1e7 ? 0 : 2).replace(/\.?0+$/, "")} מ׳ ₪`;
  return `${Math.round(p.price / 1000)} א׳ ₪`;
}

function popup(p, precise) {
  const facts = [p.rooms && `${p.rooms} חד׳`, p.area && `${p.area} מ״ר`].filter(Boolean).join(" · ");
  const place = [p.town, p.neighborhood].filter(Boolean).join(" · ");
  return `<a class="map-popup" href="/listing/${safe(p.id)}">${p.image ? `<img src="${safe(p.image)}" alt="" width="220" height="124" loading="lazy">` : ""}
    <strong>${safe(p.title)}</strong><span>${safe(place)}${facts ? ` · ${safe(facts)}` : ""}</span>
    <b><bdi>${nis.format(p.price)} ₪</bdi>${p.deal === "rent" ? " לחודש" : ""}</b>
    <small>${precise ? "מיקום משוער בשכונה" : "מיקום משוער ביישוב"}</small></a>`;
}

function baseMap(L, element, options = {}) {
  element.dir = "ltr";
  const map = L.map(element, {scrollWheelZoom: false, tap: true, ...options});
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 18, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
  }).addTo(map);
  map.attributionControl.setPrefix(false);
  // Focus/click enables wheel zoom so the page keeps scrolling normally.
  element.addEventListener("click", () => map.scrollWheelZoom.enable(), {once: true});
  return map;
}

// Frames the area where most listings are, so one far-away listing doesn't zoom the map out
// to half the country. The others stay on the map; zooming out shows them.
function mainArea(points) {
  const median = values => values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)];
  const lat = median(points.map(p => p[0])), lng = median(points.map(p => p[1]));
  const near = points.filter(p => Math.abs(p[0] - lat) < .1 && Math.abs(p[1] - lng) < .1);
  return near.length >= points.length * .6 ? near : points;
}

// Draws price markers for a list of properties. Markers that would overlap are grouped into
// a count bubble; clicking it zooms in. Returns how many properties could be placed.
export async function drawListings(element, list) {
  const [L, places] = await Promise.all([loadLeaflet(), Promise.all(list.map(p => locate(p).catch(() => null)))]);
  if (!element.map) {
    element.map = baseMap(L, element);
    element.layer = L.layerGroup().addTo(element.map);
    element.map.on("zoomend", () => element.paint?.());
  }
  const {map, layer} = element;
  const items = list.map((p, i) => places[i] && {p, place: places[i]}).filter(Boolean);
  element.paint = () => {
    layer.clearLayers();
    const groups = [];
    for (const item of items) {
      const at = map.latLngToLayerPoint(item.place.point);
      const group = groups.find(g => g.at.distanceTo(at) < 46);
      if (group) group.items.push(item); else groups.push({at, items: [item]});
    }
    for (const group of groups) {
      if (group.items.length === 1) {
        const {p, place} = group.items[0];
        const icon = L.divIcon({className: `price-pin pin-${p.deal === "rent" ? "rent" : "sale"}`, html: `<span>${safe(shortPrice(p))}</span>`, iconSize: null});
        L.marker(place.point, {icon, title: p.title, alt: p.title, riseOnHover: true, keyboard: true})
          .bindPopup(popup(p, place.precise), {maxWidth: 240, minWidth: 200}).addTo(layer);
        continue;
      }
      const bounds = L.latLngBounds(group.items.map(item => item.place.point));
      const icon = L.divIcon({className: "count-pin", html: `<span>${group.items.length}<small>נכסים</small></span>`, iconSize: null});
      L.marker(bounds.getCenter(), {icon, title: `${group.items.length} נכסים - לחצו להגדלה`, keyboard: true})
        .on("click", () => map.fitBounds(bounds, {padding: [60, 60], maxZoom: 18})).addTo(layer);
    }
  };
  map.invalidateSize();
  const points = items.map(item => item.place.point);
  if (points.length === 1) map.setView(points[0], 14, {animate: false});
  else if (points.length) map.fitBounds(mainArea(points), {padding: [36, 36], maxZoom: 15, animate: false});
  else map.setView(towns["גדרה"], 13, {animate: false});
  element.paint();
  return points.length;
}

// Property page: a circle over the approximate area, never the address.
export async function drawArea(element, property) {
  const [L, place] = await Promise.all([loadLeaflet(), locate(property)]);
  if (!place) return false;
  const map = baseMap(L, element, {zoomControl: true});
  const radius = place.precise ? 450 : 1200;
  map.fitBounds(L.latLng(place.center).toBounds(radius * 2.2));
  L.circle(place.center, {radius, color: "#16335f", weight: 2, fillColor: "#16335f", fillOpacity: .12}).addTo(map);
  return place;
}

function section(title, note, id) {
  const wrap = document.createElement("section");
  wrap.className = "listing-section map-section";
  wrap.setAttribute("aria-labelledby", `${id}-title`);
  wrap.innerHTML = `<h2 id="${id}-title">${title}</h2><p class="section-caption">${note}</p><div class="property-map" id="${id}" role="region" aria-label="${title}"></div>`;
  return wrap;
}

// Property page
const live = document.querySelector("#live-property");
if (live) {
  try {
    const property = JSON.parse(live.textContent);
    const anchor = document.querySelector("#comparables") || document.querySelector(".listing-main > :last-child");
    if (anchor) {
      const place = [property.neighborhood, property.town].filter(Boolean).join(", ");
      const wrap = section("מיקום הנכס", `האזור המשוער של הנכס${place ? ` (${safe(place)})` : ""}. הכתובת המדויקת נמסרת בתיאום סיור.`, "listing-map");
      anchor.before(wrap);
      drawArea(wrap.querySelector(".property-map"), property).then(ok => { if (!ok) wrap.remove(); }).catch(() => wrap.remove());
    }
  } catch {}
}
