// Offline verification for the audit chain and network binding.
// No network, no keys: exercises PolicyEngine + verifyAuditChain and the
// badge gate's network-binding helper. Run: npm run test:audit
import { PolicyEngine, verifyAuditChain } from './policy.js';
import { checkNetworkBinding, REGISTRY_CAIP2 } from './badge-gate.js';

let failures = 0;
function expect(name: string, cond: boolean, detail = '') {
    console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!cond) failures++;
}

const SELLER = 'seller-account';
const policy = new PolicyEngine({
    perPaymentCapMicro: 5_000_000n,
    dailyCapMicro: 20_000_000n,
    autoApproveLimitMicro: 2_000_000n,
    payeeAllowList: new Set([SELLER]),
    listedPricesMicro: new Map([
        ['/radar', 1_000_000n],
        ['/radar/premium', 3_000_000n],
    ]),
});

// 1. ALLOW path chains evaluate -> settle -> deliver.
const m1 = policy.evaluate('/radar', SELLER, 1_000_000n);
expect('allow-decision', m1.decision === 'ALLOW', m1.decision);
policy.markSettled(m1, 'tx-abc');
policy.markDelivered(m1);
let check = verifyAuditChain(policy.audit);
expect('chain-after-settle', check.ok && check.checked === 3, `checked=${check.checked}`);

// 2. NEEDS_APPROVAL is recorded, not silently dropped.
const m2 = policy.evaluate('/radar/premium', SELLER, 3_000_000n);
expect('needs-approval-decision', m2.decision === 'NEEDS_APPROVAL', m2.decision);
check = verifyAuditChain(policy.audit);
expect('chain-after-escalation', check.ok && check.checked === 4, `checked=${check.checked}`);

// 3. DENY (unlisted payee) is recorded too.
const m3 = policy.evaluate('/radar', 'stranger-account', 1_000_000n);
expect('deny-decision', m3.decision === 'DENY', m3.decision);
check = verifyAuditChain(policy.audit);
expect('chain-after-deny', check.ok && check.checked === 5, `checked=${check.checked}`);

// 4. Tampering with any entry breaks verification at that sequence.
const tampered = policy.audit.map((e) => ({ ...e }));
tampered[1] = { ...tampered[1], detail: tampered[1].detail.replace('tx-abc', 'tx-xyz') };
const bad = verifyAuditChain(tampered);
expect('tamper-detected', !bad.ok && bad.failedSeq === 2, `failedSeq=${bad.failedSeq}`);

// 5. Reordering breaks verification.
const reordered = [...policy.audit];
[reordered[0], reordered[1]] = [reordered[1], reordered[0]];
expect('reorder-detected', !verifyAuditChain(reordered).ok);

// 6. Network binding: registry network passes, anything else fails.
expect('binding-testnet-pass', checkNetworkBinding(REGISTRY_CAIP2).pass, REGISTRY_CAIP2);
expect('binding-foreign-fail', !checkNetworkBinding('ccd:00000000000000000000000000000000').pass);
expect('binding-empty-fail', !checkNetworkBinding('').pass);

// 7. Gate outcomes (incl. a refusal before any mandate) join the chain,
//    and deleting an entry breaks verification.
policy.recordGate('badge:999999', false, 'failing=status_active');
check = verifyAuditChain(policy.audit);
expect('gate-refusal-chained', check.ok && check.checked === 6, `checked=${check.checked}`);
const deleted = policy.audit.filter((_, i) => i !== 2);
expect('deletion-detected', !verifyAuditChain(deleted).ok);

console.log(failures === 0 ? 'AUDIT TEST: ALL PASS' : `AUDIT TEST: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
