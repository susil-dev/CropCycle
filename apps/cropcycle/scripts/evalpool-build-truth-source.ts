// Turn a truth-source YAML file into the one-row JSONL the pool takes
// (the same as: jq -Rsc '{label_kind: "truth_source", source: .}' file.yaml).
//
//   npx tsx scripts/evalpool-build-truth-source.ts <INTENT> <file.yaml> [out.jsonl]
//
// Checks the YAML locally against the closed miner schema first. Default
// output: evalpool/pairs/<INTENT>.truth-<yaml basename>.jsonl

import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { appRoot } from "../src/config.js";
import { checkTruthSource, truthSourceRow, writeJsonl } from "../src/evalpool.js";

const [intent, yamlPath, out] = process.argv.slice(2);
if (!intent || !yamlPath) {
  console.error("usage: npx tsx scripts/evalpool-build-truth-source.ts <INTENT> <file.yaml> [out.jsonl]");
  process.exit(2);
}
const text = readFileSync(resolve(yamlPath), "utf8");
const issues = checkTruthSource(intent, text);
for (const i of issues) console.log(`${i.severity}  ${i.code}: ${i.message}`);
if (issues.some((i) => i.severity === "error")) process.exit(1);

const target = resolve(out ?? `${appRoot}/evalpool/pairs/${intent}.truth-${basename(yamlPath).replace(/\.ya?ml$/, "")}.jsonl`);
writeJsonl(target, [truthSourceRow(text)]);
console.log(`checked OK; wrote ${target}`);
