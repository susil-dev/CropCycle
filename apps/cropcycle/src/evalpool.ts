// Evaluation-pool client: validate, sign and upload rows (question pairs or
// truth sources) to a Telegraph node, and read back the pool and our rows.
//
// The signing follows telegraph-docs/scoring/contribute-evaluation-data.md to
// the letter:
//   body    = the JSONL file's exact bytes
//   message = five lines joined by "\n", no trailing newline
//             (header, intent_id, body_sha256, nonce, chain_id)
//   sig     = EIP-191 personal_sign of that message (viem signMessage)
// Uploads need only the signature: no gas, no fee, no bond.
//
// Also here: a local mirror of the documented row limits (validateRows), a
// check of truth-source YAML against the closed miner schema, and a few small
// helpers the generator scripts share.

import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { privateKeyToAccount } from "viem/accounts";
import { config } from "./config.js";

// ---------------------------------------------------------------- constants

export const MESSAGE_HEADER = "Telegraph eval-pool submission v1";

// Node defaults from the docs ("a node can change them").
export const LIMITS = {
  promptMin: 16,
  promptMax: 16_000,
  answerMin: 8,
  answerMax: 32_000,
  rowBytes: 64 * 1024,
  bodyBytes: 32 * 1024 * 1024,
  sourceBytes: 32 * 1024,
  sourceEndpoints: 32,
  nearDuplicate: 0.85,
  nonceMin: 8,
  nonceMax: 128,
} as const;

export const LABEL_KINDS = ["preference_pair", "ground_truth", "graded_exemplar", "truth_source"] as const;
const UNVERIFIED_KINDS = ["llm", "synthetic", "generated", "model"];

// ------------------------------------------------------------------ signing

