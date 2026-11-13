// Tests for src/evalpool.ts: the signed message, row validation, truth-source
// checks and the upload request. No network, no wallet: a throwaway key signs.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { recoverMessageAddress } from "viem";
import {
  buildMessage, sha256Hex, signSubmission, validateRows, validateJsonl, normalizeText, promptSimilarity,
  parseYamlSubset, checkTruthSource, truthSourceRow, upload, poolStatus, myRows, summariseRows,
  provenanceClass, LIMITS,
} from "../src/evalpool.js";

const INTENT = "WEATHER_FORECAST_GENERAL";
const ok = (extra: Record<string, unknown> = {}) => ({
  prompt: "What is the weather forecast for Nakuru, Kenya over the next 72 hours?",
  chosen: "Nakuru, Kenya: temp_max_c 24.1, temp_min_c 10.3, rain likely.",
  rejected: "Nakuru, Kenya: temp_max_c 38.0, temp_min_c 25.0, dry and clear.",
  ...extra,
});
const codes = (r: { errors: { code: string }[] }) => r.errors.map((e) => e.code);

// ---------------------------------------------------------------- message

test("the message is the five documented lines, no trailing newline", () => {
  const sha = sha256Hex("abc");
  assert.equal(sha, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  const msg = buildMessage({ intent: "CODE_REVIEW_GENERAL", bodySha256: sha, nonce: "n0nce-12345678", chainId: 11155111 });
  assert.equal(
    msg,
    [
      "Telegraph eval-pool submission v1",
      "intent_id: CODE_REVIEW_GENERAL",
      `body_sha256: ${sha}`,
      "nonce: n0nce-12345678",
      "chain_id: 11155111",
    ].join("\n"),
  );
  assert.equal(msg.split("\n").length, 5);
  assert.ok(!msg.endsWith("\n"));
});

test("the signature recovers to the signer and covers the exact body bytes", async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  const body = Buffer.from('{"prompt":"x"}\n'); // trailing newline is part of the hash
  const s = await signSubmission(account, { intent: INTENT, body, nonce: "abcdefgh12345678", chainId: 11155111 });
  assert.equal(s.bodySha256, sha256Hex(body));
  assert.notEqual(s.bodySha256, sha256Hex(body.subarray(0, body.length - 1)));
  assert.equal(await recoverMessageAddress({ message: s.message, signature: s.signature }), account.address);
  assert.equal(s.signature.length, 2 + 65 * 2); // 65-byte hex
});

test("nonce length is enforced", async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  await assert.rejects(signSubmission(account, { intent: INTENT, body: Buffer.from("x"), nonce: "short" }));
  await assert.rejects(signSubmission(account, { intent: INTENT, body: Buffer.from("x"), nonce: "n".repeat(129) }));
});

// -------------------------------------------------------------- validation

test("normalizeText follows the node rule: NFC and collapsed whitespace", () => {
  assert.equal(normalizeText("  a \n\t b  "), "a b");
  assert.equal(normalizeText("é"), "é");
});

test("a good preference pair passes", () => {
  const r = validateRows(INTENT, [ok()]);
  assert.equal(r.ok, true);
  assert.equal(r.byKind.preference_pair, 1);
});

test("length limits: prompt 16-16000, answers 8-32000", () => {
  assert.deepEqual(codes(validateRows(INTENT, [ok({ prompt: "too short" })])), ["too_short"]);
  assert.deepEqual(codes(validateRows(INTENT, [ok({ chosen: "short" })])), ["too_short"]);
  assert.deepEqual(codes(validateRows(INTENT, [ok({ rejected: "x".repeat(32_001) })])), ["too_long"]);
  assert.equal(validateRows(INTENT, [ok({ prompt: "p".repeat(16) })]).ok, true);
  assert.deepEqual(codes(validateRows(INTENT, [ok({ prompt: "p".repeat(LIMITS.promptMax + 1) })])), ["too_long"]);
  // lengths count characters after normalisation: padding does not help
  assert.deepEqual(codes(validateRows(INTENT, [ok({ chosen: "abc          de" })])), ["too_short"]);
});

test("chosen and rejected must differ, even after normalisation", () => {
  assert.deepEqual(codes(validateRows(INTENT, [ok({ rejected: "Nakuru, Kenya:  temp_max_c 24.1, temp_min_c 10.3, rain likely." })])), ["identical_answers"]);
});

