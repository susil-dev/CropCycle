// Propose a new Telegraph intent on Ethereum Sepolia (Diamond.proposeIntent).
//
//   npx tsx scripts/propose-intent.ts <NAME>           simulate only (default)
//   npx tsx scripts/propose-intent.ts <NAME> --send    approve MACHINA + send for real
//
// Reads intents/<NAME>.json (the exact proposeIntent arguments), checks the
// proposal against the rules in telegraph-docs/using/intents.md and the
// on-chain catalog (registered prefixes, name not taken, no pending proposal),
// then simulates the call with eth_call from our address, twice:
//   1. as the chain is now (expected to stop at the $1 MACHINA bond while the
//      wallet holds none: ERC20InsufficientBalance/Allowance, which proves the
//      name, prefix, spec and description checks before it passed);
//   2. with a state override that gives our address enough MACHINA and
//      allowance, so the whole call is exercised. Nothing is sent.
// --send needs Sepolia ETH for gas and MACHINA for the bond (see
// scripts/get-machina.ts); with no gas it stops and says so. The private key
// is read through src/config.ts and never printed.

import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  createPublicClient, createWalletClient, encodeAbiParameters, formatEther, formatGwei, formatUnits, http, keccak256, pad, parseAbi, toHex,
  type Address, type Hex, type PublicClient, type StateOverride,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { appRoot, config } from "../src/config.js";

export const diamondAbi = parseAbi([
  "function getPrefixes() view returns (string[], uint8[])",
  "function isCanonicalIntent(string) view returns (bool)",
  "function intentKind(string) view returns (uint8)",
  "function intentProposalParams() view returns (uint256, uint256)",
  "function machinaToken() view returns (address)",
  "function entityBonds() view returns (uint64, uint64, uint256, uint256)",
  "function proposeIntent(string name, string description, (uint8 comparatorCode, uint32 toleranceBps, uint64 scale, string[] questionKeys, string questionTemplate, string label, string fusion, string responseFormat, string truthParams) spec)",
  "function getIntentProposal(string name) view returns ((address proposer, uint256 meta, string description, (uint8 comparatorCode, uint32 toleranceBps, uint64 scale, string[] questionKeys, string questionTemplate, string label, string fusion, string responseFormat, string truthParams) spec))",
  "function withdrawProposal(string name)",
  "error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)",
  "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
]);
export const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);
const poolAbi = parseAbi(["function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, uint8, bool)"]);

export const MACHINA_USDC_POOL = "0x3AF68f69b9c9Cb36bAc5dac6a9e2899eeB03B0f7" as const;

export function publicClient(): PublicClient {
  return createPublicClient({ chain: sepolia, transport: http(config.rpcUrl) }) as PublicClient;
}

// ---------------------------------------------------------------- proposals

export interface Spec {
  comparatorCode: number;
  toleranceBps: number;
  scale: number | string;
  questionKeys: string[];
  questionTemplate: string;
  label: string;
  fusion: string;
  responseFormat: string;
  truthParams: string;
}
export interface Proposal { name: string; description: string; spec: Spec }

export const EMPTY_SPEC: Spec = { comparatorCode: 0, toleranceBps: 0, scale: 0, questionKeys: [], questionTemplate: "", label: "", fusion: "", responseFormat: "", truthParams: "" };

export function loadProposal(name: string): Proposal {
  const file = resolve(appRoot, "intents", `${name}.json`);
  if (!existsSync(file)) throw new Error(`no ${file}`);
  const p = JSON.parse(readFileSync(file, "utf8")) as Proposal;
  if (p.name !== name) throw new Error(`${file}: name is ${p.name}, expected ${name}`);
  return p;
}