export function sha256Hex(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

export function newNonce(): string {
  return randomBytes(16).toString("hex"); // 32 chars, inside the 8..128 window
}

export interface MessageParts {
  intent: string;
  bodySha256: string;
  nonce: string;
  chainId: number | string;
}

// Exactly the five lines of the docs, joined by "\n" with no trailing newline.
export function buildMessage(p: MessageParts): string {
  return [
    MESSAGE_HEADER,
    `intent_id: ${p.intent}`,
    `body_sha256: ${p.bodySha256}`,
    `nonce: ${p.nonce}`,
    `chain_id: ${p.chainId}`,
  ].join("\n");
}

// Anything that can personal_sign: a viem account, or a stub in tests.
export interface Signer {
  address: string;
  signMessage(args: { message: string }): Promise<`0x${string}`>;
}

export function configuredSigner(): Signer {
  if (!config.privateKey) throw new Error("No PRIVATE_KEY configured (see .env.example): cannot sign an upload.");
  return privateKeyToAccount(config.privateKey);
}

export async function signSubmission(
  signer: Signer,
  p: { intent: string; body: Uint8Array; nonce?: string; chainId?: number },
): Promise<{ message: string; signature: `0x${string}`; nonce: string; bodySha256: string; chainId: number }> {
  const nonce = p.nonce ?? newNonce();
  if (nonce.length < LIMITS.nonceMin || nonce.length > LIMITS.nonceMax) {
    throw new Error(`nonce must be ${LIMITS.nonceMin}-${LIMITS.nonceMax} characters`);
  }
  const chainId = p.chainId ?? config.chainId;
  const bodySha256 = sha256Hex(p.body);
  const message = buildMessage({ intent: p.intent, bodySha256, nonce, chainId });
  const signature = await signer.signMessage({ message });
  return { message, signature, nonce, bodySha256, chainId };
}

// ------------------------------------------------------------- normalising

// The node's rule: Unicode NFC, runs of whitespace collapsed to one space.
export function normalizeText(s: string): string {
  return s.normalize("NFC").replace(/\s+/g, " ").trim();
}

const chars = (s: string) => Array.from(s).length;

function levenshteinRatio(a: string, b: string): number {
  if (a === b) return 1;
  const max = Math.max(a.length, b.length);
  if (max === 0) return 1;
  if (Math.min(a.length, b.length) / max < 0.5) return Math.min(a.length, b.length) / max; // cannot reach 1 - 0.5
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return 1 - prev[b.length] / max;
}

function jaccard(a: string, b: string): number {
  const x = new Set(a.split(" ")), y = new Set(b.split(" "));
  let inter = 0;
  for (const t of x) if (y.has(t)) inter++;
  return inter / (x.size + y.size - inter || 1);
}

function cosineWords(a: string, b: string): number {
  const f = (s: string) => { const m = new Map<string, number>(); for (const t of s.split(" ")) m.set(t, (m.get(t) ?? 0) + 1); return m; };
  const x = f(a), y = f(b);
  let dot = 0, nx = 0, ny = 0;
  for (const [k, v] of x) { nx += v * v; dot += v * (y.get(k) ?? 0); }
  for (const v of y.values()) ny += v * v;
  return dot / (Math.sqrt(nx * ny) || 1);
}

// Ratcliff/Obershelp ratio, the same measure as Python's difflib.SequenceMatcher.ratio().
function sequenceRatio(a: string, b: string): number {
  const matches = (alo: number, ahi: number, blo: number, bhi: number): number => {
    let best = 0, ai = alo, bj = blo;
    let prev = new Array(bhi - blo + 1).fill(0);
    for (let i = alo; i < ahi; i++) {
      const cur = new Array(bhi - blo + 1).fill(0);
      for (let j = blo; j < bhi; j++) {
        if (a[i] === b[j]) {
          cur[j - blo + 1] = prev[j - blo] + 1;
          if (cur[j - blo + 1] > best) { best = cur[j - blo + 1]; ai = i - best + 1; bj = j - best + 1; }
        }
      }
      prev = cur;
    }
    if (best === 0) return 0;
    return best + matches(alo, ai, blo, bj) + matches(ai + best, ahi, bj + best, bhi);
  };
  return a.length + b.length === 0 ? 1 : (2 * matches(0, a.length, 0, b.length)) / (a.length + b.length);
}

// The node's similarity measure is not published. This is a deliberately
// conservative proxy: the largest of character edit similarity, a
// difflib-style sequence ratio, word-set overlap and word-count cosine, on
// normalised lower-case text. Use it to catch prompts that differ only in a
// name or a number; the node's own verdict (reason_code near_duplicate) is the
// truth.
export function promptSimilarity(a: string, b: string): number {
  const x = normalizeText(a).toLowerCase(), y = normalizeText(b).toLowerCase();
  return Math.max(levenshteinRatio(x, y), sequenceRatio(x, y), jaccard(x, y), cosineWords(x, y));
}

// ------------------------------------------------------------- validation

export interface Issue {
  row: number; // 1-based
  severity: "error" | "warning";
  code: string;
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  rows: number;
  byKind: Record<string, number>;
  errors: Issue[];
  warnings: Issue[];
  // The most similar pair of prompts in the file, by promptSimilarity.
  mostSimilar?: { a: number; b: number; similarity: number };
}

export interface ValidateOptions {
  // Raw byte length of each row's JSON line, if known (else JSON.stringify is used).
  lineBytes?: number[];
  // Skip the O(n^2) near-duplicate scan.
  skipSimilarity?: boolean;
}

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

function textProblems(row: number, field: string, value: unknown, min: number, max: number, out: Issue[]) {
  if (typeof value !== "string") {
    out.push({ row, severity: "error", code: "missing_field", message: `${field} must be a string` });
    return;
  }
  if (value.includes("\u0000")) out.push({ row, severity: "error", code: "nul_char", message: `${field} contains a NUL character` });
  else if (CONTROL.test(value)) out.push({ row, severity: "error", code: "control_chars", message: `${field} contains control characters` });
  const n = chars(normalizeText(value));
  if (n === 0) out.push({ row, severity: "error", code: "missing_field", message: `${field} is empty` });
  else if (n < min) out.push({ row, severity: "error", code: "too_short", message: `${field} has ${n} characters, minimum ${min}` });
  else if (n > max) out.push({ row, severity: "error", code: "too_long", message: `${field} has ${n} characters, maximum ${max}` });
}

export function validateRows(intent: string, rows: unknown[], opts: ValidateOptions = {}): ValidationResult {
  const issues: Issue[] = [];
  const byKind: Record<string, number> = {};
  const seen = new Map<string, number>(); // normalised prompt -> first row
  const prompts: { row: number; text: string }[] = [];

  rows.forEach((raw, i) => {
    const row = i + 1;
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      issues.push({ row, severity: "error", code: "invalid_json", message: "row is not a JSON object" });
      return;
    }
    const r = raw as Record<string, unknown>;
    const kind = r.label_kind === undefined ? "preference_pair" : r.label_kind;
    byKind[String(kind)] = (byKind[String(kind)] ?? 0) + 1;

    const bytes = opts.lineBytes?.[i] ?? Buffer.byteLength(JSON.stringify(r));
    if (bytes > LIMITS.rowBytes) {
      issues.push({ row, severity: "error", code: "row_too_large", message: `row is ${bytes} bytes, limit ${LIMITS.rowBytes}` });
    }
    if (r.intent_id !== undefined && r.intent_id !== intent) {
      issues.push({ row, severity: "error", code: "intent_mismatch", message: `intent_id ${JSON.stringify(r.intent_id)} does not match ${intent}` });
    }
    if (typeof kind !== "string" || !(LABEL_KINDS as readonly string[]).includes(kind)) {
      issues.push({ row, severity: "error", code: "unknown_label_kind", message: `unknown label_kind ${JSON.stringify(kind)}` });
      return;
    }
    if (r.provenance !== undefined) provenanceIssues(row, r.provenance, issues);

    if (kind === "truth_source") {
      for (const f of ["prompt", "chosen", "rejected"]) {
        if (r[f] !== undefined) issues.push({ row, severity: "error", code: "bad_truth_source", message: `a truth_source row must not carry ${f}` });
      }
      if (r.source === undefined || r.source === null || r.source === "") {
        issues.push({ row, severity: "error", code: "bad_truth_source", message: "a truth_source row needs a source" });
      } else {
        issues.push(...checkTruthSource(intent, r.source).map((x) => ({ ...x, row })));
      }
      return;
    }
    if (r.source !== undefined) {
      issues.push({ row, severity: "error", code: "bad_source_field", message: `a source field is only for truth_source rows, not ${kind}` });
    }

    textProblems(row, "prompt", r.prompt, LIMITS.promptMin, LIMITS.promptMax, issues);
    textProblems(row, "chosen", r.chosen, LIMITS.answerMin, LIMITS.answerMax, issues);
    if (kind === "preference_pair") {
      textProblems(row, "rejected", r.rejected, LIMITS.answerMin, LIMITS.answerMax, issues);
    } else if (r.rejected !== undefined && r.rejected !== "") {
      textProblems(row, "rejected", r.rejected, LIMITS.answerMin, LIMITS.answerMax, issues);
    }
    if (typeof r.chosen === "string" && typeof r.rejected === "string" && normalizeText(r.chosen) === normalizeText(r.rejected)) {
      issues.push({ row, severity: "error", code: "identical_answers", message: "chosen and rejected are the same" });
    }
    if (typeof r.prompt === "string") {
      const norm = normalizeText(r.prompt);
      const first = seen.get(norm);
      if (first !== undefined) {
        issues.push({ row, severity: "error", code: "duplicate_case", message: `same normalised prompt as row ${first} (one prompt once)` });
      } else {
        seen.set(norm, row);
        prompts.push({ row, text: norm });
      }
    }
  });

  let mostSimilar: ValidationResult["mostSimilar"];
  if (!opts.skipSimilarity) {
    for (let a = 0; a < prompts.length; a++) {
      for (let b = a + 1; b < prompts.length; b++) {
        const s = promptSimilarity(prompts[a].text, prompts[b].text);
        if (!mostSimilar || s > mostSimilar.similarity) mostSimilar = { a: prompts[a].row, b: prompts[b].row, similarity: s };
        if (s >= LIMITS.nearDuplicate) {
          issues.push({
            row: prompts[b].row,
            severity: "warning",
            code: "near_duplicate",
            message: `prompt is ${(s * 100).toFixed(0)}% similar to row ${prompts[a].row} (node refuses >= ${LIMITS.nearDuplicate * 100}%; this is only a proxy)`,
          });
        }
      }
    }
  }

  const errors = issues.filter((x) => x.severity === "error");
  const warnings = issues.filter((x) => x.severity === "warning");
  return { ok: errors.length === 0, rows: rows.length, byKind, errors, warnings, mostSimilar };
}