test("a preference pair needs rejected; ground_truth does not", () => {
  const { rejected: _r, ...noRejected } = ok();
  assert.deepEqual(codes(validateRows(INTENT, [noRejected])), ["missing_field"]);
  assert.equal(validateRows(INTENT, [{ ...noRejected, label_kind: "ground_truth" }]).ok, true);
  assert.deepEqual(codes(validateRows(INTENT, [{ ...ok(), label_kind: "ground_truth", rejected: ok().chosen }])), ["identical_answers"]);
});

test("unknown label_kind, intent mismatch, NUL and control characters", () => {
  assert.deepEqual(codes(validateRows(INTENT, [ok({ label_kind: "vibes" })])), ["unknown_label_kind"]);
  assert.deepEqual(codes(validateRows(INTENT, [ok({ intent_id: "STORM_ALERT_GENERAL" })])), ["intent_mismatch"]);
  assert.equal(validateRows(INTENT, [ok({ intent_id: INTENT })]).ok, true);
  assert.deepEqual(codes(validateRows(INTENT, [ok({ prompt: "Weather in Nakuru\u0000 next 72 hours?" })])), ["nul_char"]);
  assert.deepEqual(codes(validateRows(INTENT, [ok({ prompt: "Weather in Nakuru\u0007 next 72 hours?" })])), ["control_chars"]);
  assert.equal(validateRows(INTENT, [ok({ prompt: "Weather in Nakuru,\nKenya next 72 hours?" })]).ok, true); // newlines are fine
});

test("one row is at most 64 KiB", () => {
  const big = ok({ chosen: "c".repeat(30_000), rejected: "r".repeat(30_000), prompt: "p".repeat(10_000) });
  assert.deepEqual(codes(validateRows(INTENT, [big])), ["row_too_large"]);
  assert.equal(validateRows(INTENT, [ok()], { lineBytes: [70_000] }).errors[0].code, "row_too_large");
});

test("one prompt once: same normalised prompt is an error", () => {
  const r = validateRows(INTENT, [ok(), ok({ prompt: "  What is the weather forecast for Nakuru,   Kenya over the next 72 hours? " })]);
  assert.deepEqual(codes(r), ["duplicate_case"]);
  assert.equal(r.errors[0].row, 2);
});

test("near-duplicate prompts are flagged as warnings, distinct ones are not", () => {
  const a = ok({ prompt: "What is the weather forecast for Nakuru, Kenya over the next 72 hours?" });
  const b = ok({ prompt: "What is the weather forecast for Ludhiana, India over the next 72 hours?" });
  const c = ok({ prompt: "I am spraying maize on Friday: will rain, wind or heat stop me in Des Moines, Iowa this week?" });
  assert.ok(promptSimilarity(a.prompt, b.prompt) > 0.8);
  assert.ok(promptSimilarity(a.prompt, c.prompt) < 0.5);
  const r = validateRows(INTENT, [a, b, c], { skipSimilarity: false });
  assert.equal(r.ok, true); // warnings do not block
  assert.ok(r.mostSimilar && r.mostSimilar.similarity > 0.8);
  assert.equal(validateRows(INTENT, [a, c]).warnings.length, 0);
});

test("provenance: http(s) URL is attested, model kinds are always unverified", () => {
  assert.equal(provenanceClass({ source_kind: "public_api", source_url: "https://api.open-meteo.com/v1/forecast?x=1" }), "attested");
  assert.equal(provenanceClass({ source_kind: "llm", source_url: "https://example.com" }), "unverified");
  assert.equal(provenanceClass({ source_kind: "human" }), "unverified");
  const r = validateRows(INTENT, [ok({ provenance: { source_kind: "generated", source_url: "https://x.org" } })]);
  assert.equal(r.warnings[0].code, "unverified");
});

test("validateJsonl reports bad JSON lines and counts rows", () => {
  const text = JSON.stringify(ok()) + "\n{not json}\n\n" + JSON.stringify(ok({ prompt: "Will it freeze in Lincoln, Nebraska tonight, and how hard?" })) + "\n";
  const r = validateJsonl(INTENT, text);
  assert.equal(r.rows, 3);
  assert.deepEqual(codes(r), ["invalid_json"]);
});

// ------------------------------------------------------------ truth sources

