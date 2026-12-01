# Rubric: Evaluators track (Telegraph H2)

Source: H2 rules client bundle, summarised in `apps/cropcycle/docs/research/anjoman-findings.md` §2.2, with parameters from `telegraph-docs/scoring/*.md` and `protocol/addresses-and-params.md`.

| # | Criterion | Max | Minimum | How to check |
|---|---|---:|---:|---|
| E1 | Measurement validity | 40 | 28 | Pairs: the chosen answer is really better (verify against a truth API). Truth sources: they return the intent's value and agree with other sources within tolerance. Adapters: win rate on held-out pairs. |
| E2 | Integrity and robustness | 15 | – | No near-duplicates or templated prompts, no leaked answers, and nothing an attacker could game. Provenance class `attested`. |
| E3 | Reproducibility and protocol compatibility | 10 | – | Generators re-run deterministically. Rows were accepted by the node (`uploads.log.jsonl`) and reached `eligible`. Truth-source YAML passes the miner schema. |
| E4 | Coverage and improvement | 10 | – | It filled an empty or under-5-contributor pool, or moved an intent from unranked to ranked, or changed the leaderboard. |
| E5 | Docs | 5 | – | How the material was built, its limits and licences. |
| E6 | Growth | 20 | – | Same four parts as Apps A6. |

Protocol facts that bound the score:
- A judgment pool is used only once it has enough contributors. The docs said **5**; the live node reported `min_submitters: 3` on 2026-12-01 (`GET /api/evalpool/status`). Trust the node.
- At most half of a pool can come from one contributor, once the pool passes 200 rows.
- Material is frozen at each epoch rollover.
- Adapter promotion needs the current module's win rate + 2 points, at least 70% overall and 60% per child with ≥ 10 pairs, on 30-pair hidden samples.
- Registrations must target the current Diamond. **The Diamond changed on 17 Nov 2026**: `0x3624…b99b` is retired and nothing sent there is seen. Check `protocol/addresses-and-params.md` for the live address.
