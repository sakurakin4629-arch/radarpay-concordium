# Testnet evidence log

Measured on Concordium testnet, 2026-12-06. Every transaction below is finalized and independently verifiable on CCDScan.

## Accounts (testnet)

| Role | Address | Funding |
| --- | --- | --- |
| Seller / agent owner | `4SfFys8X1mm3JWGtnfZ2k48f7kgWbUhJhgp9giVeNp9LixLFcf` | 20,000 CCD faucet |
| Facilitator (sponsor) | `3FjMTZfFhpcZW5fuBRFqbSc5E9VrCs8ZwDvZh4GuYaaFjuxFsy` | 20,000 CCD faucet |
| Buyer | `3hZnbJ45vN5EsbPJfEa6gYHYtKV1nD18z97n5Bwzv4D7o8k32o` | 20,000 CCD faucet |

Account creation (credential deployments):

- Seller: https://testnet.ccdscan.io/transactions?dhash=d4c1b3d074d62aa568f711f8392a71e6f710e3958f456de6277ed1e0c8e63ee6
- Facilitator: https://testnet.ccdscan.io/transactions?dhash=fe8fe65a5eb5f0f61fe5803af12b2b5c7ab259ab2efd82703637e6ae8c58b9b9
- Buyer: https://testnet.ccdscan.io/transactions?dhash=fe9663b3e74274d8faf650122257ff462ade593d0777c8b6cfdccea9bb765d22

Identities were issued programmatically through the testnet identity provider (V1 issuance flow; testnet identities require no document verification). Identities: operator (seller cred 0, facilitator cred 1), buyer (cred 0).

## Registry (CIS-8004 / CIS-8, testnet)

Contracts: CIS-8004 `12802.0`, CIS-8 `12801.0` (via Agent Registry MCP `contract_info`).

| Step | Transaction | Result |
| --- | --- | --- |
| CIS-8 `registerExternalKey` (EVM key `0x5c23F5c6ea5825d2BfEB05F5Ed730C701501eA13`, personal-sign proof) | https://testnet.ccdscan.io/transactions?dhash=642c3e44fa54e613f0be2ac9d239ee1ccb8d0e53f3d63bf410d0276eadf59a27 | finalized, success |
| CIS-8004 `register` (with CIS-8 external reference) | https://testnet.ccdscan.io/transactions?dhash=8e94602f3ad70227f8379c451cee0e5c7c6c5a1345e26b52dcc05e8f0b26a828 | token_id **1828**, token address `JyP9UZqGFXKR5yevQawFn`, status Active |
| `setAgentURI` (card anchor) | https://testnet.ccdscan.io/transactions?dhash=2baaa41faced4029df480086042a10fbb3f420ebe4e957deede3797f9f0bd0e4 | agent_uri pinned, metadata_hash `e3e808b1739559871f4afc7f04bf839228c422a1b2fa37409f41de3d5b819383` |
| `setAgentWallet` (wallet-key signed) | https://testnet.ccdscan.io/transactions?dhash=4e5b3be9b3c92534203092cecdefb88dee796ff55f4c78ec07d3e9a715c16663 | payment wallet = seller account |

Agent Card: `agent-card.json` in the repo root, 3,056 bytes, sha256 `e3e808b1739559871f4afc7f04bf839228c422a1b2fa37409f41de3d5b819383` — byte-identical to the on-chain anchor (verified locally and via MCP `verify_agent_card` anchor read).

Badge gate verification (buyer side, MCP): `is_active` → Active; `get_agent_wallet` → seller account; `verify_agent_card` → on-chain hash equals the card sha256; card extension tokenAddress `ccd:4221332d34e1694168c2a0c0b3fd0f27/cis-2:JyP9UZqGFXKR5yevQawFn`. Negative control: token 999999 fails `is_active`, wallet match, anchor, and hash checks → refused. `check_badge` records the agent on-chain; its fetch leg turns valid once `agent_uri` hosting (this repo) is live.

## x402 settlement (exact scheme, V1 sponsored)

