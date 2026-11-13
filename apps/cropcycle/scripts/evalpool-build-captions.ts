// Build question pairs for IMAGE_CAPTIONING_GENERAL from Wikimedia Commons
// photos of crop diseases and their human-written file descriptions.
// Nothing in a row is written by a model.
//
//   npx tsx scripts/evalpool-build-captions.ts [--rows 44] [--out-dir evalpool/pairs]
//
// Writes evalpool/pairs/IMAGE_CAPTIONING_GENERAL.jsonl (+ .meta.json, which
// lists each file's licence and author for attribution).
//
// DATA SOURCE  Wikimedia Commons MediaWiki API (key-less). For each category
//   below, the image files with their `ImageDescription`, licence and author.
//   The descriptions are text written by Commons contributors: Commons text is
//   available under CC BY-SA 4.0 (some files are public domain or CC0), so each
//   row carries the file page as provenance.source_url for attribution. The
//   images themselves are not copied; the prompt links to the file.
//
// ROWS
//   prompt    one of ~20 phrasings of "describe this image" + the file URL
//             (upload.wikimedia.org, no query string).
//   chosen    the file's own Commons description, HTML removed, whitespace
//             collapsed, kept only if it is 30-280 characters, has 6+ words,
//             reads as English prose, and is not a filename, a book-plate
//             legend, a figure caption with a scale bar or a bare credit line.
//   rejected  the description of a different image from a different category
//             (seeded PRNG), so it is fluent and plausible but about something
//             else.
//   provenance {"source_kind":"human","source_url":"<Commons file page>"}
//
// Up to 4 images per category, so no single disease dominates.

import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { appRoot } from "../src/config.js";
import { assignPrompts, fetchJson, promptSimilarity, seeded, sleep, validateRows, writeJsonl } from "../src/evalpool.js";

export const CATEGORIES = [
  "Hemileia vastatrix", "Puccinia graminis", "Erysiphaceae", "Cercospora leaf spot", "Botrytis", "Fusarium oxysporum",
  "Diseases and disorders of Zea mays", "Diseases and disorders of Triticum aestivum", "Diseases and disorders of Oryza",
  "Diseases and disorders of Coffea", "Diseases and disorders of Citrus", "Diseases and disorders of Sorghum bicolor",
  "Diseases and disorders of Saccharum officinarum", "Phytophthora infestans", "Magnaporthe", "Plant rust",
  "Diseases and disorders of Solanum tuberosum", "Diseases and disorders of Solanum lycopersicum",
  "Diseases and disorders of Manihot esculenta", "Diseases and disorders of Musa", "Diseases and disorders of Glycine max",
  "Venturia inaequalis", "Colletotrichum", "Pseudoperonospora cubensis", "Plasmopara viticola", "Diseases and disorders of Solanum melongena",
  "Diseases and disorders of Capsicum", "Diseases and disorders of Cucumis sativus", "Diseases and disorders of Vitis vinifera",
  "Diseases and disorders of Gossypium", "Diseases and disorders of Helianthus annuus", "Diseases and disorders of Allium",
];

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "-", mdash: "-", deg: "°" };

export function cleanDescription(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/\s+/g, " ")
    .trim();
}