function provenanceIssues(row: number, p: unknown, out: Issue[]) {
  if (p === null || typeof p !== "object" || Array.isArray(p)) {
    out.push({ row, severity: "error", code: "bad_provenance", message: "provenance must be an object" });
    return;
  }
  const { source_kind, source_url } = p as Record<string, unknown>;
  if (source_url !== undefined && !(typeof source_url === "string" && /^https?:\/\//.test(source_url))) {
    out.push({ row, severity: "warning", code: "bad_provenance", message: "source_url is not an http(s) URL, so the row will not be 'attested'" });
  }
  if (typeof source_kind === "string" && UNVERIFIED_KINDS.includes(source_kind.toLowerCase())) {
    out.push({ row, severity: "warning", code: "unverified", message: `source_kind ${source_kind} makes the row 'unverified' whatever the URL` });
  }
}

// Provenance class the node will assign (docs: attested / unverified).
export function provenanceClass(p: unknown): "attested" | "unverified" {
  if (!p || typeof p !== "object") return "unverified";
  const { source_kind, source_url } = p as Record<string, unknown>;
  if (typeof source_kind === "string" && UNVERIFIED_KINDS.includes(source_kind.toLowerCase())) return "unverified";
  return typeof source_url === "string" && /^https?:\/\//.test(source_url) ? "attested" : "unverified";
}

// Parse a JSONL body. Invalid lines become errors, blank lines are skipped.
export function parseJsonl(text: string): { rows: unknown[]; lineBytes: number[]; errors: Issue[] } {
  const rows: unknown[] = [];
  const lineBytes: number[] = [];
  const errors: Issue[] = [];
  text.split("\n").forEach((line, i) => {
    if (line.trim() === "") return;
    try {
      rows.push(JSON.parse(line));
      lineBytes.push(Buffer.byteLength(line));
    } catch (e) {
      rows.push(null);
      lineBytes.push(Buffer.byteLength(line));
      errors.push({ row: rows.length, severity: "error", code: "invalid_json", message: `line ${i + 1}: ${(e as Error).message}` });
    }
  });
  return { rows, lineBytes, errors };
}

export function validateJsonl(intent: string, text: string): ValidationResult {
  const { rows, lineBytes, errors } = parseJsonl(text);
  const res = validateRows(intent, rows, { lineBytes });
  // rows that failed to parse are already reported as invalid_json above; drop the generic duplicate
  const merged = [...errors, ...res.errors.filter((e) => !(e.code === "invalid_json" && errors.some((x) => x.row === e.row)))];
  return { ...res, errors: merged, ok: merged.length === 0 };
}

// ------------------------------------------------ truth sources (miner YAML)

const ROOT_KEYS = new Set([
  "version", "kind", "id", "slug", "protocol", "name", "description", "base_url", "auth", "endpoints", "semantics",
  "input_schema", "output_schema", "intent_mapping", "polling", "cache_ttl_sec", "rate_limit_per_sec", "circuit_threshold",
  "circuit_cooldown_seconds", "docs", "limitations", "errors", "on_chain",
]);
const ENDPOINT_KEYS = new Set(["path", "external_path", "method", "description", "intents", "params", "endpoint_base_url", "content_type", "multipart_fields", "param_map"]);
const AUTH_KEYS = new Set(["type", "env_var", "header_name", "value_prefix", "inject"]);
const SEMANTICS_KEYS = new Set(["signal_mapping", "supported_intents"]);
const SIGNAL_KEYS = new Set(["confidence_field", "label_field", "reason_field"]);
const PARAM_GROUPS = ["body", "query", "path", "header", "multipart"];
const PARAM_TYPES = new Set(["string", "integer", "number", "boolean", "array", "object"]);
const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

function privateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || h === "metadata.google.internal") return true;
  if (/^(127\.|10\.|0\.|169\.254\.|192\.168\.)/.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  return h === "::1" || h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd");
}

