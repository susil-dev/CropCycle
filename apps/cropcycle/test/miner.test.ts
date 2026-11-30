import { test } from "node:test";
import assert from "node:assert/strict";
import { gdeltQuery, MinerError, news, resolvePlace, windowDays } from "../miner/core.js";

test("gdeltQuery: the plan stage's OR list keeps each topic and the country, drops month and year", () => {
  assert.equal(
    gdeltQuery("locust swarm OR armyworm OR crop pest outbreak OR crop disease outbreak Kenya November 2026"),
    '("locust swarm" OR armyworm OR "crop pest" OR "crop disease") Kenya',
  );
});

test("gdeltQuery: the monitor stage's sentence becomes pests OR'd plus the country", () => {
  assert.equal(gdeltQuery("Recent news of fall armyworm or aphids outbreaks on maize in Kenya"), '("fall armyworm" OR aphids) Kenya');
});

test("gdeltQuery: a query already in GDELT syntax is left alone", () => {
  assert.equal(gdeltQuery('("fall armyworm" OR aphids) Kenya'), '("fall armyworm" OR aphids) Kenya');
});

test("gdeltQuery: a single topic with no boolean", () => {
  assert.equal(gdeltQuery("armyworm Kenya"), "armyworm Kenya");
  assert.equal(gdeltQuery("What is the latest news on the Federal Reserve?"), "Federal Reserve");
});

test("gdeltQuery: empty or stopword-only queries are a 400", () => {
  assert.throws(() => gdeltQuery("   "), (e: unknown) => e instanceof MinerError && e.status === 400);
  assert.throws(() => gdeltQuery("the latest news"), (e: unknown) => e instanceof MinerError && e.status === 400);
});

test("windowDays: 24 h is one day, 240 h ten, capped at 16, junk is one", () => {
  assert.equal(windowDays(undefined), 1);
  assert.equal(windowDays("24"), 1);
  assert.equal(windowDays(25), 2);
  assert.equal(windowDays(240), 10);
  assert.equal(windowDays(1000), 16);
  assert.equal(windowDays("abc"), 1);
  assert.equal(windowDays(-5), 1);
});

const geo = (results: unknown[]) => (async () => new Response(JSON.stringify({ results }))) as unknown as typeof fetch;

test("resolvePlace: coordinates need no lookup and are range-checked", async () => {
  assert.deepEqual(await resolvePlace("-0.28,36.07", geo([])), { lat: -0.28, lon: 36.07, label: "-0.28,36.07" });
  await assert.rejects(resolvePlace("95,10", geo([])), (e: unknown) => e instanceof MinerError && e.status === 400);
});

test("resolvePlace: the country after the comma picks among same-named places", async () => {
  const f = geo([
    { name: "Nakuru", admin1: "Somewhere", country: "Elsewhere", country_code: "XX", latitude: 1, longitude: 2 },
    { name: "Nakuru", admin1: "Nakuru", country: "Kenya", country_code: "KE", latitude: -0.28, longitude: 36.07 },
  ]);
  assert.deepEqual(await resolvePlace("Nakuru, Kenya", f), { lat: -0.28, lon: 36.07, label: "Nakuru, Kenya" });
});

test("resolvePlace: an unknown place is a 404, not a guess", async () => {
  await assert.rejects(resolvePlace("Nowhereville", geo([])), (e: unknown) => e instanceof MinerError && e.status === 404);
});

test("news: GDELT's rate-limit text is retried once, then mapped to the intent's fields", async () => {
  let calls = 0;
  const f = (async () => {
    calls++;
    if (calls === 1) return new Response("Please limit requests to one every 5 seconds");
    return new Response(JSON.stringify({ articles: [{ title: "Armyworm spreads in Rift Valley", domain: "example.com", seendate: "20261128", url: "https://example.com/a" }] }));
  }) as unknown as typeof fetch;
  const out = await news("armyworm Kenya", f);
  assert.equal(calls, 2);
  assert.equal(out.result_count, 1);
  assert.deepEqual(out.sources, ["https://example.com/a"]);
  assert.equal(out.summary, "Armyworm spreads in Rift Valley");
});

test("news: a GDELT query error is a 422 so the caller is not charged", async () => {
  const f = (async () => new Response("Queries containing OR'd terms must be surrounded by ().")) as unknown as typeof fetch;
  await assert.rejects(news("armyworm Kenya", f), (e: unknown) => e instanceof MinerError && e.status === 422);
});
