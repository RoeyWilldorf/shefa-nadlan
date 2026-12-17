import assert from "node:assert/strict";
import test from "node:test";
import {whatsappTargets, whatsappReady, leadWhatsApp, sendWhatsApp} from "../worker/site-whatsapp.mjs";
import {placeLookup} from "../worker/site-places.mjs";
import {localDatabase} from "./local-bindings.mjs";
import {readFile} from "node:fs/promises";

test("WhatsApp alerts: settings parsing and message", () => {
  assert.equal(whatsappReady({}), false);
  assert.deepEqual(whatsappTargets({WHATSAPP_ALERTS: "052-7504037:abc123, 972527504034:XyZ-9, bad, 123:k"}),
    [{phone: "972527504037", apikey: "abc123"}, {phone: "972527504034", apikey: "XyZ-9"}]);
  const text = leadWhatsApp({name: "דנה", phone: "050-1234567", intent: "buy", town: "גדרה", budget: 2600000,
    propertyId: "0f8fad5b-d9cb-469f-a165-70867728950e", message: "מעוניינת\nבסיור"}, "https://site.test");
  assert.match(text, /ליד חדש מהאתר: .* · גדרה/);
  assert.match(text, /טלפון: 050-1234567/);
  assert.match(text, /2,600,000 ₪/);
  assert.match(text, /הודעה: מעוניינת בסיור/);
  assert.match(text, /https:\/\/site\.test\/listing\/0f8fad5b/);
  assert.match(text, /wa\.me\/972501234567\?text=/);
  assert.match(leadWhatsApp({name: "א", phone: "1", message: "בקשת הערכת שווי לדירה"}, "https://s"), /בקשת הערכת שווי/);
});

test("WhatsApp alerts: one request per phone through CallMeBot", async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async url => { calls.push(new URL(url)); return new Response("ok"); };
  try {
    assert.equal(await sendWhatsApp({WHATSAPP_ALERTS: "0527504037:key111,0527504034:key222"}, "שלום"), true);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].origin + calls[0].pathname, "https://api.callmebot.com/whatsapp.php");
    assert.equal(calls[0].searchParams.get("phone"), "+972527504037");
    assert.equal(calls[1].searchParams.get("apikey"), "key222");
    assert.equal(calls[0].searchParams.get("text"), "שלום");
  } finally { globalThis.fetch = realFetch; }
});

test("map places: looked up once, cached, and only the place name is sent", async () => {
  const DB = localDatabase();
  const asked = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async url => { asked.push(new URL(url)); return Response.json(url.includes("%D7%9C%D7%95%D7%93") ? [{lat: "31.95", lon: "34.888", type: "town"}] : []); };
  try {
    const get = async query => placeLookup({DB}, new URL(`https://site.test/api/place?${new URLSearchParams(query)}`));
    const first = await get({town: "לוד"});
    assert.equal(first.status, 200);
    assert.deepEqual(await first.json(), {lat: 31.95, lng: 34.888, kind: "town"});
    assert.equal((await get({town: "לוד"})).status, 200);
    assert.equal(asked.length, 1);
    assert.equal(asked[0].searchParams.get("q"), "לוד");
    assert.equal((await get({town: "מקום שלא קיים"})).status, 404);
    assert.equal((await get({town: "מקום שלא קיים"})).status, 404);
    assert.equal(asked.length, 2);
    assert.equal((await get({town: ""})).status, 404);
  } finally { globalThis.fetch = realFetch; DB.close(); }
});