const DOCS_ROW_YAML = "version: '1'\nkind: miner\nid: 0\nslug: truth-frankfurter-ecb\nname: Frankfurter\nbase_url: https://api.frankfurter.app\nauth: {type: none}\nendpoints:\n- {path: /latest, external_path: /latest?from=USD, method: GET, description: Latest rate, intents: [FX_NOW], params: {query: {required: [{name: to, type: string, intents: ['*']}]}}}\n";

const BLOCK_YAML = `# a comment
version: '1'
kind: miner
id: 0
slug: truth-open-meteo-current
protocol: generic
name: Open-Meteo current
description: >
  Free, public, no-key API.
  Second line.
base_url: https://api.open-meteo.com
auth:
  type: none
endpoints:
- path: /current
  external_path: /v1/forecast?current=temperature_2m
  method: GET
  description: Current temperature. USE THIS for WEATHER_CHECK_TEMPERATURE. # trailing comment
  intents:
  - WEATHER_CHECK_TEMPERATURE
  params:
    query:
      required:
      - name: latitude
        type: number
        intents:
        - '*'
        description: "Latitude, -90 to 90: e.g. London 51.5"
semantics:
  supported_intents:
  - WEATHER_CHECK_TEMPERATURE
`;

test("the YAML subset parser reads flow style and block style", () => {
  const flow = parseYamlSubset(DOCS_ROW_YAML) as any;
  assert.equal(flow.slug, "truth-frankfurter-ecb");
  assert.deepEqual(flow.auth, { type: "none" });
  assert.deepEqual(flow.endpoints[0].intents, ["FX_NOW"]);
  assert.equal(flow.endpoints[0].params.query.required[0].intents[0], "*");

  const block = parseYamlSubset(BLOCK_YAML) as any;
  assert.equal(block.version, "1");
  assert.equal(block.id, 0);
  assert.equal(block.description, "Free, public, no-key API. Second line.\n");
  assert.equal(block.endpoints[0].external_path, "/v1/forecast?current=temperature_2m");
  assert.equal(block.endpoints[0].description, "Current temperature. USE THIS for WEATHER_CHECK_TEMPERATURE.");
  assert.deepEqual(block.endpoints[0].intents, ["WEATHER_CHECK_TEMPERATURE"]);
  assert.equal(block.endpoints[0].params.query.required[0].description, "Latitude, -90 to 90: e.g. London 51.5");
  assert.deepEqual(block.semantics.supported_intents, ["WEATHER_CHECK_TEMPERATURE"]);
});

test("a well-formed truth source passes the closed-schema check", () => {
  assert.deepEqual(checkTruthSource("FX_NOW", DOCS_ROW_YAML), []);
  assert.deepEqual(checkTruthSource("WEATHER_CHECK_TEMPERATURE", BLOCK_YAML), []);
  // the same, as a JSON object
  assert.deepEqual(checkTruthSource("WEATHER_CHECK_TEMPERATURE", parseYamlSubset(BLOCK_YAML)), []);
});

test("truth-source failures use the node's reason codes", () => {
  const code = (intent: string, src: string) => checkTruthSource(intent, src).map((i) => i.code);
  assert.ok(code("CRYPTO_PRICE_BTC", BLOCK_YAML).includes("source_no_endpoint"));
  assert.ok(code("WEATHER_CHECK_TEMPERATURE", BLOCK_YAML.replace("type: none", "type: bearer")).includes("source_auth_unsupported"));
  assert.ok(code("WEATHER_CHECK_TEMPERATURE", BLOCK_YAML.replace("https://api.open-meteo.com", "http://api.open-meteo.com")).includes("source_url_rejected"));
  assert.ok(code("WEATHER_CHECK_TEMPERATURE", BLOCK_YAML.replace("https://api.open-meteo.com", "https://localhost")).includes("source_url_rejected"));
  assert.ok(code("WEATHER_CHECK_TEMPERATURE", BLOCK_YAML.replace("https://api.open-meteo.com", "https://10.0.0.5")).includes("source_url_rejected"));
  assert.ok(code("WEATHER_CHECK_TEMPERATURE", BLOCK_YAML.replace("/v1/forecast?current=temperature_2m", "https://api.open-meteo.com/v1/forecast")).includes("source_url_rejected"));
  assert.ok(code("WEATHER_CHECK_TEMPERATURE", "version: '1'\nkind: miner\nid: 1\nslug: x\nname: x\nbase_url: https://a.org\nbogus: 1\nendpoints: []\n").includes("source_unparseable"));
  const extraEndpointKey = BLOCK_YAML.replace("  method: GET\n", "  method: GET\n  input_schema:\n    type: object\n");
  assert.ok(checkTruthSource("WEATHER_CHECK_TEMPERATURE", extraEndpointKey).some((i) => /Additional property input_schema/.test(i.message)));
  assert.ok(code("WEATHER_CHECK_TEMPERATURE", "x".repeat(LIMITS.sourceBytes + 1)).length > 0);
});

