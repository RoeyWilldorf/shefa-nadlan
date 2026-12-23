// Neighborhood advantages for the AI property descriptions (/office and /office/scout).
// The facts come from OpenStreetMap (Overpass API) and never from the AI: named parks, schools, shops,
// clinics and so on around the neighborhood's center. Every place links to its page on the map, and the
// office picks which facts the AI may use. Runs in the office's browser, once a month per neighborhood.
// Only the coordinates of the neighborhood's center are sent, never a property's address.

const OVERPASS="https://overpass-api.de/api/interpreter";
const RADIUS=800, TRAIN_RADIUS=3000, MONTH=30*86400*1000;
const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

// In display order. `off`: shown to the office but not selected by default.
const KINDS=[
  {key:"park",label:"פארקים וגנים",match:t=>t.leisure==="park"},
  {key:"school",label:"בתי ספר",match:t=>t.amenity==="school"},
  {key:"kindergarten",label:"גני ילדים",match:t=>t.amenity==="kindergarten"},
  {key:"shop",label:"קניות",match:t=>["supermarket","mall"].includes(t.shop)},
  {key:"sport",label:"ספורט",match:t=>t.leisure==="sports_centre"},
  {key:"culture",label:"תרבות וקהילה",match:t=>["library","community_centre","theatre"].includes(t.amenity)},
  {key:"health",label:"שירותי בריאות",match:t=>t.amenity==="clinic"},
  {key:"train",label:"תחנת רכבת",match:t=>t.railway==="station"},
  {key:"synagogue",label:"בתי כנסת",off:true,match:t=>t.amenity==="place_of_worship"&&t.religion==="jewish"},
];

export function overpassQuery([lat,lng]) {
  const near=`(around:${RADIUS},${lat.toFixed(5)},${lng.toFixed(5)})`;
  return `[out:json][timeout:20];(
nwr[leisure~"^(park|sports_centre)$"][name]${near};
nwr[amenity~"^(school|kindergarten|library|community_centre|theatre|clinic)$"][name]${near};
nwr[amenity=place_of_worship][religion=jewish][name]${near};
nwr[shop~"^(supermarket|mall)$"][name]${near};
nwr[railway=station][name](around:${TRAIN_RADIUS},${lat.toFixed(5)},${lng.toFixed(5)});
node[highway=bus_stop]${near};
);out tags center;`;
}

const meters=([a,b],[c,d])=>Math.hypot((c-a)*111320,(d-b)*111320*Math.cos(a*Math.PI/180));

// Overpass elements -> [{key,label,places:[{name,url,meters}],text,off}], up to three nearest places of each kind.
export function hoodFacts(elements,center) {
  const places=(elements||[]).map(e=>{
    const tags=e.tags||{}, lat=e.lat??e.center?.lat, lng=e.lon??e.center?.lon;
    const name=String(tags["name:he"]||tags.name||"").replace(/\s+/g," ").trim().slice(0,60);
    return {tags,name,url:`https://www.openstreetmap.org/${e.type}/${e.id}`,meters:Math.round(meters(center,[lat,lng]))};
  }).filter(p=>Number.isFinite(p.meters)).sort((a,b)=>a.meters-b.meters);
  const facts=[];
  for (const kind of KINDS) {
    const seen=new Set();
    const found=places.filter(p=>/[א-ת]/.test(p.name)&&kind.match(p.tags)&&!seen.has(p.name)&&seen.add(p.name)).slice(0,3);
    if (found.length) facts.push({key:kind.key,label:kind.label,off:Boolean(kind.off),
      places:found.map(({name,url,meters})=>({name,url,meters})),text:`${kind.label}: ${found.map(p=>p.name).join(", ")}`});
  }
  const stops=places.filter(p=>p.tags.highway==="bus_stop");
  if (stops.length>1) facts.push({key:"bus",label:"תחבורה ציבורית",off:false,text:"תחבורה ציבורית: תחנות אוטובוס בשכונה ובסביבתה",
    places:stops.filter(p=>p.name).slice(0,2).map(({name,url,meters})=>({name:`תחנת ${name}`,url,meters}))});
  return facts;
}

async function findFacts(town,neighborhood) {
  const {locate}=await import("./property-map.mjs?v=3");
  const place=await locate({id:"",town,neighborhood});
  if (!place?.precise) return null;
  const key=`shefa-hood:${place.center.join(",")}`;
  try {
    const saved=JSON.parse(localStorage.getItem(key));
    if (saved&&Date.now()-saved.at<MONTH) return saved.facts;
  } catch {}
  const response=await fetch(OVERPASS,{method:"POST",body:new URLSearchParams({data:overpassQuery(place.center)}),signal:AbortSignal.timeout(25000)});
  if (!response.ok) throw Error(`overpass ${response.status}`);
  const result=await response.json();
  // An overloaded server answers 200 with a remark and partial results: don't keep those.
  if (result.remark) throw Error(result.remark);
  const facts=hoodFacts(result.elements,place.center);
  try { localStorage.setItem(key,JSON.stringify({at:Date.now(),facts})); } catch {}
  return facts;
}

const distance=m=>m<1000?`${Math.max(50,Math.round(m/50)*50)} מ׳`:`${(m/1000).toFixed(1)} ק״מ`;
const panel=(neighborhood,facts)=>`<fieldset class="hood-facts"><legend>יתרונות ${esc(neighborhood)} והמקור של כל אחד</legend>
  <p class="office-small">רק מה שמסומן נכנס לתיאור. לחיצה על שם פותחת את המקום במפה. המרחק הוא בקו אווירי ממרכז השכונה, לא מהנכס.</p>
  ${facts.map(f=>`<div class="hood-fact"><label><input type="checkbox" value="${esc(f.text)}" ${f.off?"":"checked"}> <b>${esc(f.label)}</b></label>
    <span>${f.places.map(p=>`<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.name)}</a> (${distance(p.meters)})`).join(" · ")}</span></div>`).join("")}
  <p class="office-small">מקור: <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© תורמי OpenStreetMap</a></p></fieldset>`;

// Fills `box` with the neighborhood's facts and returns the selected ones. Called again for the same
// neighborhood it only reads the selection. Never throws: without facts the description is still written.
export async function chosenFacts(box,town,neighborhood) {
  town=String(town||"").trim(); neighborhood=String(neighborhood||"").trim();
  const key=`${town}|${neighborhood}`;
  if (box.dataset.hood!==key) {
    const note=text=>{box.innerHTML=`<p class="office-small">${esc(text)}</p>`;};
    delete box.dataset.hood;
    if (!neighborhood) { note("כדי שהתיאור יכלול את השכונה ויתרונותיה, מלאו את שם השכונה."); return []; }
    note("מחפש את יתרונות השכונה במפה…");
    try {
      const facts=await findFacts(town,neighborhood);
      if (facts?.length) box.innerHTML=panel(neighborhood,facts);
      else note(facts?`לא נמצאו במפה מקומות עם שם ליד ${neighborhood}. התיאור יזכיר את השכונה בלי יתרונות.`
        :`${neighborhood} לא נמצאה במפה, ולכן התיאור יזכיר את השכונה בלי יתרונות.`);
      box.dataset.hood=key;
    } catch(error) {
      console.warn("hood_facts_unavailable",error?.message);
      note("המפה לא זמינה כרגע, ולכן התיאור נכתב בלי יתרונות השכונה. אפשר לנסות שוב בעוד רגע.");
      return [];
    }
  }
  return [...box.querySelectorAll("input:checked")].map(input=>input.value);
}
