# CropCycle

A farming agent for the Telegraph Hackathon Season II, Apps & Agents track (Resources & Agriculture). It plans what to grow, monitors the crop every day, and ranks export markets at harvest. It buys the outside data it needs from Telegraph and keeps a receipt for every paid request.

**The app is in [`apps/cropcycle/`](apps/cropcycle/).** Start with its [README](apps/cropcycle/README.md).

## Run it

Needs Node 22.5 or newer. No API keys or wallet are needed to try it.

```bash
cd apps/cropcycle
npm install
npm run cc -- farm demo   # three demo farms: Punjab, Iowa, Nakuru
npm run cc -- plan 1      # crop plan for the Punjab farm
npm run serve             # local dashboard
```

To pay Telegraph for real on Sepolia testnet, follow [docs/TUTORIAL.md](apps/cropcycle/docs/TUTORIAL.md).

## What else is in this repository

| Path | What it is |
|---|---|
| [`apps/cropcycle/docs/`](apps/cropcycle/docs/) | Decisions and assumptions, evidence of what ran, the submission answers |
| [`docs/`](docs/) | Background notes on Telegraph and the hackathon |
| [`scoring/`](scoring/) | H2 rubrics, a miner scorecard script, and the scorer and fixer agents (`.claude/agents/`) that score the app and act on the findings |
| [`experiments/telegraph-sample/`](experiments/telegraph-sample/) | An earlier minimal Telegraph client, kept for reference |
