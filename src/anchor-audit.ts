// Anchors the demo run's audit-chain head in the agent token's on-chain
// metadata (CIS-8004 setMetadata), so a third party can verify the
// exported audit log against the chain without trusting the operator:
// recompute the chain from evidence/audit-log.json, then compare its
// head with the `audit_head_v1` metadata value read back via
// get_metadata (or the anchor transaction on CCDScan).
//
// Run after src/demo.ts:
//   npm run anchor:audit
import './env.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { makeClient } from './ccd.js';
import { loadKeys, submitContractUpdate, summarySucceeded, txLink } from './registry.js';
import { mcpCall } from './mcp.js';
import { verifyAuditChain, type AuditEntry } from './policy.js';

const TOKEN_ID = '1828';
const METADATA_KEY = 'audit_head_v1';

const e2e = JSON.parse(readFileSync(new URL('../state/e2e.json', import.meta.url), 'utf8'));
const audit: AuditEntry[] = e2e.audit;
const check = verifyAuditChain(audit);
if (!check.ok) throw new Error(`audit chain verification failed at seq ${check.failedSeq}`);
const head = audit.length ? audit[audit.length - 1].hash : '0'.repeat(64);
if (e2e.auditHead && e2e.auditHead !== head) throw new Error('auditHead in e2e.json does not match recomputed head');
console.log(`audit chain verified: entries=${audit.length} head=${head}`);

// The CIS-8004 contract rejects metadata values that are not short UTF-8
// text (invoke-measured 2026-12-07: raw 32-byte head and a 207-byte JSON
// payload both reject with -7208; the 64-char hex text succeeds). Anchor
// the head as hex text; the settlement tx and entry count live inside the
// exported audit log itself, whose recomputed head must equal this value.
const valueHex = Buffer.from(head, 'utf8').toString('hex');

const keys = loadKeys();
const seller = keys.operator.accounts.seller;
const payload = await mcpCall('build_set_metadata', {
    network: 'testnet',
    token_id: TOKEN_ID,
    key: METADATA_KEY,
    value_hex: valueHex,
    sender: seller.address,
});
const client = makeClient();
const res = await submitContractUpdate(client, seller, payload);
// Persist the tx hash before any further check so a later failure cannot
// lose it (the first run crashed after finalization and the hash had to be
// recovered from the account history).
console.log('anchor tx:', res.txHash);
writeFileSync(
    new URL('../state/audit-anchor-tx.json', import.meta.url),
    JSON.stringify({ anchorTx: res.txHash, explorer: txLink(res.txHash), head }, null, 2)
);
console.log('anchor succeeded:', summarySucceeded(res.summary));
if (!summarySucceeded(res.summary)) throw new Error('anchor transaction did not succeed');

// Read back and compare.
const back: any = await mcpCall('get_metadata', { network: 'testnet', token_id: TOKEN_ID, key: METADATA_KEY });
const backHex: string = back?.value_hex ?? back?.valueHex ?? '';
const decoded = Buffer.from(backHex, 'hex').toString('utf8');
if (decoded !== head) throw new Error(`anchored head mismatch: ${decoded} != ${head}`);
console.log('anchored head read-back matches:', decoded);

const record = {
    tokenId: TOKEN_ID,
    metadataKey: METADATA_KEY,
    head,
    entries: audit.length,
    settlementTx: e2e.settlementTx,
    anchorTx: res.txHash,
    explorer: txLink(res.txHash),
    anchoredAt: new Date().toISOString(),
};
writeFileSync(new URL('../state/audit-anchor.json', import.meta.url), JSON.stringify(record, null, 2));
writeFileSync(
    new URL('../state/audit-log-export.json', import.meta.url),
    JSON.stringify({ head, entries: audit }, null, 2)
);
console.log('state saved to state/audit-anchor.json + state/audit-log-export.json');
console.log('explorer:', record.explorer);
