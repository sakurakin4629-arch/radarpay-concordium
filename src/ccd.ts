// Concordium testnet helpers: identity issuance (testnet IP), account creation, faucet.
// Built for the Concordium Trusted Agents Hackathon (RadarPay A2A port).
// Testnet only. No mainnet funds are touched anywhere in this project.
import {
    ConcordiumHdWallet,
    createCredentialPayload,
    createIdentityRequest,
    getAccountAddress,
    serializeCredentialDeploymentPayload,
    signCredentialTransaction,
    TransactionExpiry,
    TransactionHash,
    TransactionStatusEnum,
    type ArInfo,
    type CryptographicParameters,
    type IdentityObjectV1,
    type IpInfo,
} from '@concordium/web-sdk';
import { ConcordiumGRPCNodeClient, credentials } from '@concordium/web-sdk/nodejs';
import { existsSync, readFileSync } from 'node:fs';
import * as bip39 from 'bip39';

export const NETWORK = 'Testnet' as const;
export const GRPC_HOST = 'grpc.testnet.concordium.com';
export const GRPC_PORT = 20000;
export const WALLET_PROXY = 'https://wallet-proxy.testnet.concordium.com';
export const TESTNET_IP_IDENTITY = 0; // "Test IDP (Personal)" — issues without document verification

export type CcdClient = ConcordiumGRPCNodeClient;

// Optional extra CA bundle for TLS-intercepting egress proxies. When the
// bundle file is absent (the normal case outside such a proxy), the
// gRPC client falls back to the system root certificates.
const EGRESS_CA_BUNDLE = process.env.EGRESS_CA_BUNDLE ?? '/run/hatch/egress-tls/ca-bundle.pem';

/**
 * Native gRPC (HTTP/2) client. In proxied environments the egress proxy must
 * be given to grpc-js WITHOUT credentials in the URL: a credentialed proxy
 * URL triggers a TLS-intercepting path that stalls HTTP/2.
 */
export function makeClient(): CcdClient {
    if (!process.env.grpc_proxy && process.env.https_proxy) {
        try {
            const u = new URL(process.env.https_proxy);
            u.username = '';
            u.password = '';
            process.env.grpc_proxy = u.toString();
        } catch {
            // leave unset; direct connection
        }
    }
    const rootCerts = existsSync(EGRESS_CA_BUNDLE) ? readFileSync(EGRESS_CA_BUNDLE) : undefined;
    return new ConcordiumGRPCNodeClient(GRPC_HOST, GRPC_PORT, credentials.createSsl(rootCerts), { timeout: 60000 });
}

export interface IdentityProviderEntry {
    arsInfos: Record<string, ArInfo>;
    ipInfo: IpInfo;
    metadata: { issuanceStart: string; support?: string };
}

export async function fetchTestnetIp(): Promise<IdentityProviderEntry> {
    const res = await fetch(`${WALLET_PROXY}/v0/ip_info`);
    if (!res.ok) throw new Error(`ip_info fetch failed: ${res.status}`);
    const entries = (await res.json()) as IdentityProviderEntry[];
    const entry = entries.find((e) => e.ipInfo.ipIdentity === TESTNET_IP_IDENTITY);
    if (!entry) throw new Error('testnet IP (ipIdentity 0) not found in ip_info');
    return entry;
}

export async function getGlobalContext(client: CcdClient): Promise<CryptographicParameters> {
    const status = await client.getConsensusStatus();
    return client.getCryptographicParameters(status.lastFinalizedBlock);
}

export function generateSeedPhrase(): string {
    return bip39.generateMnemonic(256);
}

export function seedPhraseToHex(phrase: string): string {
    return bip39.mnemonicToSeedSync(phrase).toString('hex');
}

const REDIRECT_URI = 'ConcordiumRedirectToken';
const CODE_URI_KEY = 'code_uri=';
const ERROR_KEY = 'error=';

interface IdentityTokenContainer {
    status: string; // 'done' | 'pending' | 'error'
    token?: { identityObject?: unknown };
    detail?: string;
}

/**
 * Runs the V1 identity issuance flow against the testnet identity provider:
 * build the identity request, GET /api/v1/identity with state+redirect_uri,
 * follow the redirect to the testnet verifier's attribute form, submit the
 * form with synthetic test attributes (testnet issues without document
 * verification), follow redirects to the pseudo redirect URI, then poll the
 * returned code_uri until the identity object is issued.
 *
 * Note: the issuanceStart URL in ip_info points at /api/v0/identity, which
 * only accepts legacy V0 requests. V1 requests (what current SDKs produce)
 * must go to /api/v1/identity on the same host.
 */