// The contract's own rules (intents.md "What can go wrong"), checked up front
// so a bad file fails here with a clear message instead of as a revert.
export function checkProposal(p: Proposal, prefixes: string[], kinds: number[]): string[] {
  const out: string[] = [];
  if (!p.description?.trim()) out.push("MinerRegistryFacet: empty description");
  if (prefixes.includes(p.name)) out.push("IntentCatalog: name is a prefix");
  const matches = prefixes.map((x, i) => ({ x, kind: kinds[i] })).filter((m) => p.name.startsWith(m.x + "_") && p.name.length > m.x.length + 1);
  if (matches.length === 0) {
    out.push("IntentCatalog: no registered prefix");
    return out;
  }
  const kind = matches.sort((a, b) => b.x.length - a.x.length)[0].kind;
  const s = p.spec;
  const empty = s.comparatorCode === 0 && Number(s.toleranceBps) === 0 && Number(s.scale) === 0 && s.questionKeys.length === 0 && !s.questionTemplate && !s.label && !s.fusion && !s.responseFormat && !s.truthParams;
  if (kind === 3) {
    if (!empty) out.push("IntentCatalog: a judgment intent takes no spec");
    return out;
  }
  if (s.comparatorCode < 0 || s.comparatorCode > 3) out.push("IntentCatalog: bad comparator");
  if ((s.comparatorCode === 1 || s.comparatorCode === 2) && Number(s.toleranceBps) <= 0) out.push("IntentCatalog: zero tolerance");
  if (Number(s.scale) <= 0) out.push("IntentCatalog: zero scale");
  if (s.questionKeys.length === 0) out.push("IntentCatalog: no question keys");
  if (s.questionKeys.some((k) => !k)) out.push("IntentCatalog: empty question key");
  if (!s.questionTemplate) out.push("IntentCatalog: empty question template");
  if (kind === 2 && !s.fusion) out.push("IntentCatalog: a hybrid intent needs fusion");
  if (kind === 1 && s.fusion) out.push("IntentCatalog: fusion is for hybrid intents");
  for (const f of ["responseFormat", "truthParams"] as const) {
    if (s[f]) { try { JSON.parse(s[f]); } catch { out.push(`${f} is not valid JSON (the node would skip the spec)`); } }
  }
  if (s.questionTemplate && !s.questionTemplate.includes("{key}")) out.push("questionTemplate has no {key}");
  return out;
}

export const specTuple = (s: Spec) => ({
  comparatorCode: s.comparatorCode, toleranceBps: s.toleranceBps, scale: BigInt(s.scale), questionKeys: s.questionKeys,
  questionTemplate: s.questionTemplate, label: s.label, fusion: s.fusion, responseFormat: s.responseFormat, truthParams: s.truthParams,
});

// ------------------------------------------------- state overrides for eth_call

// Storage slots of balances[owner] and allowances[owner][spender] for the two
// common OpenZeppelin layouts; the right one is found by probing.
const OZ5_BASE = BigInt("0x52c63247e1f47db19d5ce0460030c497f067ca4cebf71ba98eeadabe20bace00");

function mappingSlot(key: Address, slot: bigint): Hex {
  return keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [key, slot]));
}
function nestedSlot(owner: Address, spender: Address, slot: bigint): Hex {
  return keccak256(encodeAbiParameters([{ type: "address" }, { type: "bytes32" }], [spender, mappingSlot(owner, slot)]));
}

// Returns an override that makes balanceOf(owner) = balance and
// allowance(owner, spender) = allowance on `token`, or undefined if no known
// layout fits (the caller then reports the plain simulation only).
export async function erc20Override(pc: PublicClient, token: Address, owner: Address, spender: Address, balance: bigint, allowance: bigint): Promise<StateOverride | undefined> {
  const layouts: { bal: bigint; allow: bigint }[] = [{ bal: OZ5_BASE, allow: OZ5_BASE + 1n }];
  for (let b = 0n; b < 8n; b++) for (let a = 0n; a < 8n; a++) if (a !== b) layouts.push({ bal: b, allow: a });
  for (const l of layouts) {
    const stateDiff = [
      { slot: mappingSlot(owner, l.bal), value: pad(toHex(balance), { size: 32 }) },
      { slot: nestedSlot(owner, spender, l.allow), value: pad(toHex(allowance), { size: 32 }) },
    ];
    const override: StateOverride = [{ address: token, stateDiff }];
    try {
      const [b, a] = await Promise.all([
        pc.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [owner], stateOverride: override }),
        pc.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [owner, spender], stateOverride: override }),
      ]);
      if (b === balance && a === allowance) return override;
    } catch {
      return undefined; // the RPC does not support state overrides
    }
  }
  return undefined;
}

export function revertText(e: any): string {
  const errName = e?.cause?.data?.errorName ?? e?.data?.errorName;
  const args = e?.cause?.data?.args;
  const reason = e?.cause?.reason ?? e?.reason;
  const parts = [errName && `${errName}${args ? `(${args.map(String).join(", ")})` : ""}`, reason, e?.shortMessage].filter(Boolean);
  return [...new Set(parts)].join(" | ") || String(e?.message ?? e).split("\n")[0];
}

