// Approximate map locations for towns and neighborhoods the map doesn't know yet.
// Looked up once on OpenStreetMap (Nominatim) and cached in the database, so each place is
// requested at most once a month. Only a town and neighborhood name is ever sent, never an address.
const MONTH=30*86400*1000;
const clean=value=>String(value||"").replace(/[^\p{L}\p{N} '"״׳()\-]/gu," ").replace(/\s+/g," ").trim().slice(0,60);
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":status===200?"public, max-age=86400":"public, max-age=3600"}});

export async function placeLookup(env,url) {
  const town=clean(url.searchParams.get("town")), neighborhood=clean(url.searchParams.get("neighborhood"));
  if (!town||!env.DB) return json({error:"not_found"},404);
  const query=neighborhood?`${neighborhood}, ${town}`:town;
  let cached=null;
  try { cached=await env.DB.prepare("SELECT lat,lng,kind,at FROM site_places WHERE query=?").bind(query).first(); } catch {}
  if (cached&&Date.now()-Date.parse(cached.at)<MONTH) return cached.lat===null?json({error:"not_found"},404):json({lat:cached.lat,lng:cached.lng,kind:cached.kind});
  let found=null;
  try {
    const response=await fetch(`https://nominatim.openstreetmap.org/search?${new URLSearchParams({q:query,format:"jsonv2",limit:"1",countrycodes:"il","accept-language":"he"})}`,
      {headers:{"User-Agent":`shefa-nadlan-site/1.0 (+${url.origin})`,"Referer":url.origin}});
    if (!response.ok) return json({error:"unavailable"},503);
    const [hit]=await response.json();
    if (hit) {
      const kind=neighborhood?(["neighbourhood","suburb","quarter","residential"].includes(hit.type)||hit.addresstype==="neighbourhood"||hit.addresstype==="suburb"?"neighborhood":"other"):"town";
      found={lat:Number(hit.lat),lng:Number(hit.lon),kind};
      if (!Number.isFinite(found.lat)||!Number.isFinite(found.lng)) found=null;
    }
  } catch { return json({error:"unavailable"},503); }
  try {
    await env.DB.prepare("INSERT INTO site_places (query,lat,lng,kind,at) VALUES (?,?,?,?,?) ON CONFLICT(query) DO UPDATE SET lat=excluded.lat,lng=excluded.lng,kind=excluded.kind,at=excluded.at")
      .bind(query,found?.lat??null,found?.lng??null,found?.kind??null,new Date().toISOString()).run();
  } catch {}
  return found?json(found):json({error:"not_found"},404);
}
