// SQLite storage (node:sqlite, built into Node 22.5+; no native module to build).
// One file holds the farms, the ledger of every ask (with receipts), the daily
// weather log, alerts and every stage report.

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.js";
import type { Farm } from "./types.js";

let handle: DatabaseSync | undefined;

export function db(): DatabaseSync {
  if (handle) return handle;
  if (config.dbPath !== ":memory:") mkdirSync(dirname(config.dbPath), { recursive: true });
  handle = new DatabaseSync(config.dbPath);
  // busy_timeout comes first: several processes (CLI runs, the server) may
  // write the same file, and without it a second writer fails at once with
  // "database is locked" instead of waiting its turn.
  handle.exec("PRAGMA busy_timeout = 15000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  handle.exec(SCHEMA);
  migrate(handle);
  return handle;
}

// Columns added after the first version; safe to run on every start.
function migrate(h: DatabaseSync) {
  const cols = (h.prepare("PRAGMA table_info(farms)").all() as { name: string }[]).map((c) => c.name);
  if (!cols.includes("irrigated")) h.exec("ALTER TABLE farms ADD COLUMN irrigated INTEGER");
}

/** For tests: point the app at a fresh in-memory database. */
export function useMemoryDb() {
  handle?.close();
  handle = new DatabaseSync(":memory:");
  handle.exec(SCHEMA);
  migrate(handle);
  return handle;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS farms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  location TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  country TEXT NOT NULL,
  currency TEXT NOT NULL,
  area_ha REAL NOT NULL DEFAULT 1,
  port TEXT,
  current_crop TEXT,
  sown_on TEXT,
  previous_crop TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Every request the agent made to Telegraph or to a fallback API. This is the
-- audit trail: what was asked, who answered, what it cost, and the receipt.
CREATE TABLE IF NOT EXISTS asks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  farm_id INTEGER,
  stage TEXT NOT NULL,
  intent TEXT NOT NULL,
  params TEXT NOT NULL,          -- JSON
  mode TEXT NOT NULL,            -- paid | cache | fallback | unavailable
  trusted INTEGER NOT NULL,
  value TEXT NOT NULL,           -- JSON
  field_status TEXT,             -- JSON
  cost_usd REAL NOT NULL DEFAULT 0,
  quote_usd REAL,
  miner_id TEXT,
  miner_name TEXT,
  rail TEXT,
  receipt_hash TEXT,
  signal_hash TEXT,
  epoch_id INTEGER,
  tx_hash TEXT,
  receipt TEXT,                  -- JSON, the full decoded receipt header
  provider TEXT,
  provider_url TEXT,
  note TEXT,
  ms INTEGER
);
CREATE INDEX IF NOT EXISTS asks_lookup ON asks (intent, params, mode, at);

-- One row per farm per day: the once-a-day weather record.
CREATE TABLE IF NOT EXISTS weather_log (
  farm_id INTEGER NOT NULL,
  date TEXT NOT NULL,            -- YYYY-MM-DD
  temp_c REAL,
  temp_max_c REAL,
  temp_min_c REAL,
  precip_mm REAL,
  humidity_pct REAL,
  wind_kmh REAL,
  storm_risk REAL,
  storm_level TEXT,
  aqi REAL,
  gdd REAL,                      -- growing degree days added this day for the current crop
  raw TEXT,                      -- JSON of everything gathered
  PRIMARY KEY (farm_id, date)
);

CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  farm_id INTEGER NOT NULL,
  level TEXT NOT NULL,           -- info | watch | warning | severe
  kind TEXT NOT NULL,            -- storm | frost | heat | air | pest | disease | harvest | logistics
  message TEXT NOT NULL,
  action TEXT,
  ask_id INTEGER                 -- the ledger row that triggered it
);

-- Stage outputs, stored whole as JSON (PlanReport, DailyReport, PhotoReport, SellReport).
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  farm_id INTEGER NOT NULL,
  kind TEXT NOT NULL,            -- plan | daily | photo | sell
  body TEXT NOT NULL,
  cost_usd REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS reports_lookup ON reports (farm_id, kind, at);
