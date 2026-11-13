// Settings for the sample, read from .env (if present) and the environment.

try {
  process.loadEnvFile(".env");
} catch {
  // no .env file: fall back to the plain environment
}

export type PaymentMode = "escrow" | "x402" | "auto";

export const config = {
  // The H2 node. The docs' devnode.telegraphprotocol.com host may not resolve
  // from every network; this IP is the same node.
  nodeUrl: (process.env.TELEGRAPH_NODE_URL || "http://13.237.89.59:7148").replace(/\/$/, ""),
  // Testnet burner key only. Without one, the app runs everything that is free
  // (discovery and price quotes) and stops before paying.
  privateKey: process.env.PRIVATE_KEY as `0x${string}` | undefined,
  payment: (process.env.TELEGRAPH_PAYMENT || "auto") as PaymentMode,
  // Hard cap on what one process run may spend on asks, in USD.
  maxSpendUsd: Number(process.env.MAX_SPEND_USD || "0.10"),
  rpcUrl: process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com",

  // Ethereum Sepolia contracts used by H2 (docs/Telegraph Protocol - How It Works.md)
  chainId: 11155111,
  diamond: "0x3624EB012B5E998BB57B6bE6C9Cfc9c4bc5eb99b" as const,
  usdc: "0xcc194e1a843B658526D0D5C431f670028582Ae17" as const,
};
