// HTTP API and dashboard for CropCycle (plain node:http, no framework).
// `npm run serve`, then open http://localhost:8787
//
// The server also runs the once-a-day job: at start-up and then every hour it
// runs runDaily() for any farm that has no weather_log row for today.

import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { appRoot, config } from "./config.js";
import { crops, diseases, markets } from "./data/index.js";
import { addFarm, db, getFarm, latestReport, listAlerts, listFarms, listReports, updateFarm } from "./db.js";
import { isCountryCode, isCurrencyCode, isRealDate, sowingDateProblem, todayUtc } from "./dates.js";
import { assertPublicUrl, sniffMime } from "./vision/image.js";
import { payingStatus, telegraph } from "./gateway.js";

const publicDir = resolve(appRoot, "public");
const uploadDir = resolve(appRoot, "data/uploads");
const MAX_BODY = 12 * 1024 * 1024; // 12 MB, enough for a phone photo

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

// One long-running stage call per farm at a time, so a double click cannot pay twice.
const busy = new Set<string>();
async function exclusive<T>(key: string, fn: () => Promise<T>): Promise<T> {
  if (busy.has(key)) throw new HttpError(409, "this is already running for this farm; wait for it to finish");
  busy.add(key);
  try {
    return await fn();
  } finally {
    busy.delete(key);
  }
}

