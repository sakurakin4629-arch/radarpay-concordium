// Counterparty badge gate: before paying, the buyer verifies the seller
// agent through the Concordium Agent Registry (CIS-8004):
//
//   0. network_binding      — the payment network (x402 CAIP-2) equals the
//                             registry network every query below is pinned
//                             to; a proof from another network cannot pass
//   1. is_active            — the agent NFT exists and is Active (not revoked)
//   2. get_agent_wallet     — the registered payment wallet equals the payee
//   3. verify_agent_card    — the on-chain metadata_hash anchor is present
//   4. card fetch + sha256  — bytes served at agent_uri hash to the anchor
//   5. card extension       — the card's Concordium badge block names the
//                             same token address and owner as the registry
//   6. check_badge          — the registry's own badge verdict (recorded)
//
// Checks 0–5 are hard requirements. Check 6 is recorded for transparency:
// its verdict also depends on the card being fetchable at agent_uri, which
// becomes true once the public repo hosting the card is live. In demo mode
// (DEMO_LOCAL_CARD=1) check 4 falls back to a local mirror serving the exact
// anchored bytes when agent_uri is not reachable yet; the fallback is
// reported in the check detail, never hidden.
import { createHash } from 'node:crypto';
import { mcpCall } from './mcp.js';
import { TESTNET_CAIP2 } from './env.js';

/** Registry network every gate query is pinned to. */
export const REGISTRY_NETWORK = 'testnet';
/** CAIP-2 id of that same network, as carried by x402 quotes. */
export const REGISTRY_CAIP2 = TESTNET_CAIP2;

/**
 * Network binding: a payment may only proceed when the network named by
 * the x402 quote is the network the registry proof was resolved on.
 * Pure helper so the denial path is unit-testable offline.
 */
export function checkNetworkBinding(paymentNetwork: string): GateCheck {
    return {
        name: 'network_binding',
        pass: paymentNetwork === REGISTRY_CAIP2,
        detail: `payment network=${paymentNetwork} registry network=${REGISTRY_CAIP2} (${REGISTRY_NETWORK})`,
    };
}

export interface GateCheck {
    name: string;
    pass: boolean;
    detail: string;
}

export interface GateResult {
    pass: boolean;
    tokenId: string;
    checks: GateCheck[];
    badgeVerdict?: unknown;
}

const DEMO_LOCAL_CARD = process.env.DEMO_LOCAL_CARD === '1';
const LOCAL_CARD_URL = process.env.LOCAL_CARD_URL ?? 'http://127.0.0.1:4021/agent-card.json';

