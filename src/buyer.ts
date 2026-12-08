// Buyer agent: discover -> badge gate -> policy mandate -> x402 pay ->
// deliver -> prove. Mirrors RadarPay A2A's mandate-gated purchase flow,
// with the Concordium Agent Registry as the counterparty trust anchor.
import './env.js';
import { AccountAddress, buildBasicAccountSigner } from '@concordium/web-sdk';
import { x402Client, wrapFetchWithPayment, decodePaymentResponseHeader } from '@x402/fetch';
import { ExactConcordiumScheme } from '@x402/concordium/exact/client';
import { TESTNET_CAIP2 } from './env.js';
import { getBalanceCcd, makeClient } from './ccd.js';
import { loadKeys, txLink } from './registry.js';
import { mcpCall } from './mcp.js';
import { verifyCounterparty, checkNetworkBinding } from './badge-gate.js';
import { PolicyEngine, verifyAuditChain } from './policy.js';
import { RADAR_PRICE_MICRO, PREMIUM_PRICE_MICRO } from './resource-server.js';
import { privateKeyToAccount } from 'viem/accounts';
import { readFileSync } from 'node:fs';

export interface TimelineEntry {
    t: string;
    step: string;
    detail: string;
}

export async function runBuyer(resourceUrl = 'http://127.0.0.1:4021') {
    const timeline: TimelineEntry[] = [];
    const log = (step: string, detail: string) => {
        const entry = { t: new Date().toISOString(), step, detail };
        timeline.push(entry);
        console.log(`[${entry.t}] ${step}: ${detail}`);
    };

    const keys = loadKeys();
    const buyer = keys.buyer.accounts.buyer;
    const client = makeClient();

    // --- Discover: resolve the seller agent through the registry. ---
    const evmKey = JSON.parse(readFileSync(new URL('../keys/evm.json', import.meta.url), 'utf8')).privateKey;
    const evm = privateKeyToAccount(evmKey as `0x${string}`);
    const extRef = {
        contract_address: { index: 12801, subindex: 0 },
        kind: 'Cis8',
        key: { namespace: 'eip155:1', key_type: 'secp256k1-uncompressed', public_key_hex: evm.publicKey.slice(2) },
    };
    const discovered = await mcpCall('agent_by_external_reference', { network: 'testnet', external_reference: extRef });
    const tokenId = String(discovered.token_id);
    const payTo: string = discovered.agent_wallet;
    log('discover', `registry lookup by CIS-8 key -> token_id=${tokenId} token_address=${discovered.token_address} agent_wallet=${payTo} status=${discovered.status}`);

    // --- Policy engine (RadarPay mandates). Constructed before the gate
    // so gate outcomes land in the same audit chain as mandate decisions. ---
    const policy = new PolicyEngine({
        perPaymentCapMicro: 5_000_000n, // 5 CCD
        dailyCapMicro: 20_000_000n, // 20 CCD
        autoApproveLimitMicro: 2_000_000n, // 2 CCD
        payeeAllowList: new Set([payTo]),
        listedPricesMicro: new Map([
            ['/radar', BigInt(RADAR_PRICE_MICRO)],
            ['/radar/premium', BigInt(PREMIUM_PRICE_MICRO)],
        ]),
    });

    // --- Badge gate (positive + negative control). ---
    const gate = await verifyCounterparty(tokenId, payTo);
    for (const c of gate.checks) log('badge-gate', `${c.pass ? 'PASS' : 'FAIL'} ${c.name}: ${c.detail}`);
    log('badge-gate', gate.pass ? `counterparty verified (token ${tokenId})` : 'counterparty REJECTED');
    policy.recordGate(`badge:${tokenId}`, gate.pass, gate.checks.map((c) => `${c.name}=${c.pass ? 'PASS' : 'FAIL'}`).join(' '));
    if (!gate.pass) throw new Error('badge gate failed for the registered seller agent');

    const bogus = await verifyCounterparty('999999', payTo);
    log('badge-gate-negative', `bogus token 999999 -> pass=${bogus.pass} (expected false); failing checks: ${bogus.checks.filter((c) => !c.pass).map((c) => c.name).join(', ')}`);
    policy.recordGate('badge:999999', bogus.pass, `failing=${bogus.checks.filter((c) => !c.pass).map((c) => c.name).join(',')}`);

    const balancesBefore = {
        buyer: await getBalanceCcd(client, buyer.address),
        seller: await getBalanceCcd(client, payTo),
        facilitator: await getBalanceCcd(client, keys.operator.accounts.facilitator.address),
    };
    log('balances-before', JSON.stringify(balancesBefore));

    // --- Quote -> mandate -> pay (standard tier). ---
    const quote = await fetchQuote(`${resourceUrl}/radar`);
    log('quote', `402 PaymentRequired: amount=${quote.amount} microCCD payTo=${quote.payTo} network=${quote.network} feePayer=${quote.feePayer}`);
    const binding = checkNetworkBinding(quote.network);
    log('network-binding', `${binding.pass ? 'PASS' : 'FAIL'} ${binding.detail}`);
    policy.recordGate('network-binding', binding.pass, binding.detail);
    if (!binding.pass) throw new Error(`network binding failed: ${binding.detail}`);
    const mandate = policy.evaluate('/radar', quote.payTo, BigInt(quote.amount));
    log('policy', `${mandate.id} decision=${mandate.decision} (${mandate.reasons.join('; ')})`);
    if (mandate.decision !== 'ALLOW') throw new Error(`policy did not ALLOW the standard purchase: ${mandate.decision}`);

    const x402 = new x402Client()
        .register(
            TESTNET_CAIP2,
            new ExactConcordiumScheme(
                { accountAddress: AccountAddress.fromBase58(buyer.address), signer: buildBasicAccountSigner(buyer.signingKeyHex) },
                { grpcUrl: 'grpc.testnet.concordium.com:20000', useTls: true }
            )
        )
        // Defense-in-depth at the signing layer, aligned with the policy cap:
        // CCD only, at most 5 CCD per payment. The PolicyEngine mandate above
        // remains the primary gate (allow-list, quote integrity, approval).
        .setSpendControls({
            allowedAssets: [{ network: TESTNET_CAIP2, asset: 'CCD', maxAmountPerPayment: '5000000' }],
        });
    const payFetch = wrapFetchWithPayment(fetch, x402);
    const res = await payFetch(`${resourceUrl}/radar`);
    if (!res.ok) throw new Error(`paid request failed: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
    const data = await res.json();
    const settleHeader = res.headers.get('payment-response') ?? res.headers.get('PAYMENT-RESPONSE');
    const settlement = settleHeader ? decodePaymentResponseHeader(settleHeader) : null;
    const txHash: string = settlement?.transaction ?? '';
    log('settle', `facilitator settled: tx=${txHash} payer=${settlement?.payer} network=${settlement?.network}`);
    log('prove', `CCDScan: ${txLink(txHash)}`);
    policy.markSettled(mandate, txHash);
    policy.markDelivered(mandate);
    log('deliver', `received ${data.kind} tier=${data.tier} launches=${data.launches?.length}`);

    // --- Premium tier: policy must demand human approval. ---
    const premiumQuote = await fetchQuote(`${resourceUrl}/radar/premium`);
    const premiumMandate = policy.evaluate('/radar/premium', premiumQuote.payTo, BigInt(premiumQuote.amount));
    log('policy-premium', `${premiumMandate.id} decision=${premiumMandate.decision} (${premiumMandate.reasons.join('; ')}) -> autonomous payment refused, human approval required`);

    // --- Audit chain: third-party verifiable record of every decision. ---
    const auditCheck = verifyAuditChain(policy.audit);
    log('audit', `hash-chained audit entries=${policy.audit.length} verify=${auditCheck.ok ? 'PASS' : `FAIL at seq ${auditCheck.failedSeq}`} head=${policy.auditHead}`);
    if (!auditCheck.ok) throw new Error(`audit chain verification failed at seq ${auditCheck.failedSeq}`);

    const balancesAfter = {
        buyer: await getBalanceCcd(client, buyer.address),
        seller: await getBalanceCcd(client, payTo),
        facilitator: await getBalanceCcd(client, keys.operator.accounts.facilitator.address),
    };
    log('balances-after', JSON.stringify(balancesAfter));

    return {
        tokenId,
        tokenAddress: discovered.token_address,
        payTo,
        settlementTx: txHash,
        explorer: txLink(txHash),
        gate,
        bogusGatePass: bogus.pass,
        mandates: policy.mandates.map((m) => ({ ...m, amountMicro: m.amountMicro.toString() })),
        audit: policy.audit,
        auditHead: policy.auditHead,
        balancesBefore,
        balancesAfter,
        delivered: data,
        timeline,
    };
}

async function fetchQuote(url: string): Promise<{ amount: string; payTo: string; network: string; feePayer?: string }> {
    const res = await fetch(url);
    if (res.status !== 402) throw new Error(`expected 402 from ${url}, got ${res.status}`);
    let required: any = null;
    const header = res.headers.get('payment-required');
    if (header) {
        try {
            required = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
        } catch {
            /* fall through to body */
        }
    }
    if (!required) required = await res.json().catch(() => null);
    const accepts = required?.accepts?.[0];
    if (!accepts) throw new Error(`no accepts in PaymentRequired from ${url}: ${JSON.stringify(required).slice(0, 300)}`);
    return {
        amount: String(accepts.amount),
        payTo: String(accepts.payTo),
        network: String(accepts.network),
        feePayer: accepts.extra?.feePayer,
    };
}