`;

// ---------- farms ----------

export function addFarm(f: Omit<Farm, "id" | "created_at">): Farm {
  const r = db()
    .prepare(
      `INSERT INTO farms (name, location, lat, lon, country, currency, area_ha, port, current_crop, sown_on, previous_crop, irrigated)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(f.name, f.location, f.lat, f.lon, f.country, f.currency, f.area_ha, f.port ?? null, f.current_crop ?? null, f.sown_on ?? null, f.previous_crop ?? null, f.irrigated == null ? null : f.irrigated ? 1 : 0);
  return getFarm(Number(r.lastInsertRowid))!;
}

export function getFarm(id: number): Farm | undefined {
  return toFarm(db().prepare("SELECT * FROM farms WHERE id = ?").get(id));
}

export function listFarms(): Farm[] {
  return db().prepare("SELECT * FROM farms ORDER BY id").all().map((r) => toFarm(r)!);
}

function toFarm(row: unknown): Farm | undefined {
  const f = clean(row);
  if (!f) return undefined;
  if (f.irrigated !== undefined) f.irrigated = f.irrigated === 1; // stored as 0/1/NULL
  return f as unknown as Farm;
}

export function updateFarm(id: number, patch: Partial<Omit<Farm, "id" | "created_at">>): Farm {
  const allowed = ["name", "location", "lat", "lon", "country", "currency", "area_ha", "port", "current_crop", "sown_on", "previous_crop", "irrigated"];
  const keys = Object.keys(patch).filter((k) => allowed.includes(k));
  if (keys.length) {
    db()
      .prepare(`UPDATE farms SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`)
      .run(...keys.map((k) => { const v = (patch as any)[k]; return typeof v === "boolean" ? (v ? 1 : 0) : (v ?? null); }), id);
  }
  return getFarm(id)!;
}

// ---------- reports ----------

export function saveReport(farmId: number, kind: "plan" | "daily" | "photo" | "sell", body: { cost_usd?: number }): number {
  const r = db().prepare("INSERT INTO reports (farm_id, kind, body, cost_usd) VALUES (?,?,?,?)").run(farmId, kind, JSON.stringify(body), body.cost_usd ?? 0);
  return Number(r.lastInsertRowid);
}

export function latestReport<T>(farmId: number, kind: string): T | undefined {
  const row = db().prepare("SELECT body FROM reports WHERE farm_id = ? AND kind = ? ORDER BY id DESC LIMIT 1").get(farmId, kind) as { body: string } | undefined;
  return row ? (JSON.parse(row.body) as T) : undefined;
}

export function listReports<T>(farmId: number, kind: string, limit = 20): { id: number; at: string; body: T }[] {
  const rows = db().prepare("SELECT id, at, body FROM reports WHERE farm_id = ? AND kind = ? ORDER BY id DESC LIMIT ?").all(farmId, kind, limit) as any[];
  return rows.map((r) => ({ id: r.id, at: r.at, body: JSON.parse(r.body) as T }));
}

// ---------- alerts ----------

export function addAlert(a: { farm_id: number; level: string; kind: string; message: string; action?: string; ask_id?: number }) {
  db().prepare("INSERT INTO alerts (farm_id, level, kind, message, action, ask_id) VALUES (?,?,?,?,?,?)").run(a.farm_id, a.level, a.kind, a.message, a.action ?? null, a.ask_id ?? null);
}

export function listAlerts(farmId: number, limit = 50): any[] {
  return db().prepare("SELECT * FROM alerts WHERE farm_id = ? ORDER BY id DESC LIMIT ?").all(farmId, limit).map(clean) as any[];
}

// node:sqlite returns null-prototype rows with nulls; give callers plain objects with undefined.
function clean(row: unknown): Record<string, unknown> | undefined {
  if (!row) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row as object)) if (v !== null) out[k] = v;
  return out;
}
