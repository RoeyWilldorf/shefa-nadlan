import assert from "node:assert/strict";
import test from "node:test";
import {remindLeads, weeklyReport, israelHour} from "../worker/site-cron.mjs";
import {soldCard, injectSold} from "../worker/site-pages.mjs";
import {localDatabase, localBucket} from "./local-bindings.mjs";
import {collectAssets} from "./build.mjs";
import {makeWorker} from "../worker/index.mjs";
import {withSiteAuth} from "../worker/site-auth.mjs";
import {dailyBackup, backupAlert, restoreSnapshot} from "../worker/daily-backup.mjs";
import {officeSnapshot} from "../worker/office-backup.mjs";

function fakeDb(results) {
  const writes = [];
  const prepare = sql => ({sql, bind: (...args) => ({sql, args, all: async () => ({results: sql.includes("FROM office_leads l") ? results : []}), run: async () => {}})});
  return {writes, prepare, batch: async list => { writes.push(...list); return []; }};
}

test("Israel hour", () => {
  assert.equal(israelHour(new Date("2026-11-24T10:00:00Z")), 12); // winter, UTC+2
  assert.equal(israelHour(new Date("2026-07-01T10:00:00Z")), 13); // summer, UTC+3
});

test("lead reminders: sent once in working hours, skipped at night and without email setup", async () => {
  const lead = {id: "l1", intent: "buy", created_at: "2026-11-24T06:00:00Z", name: "דנה", phone: "050-1234567"};
  const sentMail = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { sentMail.push(JSON.parse(init.body)); return new Response("{}", {status: 200}); };
  try {
    const env = {RESEND_API_KEY: "k", NOTIFY_EMAIL: "a@b.c", DB: fakeDb([lead])};
    assert.equal(await remindLeads(env, "https://x.test", new Date("2026-11-24T10:00:00Z")), 1);
    assert.match(sentMail[0].subject, /פנייה מחכה/);
    assert.match(sentMail[0].html, /wa\.me\/972501234567/);
    assert.equal(env.DB.writes.length, 1);
    assert.equal(await remindLeads(env, "https://x.test", new Date("2026-11-24T21:30:00Z")), 0); // 23:30 in Israel
    assert.equal(await remindLeads({DB: fakeDb([lead])}, "https://x.test", new Date("2026-11-24T10:00:00Z")), 0);
  } finally { globalThis.fetch = realFetch; }
});

test("weekly report needs email setup", async () => {
  assert.equal(await weeklyReport({DB: fakeDb([])}, "https://x.test", async () => new Response("{}"), {}), false);
});

test("sold gallery: shown only when there are closed deals, never with prices", async () => {
  const page = '<section class="sold-section" hidden aria-labelledby="t"><div id="sold-listings"><!--SOLD--></div></section>';
  assert.equal(await injectSold(page, async () => new Response(JSON.stringify({properties: []}))), page);
  const html = await injectSold(page, async () => new Response(JSON.stringify({properties: [{id: "a", title: "דירה", town: "גדרה", status: "sold", rooms: 4, closedAt: "2026-10-01T10:00:00Z"}]})));
  assert.match(html, /<section class="sold-section" aria/);
  assert.match(html, /נמכר/);
  assert.doesNotMatch(soldCard({title: "x", status: "rented"}), /₪/);
});

test("weekly vs reminder schedules", async () => {
  const {isWeekly} = await import("../worker/site-cron.mjs");
  assert.ok(isWeekly("0 5 * * sun")); assert.ok(isWeekly("0 5 * * 0"));
  assert.ok(!isWeekly("*/30 * * * *")); assert.ok(!isWeekly("0 * * * *"));
});

