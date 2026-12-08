// End-to-end demo: facilitator + resource server + buyer agent.
// Run: npm run demo   (DEMO_LOCAL_CARD=1 npm run demo before the repo is public)
import './env.js';
import { writeFileSync, mkdirSync } from 'node:fs';
import { startFacilitator } from './facilitator.js';
import { startResourceServer } from './resource-server.js';
import { runBuyer } from './buyer.js';

const facilitator = startFacilitator(4022);
console.log(`facilitator up at ${facilitator.url} (sponsor ${facilitator.sponsorAddress})`);
const resources = startResourceServer(4021, facilitator.url);
console.log(`resource server up at ${resources.url} (payTo ${resources.payTo})`);

// Give the resource server a moment to sync with the facilitator.
await new Promise((r) => setTimeout(r, 2000));

try {
    const result = await runBuyer(resources.url);
    mkdirSync(new URL('../state', import.meta.url), { recursive: true });
    writeFileSync(
        new URL('../state/e2e.json', import.meta.url),
        JSON.stringify({ ...result, completedAt: new Date().toISOString() }, null, 2)
    );
    console.log('\nE2E COMPLETE');
    console.log('settlement tx:', result.settlementTx);
    console.log('explorer:', result.explorer);
    console.log('state saved to state/e2e.json');

    // Registry's own end-to-end badge verdict (REST door). Turns valid once
    // the Agent Card is served from the public repo (agent_uri hosting).
    const badgeToken = result.tokenAddress.split('cis-2:')[1] ?? result.tokenAddress;
    const badgeCheckUrl = `https://agent-registry-mcp.concordium.com/v1/badge-check/${encodeURIComponent(badgeToken)}?network=testnet`;
    try {
        const res = await fetch(badgeCheckUrl);
        const verdict: any = await res.json();
        console.log('\nregistry badge-check:', badgeCheckUrl);
        console.log('badge_valid:', verdict?.checks?.badge_valid ?? verdict?.badge_valid ?? '(see summary)');
        console.log('hash_matches_on_chain:', verdict?.checks?.hash_matches_on_chain ?? verdict?.hash_matches_on_chain ?? '(see summary)');
        console.log('agent_uri http_status:', verdict?.http_status ?? '(n/a)');
    } catch (e) {
        console.log('\nregistry badge-check unavailable:', (e as Error).message.slice(0, 120));
    }
} finally {
    resources.server.close();
    facilitator.server.close();
}
