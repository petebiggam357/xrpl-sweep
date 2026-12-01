import { describe, expect, it } from 'vitest';
import {
  LSF_DEFAULT_RIPPLE,
  MAINTAINER_TIP_ADDRESS,
  TF_CLEAR_NO_RIPPLE,
  TF_MPT_UNAUTHORIZE,
  TF_PARTIAL_PAYMENT,
  TF_SET_NO_RIPPLE,
  buildSweepPlan,
  classifyAccountState,
  createXamanSignRequest,
  dropsToXrpNumber,
  executeSweepPlan,
  executionResultToCsv,
  formatCurrencyCode,
  isValidClassicAddressFormat,
  xrpToDropsString
} from '../src/core/index.js';

const TEST_ACCOUNT = 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh';
const ISSUER_A = 'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe';
const ISSUER_B = 'rN7n7otQDd6FczFgLdSqtcsAUxDkw6fzRH';
const NOW_RIPPLE = 850_000_000;

function makeSampleScan(defaultRipple = false) {
  return classifyAccountState({
    address: TEST_ACCOUNT,
    network: 'mainnet',
    endpoint: 'wss://xrplcluster.com',
    ledgerIndex: 99_000_000,
    balanceDrops: '25000000', // 25 XRP
    ownerCount: 8,
    accountSequence: 120,
    accountFlags: defaultRipple ? LSF_DEFAULT_RIPPLE : 0,
    baseReserveXrp: 1,
    ownerReserveIncXrp: 0.2,
    openLedgerFeeDrops: 12,
    nowRipple: NOW_RIPPLE,
    lines: [
      {
        account: ISSUER_A,
        currency: 'USD',
        balance: '0',
        limit: '1000',
        no_ripple: true
      },
      {
        account: ISSUER_B,
        currency: '524C555344000000000000000000000000000000', // RLUSD hex
        balance: '0.00012',
        limit: '500',
        no_ripple: true
      },
      {
        account: ISSUER_A,
        currency: 'EUR',
        balance: '0',
        limit: '100',
        freeze_peer: true
      }
    ],
    objects: [
      {
        LedgerEntryType: 'Offer',
        index: 'OFFER_1',
        Sequence: 42
      },
      {
        LedgerEntryType: 'Check',
        index: 'CHECK_EXPIRED',
        Account: TEST_ACCOUNT,
        Destination: ISSUER_A,
        Expiration: NOW_RIPPLE - 100
      },
      {
        LedgerEntryType: 'Escrow',
        index: 'ESCROW_EXPIRED',
        Account: TEST_ACCOUNT,
        Destination: ISSUER_A,
        Amount: '5000000', // 5 XRP
        CancelAfter: NOW_RIPPLE - 50
      },
      {
        LedgerEntryType: 'NFTokenOffer',
        index: 'NFT_OFFER_1',
        Expiration: NOW_RIPPLE - 10
      },
      {
        LedgerEntryType: 'NFTokenOffer',
        index: 'NFT_OFFER_2',
        Expiration: NOW_RIPPLE - 5
      },
      {
        LedgerEntryType: 'SignerList',
        index: 'SIGNER_LIST_1'
      }
    ],
    escrowSequences: {
      ESCROW_EXPIRED: 77
    }
  });
}

describe('xrpl-sweep utilities', () => {
  it('decodes 40-char hex currency codes and preserves 3-char ASCII codes', () => {
    expect(formatCurrencyCode('USD')).toBe('USD');
    expect(formatCurrencyCode('524C555344000000000000000000000000000000')).toBe('RLUSD');
  });

  it('converts drops and XRP accurately', () => {
    expect(dropsToXrpNumber('1500000')).toBe(1.5);
    expect(xrpToDropsString(1.234567)).toBe('1234567');
  });

  it('validates classic XRPL addresses', () => {
    expect(isValidClassicAddressFormat(MAINTAINER_TIP_ADDRESS)).toBe(true);
    expect(isValidClassicAddressFormat('0x1234567890abcdef')).toBe(false);
    expect(isValidClassicAddressFormat('not-an-address')).toBe(false);
  });
});

describe('classifyAccountState', () => {
  it('computes reserve summary and classifies all ledger objects accurately', () => {
    const scan = makeSampleScan();

    expect(scan.summary.totalBalanceXrp).toBe(25);
    expect(scan.summary.baseReserveXrp).toBe(1);
    expect(scan.summary.ownerReserveTotalXrp).toBe(1.6); // 8 * 0.2
    expect(scan.summary.totalReserveXrp).toBe(2.6);
    expect(scan.summary.spendableXrp).toBe(22.4);

    // Safe defaults: 1 empty trustline (0.2) + 1 expired check (0.2) + 1 expired escrow (5 + 0.2) + 2 expired NFT offers (0.4) = 6.0 XRP
    expect(scan.summary.defaultSelectedReclaimableXrp).toBe(6);

    // Max reclaimable adds 1 dust trustline (0.2) + 1 open DEX offer (0.2) = 6.4 XRP
    expect(scan.summary.totalReclaimableXrp).toBe(6.4);

    const dustItem = scan.items.find((i) => i.category === 'dust_trustline');
    expect(dustItem?.meta.displayCurrency).toBe('RLUSD');
    expect(dustItem?.defaultSelected).toBe(false);

    const protectedItems = scan.items.filter((i) => i.category === 'protected');
    expect(protectedItems.length).toBe(2); // Frozen EUR trustline + SignerList
  });
});