// Mirror of the documented closed miner schema plus the truth-source rules.
// Returns issues without row numbers (the caller adds them).
export function checkMinerDocument(intent: string, doc: unknown, rawBytes?: number): Omit<Issue, "row">[] {
  const out: Omit<Issue, "row">[] = [];
  const err = (code: string, message: string) => out.push({ severity: "error", code, message });
  if (rawBytes !== undefined && rawBytes > LIMITS.sourceBytes) err("source_too_large", `source is ${rawBytes} bytes, limit ${LIMITS.sourceBytes}`);
  if (!isObj(doc)) {
    err("source_unparseable", "source is not a mapping");
    return out;
  }
  for (const k of Object.keys(doc)) if (!ROOT_KEYS.has(k)) err("source_unparseable", `(root): Additional property ${k} is not allowed`);
  for (const k of ["version", "kind", "id", "slug", "name", "base_url"]) {
    if (doc[k] === undefined) err("source_unparseable", `(root): ${k} is required`);
  }
  if (doc.version !== undefined && String(doc.version) !== "1") err("source_unparseable", "version must be \"1\"");
  if (doc.kind !== undefined && !["miner", "validator", "subnet"].includes(String(doc.kind))) err("source_unparseable", "kind must be miner, validator or subnet");
  if (typeof doc.slug === "string" && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(doc.slug)) err("source_unparseable", "slug must be kebab-case");

  const bases: string[] = [];
  if (typeof doc.base_url === "string") bases.push(doc.base_url);
  if (isObj(doc.auth)) {
    for (const k of Object.keys(doc.auth)) if (!AUTH_KEYS.has(k)) err("source_unparseable", `auth: Additional property ${k} is not allowed`);
    if (doc.auth.type !== undefined && doc.auth.type !== "none") err("source_auth_unsupported", "a truth source must declare auth.type: none");
    if (doc.auth.inject !== undefined || doc.auth.env_var !== undefined) err("source_auth_unsupported", "auth.inject and auth.env_var are not allowed");
  }

  const endpoints = doc.endpoints;
  const listed: string[] = [];
  let serves = false;
  if (!Array.isArray(endpoints) || endpoints.length === 0) {
    err("source_no_endpoint", "no endpoints");
  } else {
    if (endpoints.length > LIMITS.sourceEndpoints) err("source_too_large", `more than ${LIMITS.sourceEndpoints} endpoints`);
    endpoints.forEach((ep, i) => {
      const at = `endpoints.${i}`;
      if (!isObj(ep)) return err("source_unparseable", `${at}: not a mapping`);
      for (const k of Object.keys(ep)) if (!ENDPOINT_KEYS.has(k)) err("source_unparseable", `${at}: Additional property ${k} is not allowed`);
      for (const k of ["path", "external_path", "method", "description", "intents"]) {
        if (ep[k] === undefined) err("source_unparseable", `${at}: ${k} is required`);
      }
      if (typeof ep.method === "string" && !METHODS.has(ep.method)) err("source_unparseable", `${at}: bad method ${ep.method}`);
      if (typeof ep.external_path === "string" && /^[a-z]+:\/\//i.test(ep.external_path)) err("source_url_rejected", `${at}: external_path must be a path, not a URL`);
      if (typeof ep.endpoint_base_url === "string") bases.push(ep.endpoint_base_url);
      if (ep.multipart_fields !== undefined) err("source_unparseable", `${at}: a multipart endpoint cannot serve a truth source`);
      const intents = Array.isArray(ep.intents) ? ep.intents.map(String) : [];
      listed.push(...intents);
      if (intents.includes(intent) || intents.includes("*")) serves = true;
      if (isObj(ep.params)) {
        for (const [group, spec] of Object.entries(ep.params)) {
          if (!PARAM_GROUPS.includes(group)) err("source_unparseable", `${at}.params: unknown group ${group}`);
          if (!isObj(spec)) continue;
          for (const level of ["required", "optional"]) {
            const arr = spec[level];
            if (arr === undefined) continue;
            if (!Array.isArray(arr)) { err("source_unparseable", `${at}.params.${group}.${level} must be a list`); continue; }
            arr.forEach((p, j) => {
              if (!isObj(p) || typeof p.name !== "string" || typeof p.type !== "string" || p.intents === undefined) {
                err("source_unparseable", `${at}.params.${group}.${level}.${j}: name, type and intents are required`);
              } else if (!PARAM_TYPES.has(p.type)) {
                err("source_unparseable", `${at}.params.${group}.${level}.${j}: bad type ${p.type}`);
              }
            });
          }
        }
      }
    });
  }
  if (!serves) err("source_no_endpoint", `no endpoint lists ${intent} (or "*") in intents`);

  if (isObj(doc.semantics)) {
    for (const k of Object.keys(doc.semantics)) if (!SEMANTICS_KEYS.has(k)) err("source_unparseable", `semantics: Additional property ${k} is not allowed`);
    if (isObj(doc.semantics.signal_mapping)) {
      for (const k of Object.keys(doc.semantics.signal_mapping)) if (!SIGNAL_KEYS.has(k)) err("source_unparseable", `semantics.signal_mapping: Additional property ${k} is not allowed`);
    }
    const supported = Array.isArray(doc.semantics.supported_intents) ? doc.semantics.supported_intents.map(String) : [];
    for (const i of new Set(listed)) {
      if (i !== "*" && supported.length > 0 && !supported.includes(i)) err("source_unparseable", `an endpoint declares intent ${i} not listed in semantics.supported_intents`);
    }
  }

  for (const b of bases) {
    let u: URL | undefined;
    try { u = new URL(b); } catch { /* handled below */ }
    if (!u || u.protocol !== "https:") err("source_url_rejected", `base URL ${b} is not an absolute https:// URL`);
    else if (u.username || u.password) err("source_url_rejected", "credentials in the URL");
    else if (privateHost(u.hostname)) err("source_url_rejected", `${u.hostname} is not a public host`);
  }
  return out;
}

// `source` is YAML/JSON text or an object. A YAML text is parsed with the
// subset parser below; if it uses syntax the subset lacks, say so as a warning.
export function checkTruthSource(intent: string, source: unknown): Omit<Issue, "row">[] {
  if (isObj(source)) return checkMinerDocument(intent, source, Buffer.byteLength(JSON.stringify(source)));
  if (typeof source !== "string") return [{ severity: "error", code: "bad_truth_source", message: "source must be a string or an object" }];
  const bytes = Buffer.byteLength(source);
  let doc: unknown;
  try {
    doc = JSON.parse(source);
  } catch {
    try {
      doc = parseYamlSubset(source);
    } catch (e) {
      return [{ severity: "warning", code: "source_unchecked", message: `could not check the YAML locally (${(e as Error).message}); the node will parse it` }];
    }
  }
  return checkMinerDocument(intent, doc, bytes);
}

// One truth-source row, equal to: jq -Rsc '{label_kind: "truth_source", source: .}' file.yaml
export function truthSourceRow(yamlText: string): { label_kind: "truth_source"; source: string } {
  return { label_kind: "truth_source", source: yamlText };
}

// ------------------------------------------------------ YAML subset parser
// Enough YAML to read the truth-source files in this repo and the docs'
// examples: block mappings and sequences, flow [..] and {..}, quoted and plain
// scalars, folded and literal block scalars, comments. No anchors, tags, or
// multi-document files. Anything else throws, and the caller treats that as
// "could not check locally", never as an error in the source.

interface YLine { raw: string; indent: number; no: number }

export function parseYamlSubset(text: string): unknown {
  const lines: YLine[] = text.replace(/\r\n?/g, "\n").split("\n").map((raw, i) => {
    if (/^ *\t/.test(raw)) throw new Error(`line ${i + 1}: tab indentation`);
    return { raw, indent: raw.length - raw.trimStart().length, no: i + 1 };
  });
  let pos = 0;
  const blank = (l: YLine) => l.raw.trim() === "" || l.raw.trim().startsWith("#") || l.raw.trim() === "---";
  const skip = () => { while (pos < lines.length && blank(lines[pos])) pos++; };
  const fail = (l: YLine, m: string): never => { throw new Error(`line ${l.no}: ${m}`); };

  function stripComment(s: string): string {
    let q: string | null = null;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) {
        if (c === "\\" && q === '"') i++;
        else if (c === q) q = null;
        continue;
      }
      if ((c === '"' || c === "'") && (i === 0 || /[\s[{,:-]/.test(s[i - 1]))) q = c;
      else if (c === "#" && (i === 0 || /\s/.test(s[i - 1]))) return s.slice(0, i).trimEnd();
    }
    return s;
  }

  function quoted(s: string, at: number): [string, number] {
    const q = s[at];
    let out = "";
    let i = at + 1;
    for (; i < s.length; i++) {
      const c = s[i];
      if (q === '"' && c === "\\") {
        const n = s[++i];
        out += n === "n" ? "\n" : n === "t" ? "\t" : n === "r" ? "\r" : n === "0" ? "\0" : n;
      } else if (c === q) {
        if (q === "'" && s[i + 1] === "'") { out += "'"; i++; } else return [out, i + 1];
      } else out += c;
    }
    throw new Error("unterminated quoted string");
  }

  function scalar(s: string): unknown {
    if (s === "" || s === "~" || s === "null") return null;
    if (s === "true") return true;
    if (s === "false") return false;
    if (/^-?\d+$/.test(s)) return Number(s);
    if (/^-?(\d+\.\d*|\.\d+)$/.test(s)) return Number(s);
    return s;
  }

  function flow(s: string, at: number): [unknown, number] {
    let i = at;
    const ws = () => { while (s[i] === " ") i++; };
    ws();
    if (s[i] === "[") {
      const arr: unknown[] = [];
      i++; ws();
      while (s[i] !== "]") {
        const [v, n] = flow(s, i); arr.push(v); i = n; ws();
        if (s[i] === ",") { i++; ws(); } else if (s[i] !== "]") throw new Error("bad flow sequence");
      }
      return [arr, i + 1];
    }
    if (s[i] === "{") {
      const obj: Record<string, unknown> = {};
      i++; ws();
      while (s[i] !== "}") {
        let key: string;
        if (s[i] === '"' || s[i] === "'") { [key, i] = quoted(s, i); } else {
          const m = /^[^:,}\]]+/.exec(s.slice(i));
          if (!m) throw new Error("bad flow mapping");
          key = m[0].trim(); i += m[0].length;
        }
        ws();
        if (s[i] !== ":") throw new Error("bad flow mapping (missing colon)");
        i++; ws();
        if (s[i] === "," || s[i] === "}") obj[key] = null; else { const [v, n] = flow(s, i); obj[key] = v; i = n; }
        ws();
        if (s[i] === ",") { i++; ws(); } else if (s[i] !== "}") throw new Error("bad flow mapping");
      }
      return [obj, i + 1];
    }
    if (s[i] === '"' || s[i] === "'") return quoted(s, i);
    const m = /^[^,\]}]+/.exec(s.slice(i));
    if (!m) throw new Error("bad flow scalar");
    return [scalar(m[0].trim()), i + m[0].length];
  }

  function inline(s: string): unknown {
    if (s.startsWith("[") || s.startsWith("{")) {
      const [v, n] = flow(s, 0);
      if (s.slice(n).trim() !== "") throw new Error("trailing characters after flow collection");
      return v;
    }
    if (s.startsWith('"') || s.startsWith("'")) {
      const [v, n] = quoted(s, 0);
      if (s.slice(n).trim() !== "") throw new Error("trailing characters after quoted string");
      return v;
    }
    if (s.startsWith("&") || s.startsWith("*") || s.startsWith("!")) throw new Error("anchors and tags are not supported");
    return scalar(s);
  }

  // key: rest  (plain or quoted key); null when the text is not a mapping entry
  function splitKey(t: string): { key: string; rest: string } | null {
    if (t[0] === '"' || t[0] === "'") {
      try {
        const [key, n] = quoted(t, 0);
        const after = t.slice(n);
        if (after[0] === ":" && (after.length === 1 || after[1] === " ")) return { key, rest: after.slice(1).trim() };
      } catch { /* not a quoted key */ }
      return null;
    }
    if (t[0] === "[" || t[0] === "{") return null;
    const m = /^([^\s].*?):(?:\s+(.*))?$/.exec(t);
    if (!m) return null;
    return { key: m[1].trim(), rest: (m[2] ?? "").trim() };
  }

  function blockScalar(style: string, parent: number): string {
    const folded = style[0] === ">";
    const chomp = style.includes("-") ? "strip" : style.includes("+") ? "keep" : "clip";
    const body: string[] = [];
    let blockIndent = -1;
    while (pos < lines.length) {
      const l = lines[pos];
      if (l.raw.trim() === "") { body.push(""); pos++; continue; }
      if (l.indent <= parent) break;
      if (blockIndent < 0) blockIndent = l.indent;
      body.push(l.raw.slice(Math.min(blockIndent, l.indent)));
      pos++;
    }
    while (body.length && body[body.length - 1] === "") body.pop();
    let s: string;
    if (!folded) s = body.join("\n");
    else {
      s = "";
      body.forEach((b, i) => {
        if (i === 0) s = b;
        else if (b === "") s += "\n";
        else s += (body[i - 1] === "" || b.startsWith(" ") ? "" : " ") + b;
      });
    }
    return chomp === "strip" ? s : s + "\n";
  }

  function node(): unknown {
    skip();
    const l = lines[pos];
    if (!l) return null;
    const t = stripComment(l.raw.trim());
    return t === "-" || t.startsWith("- ") ? seq(l.indent) : map(l.indent);
  }

  function seq(indent: number): unknown[] {
    const items: unknown[] = [];
    for (;;) {
      skip();
      const l = lines[pos];
      if (!l || l.indent !== indent) break;
      const t = stripComment(l.raw.trim());
      if (!(t === "-" || t.startsWith("- "))) break;
      const rest = t.slice(1).trimStart();
      const col = indent + (t.length - rest.length);
      if (rest === "") {
        pos++; skip();
        const nx = lines[pos];
        items.push(nx && nx.indent > indent ? node() : null);
      } else if (splitKey(rest) && !rest.startsWith("[") && !rest.startsWith("{")) {
        lines[pos] = { raw: " ".repeat(col) + l.raw.trim().slice(1).trimStart(), indent: col, no: l.no };
        items.push(map(col));
      } else {
        pos++;
        items.push(inline(rest));
      }
    }
    return items;
  }

  function map(indent: number): Record<string, unknown> {
    const obj: Record<string, unknown> = {};
    for (;;) {
      skip();
      const l = lines[pos];
      if (!l) break;
      if (l.indent < indent) break;
      if (l.indent > indent) fail(l, "unexpected indentation");
      const t = stripComment(l.raw.trim());
      if (t === "-" || t.startsWith("- ")) break;
      const kv = splitKey(t);
      if (!kv) fail(l, `not a mapping entry: ${t.slice(0, 40)}`);
      const { key, rest } = kv!;
      pos++;
      if (rest === "") {
        skip();
        const nx = lines[pos];
        if (nx && nx.indent > indent) obj[key] = node();
        else if (nx && nx.indent === indent && /^-( |$)/.test(stripComment(nx.raw.trim()))) obj[key] = seq(indent);
        else obj[key] = null;
      } else if (/^[>|][+-]?$/.test(rest)) {
        obj[key] = blockScalar(rest, indent);
      } else if (/^[["{'"&*!]/.test(rest)) {
        obj[key] = inline(rest);
      } else {
        // plain scalar, possibly continued on more-indented lines
        let s = rest;
        while (pos < lines.length && !blank(lines[pos]) && lines[pos].indent > indent) {
          s += " " + stripComment(lines[pos].raw.trim());
          pos++;
        }
        obj[key] = inline(s);
      }
    }
    return obj;
  }

  const result = node();
  skip();
  if (pos < lines.length) fail(lines[pos], "unexpected content");
  return result;
}