test("truth_source rows: shape rules and the jq-equivalent row", () => {
  const row = truthSourceRow(BLOCK_YAML);
  assert.deepEqual(Object.keys(row), ["label_kind", "source"]);
  assert.equal(JSON.parse(JSON.stringify(row)).source, BLOCK_YAML);
  assert.equal(validateRows("WEATHER_CHECK_TEMPERATURE", [row]).ok, true);
  assert.deepEqual(codes(validateRows("WEATHER_CHECK_TEMPERATURE", [{ ...row, prompt: "hello there, this is a prompt" }])), ["bad_truth_source"]);
  assert.deepEqual(codes(validateRows("WEATHER_CHECK_TEMPERATURE", [{ label_kind: "truth_source" }])), ["bad_truth_source"]);
  assert.deepEqual(codes(validateRows(INTENT, [ok({ source: "version: '1'" })])), ["bad_source_field"]);
});

// ------------------------------------------------------------------ the node

function tmpFile(content: string | Buffer): string {
  const dir = mkdtempSync(join(tmpdir(), "evalpool-test-"));
  const f = join(dir, "rows.jsonl");
  writeFileSync(f, content);
  return f;
}

test("upload sends the exact file bytes with a verifiable signature", async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  const file = tmpFile(JSON.stringify(ok()) + "\n");
  const calls: { url: string; init: any }[] = [];
  const fetchImpl = (async (url: string, init: any) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ received: 1, accepted: 1, duplicate: 0, rejected: 0, state_counts: { eligible: 1 } }), { status: 200 });
  }) as unknown as typeof fetch;

  const r = await upload(INTENT, file, { signer: account, fetchImpl, nodeUrl: "http://node.test/", nonce: "fixed-nonce-12345" });
  assert.equal(r.sent, true);
  assert.equal(r.status, 200);
  assert.equal(r.response.accepted, 1);
  assert.equal(calls.length, 1);
  const { url, init } = calls[0];
  assert.equal(url, `http://node.test/api/evalpool/submissions?intent_id=${INTENT}&submitter=${account.address}`);
  assert.equal(init.method, "POST");
  assert.equal(init.headers["Content-Type"], "application/x-ndjson");
  assert.equal(init.headers["X-Evalpool-Nonce"], "fixed-nonce-12345");
  assert.equal(sha256Hex(init.body), r.sha256); // body is the file, byte for byte
  const expected = buildMessage({ intent: INTENT, bodySha256: sha256Hex(init.body), nonce: "fixed-nonce-12345", chainId: 11155111 });
  assert.equal(r.message, expected);
  assert.equal(await recoverMessageAddress({ message: expected, signature: init.headers["X-Evalpool-Signature"] }), account.address);
});

test("upload --dry-run and local errors never reach the network", async () => {
  const fetchImpl = (async () => { throw new Error("network used"); }) as unknown as typeof fetch;
  const good = tmpFile(JSON.stringify(ok()) + "\n");
  const dry = await upload(INTENT, good, { dryRun: true, fetchImpl });
  assert.equal(dry.sent, false);
  assert.equal(dry.validation.ok, true);
  assert.match(dry.message!, /^Telegraph eval-pool submission v1\nintent_id: WEATHER_FORECAST_GENERAL\nbody_sha256: [0-9a-f]{64}\n/);

  const bad = tmpFile(JSON.stringify(ok({ chosen: "x" })) + "\n");
  const account = privateKeyToAccount(generatePrivateKey());
  const r = await upload(INTENT, bad, { signer: account, fetchImpl });
  assert.equal(r.sent, false);
  assert.equal(r.validation.ok, false);
});