// --------------------------------------------------------- MACHINA bond size

// MACHINA wei worth `usd` (6 decimals), from the MACHINA/USDC pool's current price.
// token0 = USDC, token1 = MACHINA, so price = sqrtP^2 / 2^192 raw MACHINA per raw USDC.
export async function machinaForUsd(pc: PublicClient, usd6: bigint): Promise<bigint> {
  const [sqrtP] = await pc.readContract({ address: MACHINA_USDC_POOL, abi: poolAbi, functionName: "slot0" });
  return (usd6 * sqrtP * sqrtP) / (1n << 192n);
}

// ---------------------------------------------------------------------- main

async function main() {
  const args = process.argv.slice(2);
  const name = args.find((a) => !a.startsWith("--"));
  const send = args.includes("--send");
  if (!name) {
    console.error("usage: npx tsx scripts/propose-intent.ts <NAME> [--send]");
    process.exit(2);
  }
  if (!config.privateKey) throw new Error("No PRIVATE_KEY configured (see .env.example)");
  const account = privateKeyToAccount(config.privateKey);
  const pc = publicClient();
  const D = config.diamond;

  const p = loadProposal(name);
  console.log(`== ${p.name}  (from intents/${p.name}.json)`);
  console.log(`proposer ${account.address}`);

  const [[prefixes, kinds], canonical, bondParams] = await Promise.all([
    pc.readContract({ address: D, abi: diamondAbi, functionName: "getPrefixes" }) as Promise<[string[], number[]]>,
    pc.readContract({ address: D, abi: diamondAbi, functionName: "isCanonicalIntent", args: [p.name] }),
    pc.readContract({ address: D, abi: diamondAbi, functionName: "intentProposalParams" }),
  ]);
  const prefix = prefixes.filter((x) => p.name.startsWith(x + "_")).sort((a, b) => b.length - a.length)[0];
  const kind = prefix ? kinds[prefixes.indexOf(prefix)] : 0;
  console.log(`prefix ${prefix ?? "(none)"}  kind ${kind} (${{ 1: "deterministic", 2: "hybrid", 3: "judgment", 0: "unknown" }[kind as 0 | 1 | 2 | 3]})  already canonical: ${canonical}`);

  const problems = checkProposal(p, prefixes, kinds);
  if (canonical) problems.push("IntentCatalog: intent exists");
  if (problems.length) {
    console.log("PROPOSAL REJECTED LOCALLY:");
    problems.forEach((x) => console.log("  - " + x));
    process.exit(1);
  }
  console.log("local rule check: OK");

  // balances and bond. The Diamond of 2026-11-17 has no MACHINA token set and
  // takes bonds in test USDC at face value; the older one took MACHINA.
  const bondUsd = bondParams[0];
  const machinaAddr = (await pc.readContract({ address: D, abi: diamondAbi, functionName: "machinaToken" }).catch(() => config.machina)) as Address;
  const inUsdc = /^0x0{40}$/i.test(machinaAddr);
  const bondToken = (inUsdc ? config.usdc : machinaAddr) as Address;
  const decimals = inUsdc ? 6 : 18;
  const symbol = inUsdc ? "USDC" : "MACHINA";
  const bondMachina = inUsdc ? bondUsd : await machinaForUsd(pc, bondUsd);
  const [eth, machina, allowance] = await Promise.all([
    pc.getBalance({ address: account.address }),
    pc.readContract({ address: bondToken, abi: erc20Abi, functionName: "balanceOf", args: [account.address] }),
    pc.readContract({ address: bondToken, abi: erc20Abi, functionName: "allowance", args: [account.address, D] }),
  ]);
  console.log(`bond: $${formatUnits(bondUsd, 6)} = ${formatUnits(bondMachina, decimals)} ${symbol} (intentProposalParams() returned [${bondParams.join(", ")}])`);
  console.log(`wallet: ${formatEther(eth)} ETH, ${formatUnits(machina, decimals)} ${symbol}, allowance to Diamond ${formatUnits(allowance, decimals)} ${symbol}`);

  const call = { address: D, abi: diamondAbi, functionName: "proposeIntent" as const, args: [p.name, p.description, specTuple(p.spec)] as const, account: account.address };

  // 1. as the chain is now
  try {
    await pc.simulateContract(call);
    console.log("simulation 1 (current state): OK");
  } catch (e) {
    console.log(`simulation 1 (current state): reverts: ${revertText(e)}`);
  }
  // 2. with MACHINA and allowance granted by a state override
  const need = bondMachina * 3n; // generous: the amount is taken at the pool price at call time
  const override = await erc20Override(pc, bondToken, account.address, D, need, need);
  let sim2 = "not run (no storage layout matched or the RPC has no state overrides)";
  let sim2ok = false;
  if (override) {
    try {
      await pc.simulateContract({ ...call, stateOverride: [...override, { address: account.address, balance: 10n ** 18n }] });
      sim2 = "OK: the whole call passes (name, prefix, spec, description, bond transfer)";
      sim2ok = true;
      try {
        // the description and spec strings are written to storage, so this is millions of gas
        const gas = await pc.estimateContractGas({ ...call, stateOverride: [...override, { address: account.address, balance: 10n ** 18n }] });
        const price = await pc.getGasPrice();
        sim2 += `\n  gas estimate ${gas} (base fee ${formatGwei(price)} gwei: ${formatEther(gas * price)} ETH; with a 1 gwei tip: ${formatEther(gas * (price + 1_000_000_000n))} ETH)`;
      } catch { /* estimate is informational */ }
    } catch (e) {
      sim2 = `reverts: ${revertText(e)}`;
    }
  }
  console.log(`simulation 2 (with ${symbol} + allowance overridden): ${sim2}`);

  const cast =
    `cast send ${D} "proposeIntent(string,string,(uint8,uint32,uint64,string[],string,string,string,string,string))" ` +
    `${JSON.stringify(p.name)} <description from intents/${p.name}.json> '<spec tuple>' --rpc-url ${config.rpcUrl} --private-key $KEY`;

  if (!send) {
    console.log(`\nSimulated only. To send: fund the wallet (Sepolia ETH), run scripts/get-machina.ts --send, then`);
    console.log(`  npx tsx scripts/propose-intent.ts ${p.name} --send`);
    console.log(`(equivalent: ${cast})`);
    process.exit(sim2ok ? 0 : 1);
  }

  // ---- --send
  if (eth === 0n) {
    console.log(`\nBLOCKED: ${account.address} holds 0 Sepolia ETH, so no transaction can be sent. Fund it from a Sepolia faucet (about 0.01 ETH is enough), then re-run with --send.`);
    process.exit(3);
  }
  if (machina < bondMachina) {
    console.log(`\nBLOCKED: need ${formatUnits(bondMachina, decimals)} ${symbol} for the bond, have ${formatUnits(machina, decimals)}. ${inUsdc ? "Run: npm run cc -- wallet mint 5" : "Run: npx tsx scripts/get-machina.ts --send"}`);
    process.exit(4);
  }
  const wallet = createWalletClient({ account, chain: sepolia, transport: http(config.rpcUrl) });
  const hashes: Record<string, Hex> = {};
  if (allowance < bondMachina * 2n) {
    const approveAmount = bondMachina * 3n;
    hashes.approve = await wallet.writeContract({ address: bondToken, abi: erc20Abi, functionName: "approve", args: [D, approveAmount] });
    console.log(`approve tx ${hashes.approve}`);
    await pc.waitForTransactionReceipt({ hash: hashes.approve });
  }
  // Fail before spending gas if anything changed. The public RPC is load-balanced,
  // so a node can lag a block behind the approval: retry a few times.
  for (let i = 0; ; i++) {
    try {
      await pc.simulateContract(call);
      break;
    } catch (e) {
      if (i >= 5) throw e;
      await new Promise((r) => setTimeout(r, 4000));
    }
  }
  // `call.account` is only an address (for eth_call); sign with the local account.
  hashes.proposeIntent = await wallet.writeContract({ ...call, account });
  console.log(`proposeIntent tx ${hashes.proposeIntent}`);
  const receipt = await pc.waitForTransactionReceipt({ hash: hashes.proposeIntent });
  console.log(`status ${receipt.status}, block ${receipt.blockNumber}`);
  try {
    const stored = await pc.readContract({ address: D, abi: diamondAbi, functionName: "getIntentProposal", args: [p.name] });
    console.log("getIntentProposal:", JSON.stringify(stored, (_, v) => (typeof v === "bigint" ? v.toString() : v)).slice(0, 600));
  } catch (e) {
    console.log("getIntentProposal read-back failed:", revertText(e));
  }
  console.log("tx hashes:", JSON.stringify(hashes));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