const site = withSiteAuth(makeWorker(await collectAssets()));
const origin = "https://shefa.example";
function privateKv() {
  const items = new Map();
  return {items, put: async (name, value, options) => { items.set(name, {value, ...options}); }, get: async name => items.get(name)?.value ?? null,
    list: async ({prefix}) => ({keys: [...items].filter(([name]) => name.startsWith(prefix)).map(([name, {metadata}]) => ({name, metadata}))})};
}
async function office() {
  const env = {DB: localDatabase(), BUCKET: localBucket(), FILES: privateKv(), OFFICE_PASSWORD: "pw"};
  const raw = (path, init = {}) => site.fetch(new Request(origin + path, {redirect: "manual", ...init}), env);
  const cookie = (await raw("/login", {method: "POST", headers: {Origin: origin}, body: new URLSearchParams({password: "pw"})})).headers.get("set-cookie").split(";")[0];
  const call = (path, method = "GET", body) => raw("/api/office/" + path, {method, headers: {cookie, Origin: origin, ...(body ? {"Content-Type": "application/json"} : {})}, body: body && JSON.stringify(body)});
  const ok = async (...args) => { const r = await call(...args); assert.ok(r.ok, await r.clone().text()); return r.json(); };
  return {env, raw, call, ok, one: sql => env.DB.prepare(sql).first()};
}
const home = {title: "דירה מוארת", town: "גדרה", deal: "sale", type: "דירה", price: 2400000, rooms: 4, area: 105, verified: true, status: "active", approved: true, address: "הרצל 1", owner: "דוד", ownerPhone: "0521112233"};

test("daily backup: once per Israeli day, kept 90 days, and an email when it is missing", async () => {
  const {env, ok} = await office();
  await ok("properties", "POST", home);
  assert.equal(await dailyBackup(env, new Date("2026-12-23T21:30:00Z")), true);
  assert.equal(await dailyBackup(env, new Date("2026-12-23T21:59:00Z")), false);
  assert.equal(await dailyBackup(env, new Date("2026-12-23T22:01:00Z")), true); // after midnight in Israel
  assert.deepEqual([...env.FILES.items.keys()], ["backups/2026-12-23", "backups/2026-12-24"]);
  const saved = env.FILES.items.get("backups/2026-12-23");
  assert.equal(saved.expirationTtl, 90 * 86400);
  assert.equal(saved.metadata.properties, 1);
  assert.equal(JSON.parse(saved.value).tables.office_properties[0].title, home.title);
  const mail = [], realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { mail.push(JSON.parse(init.body)); return new Response("{}"); };
  try {
    Object.assign(env, {RESEND_API_KEY: "k", NOTIFY_EMAIL: "a@b.c"});
    assert.equal(await backupAlert(env, origin, new Date("2026-12-24T05:00:00Z")), false);
    assert.equal(await backupAlert(env, origin, new Date("2026-12-25T05:00:00Z")), true);
    assert.equal(mail.length, 1);
  } finally { globalThis.fetch = realFetch; }
});

test("the 30-minute schedule saves the backup even when other jobs fail", async () => {
  const {env} = await office();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw Error("offline"); };
  try { await site.scheduled({cron: "*/30 * * * *"}, env, {}); } finally { globalThis.fetch = realFetch; }
  assert.equal(env.FILES.items.size, 1);
});

test("backups are for the office only", async () => {
  const {env, raw, call} = await office();
  await dailyBackup(env);
  const [name] = [...env.FILES.items.keys()].map(key => key.slice(8));
  for (const [path, method] of [["", "GET"], [`/${name}`, "GET"], [`/${name}/restore`, "POST"]]) assert.equal((await raw("/api/office/backups" + path, {method})).status, 403);
  assert.equal((await raw(`/listing-media/backups/${name}`)).status, 404);
  assert.equal((await call("backups/2020-01-01")).status, 404);
  assert.equal((await call("backups/..%2Fphotos")).status, 404);
});