export async function issueIdentity(
    provider: IdentityProviderEntry,
    globalContext: CryptographicParameters,
    seedPhrase: string,
    identityIndex = 0
): Promise<IdentityObjectV1> {
    const arsCount = Object.keys(provider.arsInfos).length;
    const idObjectRequest = createIdentityRequest({
        ipInfo: provider.ipInfo,
        globalContext,
        arsInfos: provider.arsInfos,
        arThreshold: Math.min(arsCount - 1, 255),
        seed: seedPhraseToHex(seedPhrase),
        net: NETWORK,
        identityIndex,
    });

    const url = new URL(provider.metadata.issuanceStart);
    url.pathname = '/api/v1/identity';
    url.searchParams.set('redirect_uri', REDIRECT_URI);
    url.searchParams.set('state', JSON.stringify({ idObjectRequest }));

    // Step 1: IP validates the request and redirects to the verifier form.
    const step1 = await fetch(url.toString(), { redirect: 'manual' });
    const verifierUrl = step1.headers.get('location');
    if (!verifierUrl) {
        const body = await step1.text();
        throw new Error(`identity issuance step1: expected redirect, got ${step1.status}: ${body.slice(0, 300)}`);
    }

    // Step 2: fetch the attribute form and submit it with test attributes.
    const formRes = await fetch(verifierUrl, { redirect: 'manual' });
    if (!formRes.ok) throw new Error(`identity issuance: verifier form fetch failed: ${formRes.status}`);
    const html = await formRes.text();
    const codeUri = await submitAttributeForm(verifierUrl, html);

    // Step 3: poll the code_uri until the identity object is ready.

    // Poll the code_uri until the identity object is ready.
    const deadline = Date.now() + 180_000;
    while (Date.now() < deadline) {
        const res = await fetch(codeUri);
        if (res.ok) {
            const container = (await res.json()) as IdentityTokenContainer;
            if (container.status === 'done' && container.token?.identityObject) {
                return unwrapIdentityObject(container.token.identityObject);
            }
            if (container.status === 'error') {
                throw new Error(`identity issuance failed: ${container.detail ?? 'unknown error'}`);
            }
        }
        await new Promise((r) => setTimeout(r, 3000));
    }
    throw new Error('identity issuance: timed out waiting for identity object');
}

/**
 * Submits the testnet verifier's attribute form with synthetic test values
 * (testnet identities are self-declared; no documents are checked) and
 * follows the redirect chain to the pseudo redirect URI, returning code_uri.
 */
async function submitAttributeForm(verifierUrl: string, html: string): Promise<string> {
    const actionMatch = html.match(/<form[^>]*action="([^"]+)"/i);
    if (!actionMatch) throw new Error('identity issuance: attribute form action not found');
    const action = new URL(actionMatch[1], verifierUrl).toString();

    const form = new URLSearchParams();
    // Hidden fields carry the request binding (id_cred_pub, signature, version).
    for (const m of html.matchAll(/<input[^>]*type="hidden"[^>]*>/gi)) {
        const name = m[0].match(/name="([^"]+)"/i)?.[1];
        const value = m[0].match(/value="([^"]*)"/i)?.[1] ?? '';
        if (name) form.set(name, value);
    }
    const now = new Date();
    const expiry = `${now.getFullYear() + 10}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const attributes: Record<string, string> = {
        firstName: 'Test',
        lastName: 'Agent',
        sex: '9',
        dob: '19900101',
        countryOfResidence: 'JP',
        nationality: 'JP',
        idDocType: '0',
        idDocNo: '',
        idDocIssuer: '',
        idDocIssuedAt: '',
        idDocExpiresAt: '',
        nationalIdNo: '',
        taxIdNo: '',
        expiry,
    };
    for (const [k, v] of Object.entries(attributes)) form.set(k, v);

    let res = await fetch(action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
        redirect: 'manual',
    });
    // Follow redirects: verifier -> IP create endpoint -> pseudo redirect URI.
    for (let hop = 0; hop < 10; hop++) {
        const location = res.headers.get('location');
        if (!location) {
            const body = await res.text();
            throw new Error(`identity issuance form submit: expected redirect at hop ${hop}, got ${res.status}: ${body.slice(0, 300)}`);
        }
        if (location.includes(`${REDIRECT_URI}#${CODE_URI_KEY}`)) {
            return decodeURIComponent(location.substring(location.indexOf(CODE_URI_KEY) + CODE_URI_KEY.length));
        }
        if (location.includes(`${REDIRECT_URI}#${ERROR_KEY}`)) {
            const err = decodeURIComponent(location.substring(location.indexOf(ERROR_KEY) + ERROR_KEY.length));
            throw new Error(`identity issuance rejected: ${err.slice(0, 500)}`);
        }
        res = await fetch(new URL(location, action).toString(), { redirect: 'manual' });
    }
    throw new Error('identity issuance: redirect chain ended without code_uri');
}