describe('buildSweepPlan', () => {
  it('builds deterministic transactions with batches and opt-in maintainer tip', () => {
    const scan = makeSampleScan(false);
    const plan = buildSweepPlan(scan, { tipPercent: 5 });

    // Expected: remove empty trustline, cancel expired check, cancel expired escrow, batched cancel 2 NFT offers, maintainer tip
    expect(plan.transactions.map((t) => t.kind)).toEqual([
      'remove_trustline',
      'cancel_check',
      'cancel_escrow',
      'cancel_nft_offers',
      'maintainer_tip'
    ]);

    // TrustSet uses tfSetNoRipple when account DefaultRipple is disabled
    expect(plan.transactions[0].txJson.Flags).toBe(TF_SET_NO_RIPPLE);

    // NFT offers batched into 1 transaction
    const nftTx = plan.transactions.find((t) => t.kind === 'cancel_nft_offers');
    expect(nftTx?.txJson.NFTokenOffers).toEqual(['NFT_OFFER_1', 'NFT_OFFER_2']);

    // Tip uses exact XRPL Command Center donation address
    const tipTx = plan.transactions.find((t) => t.kind === 'maintainer_tip');
    expect(tipTx?.txJson.Destination).toBe('rNTfyfJaYFbcqSwTKxNwTC322zFziC5LiE');
    expect(plan.tipAddress).toBe(MAINTAINER_TIP_ADDRESS);
    expect(plan.tipPercent).toBe(5);
    expect(plan.tipXrp).toBeCloseTo(0.3, 4);
    expect(plan.userNetAfterTipXrp).toBeCloseTo(5.7, 3);
  });

  it('respects 0% tip and never adds a tip transaction', () => {
    const scan = makeSampleScan(true);
    const plan = buildSweepPlan(scan, { tipPercent: 0 });

    expect(plan.transactions.some((t) => t.kind === 'maintainer_tip')).toBe(false);
    expect(plan.tipXrp).toBe(0);
    expect(plan.tipPercent).toBe(0);

    // TrustSet uses tfClearNoRipple when account DefaultRipple is enabled
    expect(plan.transactions[0].txJson.Flags).toBe(TF_CLEAR_NO_RIPPLE);
  });

  it('includes dust return-to-issuer and open offers when opted in (illiquid fallback)', () => {
    const scan = makeSampleScan(false);
    const plan = buildSweepPlan(scan, {
      includeDust: true,
      includeOpenOffers: true,
      tipPercent: 0
    });

    const kinds = plan.transactions.map((t) => t.kind);
    expect(kinds[0]).toBe('cancel_offer');
    expect(kinds[1]).toBe('return_dust');
    expect(kinds[2]).toBe('remove_trustline'); // clears dust trustline
    expect(plan.grossReclaimedXrp).toBe(6.4);
  });

  it('auto-swaps liquid dust to XRP via AMM/CLOB pathfinding before removing trustline', () => {
    const dustId = `trustline:524C555344000000000000000000000000000000:${ISSUER_B}`;
    const scan = classifyAccountState({
      address: TEST_ACCOUNT,
      network: 'mainnet',
      endpoint: 'wss://xrplcluster.com',
      ledgerIndex: 99_000_000,
      balanceDrops: '10000000',
      ownerCount: 1,
      accountSequence: 120,
      accountFlags: 0,
      baseReserveXrp: 1,
      ownerReserveIncXrp: 0.2,
      openLedgerFeeDrops: 12,
      lines: [
        {
          account: ISSUER_B,
          currency: '524C555344000000000000000000000000000000',
          balance: '1.5',
          limit: '500',
          no_ripple: true
        }
      ],
      objects: [],
      dustQuotes: {
        [dustId]: {
          hasLiquidity: true,
          estimatedDrops: '750000',
          estimatedXrp: 0.75,
          pathsComputed: [[{ currency: 'XRP' }]]
        }
      }
    });

    const plan = buildSweepPlan(scan, {
      includeDust: true,
      dustDisposition: 'swap_to_xrp',
      tipPercent: 0
    });

    expect(plan.transactions.map((t) => t.kind)).toEqual(['swap_dust', 'remove_trustline']);
    expect(plan.transactions[0].txJson.TransactionType).toBe('Payment');
    expect(plan.transactions[0].txJson.Destination).toBe(TEST_ACCOUNT);
    expect(plan.transactions[0].txJson.Flags).toBe(TF_PARTIAL_PAYMENT);
    expect(plan.transactions[0].txJson.Amount).toBe('750000');
    // Default 5% slippage guard -> DeliverMin = 95% of 750000 = 712500
    expect(plan.transactions[0].txJson.DeliverMin).toBe('712500');
    expect(plan.grossReclaimedXrp).toBe(0.95); // 0.75 swap + 0.2 reserve
  });

  it('classifies empty MPTokens and plans MPTokenAuthorize with tfMPTUnauthorize', () => {
    const mptId = '00000001A1B2C3D4E5F60000000000000000000000000000';
    const scan = classifyAccountState({
      address: TEST_ACCOUNT,
      network: 'mainnet',
      endpoint: 'wss://xrplcluster.com',
      ledgerIndex: 99_000_000,
      balanceDrops: '10000000',
      ownerCount: 1,
      accountSequence: 120,
      accountFlags: 0,
      baseReserveXrp: 1,
      ownerReserveIncXrp: 0.2,
      openLedgerFeeDrops: 12,
      lines: [],
      objects: [
        {
          LedgerEntryType: 'MPToken',
          index: 'MPT_OBJ_1',
          MPTokenIssuanceID: mptId,
          MPTAmount: '0',
          Flags: 0
        }
      ]
    });

    const mptItem = scan.items.find((i) => i.category === 'empty_mpt');
    expect(mptItem?.defaultSelected).toBe(true);
    expect(mptItem?.reclaimableReserveXrp).toBe(0.2);

    const plan = buildSweepPlan(scan, { tipPercent: 0 });
    expect(plan.transactions.map((t) => t.kind)).toEqual(['unauthorize_mpt']);
    expect(plan.transactions[0].txJson.TransactionType).toBe('MPTokenAuthorize');
    expect(plan.transactions[0].txJson.MPTokenIssuanceID).toBe(mptId);
    expect(plan.transactions[0].txJson.Flags).toBe(TF_MPT_UNAUTHORIZE);
  });

  it('appends AccountDelete with DestinationTag and protocol burn fee when requested', () => {
    const scan = makeSampleScan(false);
    const plan = buildSweepPlan(scan, {
      tipPercent: 0,
      accountDeleteDestination: ISSUER_A,
      accountDeleteDestinationTag: 12345
    });

    const delTx = plan.transactions[plan.transactions.length - 1];
    expect(plan.includesAccountDelete).toBe(true);
    expect(delTx.kind).toBe('account_delete');
    expect(delTx.txJson.TransactionType).toBe('AccountDelete');
    expect(delTx.txJson.Destination).toBe(ISSUER_A);
    expect(delTx.txJson.DestinationTag).toBe(12345);
    expect(delTx.txJson.Fee).toBe('200000'); // 0.2 XRP owner reserve increment
  });

  it('never adds a tip when scanning the maintainer tip address itself', () => {
    const scan = classifyAccountState({
      address: MAINTAINER_TIP_ADDRESS,
      network: 'mainnet',
      endpoint: 'wss://xrplcluster.com',
      ledgerIndex: 99_000_000,
      balanceDrops: '10000000',
      ownerCount: 1,
      accountSequence: 10,
      accountFlags: 0,
      baseReserveXrp: 1,
      ownerReserveIncXrp: 0.2,
      openLedgerFeeDrops: 12,
      lines: [
        { account: ISSUER_A, currency: 'USD', balance: '0', limit: '100' }
      ],
      objects: []
    });

    const plan = buildSweepPlan(scan, { tipPercent: 5 });
    expect(plan.transactions.some((t) => t.kind === 'maintainer_tip')).toBe(false);
    expect(plan.tipXrp).toBe(0);
  });
});

