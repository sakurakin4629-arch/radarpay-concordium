// Seller resource server: token-launch radar snapshots behind x402.
// GET /radar          — 1 CCD  (standard snapshot)
// GET /radar/premium  — 3 CCD  (premium snapshot; exceeds the buyer demo's
//                               auto-approve limit to exercise NEEDS_APPROVAL)
// GET /agent-card.json — the exact anchored Agent Card bytes (demo mirror;
//                        production serves them at the on-chain agent_uri)
// GET /health          — liveness + pricing
import './env.js';
import express from 'express';
import { readFileSync } from 'node:fs';
import { paymentMiddleware, x402ResourceServer } from '@x402/express';
import { HTTPFacilitatorClient } from '@x402/core/server';
import { ExactConcordiumScheme } from '@x402/concordium/exact/server';
import { TESTNET_CAIP2 } from './env.js';
import { loadKeys } from './registry.js';

export const RADAR_PRICE_MICRO = '1000000'; // 1 CCD
export const PREMIUM_PRICE_MICRO = '3000000'; // 3 CCD

const SNAPSHOT = {
    kind: 'token-launch-radar-snapshot',
    note: 'Sample dataset for the Concordium testnet demo. Production serves live launch monitoring.',
    generatedAt: '2026-12-06T15:30:00Z',
    launches: [
        { symbol: 'NOVA', chain: 'solana', launchedMinutesAgo: 42, liquidityUsd: 184_000, holders: 1_240, riskFlags: [] },
        { symbol: 'ORBT', chain: 'solana', launchedMinutesAgo: 97, liquidityUsd: 62_500, holders: 388, riskFlags: ['thin-liquidity'] },
        { symbol: 'PULSE', chain: 'base', launchedMinutesAgo: 15, liquidityUsd: 512_000, holders: 2_910, riskFlags: [] },
        { symbol: 'DRFT', chain: 'solana', launchedMinutesAgo: 210, liquidityUsd: 9_800, holders: 74, riskFlags: ['thin-liquidity', 'concentrated-holders'] },
    ],
};

export function startResourceServer(port = 4021, facilitatorUrl = 'http://127.0.0.1:4022') {
    const keys = loadKeys();
    const seller = keys.operator.accounts.seller;

    const facilitatorClient = new HTTPFacilitatorClient({ url: facilitatorUrl });
    const resourceServer = new x402ResourceServer(facilitatorClient).register(
        TESTNET_CAIP2,
        new ExactConcordiumScheme()
    );

    const app = express();
    app.get('/health', (_req, res) => {
        res.json({
            ok: true,
            payTo: seller.address,
            routes: { '/radar': `${RADAR_PRICE_MICRO} microCCD`, '/radar/premium': `${PREMIUM_PRICE_MICRO} microCCD` },
        });
    });
    app.get('/agent-card.json', (_req, res) => {
        try {
            const bytes = readFileSync(new URL('../agent-card.json', import.meta.url));
            res.setHeader('Content-Type', 'application/json');
            res.send(bytes);
        } catch {
            res.status(404).json({ error: 'agent-card.json not generated yet; run npm run register:agent first' });
        }
    });

    app.use(
        paymentMiddleware(
            {
                'GET /radar': {
                    accepts: {
                        scheme: 'exact',
                        network: TESTNET_CAIP2,
                        payTo: seller.address,
                        price: { amount: RADAR_PRICE_MICRO, asset: 'CCD' },
                    },
                    description: 'Token Launch Radar snapshot (1 CCD)',
                    mimeType: 'application/json',
                },
                'GET /radar/premium': {
                    accepts: {
                        scheme: 'exact',
                        network: TESTNET_CAIP2,
                        payTo: seller.address,
                        price: { amount: PREMIUM_PRICE_MICRO, asset: 'CCD' },
                    },
                    description: 'Token Launch Radar premium snapshot (3 CCD)',
                    mimeType: 'application/json',
                },
            },
            resourceServer
        )
    );

    app.get('/radar', (_req, res) => {
        res.json({ tier: 'standard', ...SNAPSHOT });
    });
    app.get('/radar/premium', (_req, res) => {
        res.json({ tier: 'premium', ...SNAPSHOT, premiumSignals: { smartMoneyInflowUsd: 41_200, washTradeScore: 0.08 } });
    });

    const server = app.listen(port, '127.0.0.1');
    return { server, url: `http://127.0.0.1:${port}`, payTo: seller.address };
}
