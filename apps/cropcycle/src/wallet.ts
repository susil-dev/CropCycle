// Testnet wallet helpers: make a burner key, mint test USDC, fund escrow, read balances.
// Everything here is Ethereum Sepolia. Never put a mainnet key in .env.

import { createPublicClient, createWalletClient, formatEther, http, parseAbi, parseUnits, formatUnits } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { config } from "./config.js";

const usdcAbi = parseAbi([
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address owner) view returns (uint256)",
]);
const escrowAbi = parseAbi(["function depositUSDC(uint256 amount)"]);

const publicClient = createPublicClient({ chain: sepolia, transport: http(config.rpcUrl) });

function walletClient() {
  if (!config.privateKey) throw new Error("Set PRIVATE_KEY in .env first (npm run cc -- wallet new)");
  const account = privateKeyToAccount(config.privateKey);
  return createWalletClient({ account, chain: sepolia, transport: http(config.rpcUrl) });
}

// A fresh burner key. The caller writes it to .env; it is never printed.
export function createWallet(): { key: `0x${string}`; address: string } {
  const key = generatePrivateKey();
  return { key, address: privateKeyToAccount(key).address };
}

// The Diamond holds deposits; charges live in the node's ledger roots, so the
// node's ledger account is the balance asks are checked against.
async function escrowAccount(address: string): Promise<{ escrow: bigint; debt: bigint }> {
  const res = await fetch(`${config.nodeUrl}/v1/ledger/account/${address}`, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`node ledger account: HTTP ${res.status}`);
  const a = (await res.json()) as { available?: string; balance?: string };
  const available = BigInt(a.available ?? "0");
  const balance = BigInt(a.balance ?? "0");
  return { escrow: available > 0n ? available : 0n, debt: balance < 0n ? -balance : 0n };
}

/** Balances as numbers, for the dashboard. */
export async function walletBalances(): Promise<{ address: string; eth: number; usdc: number; escrow: number; debt: number } | undefined> {
  if (!config.privateKey) return undefined;
  const address = privateKeyToAccount(config.privateKey).address;
  const [eth, usdc, { escrow, debt }] = await Promise.all([
    publicClient.getBalance({ address }),
    publicClient.readContract({ address: config.usdc, abi: usdcAbi, functionName: "balanceOf", args: [address] }),
    escrowAccount(address),
  ]);
  return { address, eth: Number(formatEther(eth)), usdc: Number(formatUnits(usdc, 6)), escrow: Number(formatUnits(escrow, 6)), debt: Number(formatUnits(debt, 6)) };
}

export async function walletStatus() {
  const address = privateKeyToAccount(config.privateKey ?? missingKey()).address;
  const [eth, usdc, { escrow, debt }] = await Promise.all([
    publicClient.getBalance({ address }),
    publicClient.readContract({ address: config.usdc, abi: usdcAbi, functionName: "balanceOf", args: [address] }),
    escrowAccount(address),
  ]);
  console.log(`address          ${address}`);
  console.log(`Sepolia ETH      ${formatEther(eth)}`);
  console.log(`test USDC        ${formatUnits(usdc, 6)}   (pays x402 asks)`);
  console.log(`escrow balance   ${formatUnits(escrow, 6)}   (pays escrow asks)`);
  if (debt > 0n) console.log(`escrow debt      ${formatUnits(debt, 6)}   (delivery suspended until repaid)`);
}

// Anyone can mint the H2 test USDC.
export async function mintUsdc(amount: string) {
  const wallet = walletClient();
  const hash = await wallet.writeContract({
    address: config.usdc,
    abi: usdcAbi,
    functionName: "mint",
    args: [wallet.account.address, parseUnits(amount, 6)],
  });
  console.log(`mint tx ${hash}`);
  await publicClient.waitForTransactionReceipt({ hash });
  console.log(`minted ${amount} test USDC`);
}

// approve + depositUSDC on the Diamond. After this, asks can pay by escrow.
export async function depositEscrow(amount: string) {
  const wallet = walletClient();
  const value = parseUnits(amount, 6);
  const approve = await wallet.writeContract({
    address: config.usdc,
    abi: usdcAbi,
    functionName: "approve",
    args: [config.diamond, value],
  });
  console.log(`approve tx ${approve}`);
  await publicClient.waitForTransactionReceipt({ hash: approve });
  const deposit = await wallet.writeContract({
    address: config.diamond,
    abi: escrowAbi,
    functionName: "depositUSDC",
    args: [value],
  });
  console.log(`deposit tx ${deposit}`);
  await publicClient.waitForTransactionReceipt({ hash: deposit });
  console.log(`deposited ${amount} USDC into escrow`);
}

function missingKey(): never {
  throw new Error("Set PRIVATE_KEY in .env first (npm run cc -- wallet new)");
}
