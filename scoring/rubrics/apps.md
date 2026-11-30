# Rubric: Apps & Agents track (Telegraph H2)

Source: the H2 rules page, Section 06, copied verbatim in `apps/cropcycle/docs/research/anjoman-findings.md` §2.2–2.5 (anjoman.ai/dashboard/hackathon/season-2/rules). hackathon.telegraphprotocol.com cannot be reached from this machine. If the rules change, update this file and say so in the next report.

"Only entries that meet Section 5 are scored. Every track is scored out of 100. To win, an entry needs at least 70/100 and must pass its track's technical minimum."

## Gates (pass/fail, check first)

| Gate | How to check |
|---|---|
| G1 Something working | Run the app on a new input, not the demo fixtures. |
| G2 Real Telegraph integration with genuine evidence | Paid receipts, signal hashes, tx hashes. Verify at least one with `GET /engine/v1/signal/{hash}` or the explorer. |
| G3 Repeatable results | Follow the README from scratch, then try a reasonable error case. |
| G4 Safe handling | Spending cap, keys never printed or committed, SSRF and upload limits, private data. |
| G5 Accurate claims | Every number in README/SUBMISSION/EVIDENCE matches what you can reproduce. Testnet is not presented as demand. |
| G6 Bounties repo starred | Human item; record it as unverified unless there is proof. |
| G7 Apps: at least one autonomous M2M purchase, then use of the intelligence for a meaningful task | A paid ask whose answer changed a decision. A paid ask that was rejected and replaced by a fallback does not count as "used". |
| Mission acceptance | A reviewer can **Run** it (new input), **Check** it (useful result), **Inspect** it (request plus tx/accounting evidence), **Break** it (failure case), **Reproduce** it (instructions). |

## Scored criteria

| # | Criterion | Max | Minimum | What earns points |
|---|---|---:|---:|---|
| A1 | Technical quality and mainnet readiness | 35 | 24 | Correct outputs on realistic inputs, robustness on a flaky beta network (retries, liveness, id reconciliation, not paying twice), security, tests, a clear architecture, and an honest account of how far it is from mainnet. |
| A2 | Commercial viability | 25 | – | "A clear user or buyer, a genuine problem, a useful result, sensible costs, and a believable path to adoption." The five commercial questions are answered. A paid intent is essential to the decision, not decoration. |
| A3 | Genuine independent adoption and retention | 10 | – | Verified third-party use, retention, integrations, independently funded activity. Self-use scores 0. |
| A4 | Telegraph network integration and usage quality | 5 | – | Paid asks that were routed, receipted and **used**. Sensible intent choice, using the ranking and liveness, and evidence of miners' answer quality. |
| A5 | Reproducibility, demo/tutorial, verifiable proof | 5 | – | A 2–5 min video, a tutorial, and receipts a stranger can verify. |
| A6 | Organic growth, education, developer activation | 20 | – | Four parts of 5 each, below. |

A6 parts (verbatim criteria in the source):
- **Content and education (5):** a public explanation (2), a tutorial on Telegraph's role (2), honest limitations (1).
- **Ease of adoption (5):** steps with prerequisites and an example (2), a testable demo or repo (2), troubleshooting, costs and next steps (1).
- **Organic distribution (5):** 3+ original updates on separate dates (2), shared beyond own team (2), technical follow-up (1).
- **Community activation (5):** a specific invitation (1), an independent developer acted on it (2), a further verified contribution (2).

Stars, follows and reposts alone earn nothing. Bought or coordinated engagement, or self-dealing presented as demand, is penalised.

## Delivery awards (8 × $225), selected as a set, in this order
1. Most distinct completed missions. 2. Most distinct accepted working apps. 3. Most missions served by only one entrant group. 4. Shared mission-critical capability enablement. 5. App quality. 6. Technical correctness.

## Scoring discipline
- Score only on evidence you verified this round, by running it or reading the code. Unverified claims score as absent and are listed under "not verified".
- Give each criterion a number and a one-line justification that cites the evidence.
- Every point lost should map to a finding with a repro, the files involved and a fix.
