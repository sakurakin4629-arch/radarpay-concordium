# RadarPay on Concordium — Trusted Agents

**Registry-verified, mandate-gated x402 payments between AI agents, settled on Concordium testnet.**

RadarPay is an agent-to-agent (A2A) payment system built around one rule: *an agent may only pay a counterparty it can verify, under a mandate it can audit.* This repository ports RadarPay A2A to Concordium and wires three Concordium components into a single end-to-end flow:

1. **Agent Registry (CIS-8004)** — the seller agent is registered on-chain with an A2A Agent Card whose SHA-256 is anchored in the registry. The buyer's first step is discovery through the registry, not a hardcoded URL.
2. **Verified-by-Concordium badge gate** — before paying, the buyer verifies the counterparty: agent is Active (a revoked badge is refused before signing, and the refusal is recorded), the registered payment wallet equals the payee, the served Agent Card hashes to the on-chain anchor, and the card's Concordium extension is consistent with the registry record. A bogus token fails the gate and no payment is signed.
3. **x402 payments with sponsored transactions (V1)** — the buyer signs a sponsored transfer; a self-hosted facilitator verifies it against the x402 exact-scheme rules, adds its sponsor signature (the buyer pays no gas), submits, and waits for ConcordiumBFT finalization. Data is delivered only after settlement.

On top of x402 sits RadarPay's **policy engine**: per-payment and daily spending caps, a payee allow-list restricted to registered agent wallets, quote-integrity checks against listed prices, and a human-approval gate (`NEEDS_APPROVAL`) above an auto-approve limit. Every purchase is recorded as a mandate (`created → authorized → settled → delivered`, or `refused`), so autonomous spending stays auditable. A CIS-8 binding additionally links the agent to an external EVM key, so an ERC-8004-style identity from another chain resolves to the same accountable Concordium agent.

## Live testnet evidence

All of the following were executed on Concordium testnet (see `evidence/testnet-evidence.md` for the full list):

