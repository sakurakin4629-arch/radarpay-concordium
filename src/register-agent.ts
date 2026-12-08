import { makeClient } from './ccd.js';
import { loadKeys, submitContractUpdate, summarySucceeded, txLink, accountLink } from './registry.js';
import { mcpCall } from './mcp.js';
import { privateKeyToAccount } from 'viem/accounts';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createPrivateKey, sign as cryptoSign } from 'node:crypto';

const AGENT_URI = 'https://raw.githubusercontent.com/sakurakin4629-arch/radarpay-concordium/main/agent-card.json';
const keys = loadKeys();
const seller = keys.operator.accounts.seller;
const evmKey = JSON.parse(readFileSync(new URL('../keys/evm.json', import.meta.url), 'utf8')).privateKey;
const evm = privateKeyToAccount(evmKey as `0x${string}`);
const pubHex = evm.publicKey.slice(2);
const client = makeClient();
const state: Record<string, unknown> = { seller: seller.address, evmAddress: evm.address, agentUri: AGENT_URI };

// 1. Register agent NFT with CIS-8 external reference.
const extRef = {
  contract_address: { index: 12801, subindex: 0 },
  kind: 'Cis8',
  key: { namespace: 'eip155:1', key_type: 'secp256k1-uncompressed', public_key_hex: pubHex },
};
const regPayload = await mcpCall('build_register', { network: 'testnet', sender: seller.address, external_reference: extRef });
const reg = await submitContractUpdate(client, seller, regPayload);
console.log('register tx:', reg.txHash, 'succeeded:', summarySucceeded(reg.summary));
state.registerTx = reg.txHash;

// 2. Resolve token_id via external reference lookup.
const byRef = await mcpCall('agent_by_external_reference', { network: 'testnet', external_reference: extRef });
console.log('agent_by_external_reference:', JSON.stringify(byRef).slice(0, 800));
const tokenId = String(byRef?.token_id ?? byRef?.agent?.token_id ?? byRef?.tokenId ?? '');
if (!tokenId) throw new Error('token_id not resolved from external reference lookup');
state.tokenId = tokenId;
console.log('token_id:', tokenId);

// 3. Build the Agent Card (with token_id + durable URI) and pin its bytes.
const card = await mcpCall('build_agent_card', {
  network: 'testnet',
  name: 'RadarPay Token Launch Radar',
  description: 'Paid A2A data agent selling token-launch radar snapshots (new token launches with liquidity, holder distribution and risk flags) for CCD via x402. Counterparties must pass the Verified by Concordium badge gate before paying; payments settle through a sponsored x402 facilitator on Concordium testnet. Testnet demo endpoint; production endpoint replaces it at launch.',
  agent_uri: AGENT_URI,
  owner_account: seller.address,
  agent_wallet: seller.address,
  token_id: tokenId,
  version: '1.0.0',
  skills: [{
    id: 'token-launch-radar',
    name: 'Token Launch Radar',
    description: 'Returns the latest token-launch radar snapshot: newly launched tokens with liquidity, holder distribution and risk flags.',
    tags: ['a2a', 'x402', 'market-data', 'concordium'],
  }],
  provider: { organization: 'RadarPay A2A' },
  external_reference: { kind: 'Cis8', namespace: 'eip155:1', identifier: evm.address },
  services: { x402Endpoint: 'http://127.0.0.1:4021/radar' },
});
console.log('card result keys:', Object.keys(card).join(', '));
const cardJson: string = card.card_json ?? card.json ?? card.cardJson ?? JSON.stringify(card.card ?? card);
const cardHash: string = card.sha256 ?? card.metadata_hash_hex ?? card.hash;
console.log('card sha256:', cardHash);
mkdirSync(new URL('..', import.meta.url), { recursive: true });
writeFileSync(new URL('../agent-card.json', import.meta.url), cardJson);
state.cardSha256 = cardHash;
state.cardBytes = Buffer.byteLength(cardJson);

// 4. Pin agent_uri + hash on-chain.
const uriPayload = await mcpCall('build_set_agent_uri', {
  network: 'testnet', token_id: tokenId, agent_uri: AGENT_URI, metadata_hash_hex: cardHash, sender: seller.address,
});
const uriRes = await submitContractUpdate(client, seller, uriPayload);
console.log('setAgentURI tx:', uriRes.txHash, 'succeeded:', summarySucceeded(uriRes.summary));
state.setAgentUriTx = uriRes.txHash;

// 5. Set payment wallet (seller) with wallet-key signature over canonical bytes.
const deadline = Date.now() + 10 * 60 * 1000;
const cb = await mcpCall('set_agent_wallet_canonical_bytes', {
  network: 'testnet', token_id: tokenId, new_wallet: seller.address, deadline_unix_ms: deadline,
});
const cbHex: string = cb.bytes_hex ?? cb.canonical_bytes_hex ?? cb.hex;
const pkcs8 = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(seller.signingKeyHex, 'hex')]);
const edKey = createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' });
const sig = cryptoSign(null, Buffer.from(cbHex, 'hex'), edKey);
const walletPayload = await mcpCall('build_set_agent_wallet', {
  network: 'testnet', token_id: tokenId, new_wallet: seller.address,
  deadline_unix_ms: deadline, signature_hex: sig.toString('hex'), sender: seller.address,
});
const walletRes = await submitContractUpdate(client, seller, walletPayload);
console.log('setAgentWallet tx:', walletRes.txHash, 'succeeded:', summarySucceeded(walletRes.summary));
state.setAgentWalletTx = walletRes.txHash;

// 6. Verifications.
const verify = await mcpCall('verify_agent_card', { network: 'testnet', token_id: tokenId, fetch: false });
console.log('verify_agent_card (fetch=false):', JSON.stringify(verify).slice(0, 500));
state.verifyAnchor = verify;
const active = await mcpCall('is_active', { network: 'testnet', token_id: tokenId });
console.log('is_active:', JSON.stringify(active).slice(0, 300));
state.isActive = active;
const gw = await mcpCall('get_agent_wallet', { network: 'testnet', token_id: tokenId });
console.log('get_agent_wallet:', JSON.stringify(gw).slice(0, 300));
state.agentWallet = gw;
const badge = await mcpCall('check_badge', { network: 'testnet', id: seller.address });
console.log('check_badge (seller account):', JSON.stringify(badge).slice(0, 1200));
state.checkBadge = badge;
const ta = await mcpCall('token_address', { network: 'testnet', token_id: tokenId }).catch((e: Error) => ({ error: e.message }));
console.log('token_address:', JSON.stringify(ta).slice(0, 400));
state.tokenAddress = ta;

state.explorer = {
  register: txLink(reg.txHash), setAgentUri: txLink(uriRes.txHash), setAgentWallet: txLink(walletRes.txHash),
  seller: accountLink(seller.address),
};
mkdirSync(new URL('../state', import.meta.url), { recursive: true });
writeFileSync(new URL('../state/registry.json', import.meta.url), JSON.stringify(state, null, 2));
console.log('state saved to state/registry.json');