test("poolStatus and myRows (with paging) read the documented endpoints", async () => {
  const seen: string[] = [];
  const mk = (n: number, status: string, reason?: string) => Array.from({ length: n }, (_, i) => ({ intent_id: INTENT, row_hash: `h${i}`, status, reason_code: reason }));
  const fetchImpl = (async (url: string) => {
    seen.push(url);
    if (url.includes("/status")) return new Response(JSON.stringify({ intent_id: INTENT, by_state: { eligible: 2 }, submitters: 1, eligible_submitters: 1, min_submitters: 5, counts: [], snapshot: null, active_snapshot: null, current_epoch: 9 }));
    const offset = Number(new URL(url).searchParams.get("offset"));
    const rows = offset === 0 ? mk(500, "eligible") : mk(3, "rejected", "near_duplicate");
    return new Response(JSON.stringify({ count: rows.length, rows }));
  }) as unknown as typeof fetch;
  const st = await poolStatus(INTENT, "http://node.test", fetchImpl);
  assert.equal(st.min_submitters, 5);
  assert.match(seen[0], /\/api\/evalpool\/status\?intent_id=WEATHER_FORECAST_GENERAL$/);
  const rows = await myRows(INTENT, { submitter: "0xabc", nodeUrl: "http://node.test", fetchImpl });
  assert.equal(rows.length, 503);
  assert.deepEqual(summariseRows(rows), { eligible: 500, "rejected/near_duplicate": 3 });
  assert.match(seen[1], /submissions\/mine\?submitter=0xabc&intent_id=WEATHER_FORECAST_GENERAL&limit=500&offset=0/);
});

// ------------------------------------------------------------ generators

import {
  windowStats, stormRisk, riskLevel, conditionText, shiftForecast, shiftStorm, forecastAnswer, stormAnswer,
  forecastText, stormText, FORECAST_TEMPLATES, STORM_TEMPLATES, LOCATIONS, type Hourly,
} from "../scripts/evalpool-build-weather.js";
import { compositeStats, ndviClass, direction, answerText, PLACES } from "../scripts/evalpool-build-satellite.js";
import { cleanDescription, usableDescription, fileUrl, pageUrl } from "../scripts/evalpool-build-captions.js";
import { assignPrompts, seeded } from "../src/evalpool.js";

function hourly(n: number, f: (i: number) => Partial<Record<keyof Omit<Hourly, "time">, number | null>>): Hourly {
  const h: Hourly = { time: [], temperature_2m: [], precipitation: [], precipitation_probability: [], wind_speed_10m: [], wind_gusts_10m: [], weather_code: [] };
  for (let i = 0; i < n; i++) {
    const v = f(i);
    h.time.push(`2026-11-12T${String(i % 24).padStart(2, "0")}:00`);
    h.temperature_2m.push(v.temperature_2m ?? 15);
    h.precipitation.push(v.precipitation ?? 0);
    h.precipitation_probability.push(v.precipitation_probability === undefined ? 0 : v.precipitation_probability);
    h.wind_speed_10m.push(v.wind_speed_10m ?? 10);
    h.wind_gusts_10m.push(v.wind_gusts_10m ?? 20);
    h.weather_code.push(v.weather_code ?? 3);
  }
  return h;
}

test("windowStats takes the first w hours and summarises them", () => {
  const h = hourly(72, (i) => ({
    temperature_2m: i === 5 ? 31.04 : i === 9 ? -2.26 : 15,
    precipitation: i === 6 ? 2.5 : i === 7 ? 1.25 : 0,
    precipitation_probability: i === 6 ? 80 : null,
    wind_speed_10m: i === 8 ? 33.4 : 10,
    wind_gusts_10m: i === 8 ? 61.6 : 20,
    weather_code: i < 24 ? (i % 3 === 0 ? 61 : 80) : 3,
    ...(i >= 30 ? { temperature_2m: 99, precipitation: 50 } : {}), // outside a 24 h window, must be ignored
  }));
  const s = windowStats(h, 24);
  assert.equal(s.w, 24);
  assert.equal(s.tmax, 31);
  assert.equal(s.tmin, -2.3);
  assert.equal(s.precipMm, 3.8); // 3.75 rounds to 3.8
  assert.equal(s.precipProb, 80);
  assert.equal(s.wind, 33);
  assert.equal(s.gust, 62);
  assert.equal(s.maxHourlyMm, 2.5);
  assert.equal(s.code, 80); // 16 hours of 80 against 8 of 61
  assert.throws(() => windowStats(hourly(10, () => ({})), 24));
});

