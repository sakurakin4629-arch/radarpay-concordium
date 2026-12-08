import { makeClient } from './ccd.js';
import { loadKeys, submitContractUpdate, summarySucceeded, txLink } from './registry.js';
import { mcpCall } from './mcp.js';
import { privateKeyToAccount } from 'viem/accounts';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const keys = loadKeys();
const seller = keys.operator.accounts.seller;
const evmKey = JSON.parse(readFileSync(new URL('../keys/evm.json', import.meta.url), 'utf8')).privateKey;
const account = privateKeyToAccount(evmKey as `0x${string}`);
const pubHex = account.publicKey.slice(2);

const cb = await mcpCall('build_cis8_canonical_bytes', {
  network: 'testnet', concordium_account: seller.address,
  external_namespace: 'eip155:1', external_key_namespace: 'eip155:1',
  external_key_type: 'secp256k1-uncompressed', external_public_key_hex: pubHex,
  proof_scheme: 'ethereum-personal-sign',
});
const sig = await account.signMessage({ message: { raw: `0x${cb.bytes_hex}` } });
const payload = await mcpCall('build_cis8_register', {
  network: 'testnet',
  external_key: { namespace: 'eip155:1', key_type: 'secp256k1-uncompressed', public_key_hex: pubHex },
  proof: { scheme: 'ethereum-personal-sign', signature_hex: sig.slice(2) },
  metadata: [{ key: 'agent', value: 'radarpay-token-launch-radar' }],
  sender: seller.address,
});
const client = makeClient();
const res = await submitContractUpdate(client, seller, payload);
console.log('cis8 register tx:', res.txHash);
console.log('explorer:', txLink(res.txHash));
console.log('succeeded:', summarySucceeded(res.summary));
mkdirSync(new URL('../state', import.meta.url), { recursive: true });
writeFileSync(new URL('../state/cis8.json', import.meta.url), JSON.stringify({
  txHash: res.txHash, explorer: txLink(res.txHash), succeeded: summarySucceeded(res.summary),
  evmAddress: account.address, namespace: 'eip155:1',
}, null, 2));