// ---------------------------------------------------------------- the node

export interface UploadOptions {
  nodeUrl?: string;
  signer?: Signer;
  nonce?: string;
  chainId?: number;
  fetchImpl?: typeof fetch;
  dryRun?: boolean;
  // Upload even if local validation found errors.
  force?: boolean;
}

export interface UploadResult {
  intent: string;
  file: string;
  bytes: number;
  rows: number;
  sha256: string;
  submitter?: string;
  nonce?: string;
  chainId: number;
  message?: string;
  url?: string;
  dryRun: boolean;
  sent: boolean;
  status?: number;
  rawBody?: string;
  response?: any;
  validation: ValidationResult;
}

export async function upload(intent: string, filePath: string, opts: UploadOptions = {}): Promise<UploadResult> {
  const body = readFileSync(filePath);
  const validation = validateJsonl(intent, body.toString("utf8"));
  const chainId = opts.chainId ?? config.chainId;
  const base: UploadResult = {
    intent, file: filePath, bytes: body.length, rows: validation.rows, sha256: sha256Hex(body), chainId,
    dryRun: !!opts.dryRun, sent: false, validation,
  };
  if (body.length > LIMITS.bodyBytes) throw new Error(`body is ${body.length} bytes; the node's limit is ${LIMITS.bodyBytes}. Split on whole lines.`);
  if (!validation.ok && !opts.force) return base; // caller prints the errors
  if (opts.dryRun) {
    const nonce = opts.nonce ?? "<fresh nonce>";
    return { ...base, nonce, message: buildMessage({ intent, bodySha256: base.sha256, nonce, chainId }) };
  }

  const signer = opts.signer ?? configuredSigner();
  const signed = await signSubmission(signer, { intent, body, nonce: opts.nonce, chainId });
  const nodeUrl = (opts.nodeUrl ?? config.nodeUrl).replace(/\/$/, "");
  const url = `${nodeUrl}/api/evalpool/submissions?intent_id=${encodeURIComponent(intent)}&submitter=${signer.address}`;
  const doFetch = opts.fetchImpl ?? fetch;
  const res = await doFetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-ndjson",
      "X-Evalpool-Signature": signed.signature,
      "X-Evalpool-Nonce": signed.nonce,
    },
    body, // the exact bytes that were hashed
    signal: AbortSignal.timeout(120_000),
  });
  const rawBody = await res.text();
  let response: any;
  try { response = JSON.parse(rawBody); } catch { /* keep raw */ }
  return {
    ...base, submitter: signer.address, nonce: signed.nonce, message: signed.message, url, sent: true,
    status: res.status, rawBody, response,
  };
}