test("modal weather code: ties go to the more significant code; thunderstorm hours are flagged", () => {
  const tie = windowStats(hourly(24, (i) => ({ weather_code: i % 2 === 0 ? 3 : 63 })), 24);
  assert.equal(tie.code, 63);
  const t = windowStats(hourly(24, (i) => ({ weather_code: i < 4 ? 95 : 1 })), 24);
  assert.equal(t.thunderHours, 4);
  assert.equal(conditionText(t.code, t.thunderHours), "mainly clear, thunderstorms likely");
  assert.equal(conditionText(95, 6), "thunderstorm");
});

test("storm risk follows the stated rule", () => {
  const base = { gust: 0, precipMm: 0, maxHourlyMm: 0, thunderHours: 0 };
  assert.deepEqual(stormRisk(base), { score: 0, level: "LOW" });
  assert.equal(stormRisk({ ...base, gust: 30 }).score, 0);
  assert.equal(stormRisk({ ...base, gust: 120 }).score, 1);
  assert.equal(stormRisk({ ...base, gust: 120 }).level, "SEVERE");
  assert.equal(stormRisk({ ...base, gust: 75 }).score, 0.5);
  assert.equal(stormRisk({ ...base, precipMm: 100 }).score, 1);
  assert.equal(stormRisk({ ...base, maxHourlyMm: 12.5 }).score, 0.5);
  assert.equal(stormRisk({ ...base, thunderHours: 4 }).score, 0.45); // 0.25 + 4 x 0.05
  assert.equal(stormRisk({ ...base, thunderHours: 20 }).score, 0.6); // capped
  assert.deepEqual([0.24, 0.25, 0.49, 0.5, 0.74, 0.75].map(riskLevel), ["LOW", "MODERATE", "MODERATE", "HIGH", "HIGH", "SEVERE"]);
});

test("mechanically wrong forecasts are clearly worse but believable", () => {
  const loc = LOCATIONS[0];
  const dry = windowStats(hourly(48, () => ({ temperature_2m: 12, precipitation: 0 })), 48);
  const wet = windowStats(hourly(48, (i) => ({ temperature_2m: 30, precipitation: i === 3 ? 12 : 0, precipitation_probability: 90 })), 48);
  for (let seed = 1; seed <= 40; seed++) {
    for (const s of [dry, wet]) {
      const real = forecastAnswer(s);
      const bad = shiftForecast(real, seeded(seed));
      const off = Math.abs(bad.tmax - real.tmax);
      assert.ok(off >= 8 && off <= 15.05, `offset ${off}`);
      assert.ok(bad.tmax <= 44.05 && bad.tmin >= -35.05);
      assert.equal(bad.precipMm >= 1, real.precipMm < 1); // wet <-> dry
      assert.notEqual(forecastText(loc, s, bad), forecastText(loc, s, real));
    }
  }
  const calm = stormAnswer(windowStats(hourly(24, () => ({})), 24));
  const rough = stormAnswer(windowStats(hourly(24, () => ({ wind_gusts_10m: 110 })), 24));
  assert.equal(calm.level, "LOW");
  for (let seed = 1; seed <= 30; seed++) {
    assert.equal(shiftStorm(calm, seeded(seed)).level, "HIGH");
    assert.equal(shiftStorm(rough, seeded(seed)).level, "LOW");
  }
  assert.match(stormText(loc, windowStats(hourly(24, () => ({})), 24), calm), /risk_level LOW, risk_score 0\.00, peak_gust_kmh 20, precipitation_mm 0\./);
});

test("answers use the intent's own field names", () => {
  const s = windowStats(hourly(24, () => ({})), 24);
  const f = forecastText(LOCATIONS[0], s, forecastAnswer(s));
  for (const field of ["temp_max_c", "temp_min_c", "precipitation_probability_pct", "condition"]) assert.ok(f.includes(field), field);
  const st = stormText(LOCATIONS[0], s, stormAnswer(s));
  for (const field of ["risk_level", "risk_score", "peak_gust_kmh", "precipitation_mm", "window"]) assert.ok(st.includes(field), field);
});

test("the place list is large, spread out and unique", () => {
  assert.ok(LOCATIONS.length >= 60);
  assert.equal(new Set(LOCATIONS.map((l) => `${l.city}|${l.country}`)).size, LOCATIONS.length);
  assert.ok(new Set(LOCATIONS.map((l) => l.country)).size >= 35);
  assert.ok(new Set(LOCATIONS.map((l) => l.climate)).size >= 8);
  for (const l of LOCATIONS) assert.ok(Math.abs(l.lat) <= 90 && Math.abs(l.lon) <= 180);
});

