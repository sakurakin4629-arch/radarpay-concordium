# Demo video script (≤ 3 minutes)

Format: screen recording of the terminal running `npm run demo`, with CCDScan opened at the settlement step. Voice-over lines are written to be read as-is (measured 2026-12-07: 379 words = 2:32 at 150 wpm, 2:55 at 130 wpm; keep pauses to the two marked ~2s holds and it stays under 3:00). Narration order follows the demo's actual output order (settle → deliver → NEEDS_APPROVAL → audit verify → balances), verified against a rehearsal run on 2026-12-07 (demo-rerun-20261207-1651.log).

---

**[0:00–0:25] The problem**
*(Screen: title card / README top)*

> "AI agents are starting to buy data from each other. Payment rails exist — but at the moment of payment, two questions are unanswered. Who am I actually paying? And should my agent be allowed to pay this, on its own? RadarPay on Concordium answers both, with Concordium's own components."

**[0:25–0:55] Discovery + badge gate**
*(Screen: run `npm run demo`; highlight the discover + badge-gate lines)*

> "The buyer doesn't start from a URL — it discovers the seller in the Concordium Agent Registry, resolving its CIS-8 external key to token 1828. Then the badge gate runs: the agent is Active, its registered payment wallet matches the payee, and the Agent Card it serves hashes exactly to the SHA-256 anchored on-chain. And here's the negative control — a bogus token fails the gate, and no payment is ever signed."

**[0:55–1:15] Policy mandate**
*(Screen: quote + policy lines)*

> "The seller quotes one CCD through an x402 402 response. Before signing, RadarPay's policy engine issues a mandate: payee allow-list, quote integrity against the listed price, spending caps. This one is allowed — so the buyer pays the seller directly, no escrow, no arbiter."

**[1:15–2:00] x402 settlement + premium refusal**
*(Screen: settle + deliver lines; then CCDScan settlement transaction; then the policy-premium NEEDS_APPROVAL line and balances-after)*

> "The buyer signs a sponsored transaction — sponsor slot empty. Our facilitator verifies it, adds its signature, submits, and waits for ConcordiumBFT finalization. Only then is the data delivered. On CCDScan you can see it: the buyer is the sender with a cost of zero, the facilitator sponsored the energy, and exactly one CCD reached the seller. Then the premium tier: three CCD exceeds the auto-approve limit, the mandate comes back NEEDS_APPROVAL, and the agent refuses to pay autonomously. Within the limit, no human press was needed; above it, the human decides — that boundary is enforced in code. And every decision — including that refusal — was appended to a SHA-256 hash chain; verification passes, giving an EU AI Act Article 12-style record of exactly why the agent paid, or didn't. Balances confirm the settled payment: buyer minus one, seller plus one."

**[2:00–2:35] Why Concordium / production path**
*(Screen: the demo's final registry badge-check lines — badge_valid / hash_matches_on_chain — then README architecture + evidence table)*

> "Everything you just saw is live on Concordium testnet — registration, card anchor, wallet binding, settlement — each with a public transaction link in the repo. Production is a short path: mainnet registration, real ID verification, PLT stablecoin pricing, and a hosted facilitator."

**[2:35–2:50] Close**
*(Screen: repo URL)*

> "RadarPay on Concordium: agents that only pay counterparties they can verify, under mandates they can audit. The full flow reproduces from a clean checkout — link below."

---

## Recording checklist

- Run the demo from the working copy that holds `keys/` and `state/` (the `app/` checkout with `node_modules` installed), where `npm run demo` is defined; the public repo copy needs `npm install` first and has no keys. Do not run registry competitor scans immediately before the recorded run — a scan burst on 2026-12-07 drew a 429 from the registry MCP mid-demo; leave a quiet gap before recording.
- Terminal font large. Rehearse once with `DEMO_LOCAL_CARD=1 npm run demo` if needed, but **record the post-push run as plain `npm run demo`** so the badge gate fetches the Agent Card live from agent_uri and the closing badge-check lines show badge_valid=true — the local-card fallback must not be what the judges see. A second settlement is fine — testnet CCD is free. Measured 2026-12-07: cold-start process total 2m19s, but the printed flow itself (discover → balances-after) finishes in ~20s once running — start the recording at the `discover:` line, not at process launch, or pre-warm with the rehearsal run so the recorded run's output lands inside the [0:25–2:00] windows.
- Pre-open CCDScan tabs: agent registration tx and seller account only. The recorded run mints a **new** settlement tx that does not exist before the run, so its CCDScan page cannot be pre-opened: during the [1:15–2:00] window, open the settlement page from the demo's own printed `explorer:` link (the `prove:`/`explorer:` lines print the full CCDScan URL for the recorded tx).
- **Post-recording evidence sync (do this before submitting, in this order):** the recorded run mints a new settlement tx and a new audit chain, so every rehearsal-run reference below must move to the recorded run — otherwise the video shows one tx while the evidence tables cite another, and the cited audit head will not recompute from the exported log.
  1. Export the recorded run's audit log to `evidence/audit-log.json`, then run `npm run anchor:audit` to anchor its new head on-chain; note the new head hash and the new anchor tx.
  2. Replace the settlement tx `9132343a…b9ff` (and its `2026-12-08` date label) with the recorded run's settlement tx in: README.md evidence table, docs/SUBMISSION.md "Latest reproduced run" line, the paste-ready submission copy, and evidence/testnet-evidence.md "Latest reproduced run" section (demote the rehearsal run to a "Previous reproduced run" line there). The earlier settlements (`505a1e6f…dfa5`, `561e846a…9dc`) stay as prior-run links.
  3. Replace the audit head `ecf48eb5…d1a` and the anchor tx `3c7c1191…ef4d` with the new head/anchor from step 1 everywhere they appear: README.md, docs/SUBMISSION.md (two places), the paste-ready copy (two places), evidence/testnet-evidence.md. Update the entry count if the recorded chain's length differs from 7.
  3b. Add the demo video URL: insert a "### Demo video" section containing the uploaded video URL immediately after the "### Repository" section in docs/SUBMISSION.md and in the paste-ready submission copy. The Encode form's video field (if separate) gets the same URL. Do not submit with this section missing — the video is one of the five required submission items.
  4. Verify before submitting: `grep -rn "9132343a\|3c7c1191\|ecf48eb5" README.md docs/ evidence/ ` plus the paste-ready copy must return no rehearsal-run hits outside "Previous reproduced run" history lines; recompute the head from `evidence/audit-log.json` alone and match it against the `get_metadata` read-back; re-run the badge-check URL and confirm badge_valid=true; open the video URL in a private window and confirm it plays and is ≤3:00.
- Keep the badge-gate negative-control line, the NEEDS_APPROVAL line, and the audit verify=PASS line on screen long enough to read (pause ~2s each on the first two; the audit line is narrated immediately after NEEDS_APPROVAL, in output order).
- If narration is recorded separately, keep total under 3:00 including pauses.
