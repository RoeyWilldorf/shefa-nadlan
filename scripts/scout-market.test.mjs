import assert from "node:assert/strict";
import test from "node:test";
import {snapshotBasis, govBasis, marketCheck, propertyGroup} from "../dist/scout-market.mjs";

const asOf = "2026-09-03";
const rows = n => Array.from({length: n}, (_, i) => ["2026-0" + (1 + i % 8) + "-10", 2000000 + i * 10000, 100, i % 2 ? "אורן" : "צאלה", i, 1, i, i]);
const snapshots = {"gedera-01": {apartments: [...rows(9), ["2022-01-01", 900000, 100, "x", 1, 9, 9, 9], ["2026-05-01", 9000000, 160, "x", 1, 8, 8, 8]], specific: []}, "yavne-01": {apartments: rows(2), specific: []}};
const sale = extra => ({deal: "sale", city: "גדרה", kind: "דירה", rooms: 4, area: 100, street: "אורן", ...extra});

test("similar-size recent deals give a per-m² estimate with its basis", () => {
  const s = snapshotBasis(sale({price: 2040000}), snapshots, asOf);
  assert.equal(s.count, 9); assert.equal(s.perMeter, 20400); assert.equal(s.sameStreet, 4);
  const m = marketCheck(sale({price: 2040000}), {snap: s, asOf});
  assert.equal(m.tone, "near"); assert.match(m.label, /קרוב למחיר השוק/); assert.match(m.basis[0], /9 עסקאות מכר/); assert.match(m.basis[0], /03\.09\.2026/);
});

test("well above the deals is high, and a bit above is flagged", () => {
  const s = snapshotBasis(sale({price: 2600000}), snapshots, asOf);
  assert.equal(marketCheck(sale({price: 2600000}), {snap: s, asOf}).tone, "high");
  assert.equal(marketCheck(sale({price: 2300000}), {snap: s, asOf}).tone, "abit");
  assert.equal(marketCheck(sale({price: 1700000}), {snap: s, asOf}).tone, "low");
});

test("too few deals or no data says so instead of guessing", () => {
  const few = sale({city: "יבנה", price: 2000000});
  const m = marketCheck(few, {snap: snapshotBasis(few, snapshots, asOf), asOf});
  assert.equal(m.tone, "unknown"); assert.match(m.basis[0], /רק 2 עסקאות/);
  const rent = {deal: "rent", city: "גדרה", kind: "דירה", rooms: 4, area: 100, price: 6000};
  assert.equal(snapshotBasis(rent, snapshots, asOf), null);
  assert.equal(marketCheck(rent, {asOf}).tone, "unknown");
  assert.equal(marketCheck(sale({kind: "מגרש", price: 1}), {}).tone, "unknown");
});

test("government room medians are a rough fallback, also for rent", () => {
  const g = (key, price) => ({[key]: price, year: 2026, month: 6});
  const town = {settlementName: "גדרה", trends: {rooms: [{numRooms: 4, hasDeals: 1, graphData: [g("settlementPrice", 6000)]}, {numRooms: "all", hasDeals: 1, graphData: [g("settlementPrice", 5000)]}]}};
  const rent = {deal: "rent", city: "גדרה", kind: "דירה", rooms: 4, area: 100, price: 6500};
  const gov = govBasis(rent, town, null);
  assert.equal(gov.price, 6000); assert.equal(gov.rooms, 4);
  const m = marketCheck(rent, {gov});
  assert.equal(m.tone, "near"); assert.equal(m.rough, true); assert.match(m.label, /השוואה גסה/); assert.match(m.basis[0], /שכר דירה ל-4 חדרים בגדרה/);
  assert.equal(propertyGroup("קוטג׳"), "house");
  assert.equal(govBasis({...rent, rooms: 2}, town, null), null);
  assert.equal(govBasis({...rent, kind: "בית פרטי"}, town, null), null);
  const town2 = {settlementName: "גדרה", trends: {rooms: [{numRooms: 4, hasDeals: 1, graphData: [g("settlementPrice", 2000000)]}, {numRooms: 5, hasDeals: 1, graphData: [g("settlementPrice", 3000000)]}]}};
  assert.equal(govBasis({...rent, deal: "sale", rooms: 4.5, price: 1}, town2, null).price, 2500000);
});

test("office deals and the government median must agree, or there is no verdict", () => {
  const g = (key, price) => ({[key]: price, year: 2026, month: 6});
  const town = p => ({settlementName: "גדרה", trends: {rooms: [{numRooms: 4, hasDeals: 1, graphData: [g("settlementPrice", p)]}]}});
  const l = sale({price: 2040000});
  const snap = snapshotBasis(l, snapshots, asOf);
  const agree = marketCheck(l, {snap, gov: govBasis(l, town(2100000), null), asOf});
  assert.equal(agree.tone, "near"); assert.equal(agree.confirmed, true); assert.match(agree.label, /שני מקורות מסכימים/);
  const clash = marketCheck(l, {snap, gov: govBasis(l, town(1500000), null), asOf});
  assert.equal(clash.tone, "unknown"); assert.match(clash.label, /לא מסכימים/);
});

test("garden, ground-floor, roof and penthouse flats get no automatic verdict", () => {
  for (const extra of [{kind: "דירת גן"}, {kind: "גג/פנטהאוז"}, {kind: "דירה", floor: 0}]) {
    const l = sale({price: 2040000, ...extra});
    const m = marketCheck(l, {snap: snapshotBasis(l, snapshots, asOf), asOf});
    assert.equal(m.tone, "unknown"); assert.match(m.label, /בדיקה נפרדת/);
  }
  const regular = sale({price: 2040000, floor: 3});
  assert.equal(marketCheck(regular, {snap: snapshotBasis(regular, snapshots, asOf), asOf}).tone, "near");
});