async function route(req: IncomingMessage, res: ServerResponse, url: URL): Promise<unknown> {
  const p = url.pathname;
  const m = req.method || "GET";

  if (p === "/api/status" && m === "GET") {
    const [epoch, balances] = await Promise.all([
      telegraph().epoch().catch(() => null),
      import("./wallet.js").then((w) => w.walletBalances()).catch(() => undefined),
    ]);
    const totals = db().prepare("SELECT mode, COUNT(*) n, COALESCE(SUM(cost_usd),0) usd FROM asks GROUP BY mode").all();
    return { node: config.nodeUrl, chain_id: config.chainId, paying: payingStatus(), wallet: balances ?? null, epoch, totals, rule_db: { crops: crops.length, diseases: diseases.length, markets: markets.length } };
  }

  if (p === "/api/crops" && m === "GET") return crops.map((c) => ({ id: c.id, name: c.name, category: c.category, shipping: c.shipping }));

  if (p === "/api/farms" && m === "GET") return listFarms();

  if (p === "/api/farms" && m === "POST") {
    const b = await json(req);
    // Number("") and Number(null) are 0, which would silently put a farm at 0,0.
    // Plain decimal numbers only: Number("0x10") is 16 and Number("1e1") is 10.
    const coord = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && /^\s*-?\d+(\.\d+)?\s*$/.test(v) ? Number(v) : NaN);
    const lat = coord(b.lat);
    const lon = coord(b.lon);
    if (!b.name || typeof b.name !== "string") throw new HttpError(400, "name is required");
    if (!Number.isFinite(lat) || Math.abs(lat) > 90) throw new HttpError(400, "lat must be a number between -90 and 90");
    if (!Number.isFinite(lon) || Math.abs(lon) > 180) throw new HttpError(400, "lon must be a number between -180 and 180");
    if (!isCountryCode(b.country)) throw new HttpError(400, "country must be a 2-letter ISO country code, e.g. IN");
    if (!isCurrencyCode(b.currency)) throw new HttpError(400, "currency must be a 3-letter ISO currency code, e.g. INR");
    if (b.previous_crop && !crops.some((c) => c.id === b.previous_crop)) throw new HttpError(400, `unknown previous_crop "${b.previous_crop}"`);
    return addFarm({
      name: b.name.slice(0, 80),
      location: String(b.location || `${lat},${lon}`).slice(0, 120),
      lat,
      lon,
      country: String(b.country).toUpperCase(),
      currency: String(b.currency).toUpperCase(),
      area_ha: Number(b.area_ha) > 0 ? Number(b.area_ha) : 1,
      port: b.port ? String(b.port).slice(0, 60) : undefined,
      previous_crop: b.previous_crop || undefined,
      irrigated: b.irrigated === "yes" || b.irrigated === true ? true : b.irrigated === "no" || b.irrigated === false ? false : undefined,
    });
  }

  const fm = p.match(/^\/api\/farms\/(\d+)(?:\/(\w+))?$/);
  if (fm) {
    const farm = getFarm(Number(fm[1]));
    if (!farm) throw new HttpError(404, `no farm ${fm[1]}`);
    const action = fm[2];

    if (!action && m === "GET") {
      return {
        farm,
        plan: latestReport(farm.id, "plan") ?? null,
        daily: latestReport(farm.id, "daily") ?? null,
        sell: latestReport(farm.id, "sell") ?? null,
        photos: listReports(farm.id, "photo", 6),
        alerts: listAlerts(farm.id, 30),
        weather_log: db().prepare("SELECT date, temp_c, temp_max_c, temp_min_c, precip_mm, humidity_pct, wind_kmh, storm_risk, storm_level, aqi, gdd FROM weather_log WHERE farm_id = ? ORDER BY date DESC LIMIT 60").all(farm.id),
      };
    }

    if (action === "plan" && m === "POST") {
      const b = await json(req);
      if (b.season_start != null && b.season_start !== "" && !isRealDate(b.season_start)) throw new HttpError(400, `season_start "${String(b.season_start)}" is not a real calendar date; use YYYY-MM-DD`);
      const plan = await import("./stages/plan.js");
      const startProblem = b.season_start ? (plan as { validateSeasonStart?: (s: string) => string | undefined }).validateSeasonStart?.(b.season_start) : undefined;
      if (startProblem) throw new HttpError(400, startProblem);
      const { runPlan } = plan;
      return exclusive(`plan:${farm.id}`, () => runPlan(farm.id, { season_start: b.season_start || undefined }));
    }

    if (action === "sow" && m === "POST") {
      const b = await json(req);
      if (!crops.some((c) => c.id === b.crop)) throw new HttpError(400, `unknown crop "${b.crop}"`);
      const date = b.sown_on || todayUtc();
      const problem = sowingDateProblem(date);
      if (problem) throw new HttpError(400, problem);
      return updateFarm(farm.id, { previous_crop: farm.current_crop ?? farm.previous_crop, current_crop: b.crop, sown_on: date });
    }

    if (action === "daily" && m === "POST") {
      const { runDaily } = await import("./stages/monitor.js");
      return exclusive(`daily:${farm.id}`, () => runDaily(farm.id));
    }

    if (action === "sell" && m === "POST") {
      const b = await json(req);
      const qty = Number(b.quantity_kg);
      if (!crops.some((c) => c.id === b.crop)) throw new HttpError(400, `unknown crop "${b.crop}"`);
      if (!(qty > 0) || qty > 1e9) throw new HttpError(400, "quantity_kg must be a positive number");
      const { runSell } = await import("./stages/sell.js");
      return exclusive(`sell:${farm.id}`, () => runSell(farm.id, { crop: b.crop, quantity_kg: qty }));
    }

    if (action === "photo" && m === "POST") {
      const { analyzePhoto } = await import("./stages/monitor.js");
      const type = String(req.headers["content-type"] || "");
      let image: string;
      if (type.startsWith("image/")) {
        const ext = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" }[type.split(";")[0]!.trim()];
        if (!ext) throw new HttpError(415, "send a JPEG, PNG or WebP image");
        const bytes = await raw(req);
        if (bytes.length < 100) throw new HttpError(400, "the image is empty");
        // Check the bytes are really an image of the declared type before anything is saved.
        const sniffed = sniffMime(bytes);
        if (!sniffed || sniffed === "image/gif") throw new HttpError(415, "that file is not a JPEG, PNG or WebP image");
        if (sniffed !== type.split(";")[0]!.trim()) throw new HttpError(415, `the file is ${sniffed}, not ${type.split(";")[0]!.trim()}`);
        mkdirSync(uploadDir, { recursive: true });
        image = join(uploadDir, `farm${farm.id}-${Date.now()}${ext}`);
        writeFileSync(image, bytes);
      } else {
        const b = await json(req);
        if (!/^https:\/\/\S+$/.test(String(b.image_url || ""))) throw new HttpError(400, "send an image file, or JSON {image_url} with an https URL");
        try {
          await assertPublicUrl(b.image_url);
        } catch (e) {
          throw new HttpError(400, e instanceof Error ? e.message : "image URL refused");
        }
        image = b.image_url;
      }
      const crop = url.searchParams.get("crop") || undefined;
      if (crop && !crops.some((c) => c.id === crop)) throw new HttpError(400, `unknown crop "${crop}"`);
      return exclusive(`photo:${farm.id}`, () => analyzePhoto(farm.id, image, { crop }));
    }
  }

  if (p === "/api/ledger" && m === "GET") {
    const rawLimit = url.searchParams.get("limit");
    const limit = rawLimit == null ? 100 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new HttpError(400, "limit must be a whole number from 1 to 500");
    const farmId = url.searchParams.get("farm");
    if (farmId != null && !/^\d+$/.test(farmId)) throw new HttpError(400, "farm must be a farm id");
    const rows = db()
      .prepare(`SELECT * FROM asks ${farmId ? "WHERE farm_id = ?" : ""} ORDER BY id DESC LIMIT ?`)
      .all(...(farmId ? [Number(farmId), limit] : [limit])) as any[];
    return rows.map((r) => ({ ...r, params: JSON.parse(r.params), value: JSON.parse(r.value), field_status: r.field_status ? JSON.parse(r.field_status) : null, receipt: r.receipt ? JSON.parse(r.receipt) : null, trusted: !!r.trusted }));
  }

  // Lets a reviewer re-fetch the data behind a paid call straight from the node.
  const sm = p.match(/^\/api\/signal\/(0x[0-9a-fA-F]+)$/);
  if (sm && m === "GET") {
    try {
      return await telegraph().signal(sm[1]!);
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 404 || status === 400) throw new HttpError(404, `the node has no signal ${sm[1]}`);
      throw new HttpError(502, `the Telegraph node did not answer: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  if (p.startsWith("/api/")) throw new HttpError(404, `no route ${m} ${p}`);
  return serveStatic(res, p);
}

const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon" };

function serveStatic(res: ServerResponse, path: string) {
  let file = normalize(join(publicDir, path === "/" ? "index.html" : path));
  // Uploaded photos are shown back on the dashboard.
  if (path.startsWith("/uploads/")) file = normalize(join(uploadDir, path.slice("/uploads/".length)));
  const root = path.startsWith("/uploads/") ? uploadDir : publicDir;
  if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) throw new HttpError(404, "not found");
  res.writeHead(200, { "Content-Type": MIME[extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" });
  createReadStream(file).pipe(res);
  return undefined; // already answered
}

async function raw(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new HttpError(413, "body too large (12 MB limit)");
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

async function json(req: IncomingMessage): Promise<any> {
  const text = (await raw(req)).toString("utf8").trim();
  if (!text) return {};
  try {
    const v = JSON.parse(text);
    if (v && typeof v === "object" && !Array.isArray(v)) return v;
  } catch {
    // fall through
  }
  throw new HttpError(400, "body must be a JSON object");
}

// The API can spend the wallet, and a browser will happily send requests to
// localhost on behalf of any web page the user has open. So:
//  - the Host header must be this machine (stops DNS-rebinding);
//  - a request that changes anything must not come from another site, and must
//    carry a JSON or image content type (a cross-site form or a "simple"
//    text/plain fetch cannot set those without a CORS preflight, which this
//    server never grants).
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

function guard(req: IncomingMessage) {
  const host = String(req.headers.host || "");
  if (!LOCAL_HOST.test(host)) throw new HttpError(403, "this dashboard only answers on localhost");
  const m = req.method || "GET";
  if (m === "GET" || m === "HEAD") return;
  if (m !== "POST") throw new HttpError(405, `method ${m} not allowed`);
  const origin = req.headers.origin;
  if (origin) {
    let originHost = "";
    try {
      originHost = new URL(String(origin)).host;
    } catch {
      // "null" or malformed: treated as foreign
    }
    if (originHost.toLowerCase() !== host.toLowerCase()) throw new HttpError(403, "cross-site requests are not allowed");
  }
  const site = req.headers["sec-fetch-site"];
  if (site && site !== "same-origin" && site !== "none") throw new HttpError(403, "cross-site requests are not allowed");
  const type = String(req.headers["content-type"] || "").split(";")[0]!.trim().toLowerCase();
  if (type !== "application/json" && !/^image\/(jpeg|png|webp)$/.test(type)) throw new HttpError(415, "send Content-Type: application/json (or an image for the photo route)");
}

export const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://localhost");
  try {
    guard(req);
    const body = await route(req, res, url);
    if (body !== undefined && !res.headersSent) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    }
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    const message = e instanceof Error ? e.message : String(e);
    if (status === 500) console.error(`${req.method} ${url.pathname}:`, e);
    if (!res.headersSent) res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: message }));
  }
});

// ---------- the once-a-day job ----------

async function dailyTick() {
  // Each farm's "today" is its own local date, the same one runDaily logs
  // under; comparing with the UTC date re-ran farms west of Greenwich.
  const { farmLocalDate } = await import("./stages/monitor.js");
  for (const farm of listFarms()) {
    const today = farmLocalDate(farm);
    const done = db().prepare("SELECT 1 FROM weather_log WHERE farm_id = ? AND date = ?").get(farm.id, today);
    if (done || busy.has(`daily:${farm.id}`)) continue;
    try {
      const { runDaily } = await import("./stages/monitor.js");
      const r = await exclusive(`daily:${farm.id}`, () => runDaily(farm.id));
      console.log(`daily record for farm #${farm.id} (${farm.name}): ${r.alerts.length} alert(s), $${r.cost_usd} paid`);
    } catch (e) {
      console.error(`daily job failed for farm #${farm.id}:`, e instanceof Error ? e.message : e);
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(appRoot, "src/server.ts")) {
  // Bind to localhost only: the API can spend the wallet's test funds.
  server.listen(config.port, "127.0.0.1", () => {
    console.log(`CropCycle dashboard: http://localhost:${config.port}`);
    const s = payingStatus();
    console.log(s.canPay ? `Paying Telegraph from ${s.address} (cap $${s.capUsd} per run)` : `Not paying Telegraph (${s.reason}); using free fallbacks`);
    if (process.env.CROPCYCLE_NO_DAILY !== "1") {
      setTimeout(dailyTick, 5_000);
      setInterval(dailyTick, 60 * 60 * 1000);
    }
  });
}