// Things that are not a caption of a photograph: credit lines, diagrams,
// micrographs, molecular figures, book plates, people, titles.
const REJECT_PATTERNS = [
  /internet archive/i, /flickr/i, /biodiversity heritage/i, /\bplate\s+[ivxlc\d]+/i, /\bfig(ure)?\.?\s*\d/i, /\(bar\s*=/i, /scale bar/i,
  /\bEB1911\b/, /digiti[sz]ed/i, /scan of/i, /\.(jpe?g|png|tiff?)\b/i, /^(file|image|photo|img|dsc)[\s_:.-]*\d/i,
  /\bphoto by\b/i, /\bcredit/i, /\bcourtesy\b/i, /\bsource:/i, /\busda\b/i, /\bbugwood\b/i, /\bcitation\b/i, /https?:|www\./i, /[\u00a9;]/, /\bif used\b/i,
  /micrograph|electron|microscop|genome|molecular|protein|cartoon|rendering|diagram|\bcycle\b|\bmodel\b|graphic|\bmap\b|distribution of|logo|poster|slide|illustration|drawing|painting|herbarium|specimen|working group|scientists|phytopathologists|fabric|art\b|collection/i,
  /^from /i, /^the following|^this (file|image) /i, /^(by|add)\b/i,
  // chatty, first-person or metadata-style text; lab cultures
  /\b(I|I'm|I'd|my|It's|weird|unusual)\b/, /\bI think\b/, /^figuur|\(\s*[A-Ba-b]\s*\)/i, /taken by|\bdate:|\bplace:|[=?]/i, /\bculture\b|\bagar\b|explant/i,
];
const FOREIGN = /\b(op|het|de|een|der|die|das|und|le|la|les|sur|des|el|los|las|und|mit|auf|von|bij|voor|pour|avec)\b/i;
const ENGLISH_WORDS = ["the", "of", "on", "in", "with", "and", "a", "an", "at", "from", "is", "are", "was", "has", "have", "by", "after", "during", "near", "after", "showing", "shows", "infected", "causing", "caused", "affected"];
// words a photo caption of a diseased or damaged plant usually contains
const SUBJECT = /\b(leaf|leaves|plant|plants|fruit|fruits|berry|berries|stem|stems|root|roots|crop|crops|field|fields|tree|trees|grain|ear|ears|kernel|tuber|potato|onion|garlic|coffee|rice|wheat|maize|corn|soybean|sorghum|cassava|tomato|banana|citrus|orange|symptom|symptoms|infection|infected|lesion|lesions|spot|spots|rust|blight|mildew|rot|wilt|mold|mould|scab|damage|damaged|infestation|infested|defoliation)\b/i;

// A description is usable as a "good caption" when it reads like one.
export function usableDescription(d: string, title = ""): boolean {
  if (d.length < 30 || d.length > 220) return false;
  const words = d.toLowerCase().replace(/[^a-z' -]/g, " ").split(/\s+/).filter(Boolean);
  if (words.length < 6) return false;
  if (REJECT_PATTERNS.some((r) => r.test(d)) || /(fig|pdb|model|cycle|genome|distribution|diagram|map|logo|svg)/i.test(title)) return false;
  if (FOREIGN.test(d)) return false;
  if (new Set(words.filter((w) => ENGLISH_WORDS.includes(w))).size < 2) return false;
  if (!SUBJECT.test(d)) return false;
  // not just the file name again
  const bare = (s: string) => s.replace(/^file:/i, "").replace(/\.[a-z]+$/i, "").replace(/[_()\d-]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
  if (title && promptSimilarity(bare(title), bare(d)) >= 0.8) return false;
  if (/[^\x20-\x7e\u00b0\u00b1\u00b5\u00e0-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d]/.test(d)) return false; // other scripts
  return true;
}

const DISEASE_TERMS = /mildew|rust|blight|rot|spot|wilt|scab|thrips|blackleg|botrytis|fusarium|cercospora|phoma|puccinia|phytophthora|drought|frost|borer|mite|aphid|leaf ?miner|take-all|dieback|sorghum|potato|tomato|onion|garlic|coffee|maize|corn|rice|wheat|soybean|citrus|orange|eggplant|watermelon|cucumber|vine|apple|celery|lemon/g;

export const fileUrl = (u: string) => u.split("?")[0];
export const pageUrl = (title: string) => "https://commons.wikimedia.org/wiki/" + encodeURIComponent(title.replace(/ /g, "_")).replace("%3A", ":");

interface Candidate { category: string; title: string; url: string; page: string; description: string; license: string; artist: string }

type Tpl = (u: string) => string;
export const TEMPLATES: Tpl[] = [
  (u) => `Describe what this image shows: ${u}`,
  (u) => `Write an alt-text caption for the image at ${u}`,
  (u) => `What does this photograph show? ${u}`,
  (u) => `Caption this image for a plant-health report: ${u}`,
  (u) => `Look at ${u} and describe the plant, the visible symptoms and the setting.`,
  (u) => `Give a short descriptive caption (subject, symptoms, location if visible) for the image ${u}`,
  (u) => `Image: ${u}. What is the main subject and what is visible on it?`,
  (u) => `Explain in one or two sentences what is shown in the picture at ${u}.`,
  (u) => `Provide descriptive alt text for ${u}, the kind that helps a screen-reader user.`,
  (u) => `A farmer sent this photo: ${u}. Describe what it shows.`,
  (u) => `Generate a caption for the crop photo at ${u}.`,
  (u) => `Summarise the content of this image in plain words: ${u}`,
  (u) => `What is pictured at ${u}? Describe the main subject and any signs of disease or damage.`,
  (u) => `I need a one-sentence description of the image ${u} for an extension-service archive.`,
  (u) => `Tell me what you can see in ${u}.`,
  (u) => `Please produce a descriptive caption for this field photo: ${u}`,
  (u) => `Describe the scene and subject of the picture located at ${u}.`,
  (u) => `Alt text needed for an agronomy article: ${u}`,
  (u) => `Identify and describe the main subject of the image at ${u}.`,
  (u) => `Provide a caption that says what plant part is shown and what condition it is in: ${u}`,
];

async function commonsFiles(category: string): Promise<Candidate[]> {
  const u =
    "https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=categorymembers" +
    `&gcmtitle=${encodeURIComponent("Category:" + category)}&gcmtype=file&gcmlimit=100` +
    "&prop=imageinfo&iiprop=url|mime|extmetadata&iiextmetadatafilter=ImageDescription|LicenseShortName|Artist";
  const body = await fetchJson(u, { retries: 6, timeoutMs: 60_000 });
  const pages = Object.values(body.query?.pages ?? {}) as any[];
  const out: Candidate[] = [];
  for (const p of pages.sort((a, b) => a.pageid - b.pageid)) {
    const ii = p.imageinfo?.[0];
    if (!ii || !["image/jpeg", "image/png"].includes(ii.mime)) continue;
    const description = cleanDescription(ii.extmetadata?.ImageDescription?.value ?? "");
    if (!usableDescription(description, p.title)) continue;
    out.push({
      category, title: p.title, url: fileUrl(ii.url), page: pageUrl(p.title), description,
      license: ii.extmetadata?.LicenseShortName?.value ?? "", artist: cleanDescription(ii.extmetadata?.Artist?.value ?? ""),
    });
  }
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (n: string, d: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
  const nRows = Number(opt("--rows", "44"));
  const outDir = resolve(appRoot, opt("--out-dir", "evalpool/pairs"));
  const builtAt = new Date().toISOString();
  const rng = seeded(20261115);

  const picked: Candidate[] = [];
  const seenDesc = new Set<string>();
  const norm = (d: string) => d.toLowerCase().replace(/[^a-z]/g, "");
  for (const cat of CATEGORIES) {
    try {
      const files = (await commonsFiles(cat)).filter((f, i, all) => !seenDesc.has(norm(f.description)) && all.findIndex((g) => norm(g.description) === norm(f.description)) === i);
      // up to 4 per category, spread: take every k-th usable file rather than the first four
      const step = Math.max(1, Math.floor(files.length / 4));
      const take = files.filter((_, i) => i % step === 0).slice(0, 4);
      take.forEach((f) => seenDesc.add(norm(f.description)));
      picked.push(...take);
      console.log(`${String(take.length).padStart(2)} of ${String(files.length).padStart(2)} usable  ${cat}`);
    } catch (e) {
      console.log(` 0  ${cat}: ${(e as Error).message.slice(0, 100)}`);
    }
    await sleep(1500);
  }

  // deterministic shuffle, then cut to the requested size
  const order = picked.map((c, i) => ({ c, r: rng(), i })).sort((a, b) => a.r - b.r).slice(0, nRows).map((x) => x.c);
  const prompts = assignPrompts<string>(TEMPLATES, order.map((c) => c.url), rng, 0.8, {
    prefixes: ["", "", "", "Quick one: ", "For our extension-service archive: ", "Hi, ", "For a plant-health report: "],
    suffixes: ["", "", "", " Thanks.", " Keep it short.", " Plain words are fine.", " One or two sentences is enough."],
  });

  const partnerUse = new Map<string, number>();
  const rows = order.map((c, i) => {
    // a wrong caption must be about something else: other category, no shared
    // disease or pest term, little word overlap
    const terms = (d: string) => new Set(d.toLowerCase().match(DISEASE_TERMS) ?? []);
    const mine = terms(c.description);
    const pool = order.filter((o) => o.category !== c.category && promptSimilarity(o.description, c.description) < 0.5 && ![...terms(o.description)].some((t) => mine.has(t)));
    // least-used partner first, so no single wrong caption is reused over and over
    const least = Math.min(...pool.map((o) => partnerUse.get(o.page) ?? 0));
    const cands = pool.filter((o) => (partnerUse.get(o.page) ?? 0) === least);
    const other = cands[Math.floor(rng() * cands.length)];
    partnerUse.set(other.page, (partnerUse.get(other.page) ?? 0) + 1);
    return {
      prompt: prompts[i],
      chosen: c.description,
      rejected: other.description,
      label_kind: "preference_pair",
      provenance: { source_kind: "human", source_url: c.page },
    };
  });

  const intent = "IMAGE_CAPTIONING_GENERAL";
  const v = validateRows(intent, rows);
  writeJsonl(`${outDir}/${intent}.jsonl`, rows);
  writeFileSync(`${outDir}/${intent}.meta.json`, JSON.stringify({
    intent, built_at: builtAt, generator: "scripts/evalpool-build-captions.ts", rows: rows.length,
    source: "Wikimedia Commons API; descriptions are Commons contributor text (CC BY-SA 4.0 unless the file says otherwise)",
    most_similar_prompts: v.mostSimilar, validation_ok: v.ok, warnings: v.warnings.length,
    files: order.map((c) => ({ page: c.page, category: c.category, license: c.license, artist: c.artist })),
  }, null, 2) + "\n");
  console.log(`${intent}: ${rows.length} rows; most similar prompts ${v.mostSimilar ? (v.mostSimilar.similarity * 100).toFixed(0) + "%" : "n/a"}; validation ${v.ok ? "OK" : "FAILED"}, ${v.warnings.length} warnings`);
  for (const e of v.errors.slice(0, 10)) console.log(`  error row ${e.row} ${e.code}: ${e.message}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