describe('executeSweepPlan', () => {
  it('supports safe dry-run execution without secrets', async () => {
    const scan = makeSampleScan();
    const plan = buildSweepPlan(scan, { tipPercent: 2 });
    const result = await executeSweepPlan(plan, { dryRun: true });

    expect(result.dryRun).toBe(true);
    expect(result.steps.length).toBe(plan.transactions.length);
    expect(result.steps.every((s) => s.status === 'dry_run')).toBe(true);
  });
});

describe('Xaman / Air-Gapped QR signing', () => {
  it('generates an offline canonical tx_json QR code when Xaman API keys are not set', async () => {
    const qr = await createXamanSignRequest({
      TransactionType: 'TrustSet',
      Account: TEST_ACCOUNT,
      LimitAmount: { currency: 'USD', issuer: ISSUER_A, value: '0' }
    });

    expect(qr.mode).toBe('offline_qr');
    expect(qr.qrDataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(qr.txJson.TransactionType).toBe('TrustSet');
  });
});

describe('CSV Audit Receipt', () => {
  it('exports RFC-4180 CSV rows matching executed steps', async () => {
    const scan = makeSampleScan();
    const plan = buildSweepPlan(scan, { tipPercent: 2 });
    const exec = await executeSweepPlan(plan, { dryRun: true });
    const csv = executionResultToCsv(exec);
    const lines = csv.split('\n');

    expect(lines[0]).toContain('TimestampUTC,Network,Account,Step,Kind,TransactionType');
    expect(lines.length).toBe(plan.transactions.length + 1);
    expect(csv).toContain('TrustSet');
    expect(csv).toContain('dry_run');
  });
});