function unwrapIdentityObject(raw: unknown): IdentityObjectV1 {
    const obj = raw as { v?: number; value?: unknown };
    if (obj && typeof obj === 'object' && 'value' in obj && obj.value && typeof obj.value === 'object') {
        return obj.value as IdentityObjectV1;
    }
    return raw as IdentityObjectV1;
}

export interface CreatedAccount {
    address: string;
    credId: string;
    credNumber: number;
    deploymentTxHash: string;
    signingKeyHex: string;
}

/**
 * Creates a new account (credential deployment) for an identity and waits for
 * finalization. credNumber must be the next unused credential index (0-based,
 * sequential) for the identity.
 */
export async function createAccount(
    client: CcdClient,
    provider: IdentityProviderEntry,
    globalContext: CryptographicParameters,
    idObject: IdentityObjectV1,
    seedPhrase: string,
    credNumber: number,
    identityIndex = 0
): Promise<CreatedAccount> {
    const seedAsHex = seedPhraseToHex(seedPhrase);
    const expiry = TransactionExpiry.fromDate(new Date(Date.now() + 60 * 60 * 1000));
    const payload = createCredentialPayload(
        {
            ipInfo: provider.ipInfo,
            globalContext,
            arsInfos: provider.arsInfos,
            idObject,
            revealedAttributes: [],
            credNumber,
            seedAsHex,
            net: NETWORK,
            identityIndex,
        },
        expiry
    );

    const hdWallet = ConcordiumHdWallet.fromSeedPhrase(seedPhrase, NETWORK);
    const signingKey = hdWallet.getAccountSigningKey(provider.ipInfo.ipIdentity, identityIndex, credNumber);
    const signingKeyHex = signingKey.toString('hex');
    const signature = await signCredentialTransaction(payload, signingKeyHex);
    // gRPC SendBlockItem takes the raw credential payload + separate expiry;
    // the *ForSubmission variant is the full transaction for wallet-proxy.
    const serialized = serializeCredentialDeploymentPayload([signature], payload);
    const txHash = await client.sendCredentialDeploymentTransaction(serialized, expiry);

    const credId = (payload.unsignedCdi as { credId: string }).credId;
    const address = getAccountAddress(credId).toString();

    await waitForFinalization(client, txHash);
    return { address, credId, credNumber, deploymentTxHash: txHash.toString(), signingKeyHex };
}

export async function waitForFinalization(
    client: CcdClient,
    txHash: TransactionHash.Type,
    timeoutMs = 300_000
): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            const status = await client.getBlockItemStatus(txHash);
            if (status?.status === TransactionStatusEnum.Finalized) return;
        } catch {
            // not yet known to the node; keep polling
        }
        await new Promise((r) => setTimeout(r, 3000));
    }
    throw new Error(`transaction ${txHash.toString()} did not finalize within ${timeoutMs}ms`);
}

export async function requestFaucet(address: string): Promise<void> {
    const res = await fetch(`${WALLET_PROXY}/v0/testnetGTUDrop/${address}`, { method: 'PUT' });
    if (!res.ok) {
        const body = await res.text();
        throw new Error(`faucet failed for ${address}: ${res.status} ${body.slice(0, 200)}`);
    }
}

export async function getBalanceCcd(client: CcdClient, address: string): Promise<number> {
    const { AccountAddress } = await import('@concordium/web-sdk');
    const info = await client.getAccountInfo(AccountAddress.fromBase58(address));
    return Number(info.accountAmount.microCcdAmount) / 1_000_000;
}

export async function waitForBalance(
    client: CcdClient,
    address: string,
    minCcd: number,
    timeoutMs = 180_000
): Promise<number> {
    const deadline = Date.now() + timeoutMs;
    let last = 0;
    while (Date.now() < deadline) {
        try {
            last = await getBalanceCcd(client, address);
            if (last >= minCcd) return last;
        } catch {
            // account may not be visible yet
        }
        await new Promise((r) => setTimeout(r, 3000));
    }
    throw new Error(`balance for ${address} did not reach ${minCcd} CCD (last seen ${last})`);
}
