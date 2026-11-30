# Scoring loop

The loop scores a hackathon entry and its miners against the H2 rubrics, then hands the findings to a coding agent that fixes them. Then the entry is scored again.

```text
hackathon-scorer ──► scoring/reports/<date>-<app>/{report.md, findings.json, miners.md, miners.json}
        ▲                                   │
        └──── re-score ◄── codebase-updater ◄┘  (fixes owner:"code" findings, marks status)
```

| Piece | What it is |
|---|---|
| `rubrics/apps.md`, `miners.md`, `evaluators.md` | Track weights, gates and minimums, with their sources. The protocol's own miner-scoring parameters are in `miners.md`. |
| `score-miners.mjs` | Deterministic miner scorecard and routing verdicts (`PAY`, `PROBE`, `SKIP_PAID`, `NO_SUPPLY`). Uses the live leaderboard, the miner registry and the app's ledger. No dependencies. |
| `../.claude/agents/hackathon-scorer.md` | Judge agent: verifies by running, scores, writes `findings.json`. |
| `../.claude/agents/codebase-updater.md` | Fixer agent: works through code-owned findings, tests first, and updates statuses. |
| `reports/` | One folder per round. |

## Run

```bash
# miners only (about 5 s, free routes)
node scoring/score-miners.mjs --ledger apps/cropcycle/evidence/ledger-paid-2026-11-14.json --out scoring/reports/$(date +%F)-cropcycle

# full loop, from Claude Code at the repo root
#   "use the hackathon-scorer agent on apps/cropcycle"
#   "use the codebase-updater agent on scoring/reports/<date>-cropcycle/findings.json"
```

The agents only load when Claude Code is started from the repo root (`Telegraph-Hackathon/`), where `.claude/agents/` lives.
