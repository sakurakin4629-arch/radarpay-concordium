// Creates the testnet identities/accounts for the RadarPay Concordium port and
// funds them from the testnet faucet.
//
// Principals:
//   operator identity -> account 0: seller / agent owner (registers the agent, receives payments)
//                     -> account 1: x402 facilitator (sponsors transaction fees)
//   buyer identity    -> account 0: buyer agent (pays for data)
//
// Secrets (seed phrases, signing keys) are written to ../keys/accounts.json
// with mode 600 and never printed. Addresses, tx hashes and balances are printed.
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    createAccount,
    fetchTestnetIp,
    generateSeedPhrase,
    getGlobalContext,
    issueIdentity,
    makeClient,
    requestFaucet,
    waitForBalance,
    type CreatedAccount,
} from './ccd.js';

const here = dirname(fileURLToPath(import.meta.url));
const keysDir = join(here, '..', 'keys');
const keysPath = join(keysDir, 'accounts.json');

interface PrincipalKeys {
    seedPhrase: string;
    accounts: Record<string, CreatedAccount>;
}

interface KeysFile {
    operator: PrincipalKeys;
    buyer: PrincipalKeys;
}

function saveKeys(keys: KeysFile): void {
    mkdirSync(keysDir, { recursive: true });
    writeFileSync(keysPath, JSON.stringify(keys, null, 2), { mode: 0o600 });
}

async function main(): Promise<void> {
    if (existsSync(keysPath)) {
        const existing = JSON.parse(readFileSync(keysPath, 'utf8')) as KeysFile;
        console.log('accounts.json already exists; reusing. Delete it to start over.');
        for (const [principal, data] of Object.entries(existing) as [string, PrincipalKeys][]) {
            for (const [role, acc] of Object.entries(data.accounts)) {
                console.log(`${principal}/${role}: ${acc.address} (deployment tx ${acc.deploymentTxHash})`);
            }
        }
        return;
    }

    const client = makeClient();
    const provider = await fetchTestnetIp();
    const globalContext = await getGlobalContext(client);
    console.log(`testnet IP: ${provider.ipInfo.ipDescription.name} (ipIdentity ${provider.ipInfo.ipIdentity})`);
    console.log(`issuance endpoint: ${provider.metadata.issuanceStart}`);

    const keys: KeysFile = {
        operator: { seedPhrase: generateSeedPhrase(), accounts: {} },
        buyer: { seedPhrase: generateSeedPhrase(), accounts: {} },
    };

    console.log('issuing operator identity (testnet IP, no document verification)...');
    const operatorId = await issueIdentity(provider, globalContext, keys.operator.seedPhrase);
    console.log('operator identity issued');

    console.log('creating operator/seller account (cred 0)...');
    keys.operator.accounts.seller = await createAccount(
        client, provider, globalContext, operatorId, keys.operator.seedPhrase, 0
    );
    console.log(`seller: ${keys.operator.accounts.seller.address} tx ${keys.operator.accounts.seller.deploymentTxHash}`);
    saveKeys(keys);

    console.log('creating operator/facilitator account (cred 1)...');
    keys.operator.accounts.facilitator = await createAccount(
        client, provider, globalContext, operatorId, keys.operator.seedPhrase, 1
    );
    console.log(`facilitator: ${keys.operator.accounts.facilitator.address} tx ${keys.operator.accounts.facilitator.deploymentTxHash}`);
    saveKeys(keys);

    console.log('issuing buyer identity...');
    const buyerId = await issueIdentity(provider, globalContext, keys.buyer.seedPhrase);
    console.log('buyer identity issued');

    console.log('creating buyer account (cred 0)...');
    keys.buyer.accounts.buyer = await createAccount(
        client, provider, globalContext, buyerId, keys.buyer.seedPhrase, 0
    );
    console.log(`buyer: ${keys.buyer.accounts.buyer.address} tx ${keys.buyer.accounts.buyer.deploymentTxHash}`);
    saveKeys(keys);

    for (const [principal, data] of Object.entries(keys) as [string, PrincipalKeys][]) {
        for (const [role, acc] of Object.entries(data.accounts)) {
            console.log(`requesting faucet for ${principal}/${role}...`);
            await requestFaucet(acc.address);
            const balance = await waitForBalance(client, acc.address, 1);
            console.log(`${principal}/${role}: balance ${balance} CCD`);
        }
    }

    console.log('setup complete. Keys saved to keys/accounts.json (mode 600).');
}

main().catch((e) => {
    console.error('setup failed:', e instanceof Error ? e.message : e);
    process.exit(1);
});
