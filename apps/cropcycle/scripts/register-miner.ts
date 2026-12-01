// Register (or update) CropCycle's own miner on the Telegraph Diamond.
//
//   npx tsx scripts/register-miner.ts            check + dry run only (default)
//   npx tsx scripts/register-miner.ts --send     approve the bond + register for real
//   npx tsx scripts/register-miner.ts --send --update <registrationId>
//
// The YAML is hashed exactly as the miner site serves it (the node verifies
// the SHA-256 of the served bytes), and the hash is compared with
// miner/public/miner.yaml so a stale deploy is caught before gas is spent.
// The private key is read through src/config.ts and never printed.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createWalletClient, formatUnits, http, parseAbi, parseEventLogs, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { appRoot, config } from "../src/config.js";
import { publicClient } from "./propose-intent.js";

const SITE = "https://cropcycle-miner.netlify.app";
const YAML_URL = `${SITE}/miner.yaml`;
const INTENTS = ["WEATHER_FORECAST_GENERAL", "STORM_ALERT_GENERAL", "NEWS_SEARCH_GENERAL", "WEATHER_CHECK_TEMPERATURE", "WEATHER_FORECAST_VERIFY_GENERAL"]; // must match miner.yaml supported_intents
const MIN_PRICE = 10_000n; // $0.01, the floor

const abi = parseAbi([
  "function isCanonicalIntent(string) view returns (bool)",
  "function quoteMinerBond(uint256) view returns (uint256, uint256)",
  "function minerBondOf(address) view returns (uint256, uint256, uint256)",
  "function registerMiner(string yamlUrl, bytes32 yamlHash, address feeAddress, uint256 minPriceUsdc, string[] supportedIntents) returns (uint256)",
  "function updateMiner(uint256 oldRegistrationId, string yamlUrl, bytes32 yamlHash, address feeAddress, uint256 minPriceUsdc, string[] supportedIntents) returns (uint256)",
  "event MinerRegistered(uint256 indexed registrationId, address indexed miner, string yamlUrl, bytes32 yamlHash, address feeAddress, uint256 minPriceUsdc, string[] supportedIntents)",
]);
const erc20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function allowance(address, address) view returns (uint256)", "function approve(address, uint256) returns (bool)"]);

const args = process.argv.slice(2);
const send = args.includes("--send");
const updateIdx = args.indexOf("--update");
const oldId = updateIdx >= 0 ? BigInt(args[updateIdx + 1] ?? "") : undefined;

if (!config.privateKey) throw new Error("PRIVATE_KEY missing in .env");
const account = privateKeyToAccount(config.privateKey);
const pc = publicClient();
const D = config.diamond;

// 1) The served YAML is the committed one.
const res = await fetch(YAML_URL, { signal: AbortSignal.timeout(20_000) });
if (!res.ok) throw new Error(`${YAML_URL} answered ${res.status}: the node could not fetch it either`);
const served = Buffer.from(await res.arrayBuffer());
if (!/^version: "1"/.test(served.toString("utf8"))) throw new Error(`${YAML_URL} is not the miner YAML (a login page?)`);
const local = readFileSync(resolve(appRoot, "miner/public/miner.yaml"));
const hash = `0x${createHash("sha256").update(served).digest("hex")}` as Hex;
if (!served.equals(local)) throw new Error("served miner.yaml differs from miner/public/miner.yaml: redeploy first (npm run miner:deploy)");
console.log(`yaml     ${YAML_URL}\nsha256   ${hash}`);

// 2) The endpoints answer.
for (const p of ["/v1/health", "/v1/forecast?location=Nakuru%2C%20Kenya", "/v1/storm?location=-0.28%2C36.07", "/v1/temperature?location=London", "/v1/verify?location=Kerman%2C%20California&date=2025-06-14"]) {
  const r = await fetch(SITE + p, { signal: AbortSignal.timeout(60_000) });
  console.log(`check    ${p} -> ${r.status}`);
  if (!r.ok) throw new Error(`${p} answered ${r.status}`);
}

// 3) Intents and bond.
for (const i of INTENTS) if (!(await pc.readContract({ address: D, abi, functionName: "isCanonicalIntent", args: [i] }))) throw new Error(`${i} is not canonical`);
const [, bondUsdc] = await pc.readContract({ address: D, abi, functionName: "quoteMinerBond", args: [BigInt(INTENTS.length)] });
const [, covered] = await pc.readContract({ address: D, abi, functionName: "minerBondOf", args: [account.address] });
const need = bondUsdc > covered ? bondUsdc - covered : 0n;
const [bal, allowance] = await Promise.all([
  pc.readContract({ address: config.usdc, abi: erc20, functionName: "balanceOf", args: [account.address] }),
  pc.readContract({ address: config.usdc, abi: erc20, functionName: "allowance", args: [account.address, D] }),
]);
console.log(`bond     ${formatUnits(need, 6)} USDC to take (wallet ${formatUnits(bal, 6)}, allowance ${formatUnits(allowance, 6)})`);
if (bal < need) throw new Error("not enough test USDC for the bond: npm run cc -- wallet mint 5");

const wallet = createWalletClient({ account, chain: sepolia, transport: http(config.rpcUrl) });
if (send && allowance < need) {
  const h = await wallet.writeContract({ address: config.usdc, abi: erc20, functionName: "approve", args: [D, need] });
  await pc.waitForTransactionReceipt({ hash: h });
  console.log(`approve  ${h}`);
}

// 4) Dry run, then send. Before the approval exists the dry run can only fail on allowance.
const call =
  oldId != null
    ? ({ functionName: "updateMiner", args: [oldId, YAML_URL, hash, account.address, MIN_PRICE, INTENTS] } as const)
    : ({ functionName: "registerMiner", args: [YAML_URL, hash, account.address, MIN_PRICE, INTENTS] } as const);
try {
  const sim = await pc.simulateContract({ address: D, abi, account, ...call } as any);
  console.log(`dry run  ok, registrationId would be ${sim.result}`);
} catch (e) {
  // viem puts the revert reason on the line after "reverted with the following reason:", so keep the first few lines.
  const msg = (e as Error).message.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 3).join(" ");
  if (send || !/allowance/i.test(msg)) throw new Error(`dry run reverted: ${msg}`);
  console.log(`dry run  stops at the bond allowance, as expected before --send: ${msg.trim()}`);
}
if (!send) {
  console.log("not sent (add --send)");
  process.exit(0);
}
const tx = await wallet.writeContract({ address: D, abi, ...call } as any);
const receipt = await pc.waitForTransactionReceipt({ hash: tx });
const ev = parseEventLogs({ abi, logs: receipt.logs, eventName: "MinerRegistered" })[0];
console.log(`${call.functionName} ${tx} status ${receipt.status}`);
console.log(`registrationId ${ev?.args.registrationId ?? "?"}`);
console.log(`next: the node activates it in ~10-15 min. Check: curl ${config.nodeUrl}/api/miners/${ev?.args.registrationId ?? "<id>"}`);