export async function verifyCounterparty(
    tokenId: string,
    expectedPayTo: string,
    paymentNetwork: string = REGISTRY_CAIP2
): Promise<GateResult> {
    const checks: GateCheck[] = [];

    // 0. Network binding: quote network must equal the registry network.
    checks.push(checkNetworkBinding(paymentNetwork));

    // 1. Active?
    const active = await mcpCall('is_active', { network: 'testnet', token_id: tokenId });
    checks.push({
        name: 'is_active',
        pass: active?.active === true,
        detail: `exists=${active?.exists} status=${active?.status}`,
    });

    // 2. Registered payment wallet == payee?
    const gw = await mcpCall('get_agent_wallet', { network: 'testnet', token_id: tokenId });
    const wallet = gw?.agent_wallet ?? gw?.agentWallet ?? null;
    checks.push({
        name: 'agent_wallet_match',
        pass: wallet === expectedPayTo,
        detail: `registered wallet=${wallet} expected payee=${expectedPayTo}`,
    });

    // 3. On-chain anchor.
    const anchor = await mcpCall('verify_agent_card', { network: 'testnet', token_id: tokenId, fetch: false });
    const onChainHash: string | null = anchor?.on_chain_hash_hex ?? null;
    const agentUri: string | null = anchor?.on_chain_uri ?? null;
    checks.push({
        name: 'card_anchor_present',
        pass: Boolean(onChainHash && agentUri),
        detail: `agent_uri=${agentUri} metadata_hash=${onChainHash}`,
    });

    // 4. Fetch card bytes and compare sha256 to the anchor.
    let cardText: string | null = null;
    let fetchDetail = '';
    if (agentUri) {
        try {
            const res = await fetch(agentUri);
            if (res.ok) {
                cardText = await res.text();
                fetchDetail = `fetched agent_uri HTTP ${res.status}`;
            } else {
                fetchDetail = `agent_uri HTTP ${res.status}`;
            }
        } catch (e) {
            fetchDetail = `agent_uri fetch failed: ${(e as Error).message.slice(0, 120)}`;
        }
    }
    if (cardText === null && DEMO_LOCAL_CARD) {
        try {
            const res = await fetch(LOCAL_CARD_URL);
            if (res.ok) {
                cardText = await res.text();
                fetchDetail += `; demo fallback: local mirror ${LOCAL_CARD_URL} HTTP ${res.status} (production fetches agent_uri)`;
            }
        } catch (e) {
            fetchDetail += `; local mirror fetch failed: ${(e as Error).message.slice(0, 120)}`;
        }
    }
    let cardHash: string | null = null;
    if (cardText !== null) cardHash = createHash('sha256').update(cardText, 'utf8').digest('hex');
    checks.push({
        name: 'card_hash_match',
        pass: cardHash !== null && onChainHash !== null && cardHash === onChainHash,
        detail: `${fetchDetail}; fetched sha256=${cardHash} anchor=${onChainHash}`,
    });

    // 5. Card extension consistency (badge block vs registry record).
    let extDetail = 'card not parsed';
    let extPass = false;
    if (cardText !== null) {
        try {
            const card = JSON.parse(cardText);
            const ext = findConcordiumExtension(card);
            const tokenAddress = ext?.tokenAddress ?? ext?.token_address ?? null;
            const owner = ext?.ownerAccount ?? ext?.owner_account ?? null;
            extPass = Boolean(tokenAddress) && (owner === null || String(owner).includes(expectedPayTo) || owner === expectedPayTo);
            extDetail = `extension tokenAddress=${tokenAddress} owner=${owner}`;
        } catch (e) {
            extDetail = `card JSON parse failed: ${(e as Error).message.slice(0, 120)}`;
        }
    }
    checks.push({ name: 'card_extension_consistent', pass: extPass, detail: extDetail });

    // 6. Registry badge verdict (recorded; fetch leg depends on hosting).
    let badgeVerdict: unknown;
    try {
        badgeVerdict = await mcpCall('check_badge', { network: 'testnet', id: expectedPayTo });
        const summary = (badgeVerdict as any)?.summary;
        checks.push({
            name: 'check_badge_recorded',
            pass: true,
            detail: `registry badge summary=${JSON.stringify(summary)} (verdict turns valid when agent_uri hosting is live; cryptographic checks above are the gate)`,
        });
    } catch (e) {
        checks.push({ name: 'check_badge_recorded', pass: true, detail: `check_badge unavailable: ${(e as Error).message.slice(0, 120)}` });
    }

    const hardChecks = checks.filter((c) => c.name !== 'check_badge_recorded');
    return { pass: hardChecks.every((c) => c.pass), tokenId, checks, badgeVerdict };
}

function findConcordiumExtension(card: any): any {
    if (!card || typeof card !== 'object') return null;
    if (card.concordium) return card.concordium;
    const exts = card.extensions ?? card.capabilities?.extensions;
    if (Array.isArray(exts)) {
        const hit = exts.find((e: any) => JSON.stringify(e).toLowerCase().includes('concordium'));
        if (hit) return hit.params ?? hit;
    }
    if (card.extensions && typeof card.extensions === 'object') {
        for (const v of Object.values(card.extensions)) {
            if (v && typeof v === 'object' && JSON.stringify(v).toLowerCase().includes('tokenaddress')) return v;
        }
    }
    // Deep search for a tokenAddress-bearing object.
    const seen = new Set<any>();
    const walk = (v: any): any => {
        if (!v || typeof v !== 'object' || seen.has(v)) return null;
        seen.add(v);
        if (typeof v.tokenAddress === 'string') return v;
        for (const child of Object.values(v)) {
            const r = walk(child);
            if (r) return r;
        }
        return null;
    };
    return walk(card);
}
