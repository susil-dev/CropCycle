// Upload one JSONL file of evaluation rows (question pairs or truth sources)
// to the Telegraph evaluation pool, signed with our wallet.
//
//   npx tsx scripts/evalpool-upload.ts <INTENT> <file.jsonl> [--dry-run] [--force]
//
// Prints the local validation result, then the node's response verbatim, and
// appends a record (time, intent, file, sha256, response counts) to
// evalpool/uploads.log.jsonl. --dry-run validates and shows the message that
// would be signed, and sends nothing. The private key is never printed.

import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { appRoot } from "../src/config.js";
import { upload, poolStatus, type Issue } from "../src/evalpool.js";

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("--")));
const [intent, file] = args.filter((a) => !a.startsWith("--"));
if (!intent || !file) {
  console.error("usage: npx tsx scripts/evalpool-upload.ts <INTENT> <file.jsonl> [--dry-run] [--force]");
  process.exit(2);
}

const show = (label: string, issues: Issue[]) => {
  if (issues.length === 0) return;
  console.log(`${label} (${issues.length}):`);
  for (const i of issues.slice(0, 25)) console.log(`  row ${i.row}  ${i.code}: ${i.message}`);
  if (issues.length > 25) console.log(`  ... and ${issues.length - 25} more`);
};

const dryRun = flags.has("--dry-run");
const before = dryRun ? undefined : await poolStatus(intent).catch((e) => ({ error: String(e.message ?? e) }));
const r = await upload(intent, resolve(file), { dryRun, force: flags.has("--force") });

console.log(`intent  ${r.intent}`);
console.log(`file    ${r.file}  (${r.bytes} bytes, ${r.rows} rows, sha256 ${r.sha256})`);
console.log(`kinds   ${JSON.stringify(r.validation.byKind)}`);
if (r.validation.mostSimilar) {
  const m = r.validation.mostSimilar;
  console.log(`most similar prompts: rows ${m.a} and ${m.b}, ${(m.similarity * 100).toFixed(0)}% (proxy for the node's 85% rule)`);
}
console.log(`local validation: ${r.validation.ok ? "OK" : "FAILED"}`);
show("errors", r.validation.errors);
show("warnings", r.validation.warnings);

if (!r.validation.ok && !flags.has("--force")) {
  console.log("not uploaded: fix the errors above (or pass --force to send anyway).");
  process.exit(1);
}
if (dryRun) {
  console.log("\n--dry-run: nothing sent. The message that would be signed (fresh nonce each upload):\n");
  console.log(r.message);
  process.exit(0);
}

console.log(`\nPOST ${r.url}`);
console.log(`nonce ${r.nonce}   HTTP ${r.status}`);
console.log(r.rawBody);

const log = resolve(appRoot, "evalpool/uploads.log.jsonl");
mkdirSync(dirname(log), { recursive: true });
const resp = r.response ?? {};
appendFileSync(
  log,
  JSON.stringify({
    time: new Date().toISOString(),
    intent: r.intent,
    file: r.file.replace(appRoot + "/", ""),
    sha256: r.sha256,
    bytes: r.bytes,
    rows: r.rows,
    http_status: r.status,
    received: resp.received,
    accepted: resp.accepted,
    duplicate: resp.duplicate,
    rejected: resp.rejected,
    curated: resp.curated,
    state_counts: resp.state_counts,
    errors: resp.errors?.slice?.(0, 5),
    error: resp.error ? `${resp.code ?? ""} ${resp.error}`.trim() : undefined,
    pool_before: before && !("error" in before) ? before.by_state : undefined,
  }) + "\n",
);
console.log(`\nlogged to evalpool/uploads.log.jsonl`);
if (r.status !== 200) process.exit(1);
