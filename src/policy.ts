// RadarPay policy engine, ported to Concordium.
//
// RadarPay A2A gated every payment behind a Cart Mandate + policy check
// (spending caps, payee allow-list, quote integrity, human approval above an
// auto-approve limit) before producing a signed Payment Mandate. The same
// mandate discipline is kept here: a payment may only be signed when the
// policy returns ALLOW. NEEDS_APPROVAL blocks autonomous signing and hands
// the decision to the human operator; DENY blocks outright.
//
// Every mandate decision and state transition is appended to a SHA-256
// hash-chained audit log. Each entry hashes its predecessor, so any third
// party holding the exported log can verify the chain and detect tampering
// without trusting the payer's private records. Settlement entries carry
// the on-chain transaction hash, linking the audit trail to CCDScan.
//
// Amounts are microCCD (1 CCD = 1_000_000 microCCD).

import { createHash } from 'node:crypto';

export type PolicyDecision = 'ALLOW' | 'NEEDS_APPROVAL' | 'DENY';

export interface PolicyConfig {
    /** Hard cap for a single payment. */
    perPaymentCapMicro: bigint;
    /** Rolling daily cap across all payments. */
    dailyCapMicro: bigint;
    /** Payments at or below this amount may proceed without a human. */
    autoApproveLimitMicro: bigint;
    /** Only these payees (registered agent wallets) may be paid. */
    payeeAllowList: Set<string>;
    /** Expected price per resource id, for quote-integrity checks. */
    listedPricesMicro: Map<string, bigint>;
}

export interface Mandate {
    id: string;
    resourceId: string;
    payTo: string;
    amountMicro: bigint;
    decision: PolicyDecision;
    reasons: string[];
    state: 'created' | 'authorized' | 'settled' | 'delivered' | 'refused';
    settlementTx?: string;
    createdAt: string;
}

let mandateSeq = 0;

export interface AuditEntry {
    seq: number;
    mandateId: string;
    event: 'gate' | 'evaluated' | 'settled' | 'delivered';
    detail: string;
    at: string;
    prevHash: string;
    hash: string;
}

const GENESIS_HASH = '0'.repeat(64);

function auditHash(e: Omit<AuditEntry, 'hash'>): string {
    const canonical = [e.seq, e.mandateId, e.event, e.detail, e.at, e.prevHash].join('|');
    return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * Verifies a hash-chained audit log: sequence, linkage, and every entry
 * hash must recompute. Returns the first failing sequence number, if any.
 * Pure function — any holder of the exported log can run it.
 */
export function verifyAuditChain(entries: AuditEntry[]): { ok: boolean; checked: number; failedSeq?: number } {
    let prev = GENESIS_HASH;
    for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        if (e.seq !== i + 1 || e.prevHash !== prev || auditHash(e) !== e.hash) {
            return { ok: false, checked: i, failedSeq: e.seq };
        }
        prev = e.hash;
    }
    return { ok: true, checked: entries.length };
}

export class PolicyEngine {
    private spentTodayMicro = 0n;
    readonly mandates: Mandate[] = [];
    readonly audit: AuditEntry[] = [];

    constructor(private readonly config: PolicyConfig) {}

    private appendAudit(mandateId: string, event: AuditEntry['event'], detail: string): AuditEntry {
        const entry: AuditEntry = {
            seq: this.audit.length + 1,
            mandateId,
            event,
            detail,
            at: new Date().toISOString(),
            prevHash: this.audit.length ? this.audit[this.audit.length - 1].hash : GENESIS_HASH,
            hash: '',
        };
        entry.hash = auditHash(entry);
        this.audit.push(entry);
        return entry;
    }

    /**
     * Records a pre-payment gate outcome (badge gate, network binding) in
     * the same hash chain, so refusals that happen before a mandate exists
     * are part of the third-party-verifiable record too.
     */
    recordGate(subject: string, pass: boolean, detail: string): void {
        this.appendAudit(`gate:${subject}`, 'gate', `pass=${pass} ${detail}`);
    }

    /** Current audit-chain head hash (GENESIS_HASH when empty). */
    get auditHead(): string {
        return this.audit.length ? this.audit[this.audit.length - 1].hash : GENESIS_HASH;
    }

    /**
     * Evaluates a payment quote and records a mandate. The mandate must be
     * ALLOW before any payment payload is signed.
     */
    evaluate(resourceId: string, payTo: string, amountMicro: bigint): Mandate {
        const reasons: string[] = [];
        let decision: PolicyDecision = 'ALLOW';

        if (!this.config.payeeAllowList.has(payTo)) {
            decision = 'DENY';
            reasons.push(`payee ${payTo} is not on the allow-list (registered agent wallets only)`);
        }
        const listed = this.config.listedPricesMicro.get(resourceId);
        if (listed === undefined) {
            decision = 'DENY';
            reasons.push(`resource ${resourceId} has no listed price; refusing unpriced quote`);
        } else if (amountMicro !== listed) {
            decision = 'DENY';
            reasons.push(`quote integrity failed: quoted ${amountMicro} microCCD != listed ${listed} microCCD`);
        }
        if (amountMicro > this.config.perPaymentCapMicro) {
            decision = 'DENY';
            reasons.push(`amount ${amountMicro} exceeds per-payment cap ${this.config.perPaymentCapMicro}`);
        }
        if (this.spentTodayMicro + amountMicro > this.config.dailyCapMicro) {
            decision = 'DENY';
            reasons.push(`daily cap ${this.config.dailyCapMicro} would be exceeded (spent ${this.spentTodayMicro})`);
        }
        if (decision === 'ALLOW' && amountMicro > this.config.autoApproveLimitMicro) {
            decision = 'NEEDS_APPROVAL';
            reasons.push(`amount ${amountMicro} exceeds auto-approve limit ${this.config.autoApproveLimitMicro}; human approval required`);
        }
        if (decision === 'ALLOW') reasons.push('all policy checks passed');

        const mandate: Mandate = {
            id: `mandate-${++mandateSeq}`,
            resourceId,
            payTo,
            amountMicro,
            decision,
            reasons,
            state: decision === 'ALLOW' ? 'authorized' : 'refused',
            createdAt: new Date().toISOString(),
        };
        this.mandates.push(mandate);
        this.appendAudit(
            mandate.id,
            'evaluated',
            `resource=${resourceId} payTo=${payTo} amountMicro=${amountMicro} decision=${decision} reasons=${reasons.join('; ')}`
        );
        return mandate;
    }

    markSettled(mandate: Mandate, settlementTx: string): void {
        mandate.state = 'settled';
        mandate.settlementTx = settlementTx;
        this.spentTodayMicro += mandate.amountMicro;
        this.appendAudit(mandate.id, 'settled', `settlementTx=${settlementTx} amountMicro=${mandate.amountMicro}`);
    }

    markDelivered(mandate: Mandate): void {
        mandate.state = 'delivered';
        this.appendAudit(mandate.id, 'delivered', `resource=${mandate.resourceId} settlementTx=${mandate.settlementTx ?? ''}`);
    }

    get spentToday(): bigint {
        return this.spentTodayMicro;
    }
}