| Item | Value |
| --- | --- |
| Settlement tx | https://testnet.ccdscan.io/transactions?dhash=561e846ac6dcefba0315575d3755e57f150cb52565ac93846107fad3851569dc |
| Also on | https://ccdexplorer.io/testnet/transaction/561e846ac6dcefba0315575d3755e57f150cb52565ac93846107fad3851569dc |
| Status | finalized (block `f687bf0eb0764b96a8a9d0c74329708a18b811a51cdd1d1221adc1767158ee11`) |
| Sender (buyer) | `3hZnbJ45vN5EsbPJfEa6gYHYtKV1nD18z97n5Bwzv4D7o8k32o`, cost 0 (sponsored) |
| Sponsor (facilitator) | `3FjMTZfFhpcZW5fuBRFqbSc5E9VrCs8ZwDvZh4GuYaaFjuxFsy`, cost 6,724,023 microCCD (energy 635 NRG, testnet pricing) |
| Transfer | 1,000,000 microCCD (1 CCD) → seller |

Balances (CCD, measured via node before/after):

| Account | Before | After | Delta |
| --- | --- | --- | --- |
| Buyer | 20,000.000000 | 19,999.000000 | −1.000000 |
| Seller | 19,884.321538 | 19,885.321538 | +1.000000 |
| Facilitator | 20,000.000000 | 19,993.275977 | −6.724023 |

Policy outcomes in the same run: `/radar` (1 CCD) → mandate ALLOW → settled → delivered; `/radar/premium` (3 CCD) → NEEDS_APPROVAL → refused without signing.

## Latest reproduced run (2026-12-09 05:28 JST, recorded demo run)

- Settlement (1 CCD, sponsored): https://testnet.ccdscan.io/transactions?dhash=60cadb9bfa22e1138689065b3544af88afd40e2b5678f17c3591da3035519f36
- Badge gate all PASS (incl. network binding); bogus token 999999 refused; premium 3 CCD → NEEDS_APPROVAL; audit chain 7 entries verify=PASS (head 575ff926…d5f) — gate outcomes (seller PASS, bogus-token refusal, network-binding PASS) are chained alongside mandate decisions, settlement, and delivery.
- Audit-head anchor: the head above is anchored in token 1828's registry metadata (`audit_head_v1`, hex text) — https://testnet.ccdscan.io/transactions?dhash=2bbc1d35d5d230f32043beb38224210298323d3e6a16e36b8143ea7864d596b5 — read-back via `get_metadata` matches the recomputed head from `evidence/audit-log.json` (2026-12-09 05:31 JST).
- Balances: buyer 19,994 → 19,993 (−1), seller 19,832.426674 → 19,833.426674 (+1), facilitator 19,959.448157 → 19,952.556623 (−6.891534 sponsored energy).
- Demo wall-clock: the printed flow (badge-gate → balances-after) completes in ~18s once running.
- Previous reproduced run (2026-12-08 08:55 JST): settlement https://testnet.ccdscan.io/transactions?dhash=9132343a05a5bc77256c47bdaae4acdb906e45df43346a808c811926f16cb9ff (audit chain 7 entries, head ecf48eb5…d1a, anchor 3c7c1191…ef4d).
- Previous reproduced run (2026-12-07 21:58 JST): settlement https://testnet.ccdscan.io/transactions?dhash=5b6fc2ba9443d30dc1ca3ad79649e9619ab1ff4287bbf571f0bb3aa482879737 (audit chain 7 entries, head 3abe89ee…feb3, anchor c1787346…95d3).
- Earlier reproduced run (2026-12-07 16:55 JST): settlement https://testnet.ccdscan.io/transactions?dhash=cccdfafb2aeb7f951f2c08cba9e605c76fbe7e8a360c130368b271c2477b9ead (audit chain 4 entries, head b712348a…2555).
- Earlier reproduced run: settlement (1 CCD, sponsored) https://testnet.ccdscan.io/transactions?dhash=505a1e6f9d723b7424f4481fc2be66863347877856d84dd5599763216a67dfa5 (cited as the second reproduced-run link in docs/SUBMISSION.md).

## Reproduce

```bash
npm install
npm run setup          # identities + accounts + faucet
npm run register:cis8  # CIS-8 binding
npm run register:agent # CIS-8004 registration + card anchor + wallet
DEMO_LOCAL_CARD=1 npm run demo
```

Note: `register:agent` mints a new token for a fresh seller account; the token id above belongs to the evidence run. The anchored card in this repo corresponds to token 1828.
