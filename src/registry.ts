// Agent Registry (CIS-8004) + CIS-8 registration on Concordium testnet,
// driven through the hosted Agent Registry MCP builders + local signing.
import {
    AccountAddress,
    buildBasicAccountSigner,
    CcdAmount,
    ContractAddress,
    Energy,
    Parameter,
    ReceiveName,
    Transaction,
    TransactionExpiry,
    TransactionHash,
} from '@concordium/web-sdk';
import { readFileSync } from 'node:fs';
import { makeClient, waitForFinalization, type CcdClient } from './ccd.js';
import { mcpCall } from './mcp.js';

export interface AccountKeys {
    address: string;
    credNumber: number;
    signingKeyHex: string;
    deploymentTxHash: string;
}

export interface KeysFile {
    operator: { seedPhrase: string; accounts: { seller: AccountKeys; facilitator: AccountKeys } };
    buyer: { seedPhrase: string; accounts: { buyer: AccountKeys } };
}

/** Keys live outside git (see .gitignore). Override with CCD_KEYS_FILE. */
export function loadKeys(): KeysFile {
    const path = process.env.CCD_KEYS_FILE ?? new URL('../keys/accounts.json', import.meta.url);
    return JSON.parse(readFileSync(path, 'utf8')) as KeysFile;
}

export interface ContractRef {
    index: number;
    subindex: number;
}

export interface BuilderPayload {
    contract_address: ContractRef;
    receive_name: string;
    parameter_hex: string;
    suggested_energy?: number;
    [k: string]: unknown;
}

export interface SubmittedUpdate {
    txHash: string;
    summary: unknown;
}

/** Signs and submits a contract update built by an MCP builder tool. */
export async function submitContractUpdate(
    client: CcdClient,
    sender: AccountKeys,
    payload: BuilderPayload,
    energyOverride?: number
): Promise<SubmittedUpdate> {
    const senderAddress = AccountAddress.fromBase58(sender.address);
    const { nonce } = await client.getNextAccountNonce(senderAddress);
    const updatePayload = {
        amount: CcdAmount.zero(),
        address: ContractAddress.create(payload.contract_address.index, payload.contract_address.subindex),
        receiveName: ReceiveName.fromString(payload.receive_name),
        message: Parameter.fromHexString(payload.parameter_hex),
    };
    const energy = Energy.create(energyOverride ?? payload.suggested_energy ?? 30000);
    const signable = Transaction.updateContract(updatePayload, energy)
        .addMetadata({
            sender: senderAddress,
            nonce,
            expiry: TransactionExpiry.fromDate(new Date(Date.now() + 10 * 60 * 1000)),
        })
        .build();
    const finalized = await Transaction.signAndFinalize(signable, buildBasicAccountSigner(sender.signingKeyHex));
    const txHash = await client.sendTransaction(finalized);
    await waitForFinalization(client, txHash);
    const status = await client.getBlockItemStatus(txHash);
    return { txHash: txHash.toString(), summary: (status as any)?.outcome?.summary ?? (status as any)?.summary };
}

/** True when the summary shows a successful contract update (no reject reason). */
export function summarySucceeded(summary: unknown): boolean {
    // Summaries can carry BigInt amounts; serialize them instead of throwing.
    const s = JSON.stringify(summary ?? {}, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
    return !/"rejectReason"|"failed"/i.test(s);
}

export const EXPLORER_BASE = 'https://testnet.ccdscan.io';
export function txLink(txHash: string): string {
    return `${EXPLORER_BASE}/transactions?dhash=${txHash}`;
}
export function accountLink(address: string): string {
    return `${EXPLORER_BASE}/accounts?address=${address}`;
}
export function contractLink(ref: ContractRef): string {
    return `${EXPLORER_BASE}/contracts?index=${ref.index}&subindex=${ref.subindex}`;
}

export { mcpCall, makeClient, TransactionHash };
