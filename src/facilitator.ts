// Self-hosted x402 facilitator for Concordium testnet.
// Verifies buyer-signed V1 sponsored transactions, adds the sponsor
// signature (facilitator account pays gas), submits, and waits for
// ConcordiumBFT finalization before reporting settlement.
import './env.js';
import express from 'express';
import { x402Facilitator } from '@x402/core/facilitator';
import { ExactConcordiumScheme } from '@x402/concordium/exact/facilitator';
import { getConcordiumGrpcUrl, parseGrpcUrl, toConcordiumFacilitatorSigner } from '@x402/concordium';
import { TESTNET_CAIP2 } from './env.js';
import { loadKeys } from './registry.js';

export function startFacilitator(port = 4022) {
    const keys = loadKeys();
    const fac = keys.operator.accounts.facilitator;
    const [host, grpcPort] = parseGrpcUrl(getConcordiumGrpcUrl(TESTNET_CAIP2));
    const signer = toConcordiumFacilitatorSigner(fac.address, fac.signingKeyHex, {
        host,
        port: grpcPort,
        useTls: true,
        network: TESTNET_CAIP2,
    });
    const scheme = new ExactConcordiumScheme({
        signer,
        requireFinalization: true,
        finalizationTimeoutMs: 120_000,
        maxExpiryOffsetSeconds: 600,
    });
    const facilitator = new x402Facilitator().register(TESTNET_CAIP2, scheme);

    const app = express();
    app.use(express.json({ limit: '1mb' }));

    app.get('/supported', (_req, res) => {
        res.json(facilitator.getSupported());
    });
    app.post('/verify', async (req, res) => {
        try {
            const { paymentPayload, paymentRequirements } = req.body;
            res.json(await facilitator.verify(paymentPayload, paymentRequirements));
        } catch (e) {
            res.status(400).json({ isValid: false, invalidReason: (e as Error).message });
        }
    });
    app.post('/settle', async (req, res) => {
        try {
            const { paymentPayload, paymentRequirements } = req.body;
            res.json(await facilitator.settle(paymentPayload, paymentRequirements));
        } catch (e) {
            res.status(400).json({ success: false, errorReason: (e as Error).message });
        }
    });

    const server = app.listen(port, '127.0.0.1');
    return { server, sponsorAddress: fac.address, url: `http://127.0.0.1:${port}` };
}
