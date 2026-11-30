// Settings for CropCycle, read from .env (if present) and the environment.

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The app root, so the CLI works from any working directory.
export const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

try {
  process.loadEnvFile(resolve(appRoot, ".env"));
} catch {
  // no .env file: fall back to the plain environment
}

export type PaymentMode = "escrow" | "x402" | "auto";

const key = (process.env.PRIVATE_KEY || "").trim();
const anthropic = (process.env.ANTHROPIC_API_KEY || "").trim();

export const config = {
  // The H2 node. The docs' devnode.telegraphprotocol.com host may not resolve
  // from every network; this IP is the same node.
  nodeUrl: (process.env.TELEGRAPH_NODE_URL || "http://13.237.89.59:7148").replace(/\/$/, ""),
  // Testnet burner key only. Without one the app quotes every ask (free) and
  // uses free public APIs for the data, marking those values as fallbacks.
  privateKey: (/^0x[0-9a-fA-F]{64}$/.test(key) ? key : undefined) as `0x${string}` | undefined,
  payment: (process.env.TELEGRAPH_PAYMENT || "auto") as PaymentMode,
  // Hard cap on what one process run may spend on asks, in USD.
  maxSpendUsd: Number(process.env.MAX_SPEND_USD || "1.00"),
  rpcUrl: process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com",
  // A placeholder such as "dummy" counts as "not set".
  anthropicKey: anthropic.startsWith("sk-ant-") ? anthropic : undefined,
  dbPath: resolve(appRoot, process.env.CROPCYCLE_DB || "data/cropcycle.db"),
  port: Number(process.env.PORT || "8787"),

  // Ethereum Sepolia contracts used by H2 (telegraph-docs/protocol/addresses-and-params.md)
  chainId: 11155111,
  // Replaced 0x3624EB01…b99b on 2026-11-17; nothing watches the old Diamond.
  diamond: "0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b" as const,
  usdc: "0xcc194e1a843B658526D0D5C431f670028582Ae17" as const,
  machina: "0xd68305cA83C7AF42A4F720144E7416fB53F8AaF4" as const,
  swapRouter: "0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E" as const,
};
