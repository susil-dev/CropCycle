// Get MACHINA for intent-proposal bonds: mint free test USDC, then swap it for
// MACHINA on the MACHINA/USDC pool through Uniswap SwapRouter02 (0.3% tier),
// the route in telegraph-docs/protocol/addresses-and-params.md.
//
//   npx tsx scripts/get-machina.ts [--usdc 6 | --bonds 5] [--send]
//
// Without --send: quotes the swap with eth_call (a state override stands in
// for the USDC we do not hold yet) and prints what it would do. With --send
// (needs Sepolia ETH for gas): mint(address,uint256) on the test USDC if our
// balance is short, approve the router, exactInputSingle with 5% slippage
// protection, and print the transaction hashes. Each $1 bond costs about
// 0.144 MACHINA at the current pool price (about 1 USDC buys 0.144 MACHINA);
// --bonds N sizes the swap for N bonds plus 25% margin.

import { createWalletClient, formatEther, formatUnits, http, parseAbi, parseUnits, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { pathToFileURL } from "node:url";
import { config } from "../src/config.js";
import { erc20Abi, erc20Override, machinaForUsd, publicClient, revertText } from "./propose-intent.js";

const usdcAbi = parseAbi([
  "function mint(address to, uint256 amount)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);
const routerAbi = parseAbi([
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)",
]);

async function main() {
  const args = process.argv.slice(2);
  const opt = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  const send = args.includes("--send");
  if (!config.privateKey) throw new Error("No PRIVATE_KEY configured (see .env.example)");
  const account = privateKeyToAccount(config.privateKey);
  const pc = publicClient();

  let usdcHuman: string;
  if (opt("--bonds")) {
    const bonds = Number(opt("--bonds"));
    usdcHuman = String(Math.ceil(bonds * 1.25 * 100) / 100);
  } else usdcHuman = opt("--usdc") ?? "6";
  const amountIn = parseUnits(usdcHuman, 6);

  const [eth, usdc, machina] = await Promise.all([
    pc.getBalance({ address: account.address }),
    pc.readContract({ address: config.usdc, abi: usdcAbi, functionName: "balanceOf", args: [account.address] }),
    pc.readContract({ address: config.machina, abi: erc20Abi, functionName: "balanceOf", args: [account.address] }),
  ]);
  console.log(`wallet ${account.address}: ${formatEther(eth)} ETH, ${formatUnits(usdc, 6)} test USDC, ${formatUnits(machina, 18)} MACHINA`);
  console.log(`plan: swap ${usdcHuman} USDC for MACHINA (one $1 bond is about ${formatUnits(await machinaForUsd(pc, 1_000_000n), 18)} MACHINA)`);

  // quote: pretend we hold the USDC and have approved the router
  const swapArgs = (min: bigint) => ({
    tokenIn: config.usdc, tokenOut: config.machina, fee: 3000, recipient: account.address, amountIn, amountOutMinimum: min, sqrtPriceLimitX96: 0n,
  });
  let quoted = 0n;
  const override = await erc20Override(pc, config.usdc, account.address, config.swapRouter, amountIn, amountIn);
  if (override) {
    try {
      const sim = await pc.simulateContract({ address: config.swapRouter, abi: routerAbi, functionName: "exactInputSingle", args: [swapArgs(0n)], account: account.address, stateOverride: override });
      quoted = sim.result;
      console.log(`quote (eth_call): ${usdcHuman} USDC -> ${formatUnits(quoted, 18)} MACHINA  (enough for ${Math.floor(Number(formatUnits(quoted, 18)) / Number(formatUnits(await machinaForUsd(pc, 1_000_000n), 18)))} bonds)`);
    } catch (e) {
      console.log("quote failed:", revertText(e));
    }
  } else console.log("quote skipped: no storage layout matched / no state-override support");

  if (!send) {
    console.log("\nSimulated only. Needs Sepolia ETH for gas. To do it: npx tsx scripts/get-machina.ts --send");
    return;
  }
  if (eth === 0n) {
    console.log(`\nBLOCKED: ${account.address} holds 0 Sepolia ETH. Fund it from a Sepolia faucet, then re-run with --send.`);
    process.exit(3);
  }
  if (quoted === 0n) throw new Error("no quote, refusing to swap without slippage protection");
  const wallet = createWalletClient({ account, chain: sepolia, transport: http(config.rpcUrl) });
  const hashes: Record<string, Hex> = {};
  if (usdc < amountIn) {
    hashes.mint = await wallet.writeContract({ address: config.usdc, abi: usdcAbi, functionName: "mint", args: [account.address, amountIn - usdc] });
    console.log(`mint tx ${hashes.mint}`);
    await pc.waitForTransactionReceipt({ hash: hashes.mint });
  }
  const allowance = await pc.readContract({ address: config.usdc, abi: usdcAbi, functionName: "allowance", args: [account.address, config.swapRouter] });
  if (allowance < amountIn) {
    hashes.approve = await wallet.writeContract({ address: config.usdc, abi: usdcAbi, functionName: "approve", args: [config.swapRouter, amountIn] });
    console.log(`approve tx ${hashes.approve}`);
    await pc.waitForTransactionReceipt({ hash: hashes.approve });
  }
  hashes.swap = await wallet.writeContract({ address: config.swapRouter, abi: routerAbi, functionName: "exactInputSingle", args: [swapArgs((quoted * 95n) / 100n)] });
  console.log(`swap tx ${hashes.swap}`);
  await pc.waitForTransactionReceipt({ hash: hashes.swap });
  const after = await pc.readContract({ address: config.machina, abi: erc20Abi, functionName: "balanceOf", args: [account.address] });
  console.log(`MACHINA balance now ${formatUnits(after, 18)}`);
  console.log("tx hashes:", JSON.stringify(hashes));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
