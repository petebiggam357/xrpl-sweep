import { Wallet, type SubmittableTransaction } from 'xrpl';
import { TF_SET_NO_RIPPLE } from './constants.js';
import type { TestnetDemoWalletResult } from './types.js';
import { nowRippleEpoch } from './utils.js';
import { connectXrpl, disconnectXrpl } from './xrplClient.js';

/**
 * Spin up a disposable XRPL Testnet wallet funded via the official faucet and
 * pre-populate it with sample reclaimable objects (2 empty trustlines, 1 open
 * DEX offer, and 1 outgoing Check) so users can test a live end-to-end sweep
 * with zero risk.
 */
export async function createTestnetDemoWallet(): Promise<TestnetDemoWalletResult> {
  const { client } = await connectXrpl('testnet');
  const notes: string[] = [];

  try {
    const { wallet } = await client.fundWallet();
    const dummyIssuerA = Wallet.generate().classicAddress;
    const dummyIssuerB = Wallet.generate().classicAddress;
    let createdObjects = 0;

    const setupTxs: Array<{ label: string; tx: SubmittableTransaction }> = [
      {
        label: 'Empty Trustline (USD)',
        tx: {
          TransactionType: 'TrustSet',
          Account: wallet.classicAddress,
          LimitAmount: { currency: 'USD', issuer: dummyIssuerA, value: '100' },
          Flags: TF_SET_NO_RIPPLE
        }
      },
      {
        label: 'Empty Trustline (EUR)',
        tx: {
          TransactionType: 'TrustSet',
          Account: wallet.classicAddress,
          LimitAmount: { currency: 'EUR', issuer: dummyIssuerB, value: '250' },
          Flags: TF_SET_NO_RIPPLE
        }
      },
      {
        label: 'Open DEX Offer',
        tx: {
          TransactionType: 'OfferCreate',
          Account: wallet.classicAddress,
          TakerGets: '1000000', // 1 XRP
          TakerPays: { currency: 'USD', issuer: dummyIssuerA, value: '500' }
        }
      },
      {
        label: 'Short-Expiry Outgoing Check',
        tx: {
          TransactionType: 'CheckCreate',
          Account: wallet.classicAddress,
          Destination: dummyIssuerA,
          SendMax: '500000', // 0.5 XRP
          Expiration: nowRippleEpoch() + 15
        }
      }
    ];

    for (const item of setupTxs) {
      try {
        const prepared = await client.autofill(item.tx);
        const signed = wallet.sign(prepared);
        const res = await client.submitAndWait(signed.tx_blob);
        const meta = res.result.meta;
        const code =
          typeof meta === 'object' && meta !== null && 'TransactionResult' in meta
            ? String((meta as { TransactionResult?: string }).TransactionResult)
            : '';
        if (code === 'tesSUCCESS') {
          createdObjects++;
          notes.push(`Created ${item.label}`);
        }
      } catch {
        // continue creating remaining sample objects
      }
    }

    return {
      address: wallet.classicAddress,
      seed: wallet.seed ?? '',
      network: 'testnet',
      createdObjects,
      notes
    };
  } finally {
    await disconnectXrpl(client);
  }
}
