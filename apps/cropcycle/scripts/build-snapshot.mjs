// Build a read-only, hostable snapshot of the CropCycle dashboard.
//
//   CROPCYCLE_DB=/tmp/copy.db MAX_SPEND_USD=0 PORT=8899 npm run serve   (in another shell)
//   node scripts/build-snapshot.mjs [http://localhost:8899] [out-dir]
//
// Saves every GET the dashboard makes (status, crops, farms, each farm, the
// ledger per farm) as JSON, copies public/index.html with a small script that
// serves those files to the page, refuses POSTs (plan, sow, daily, sell,
// photo, add farm) with a "read-only snapshot" message, and adds a Netlify
// rule that proxies the ledger's "signal" links to the live Telegraph node,
// so paid receipts can still be checked live. Nothing here can spend: the
// site has no server and no key.
//
// Then deploy the out-dir (default .snapshot-site/) as a static site.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const base = process.argv[2] || "http://localhost:8899";
const out = resolve(app, process.argv[3] || ".snapshot-site");
const NODE = "http://13.237.89.59:7148";

const get = async (p) => {
  const r = await fetch(base + p);
  if (!r.ok) throw new Error(`GET ${p}: ${r.status}`);
  return r.json();
};

rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/snap`, { recursive: true });
const save = (name, v) => writeFileSync(`${out}/snap/${name}.json`, JSON.stringify(v));

const status = await get("/api/status");
save("status", status);
save("crops", await get("/api/crops"));
const farms = await get("/api/farms");
save("farms", farms);
save("ledger", await get("/api/ledger?limit=200"));
for (const f of farms) {
  save(`farm-${f.id}`, await get(`/api/farms/${f.id}`));
  save(`ledger-${f.id}`, await get(`/api/ledger?limit=200&farm=${f.id}`));
}
const takenAt = new Date().toISOString();

const shim = `<script>
// Read-only snapshot (taken ${takenAt}): GETs come from saved files, POSTs are refused.
(() => {
  const real = window.fetch.bind(window);
  const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { "Content-Type": "application/json" } });
  window.fetch = async (input, opts = {}) => {
    const u = new URL(typeof input === "string" ? input : input.url, location.href);
    if (!u.pathname.startsWith("/api/") || u.pathname.startsWith("/api/signal/")) return real(input, opts);
    if ((opts.method || "GET").toUpperCase() !== "GET")
      return json({ error: "This is a read-only snapshot of a real run, so it cannot plan, sow, check or sell. Clone the repository and run npm run serve to do that." }, 403);
    const p = u.pathname;
    let file = null;
    if (p === "/api/status") file = "status";
    else if (p === "/api/crops") file = "crops";
    else if (p === "/api/farms") file = "farms";
    else if (/^\\/api\\/farms\\/\\d+$/.test(p)) file = "farm-" + p.split("/").pop();
    else if (p === "/api/ledger") file = u.searchParams.get("farm") ? "ledger-" + u.searchParams.get("farm") : "ledger";
    if (!file) return json({ error: "not in this snapshot" }, 404);
    return real("/snap/" + file + ".json");
  };
  document.addEventListener("DOMContentLoaded", () => {
    const note = document.createElement("div");
    note.style.cssText = "background:#203325;color:#d7ecd9;border-bottom:1px solid #2f4a35;padding:10px 16px;font:14px/1.5 system-ui,sans-serif";
    note.innerHTML = '<b>Read-only snapshot</b> of CropCycle\\'s real local database, taken ${takenAt.slice(0, 16).replace("T", " ")} UTC (Ethereum Sepolia testnet). It includes the 14 Nov paid run: open "Requests and receipts", and each <i>signal</i> link is checked live on the Telegraph node. Buttons that would plan or pay are disabled here. To run it yourself: <a style="color:#9fd8a8" href="https://github.com/susil-dev/CropCycle">github.com/susil-dev/CropCycle</a> · <a style="color:#9fd8a8" href="https://cropcycle-miner.netlify.app">our miner</a>';
    document.body.prepend(note);
    // The app's own "running on fallbacks" banner reflects the snapshot server's $0 cap, not the app's state.
    new MutationObserver(() => { const b = document.getElementById("banner"); if (b && b.innerHTML) b.innerHTML = ""; }).observe(document.body, { childList: true, subtree: true });
  });
})();
</script>`;

const html = readFileSync(`${app}/public/index.html`, "utf8");
if (!html.includes("<head>")) throw new Error("public/index.html has no <head>");
writeFileSync(`${out}/index.html`, html.replace("<head>", "<head>\n" + shim));
writeFileSync(`${out}/netlify.toml`, `[build]
  publish = "."
  command = "echo static"

# Receipts stay checkable: the ledger's signal links go to the live Telegraph node.
[[redirects]]
  from = "/api/signal/*"
  to = "${NODE}/engine/v1/signal/:splat"
  status = 200
  force = true
`);
// Receipt, signal and tx hashes are 32-byte hex like a key, so refuse a key's name and the configured key's value instead.
const key = (readFileSync(`${app}/.env`, { encoding: "utf8", flag: "a+" }).match(/^PRIVATE_KEY=(0x)?([0-9a-fA-F]{64})/m) || [])[2];
for (const f of ["index.html", ...farms.map((x) => `snap/farm-${x.id}.json`), "snap/status.json", "snap/ledger.json"]) {
  const text = readFileSync(`${out}/${f}`, "utf8");
  if (/PRIVATE_KEY/.test(text) || (key && text.toLowerCase().includes(key.toLowerCase()))) throw new Error(`refusing: ${f} contains key material`);
}
console.log(`snapshot of ${farms.length} farms written to ${out} (taken ${takenAt})`);