test("assignPrompts spreads phrasings so prompts that differ only by city are rare", () => {
  const ctxs = LOCATIONS.slice(0, 40).map((l, i) => ({ city: l.city, country: l.country, crop: l.crop, w: [24, 48, 72, 120, 168][i % 5] }));
  for (const templates of [FORECAST_TEMPLATES, STORM_TEMPLATES]) {
    const a = assignPrompts(templates, ctxs, seeded(7));
    const b = assignPrompts(templates, ctxs, seeded(7));
    assert.deepEqual(a, b); // seeded, so reproducible
    assert.equal(new Set(a).size, a.length);
    const r = validateRows(INTENT, a.map((p) => ({ prompt: p, chosen: "x".repeat(20), rejected: "y".repeat(20) })));
    assert.equal(r.ok, true);
    assert.ok(r.mostSimilar!.similarity < 0.85, `most similar ${r.mostSimilar!.similarity}`);
  }
});

test("MODIS composites: fill values are ignored, NDVI is scaled, classes and directions follow the rules", () => {
  const c = compositeStats([{ calendar_date: "2026-10-16", data: [2508, -3000, 3000, 12000, -2000] }]);
  assert.deepEqual(c, [{ date: "2026-10-16", ndvi: 0.275, pixels: 2 }]);
  assert.deepEqual([0.05, 0.1, 0.24, 0.3, 0.5, 0.7, 0.9].map(ndviClass), [
    "bare or non-vegetated", "sparse vegetation", "sparse vegetation", "low-to-moderate vigour", "moderate-to-good vigour", "dense, healthy canopy", "very dense canopy",
  ]);
  assert.deepEqual([0.03, -0.03, 0.029, -0.029, 0].map((d) => direction(d)), ["rising", "falling", "stable", "stable", "stable"]);
  assert.equal(direction(0.04, 0.05), "stable");
  const dates = ["2026-08-29", "2026-09-14", "2026-09-30", "2026-10-16"];
  const t = answerText("trend4", PLACES[0], dates, [0.64, 0.468, 0.38, 0.322], 81);
  assert.match(t, /capture_date 2026-10-16/);
  assert.match(t, /Net change -0\.318/);
  assert.match(t, /vigour is falling over the last four composites/);
  assert.match(answerText("trend1", PLACES[0], dates, [0.64, 0.468, 0.38, 0.322], 81), /0\.322 on 2026-10-16 against 0\.380 on 2026-09-30 \(-0\.058/);
});

test("Commons descriptions: cleaned, and only caption-like text is kept", () => {
  assert.equal(cleanDescription('A <i><a href="https://x.org">Hemileia</a> infection</i> &amp; rust&nbsp;on leaves.<br/>Done'), "A Hemileia infection & rust on leaves. Done");
  assert.equal(usableDescription("Lesions caused by Cercospora fungi on the leaves of eggplant in the field."), true);
  assert.equal(usableDescription("Coffee leaves showing signs of Hemileia vastatrix infection"), true);
  for (const bad of [
    "Rust", // too short
    "Fig. 2 Leaf symptoms of rust on wheat leaves in the field (bar = 1 cm)",
    "Photo by John Smith, credit must be given to the United Soybean Board on the leaf",
    "Aardappelschurft op de aardappel in het veld, een foto van de boer",
    "I think this lemon is weird, it was left on a table and the seeds sprouted",
    "Genome organization of a rice virus and its relatives, with the nucleotide positions of leaf genes",
    "Rust_on_garlic_plants.jpg is a photograph of rust on the leaves of garlic",
    "x ".repeat(120),
  ]) assert.equal(usableDescription(bad), false, bad);
  assert.equal(usableDescription("Stem rust on tall fescue leaves in the field", "File:Stem rust on tall fescue leaves in the field.jpg"), false); // just the file name again
  assert.equal(fileUrl("https://upload.wikimedia.org/a/b/X.jpg?utm_source=c"), "https://upload.wikimedia.org/a/b/X.jpg");
  assert.equal(pageUrl("File:Coffee leaves, rust.jpg"), "https://commons.wikimedia.org/wiki/File:Coffee_leaves%2C_rust.jpg");
});