test("restore: old details return, newer records stay, and the restore itself can be undone", async () => {
  const {env, call, ok, one} = await office();
  const {id} = await ok("properties", "POST", home);
  const lead = await ok("leads", "POST", {name: "דנה", phone: "0541234567", intent: "buy", source: "טלפון"});
  const tour = (starts, property) => ({title: "סיור", kind: "tour", status: "open", propertyId: property, assignedTo: "רועי", startsAt: starts, endsAt: starts.replace(":00:00", ":30:00")});
  await ok("work", "POST", tour("2027-01-05T10:00:00.000Z", id));
  await dailyBackup(env);
  const [day] = (await ok("backups")).backups;
  assert.equal(day.properties, 1); assert.equal(day.clients, 1);

  await ok(`properties/${id}`, "PUT", {...home, title: "נמחק בטעות", price: 100, changeReason: "טעות", version: 1});
  const added = await ok("properties", "POST", {...home, title: "נכס חדש", address: "הרצל 2"});
  await env.DB.batch(["DELETE FROM office_lead_events", "DELETE FROM office_leads", "DELETE FROM office_contacts"].map(sql => env.DB.prepare(sql)));
  const result = await ok(`backups/${day.name}/restore`, "POST");
  assert.ok(result.restored >= 3);
  const row = await one("SELECT title,price,version FROM office_properties WHERE title='דירה מוארת'");
  assert.deepEqual({...row}, {title: home.title, price: home.price, version: 3});
  assert.equal((await one("SELECT name FROM office_contacts")).name, "דנה");
  assert.equal((await one("SELECT count(*) n FROM office_leads")).n, 1);
  assert.equal((await one("SELECT status FROM office_work")).status, "open");
  assert.equal((await one(`SELECT count(*) n FROM office_properties WHERE id='${added.id}'`)).n, 1);
  assert.deepEqual((await ok(`properties/${id}`)).prices.map(p => p.price), [home.price, 100, home.price]);
  assert.equal((await call(`properties/${id}`, "PUT", {...home, version: 2})).status, 409); // a form left open
  await ok(`properties/${id}`, "PUT", {...home, price: 2300000, changeReason: "הוזלה", version: 3});
  // The second restore of the same day changes only what was edited since.
  assert.equal((await ok(`backups/${day.name}/restore`, "POST")).restored, 1);
  await ok(`backups/${result.before}/restore`, "POST");
  assert.equal((await one(`SELECT title FROM office_properties WHERE id='${id}'`)).title, "נמחק בטעות");

  // A newer tour at the same time blocks the restore, and nothing changes.
  await env.DB.prepare("UPDATE office_work SET status='cancelled',updated_at='2027'").run();
  await ok("work", "POST", tour("2027-01-05T10:00:00.000Z", added.id));
  const blocked = await call(`backups/${day.name}/restore`, "POST");
  assert.equal(blocked.status, 409); assert.match((await blocked.json()).error, /סיור/);
  assert.equal((await one(`SELECT title FROM office_properties WHERE id='${id}'`)).title, "נמחק בטעות");
  assert.ok(lead);
});

test("restore never brings back permission to contact someone", async () => {
  const {env, one} = await office();
  const listing = stage => env.DB.prepare(`INSERT INTO scout_listings (token,deal,first_seen,last_seen,updated_at,phone,stage,contacted_at) VALUES ('t','sale','2026','2026','2026','0521112233','${stage}',${stage === "new" ? "NULL" : "'2026'"})`).run();
  listing("contacted");
  env.DB.prepare("INSERT INTO office_optouts VALUES ('0541234567','2026')").run();
  env.DB.prepare("INSERT INTO office_outbox (id,kind,person,text,status,created_at,updated_at) VALUES ('o','client','0521112233','x','sent','2026','2026')").run();
  const saved = JSON.parse(JSON.stringify(await officeSnapshot(env.DB, "2026-12-23T00:00:00.000Z")));
  env.DB.prepare("UPDATE scout_listings SET stage='optout'").run();
  await restoreSnapshot(env.DB, saved, "2026-12-24T00:00:00.000Z");
  assert.equal((await one("SELECT stage FROM scout_listings")).stage, "optout");
  // After a loss the scanner collects the listing again as new; its history returns.
  for (const table of ["scout_listings", "office_optouts", "office_outbox"]) env.DB.prepare(`DELETE FROM ${table}`).run();
  listing("new");
  await restoreSnapshot(env.DB, saved, "2026-12-24T00:00:00.000Z");
  assert.equal((await one("SELECT stage FROM scout_listings")).stage, "contacted");
  assert.equal((await one("SELECT count(*) n FROM office_optouts")).n, 1);
  assert.equal((await one("SELECT status FROM office_outbox")).status, "sent");
});