| Step | Transaction |
| --- | --- |
| CIS-8 external-key binding | [`642c3e44…a27`](https://testnet.ccdscan.io/transactions?dhash=642c3e44fa54e613f0be2ac9d239ee1ccb8d0e53f3d63bf410d0276eadf59a27) |
| Agent registration (token 1828) | [`8e94602f…828`](https://testnet.ccdscan.io/transactions?dhash=8e94602f3ad70227f8379c451cee0e5c7c6c5a1345e26b52dcc05e8f0b26a828) |
| Agent Card anchor (`setAgentURI`) | [`2baaa41f…e4`](https://testnet.ccdscan.io/transactions?dhash=2baaa41faced4029df480086042a10fbb3f420ebe4e957deede3797f9f0bd0e4) |
| Payment wallet (`setAgentWallet`) | [`4e5b3be9…3`](https://testnet.ccdscan.io/transactions?dhash=4e5b3be9b3c92534203092cecdefb88dee796ff55f4c78ec07d3e9a715c16663) |
| **x402 settlement (1 CCD, sponsored)** | [`561e846a…dc`](https://testnet.ccdscan.io/transactions?dhash=561e846ac6dcefba0315575d3755e57f150cb52565ac93846107fad3851569dc) |
| x402 settlement, latest reproduced run (2026-12-09) | [`60cadb9b…f36`](https://testnet.ccdscan.io/transactions?dhash=60cadb9bfa22e1138689065b3544af88afd40e2b5678f17c3591da3035519f36) |
| Audit-chain head anchor (`setMetadata`, `audit_head_v1`) | [`2bbc1d35…6b5`](https://testnet.ccdscan.io/transactions?dhash=2bbc1d35d5d230f32043beb38224210298323d3e6a16e36b8143ea7864d596b5) |

The settlement transaction shows the buyer as sender with cost 0 and the facilitator as sponsor — the buyer paid exactly 1 CCD for the data and nothing for gas.

## How it works

```
Buyer agent                                   Seller agent (token 1828)
    │                                               │
    │ 1. Discover: registry lookup by CIS-8 key     │
    │ 2. Badge gate: Active? wallet match?          │
    │    card sha256 == on-chain anchor?            │
    │ 3. GET /radar ───────────────────────────────▶│
    │◀────────────── 402 PaymentRequired ───────────│
    │ 4. Policy mandate: caps, allow-list,          │
    │    quote integrity, approval gate             │
    │ 5. Sign V1 sponsored transfer (sponsor slot   │
    │    empty), GET /radar + PAYMENT-SIGNATURE ───▶│
    │                          6. verify + settle   │
    │                          ┌─────────────┐      │
    │                          │ Facilitator │──▶ Concordium testnet
    │                          └─────────────┘      │   (finalized ~10s)
    │◀────────────── 200 + radar snapshot ──────────│
    │ 7. Prove: CCDScan settlement link             │
```

## What makes the buyer side different

Most agent-payment demos verify the *seller* and then pay. RadarPay also
constrains the *buyer* — bounded autonomy for the paying agent:

- **Owner-configured spending mandate** (`src/policy.ts`): per-payment
  cap, daily cap, payee allow-list, quote-integrity against listed
  prices, and an auto-approve limit. A payment inside the mandate
  settles autonomously — no human press per payment; a payment above
  the limit returns `NEEDS_APPROVAL` and escalates to the owner instead
  of paying (demonstrated: 1 CCD settles, 3 CCD escalates).
- **Network binding** (`src/badge-gate.ts`): the badge gate refuses to pay
  when the network resolved from the registry badge does not match the
  network named in the x402 quote (CAIP-2) — a mainnet proof can never
  authorize a testnet payment, or vice versa.
- **Hash-chained audit log** (`src/policy.ts`, `src/buyer.ts`): every
  gate decision, mandate verdict, settlement, and delivery is appended to
  a SHA-256 hash chain that includes the settlement transaction hash.
  Anyone can recompute the chain and detect tampering — editing,
  reordering, or deleting an entry (including a gate refusal) breaks
  verification (`src/audit-test.ts`, 13/13 checks). The reproduced run's
  exported log is committed at `evidence/audit-log.json` (7 entries,
  head `575ff926…d5f`) and recomputes from the file alone;
  that head is anchored in the agent token's registry metadata
  (`audit_head_v1`, tx `2bbc1d35…6b5` above; read-back matches) so the
  log can be checked against the chain — `src/anchor-audit.ts`
  reproduces the anchoring. Settlement itself is direct and non-custodial:
  native CCD moves buyer→seller in one finalized sponsored transaction,
  with no escrow contract, arbiter, or review window in between. The
  chain is the record-keeping layer for accountable agents (EU AI Act
  Article 12-style audit trail): every autonomous payment traces back to
  the verified owner behind the badge.
- **Portable identity**: the seller's existing ERC-8004 (EVM) identity is
  bound to its Concordium account via CIS-8, so reputation earned
  elsewhere carries into the Concordium Agent Registry.

## Run it

```bash
npm install

# 1. Create testnet identities + accounts and fund them from the faucet.
#    Testnet identities are issued by the testnet IP without document
#    verification. Keys land in keys/accounts.json (mode 600, gitignored).
npm run setup

# 2. Bind an external EVM key (CIS-8) and register the agent (CIS-8004):
#    Agent Card build, setAgentURI anchor, setAgentWallet.
npm run register:cis8
npm run register:agent

# 3. Full E2E: facilitator + resource server + buyer agent.
#    DEMO_LOCAL_CARD=1 lets the badge gate fall back to a local mirror of
#    the anchored card bytes until agent_uri hosting is live (this repo).
DEMO_LOCAL_CARD=1 npm run demo

# Anchor the run's audit-chain head on-chain (after a demo run):
npm run anchor:audit

# Verify without any keys or network state (offline):
npx tsc --noEmit && npm run test:audit   # typecheck + 13/13 audit/binding checks
```

Once this repository is public, the Agent Card is served live at
`agent_uri`, so `npm run demo` works without `DEMO_LOCAL_CARD` and the
demo's closing registry badge-check reports `badge_valid: true`.

The demo prints a timestamped timeline: discovery, badge-gate checks (including a negative control with a bogus token), the policy mandate, settlement, delivery, and the premium-tier refusal (`NEEDS_APPROVAL`). Final state is written to `state/e2e.json`.

## Repository layout

```
agent-card.json          The exact Agent Card bytes anchored on-chain
                         (sha256 e3e808b1…383); served at agent_uri
src/
  ccd.ts                 Testnet identity issuance, account creation, faucet
  mcp.ts                 Agent Registry MCP client (builders + verification)
  registry.ts            Contract-update signing/submission, explorer links
  register-cis8.ts       CIS-8 external-key binding (EVM key proof)
  register-agent.ts      CIS-8004 registration, card anchor, payment wallet
  badge-gate.ts          Counterparty verification gate (buyer side)
  policy.ts              Mandate policy engine (caps, allow-list, approval)
  facilitator.ts         Self-hosted x402 facilitator (sponsor)
  resource-server.ts     Seller API: token-launch radar behind x402
  buyer.ts               Buyer agent: discover → gate → mandate → pay
  demo.ts                E2E orchestrator
docs/
  SUBMISSION.md          Hackathon description + path to production
  DEMO-SCRIPT.md         3-minute demo video script
evidence/
  testnet-evidence.md    Measured transactions, balances, verification log
```

## Design notes

- **Why a badge gate in front of x402?** x402 settles payments; it does not tell the buyer *who* it is paying. The registry anchor + card hash + wallet binding close that gap with on-chain evidence, and the gate refuses to sign when any check fails.
- **Why mandates on top of x402 spend controls?** The x402 client enforces asset/cap controls at signing time; RadarPay's mandates add payee allow-listing, quote integrity, daily budgets, and a human-approval threshold — the controls an operator needs before letting an agent spend autonomously. Both layers are active in the demo.
- **Why sponsored transactions?** The buyer agent needs no gas budget management: the facilitator sponsors settlement and is compensated through pricing in production. The settlement record keeps sender, sponsor, and amount separately auditable.
- **Testnet identity ≠ production identity.** Testnet identities are issued without document verification, which is what makes this demo reproducible. In production, the same flow runs on mainnet where the badge's accountability anchor is a real Concordium ID verification (see `docs/SUBMISSION.md`).

## License

MIT