async function getJson(path: string, nodeUrl = config.nodeUrl, f: typeof fetch = fetch): Promise<any> {
  const res = await f(nodeUrl.replace(/\/$/, "") + path, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
  const text = await res.text();
  let body: any;
  try { body = JSON.parse(text); } catch { body = text; }
  if (!res.ok) throw new Error(`GET ${path}: ${res.status} ${typeof body === "string" ? body.slice(0, 200) : JSON.stringify(body)}`);
  return body;
}

export interface PoolStatus {
  intent_id: string;
  counts: { status: string; reason?: string; count: number }[];
  by_state: Record<string, number>;
  submitters: number;
  eligible_submitters: number;
  min_submitters: number;
  snapshot: any;
  active_snapshot: any;
  current_epoch: number;
}

export function poolStatus(intent: string, nodeUrl?: string, f?: typeof fetch): Promise<PoolStatus> {
  return getJson(`/api/evalpool/status?intent_id=${encodeURIComponent(intent)}`, nodeUrl, f);
}

export interface PoolRow {
  intent_id: string;
  row_hash: string;
  case_id?: string;
  status: string;
  reason_code?: string;
  provenance_class?: string;
  created_at?: string;
  updated_at?: string;
}

// Our rows (all pages), newest first. Without an intent: every intent.
export async function myRows(intent?: string, opts: { submitter?: string; nodeUrl?: string; fetchImpl?: typeof fetch } = {}): Promise<PoolRow[]> {
  const submitter = opts.submitter ?? configuredSigner().address;
  const all: PoolRow[] = [];
  const limit = 500;
  for (let offset = 0; ; offset += limit) {
    const q = `submitter=${submitter}${intent ? `&intent_id=${encodeURIComponent(intent)}` : ""}&limit=${limit}&offset=${offset}`;
    const page = await getJson(`/api/evalpool/submissions/mine?${q}`, opts.nodeUrl, opts.fetchImpl);
    const rows: PoolRow[] = page.rows ?? [];
    all.push(...rows);
    if (rows.length < limit) break;
  }
  return all;
}

// "eligible: 40, rejected/near_duplicate: 3" style counts.
export function summariseRows(rows: PoolRow[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) {
    const k = r.reason_code ? `${r.status}/${r.reason_code}` : r.status;
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

// ----------------------------------------------------- generator utilities

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// GET JSON with retries and a polite User-Agent. Returns the parsed body and
// the exact URL that was requested.
export async function fetchJson(url: string, opts: { retries?: number; headers?: Record<string, string>; timeoutMs?: number } = {}): Promise<any> {
  const retries = opts.retries ?? 3;
  let last: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "CropCycle-evalpool/0.1 (Telegraph hackathon; evaluation material builder)", ...opts.headers },
        signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 160)}`);
      return JSON.parse(text);
    } catch (e) {
      last = e;
      await sleep(1000 * 2 ** attempt);
    }
  }
  throw new Error(`GET ${url} failed: ${(last as Error).message}`);
}

export function writeJsonl(path: string, rows: unknown[]): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
}

// A small deterministic PRNG so generators give the same output for the same
// input data (mulberry32).
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Light wrappers around a prompt template, so that reusing a template does not
// give two prompts that differ only in the place and the numbers.
const PREFIXES = ["", "", "Quick question: ", "For planning purposes: ", "Hi, ", "Need this for a field plan. ", "Please check: ", "Morning briefing request: "];
const SUFFIXES = ["", "", " Thanks.", " Keep it short.", " Plain words are fine.", " Numbers please.", " A brief answer is enough."];
const COMMON_STARTS = /^(What|How|Will|Is|Are|Give|Tell|Can|Please|Check|Looking|Over|Report|Rate|Assess|Could|Does|Any|Should|Flag|Planning|Forecast|From|Has|Using|Describe|Write|Identify|Summarise|Generate|Provide|Caption|Explain|Alt|Image|Weather|Storm|Satellite|Change|Show|Analyse|Our|My|We|We're|Is|Look|Satellite|Compare|Change)\b/;

export function wrapPrompt(text: string, prefix: string, suffix: string): string {
  const lower = prefix.endsWith(": ") || prefix.endsWith(", ");
  const body = lower && COMMON_STARTS.test(text) ? text[0].toLowerCase() + text.slice(1) : text;
  return prefix + body + suffix;
}

// Pick a phrasing per context: least-used templates first, random wrappers,
// and only a prompt that stays below `limit` similarity (promptSimilarity, the
// strictest of four measures) to every earlier prompt. If nothing gets under
// the limit the least similar candidate is used.
export function assignPrompts<C>(
  templates: ((c: C) => string)[],
  ctxs: C[],
  rng: () => number,
  limit = 0.74,
  wrappers: { prefixes?: string[]; suffixes?: string[] } = {},
): string[] {
  const prefixes = wrappers.prefixes ?? PREFIXES;
  const suffixes = wrappers.suffixes ?? SUFFIXES;
  const used = new Array(templates.length).fill(0);
  const out: string[] = [];
  for (const c of ctxs) {
    const order = templates.map((_, i) => ({ i, r: rng() })).sort((a, b) => used[a.i] - used[b.i] || a.r - b.r).map((x) => x.i);
    let best = { i: -1, text: "", sim: 2 };
    search: for (let pass = 0; pass < 3; pass++) {
      for (const i of order) {
        const text = normalizeText(wrapPrompt(templates[i](c), prefixes[Math.floor(rng() * prefixes.length)], suffixes[Math.floor(rng() * suffixes.length)]));
        const sim = out.reduce((m, q) => Math.max(m, promptSimilarity(text, q)), 0);
        if (sim < best.sim) best = { i, text, sim };
        if (sim < limit) break search;
      }
    }
    used[best.i]++;
    out.push(best.text);
  }
  return out;
}
