import {
  DEFAULT_TIP_PERCENT,
  MAINTAINER_TIP_ADDRESS,
  MAX_TIP_PERCENT,
  MIN_TIP_PERCENT,
  MIN_TIP_XRP,
  TF_CLEAR_NO_RIPPLE,
  TF_PARTIAL_PAYMENT,
  TF_SET_NO_RIPPLE
} from './constants.js';
import type {
  PlannedTransaction,
  ReclaimableItem,
  ScanResult,
  SweepPlan,
  SweepPlanOptions
} from './types.js';
import { clamp, dropsToXrpNumber, roundXrp, utf8ToHex, xrpToDropsString } from './utils.js';

/**
 * Build a deterministic, human-auditable Sweep Plan of unsigned XRPL transactions.
 *
 * Ordering guarantees:
 * 1. Cancel selected DEX Offers
 * 2. Return selected Dust tokens to issuer (zeroing balance so trustline can close)
 * 3. Remove zero-balance Trustlines (reclaiming owner reserve)
 * 4. Cancel Expired/Outgoing Checks
 * 5. Finish Claimable Escrows & Cancel Expired Escrows
 * 6. Batch-cancel selected NFT Offers (single transaction to save fees)
 * 7. Optional transparent Maintainer Tip (strictly opt-in, 0%–10% of Net Reclaimed XRP)
 */
export function buildSweepPlan(
  scan: ScanResult,
  options: SweepPlanOptions = {}
): SweepPlan {
  const tipPercent = clamp(
    options.tipPercent ?? DEFAULT_TIP_PERCENT,
    MIN_TIP_PERCENT,
    MAX_TIP_PERCENT
  );
  const feeDrops = String(scan.openLedgerFeeDrops);
  const feeXrp = dropsToXrpNumber(scan.openLedgerFeeDrops);

  // Determine which items are selected
  let selectedItems: ReclaimableItem[];
  if (options.selectedItemIds) {
    const idSet = new Set(options.selectedItemIds);
    selectedItems = scan.items.filter((item) => item.canAutoReclaim && idSet.has(item.id));
  } else {
    selectedItems = scan.items.filter((item) => {
      if (!item.canAutoReclaim) return false;
      if (item.defaultSelected) return true;
      if (options.includeOpenOffers && item.category === 'open_offer') return true;
      if (options.includeDust && item.category === 'dust_trustline') return true;
      return false;
    });
  }

  const transactions: PlannedTransaction[] = [];
  let step = 1;
  let grossReclaimedXrp = 0;

  // 1. Open DEX Offers
  for (const item of selectedItems.filter((i) => i.category === 'open_offer')) {
    if (!item.meta.offerSequence) continue;
    grossReclaimedXrp += item.reclaimableReserveXrp;
    transactions.push({
      step: step++,
      itemId: item.id,
      kind: 'cancel_offer',
      label: `Cancel DEX Offer #${item.meta.offerSequence}`,
      reclaimsXrp: item.reclaimableReserveXrp,
      estimatedFeeXrp: feeXrp,
      txJson: {
        TransactionType: 'OfferCancel',
        Account: scan.address,
        OfferSequence: item.meta.offerSequence,
        Fee: feeDrops
      }
    });
  }

  // 2. Dust Trustlines (AMM/CLOB auto-swap to XRP if liquid, or return to issuer, then close trustline)
  const dustDisposition = options.dustDisposition ?? 'swap_to_xrp';
  if (dustDisposition !== 'skip') {
    for (const item of selectedItems.filter((i) => i.category === 'dust_trustline')) {
      if (!item.meta.currency || !item.meta.issuer || !item.meta.balance) continue;

      const canSwap =
        dustDisposition === 'swap_to_xrp' &&
        item.meta.hasXrpLiquidity &&
        item.meta.estimatedSwapDrops &&
        Number(item.meta.estimatedSwapDrops) > 0;

      if (canSwap) {
        const swapXrp = item.meta.estimatedSwapXrp ?? 0;
        grossReclaimedXrp += swapXrp;
        const swapTx: Record<string, unknown> = {
          TransactionType: 'Payment',
          Account: scan.address,
          Destination: scan.address,
          Amount: item.meta.estimatedSwapDrops,
          SendMax: {
            currency: item.meta.currency,
            issuer: item.meta.issuer,
            value: item.meta.balance
          },
          Flags: TF_PARTIAL_PAYMENT,
          Fee: feeDrops
        };
        if (item.meta.swapPaths) {
          swapTx.Paths = item.meta.swapPaths;
        }
        transactions.push({
          step: step++,
          itemId: item.id,
          kind: 'swap_dust',
          label: `AMM/DEX swap ${item.meta.balance} ${item.meta.displayCurrency} → ~${swapXrp.toFixed(6)} XRP`,
          reclaimsXrp: swapXrp,
          estimatedFeeXrp: feeXrp,
          txJson: swapTx
        });
      } else {
        // Return exact dust balance to issuer when no XRP liquidity exists (or return_to_issuer chosen)
        transactions.push({
          step: step++,
          itemId: item.id,
          kind: 'return_dust',
          label: `Return dust (${item.meta.balance} ${item.meta.displayCurrency}) to issuer`,
          reclaimsXrp: 0,
          estimatedFeeXrp: feeXrp,
          txJson: {
            TransactionType: 'Payment',
            Account: scan.address,
            Destination: item.meta.issuer,
            Amount: {
              currency: item.meta.currency,
              issuer: item.meta.issuer,
              value: item.meta.balance
            },
            Fee: feeDrops
          }
        });
      }

      // Step B: Remove now-zero trustline
      grossReclaimedXrp += item.reclaimableReserveXrp;
      transactions.push({
        step: step++,
        itemId: item.id,
        kind: 'remove_trustline',
        label: `Remove cleared trustline ${item.meta.displayCurrency}`,
        reclaimsXrp: item.reclaimableReserveXrp,
        estimatedFeeXrp: feeXrp,
        txJson: {
          TransactionType: 'TrustSet',
          Account: scan.address,
          LimitAmount: {
            currency: item.meta.currency,
            issuer: item.meta.issuer,
            value: '0'
          },
          Flags: scan.defaultRippleEnabled ? TF_CLEAR_NO_RIPPLE : TF_SET_NO_RIPPLE,
          Fee: feeDrops
        }
      });
    }
  }

  // 3. Empty Trustlines
  for (const item of selectedItems.filter((i) => i.category === 'empty_trustline')) {
    if (!item.meta.currency || !item.meta.issuer) continue;
    grossReclaimedXrp += item.reclaimableReserveXrp;
    transactions.push({
      step: step++,
      itemId: item.id,
      kind: 'remove_trustline',
      label: `Remove empty trustline ${item.meta.displayCurrency}`,
      reclaimsXrp: item.reclaimableReserveXrp,
      estimatedFeeXrp: feeXrp,
      txJson: {
        TransactionType: 'TrustSet',
        Account: scan.address,
        LimitAmount: {
          currency: item.meta.currency,
          issuer: item.meta.issuer,
          value: '0'
        },
        Flags: scan.defaultRippleEnabled ? TF_CLEAR_NO_RIPPLE : TF_SET_NO_RIPPLE,
        Fee: feeDrops
      }
    });
  }

  // 4. Expired / Outgoing Checks
  for (const item of selectedItems.filter((i) => i.category === 'expired_check')) {
    if (!item.meta.checkId) continue;
    grossReclaimedXrp += item.reclaimableReserveXrp;
    transactions.push({
      step: step++,
      itemId: item.id,
      kind: 'cancel_check',
      label: item.title,
      reclaimsXrp: item.reclaimableReserveXrp,
      estimatedFeeXrp: feeXrp,
      txJson: {
        TransactionType: 'CheckCancel',
        Account: scan.address,
        CheckID: item.meta.checkId,
        Fee: feeDrops
      }
    });
  }

  // 5. Claimable & Cancelable Escrows
  for (const item of selectedItems.filter((i) => i.category === 'claimable_escrow')) {
    if (!item.meta.escrowOwner || !item.meta.escrowSequence) continue;
    const total = roundXrp(item.reclaimableReserveXrp + item.reclaimablePrincipalXrp);
    grossReclaimedXrp += total;
    transactions.push({
      step: step++,
      itemId: item.id,
      kind: 'finish_escrow',
      label: `Finish ${item.title}`,
      reclaimsXrp: total,
      estimatedFeeXrp: feeXrp,
      txJson: {
        TransactionType: 'EscrowFinish',
        Account: scan.address,
        Owner: item.meta.escrowOwner,
        OfferSequence: item.meta.escrowSequence,
        Fee: feeDrops
      }
    });
  }

  for (const item of selectedItems.filter((i) => i.category === 'cancelable_escrow')) {
    if (!item.meta.escrowOwner || !item.meta.escrowSequence) continue;
    const total = roundXrp(item.reclaimableReserveXrp + item.reclaimablePrincipalXrp);
    grossReclaimedXrp += total;
    transactions.push({
      step: step++,
      itemId: item.id,
      kind: 'cancel_escrow',
      label: `Cancel ${item.title}`,
      reclaimsXrp: total,
      estimatedFeeXrp: feeXrp,
      txJson: {
        TransactionType: 'EscrowCancel',
        Account: scan.address,
        Owner: item.meta.escrowOwner,
        OfferSequence: item.meta.escrowSequence,
        Fee: feeDrops
      }
    });
  }

  // 6. Batch NFT Offers into a single NFTokenCancelOffer transaction
  const nftItems = selectedItems.filter(
    (i) => i.category === 'nft_offer' && typeof i.meta.nftOfferId === 'string'
  );
  if (nftItems.length > 0) {
    const nftOfferIds = nftItems.map((i) => i.meta.nftOfferId!);
    const totalReserve = roundXrp(
      nftItems.reduce((sum, i) => sum + i.reclaimableReserveXrp, 0)
    );
    grossReclaimedXrp += totalReserve;
    transactions.push({
      step: step++,
      itemId: nftItems.map((i) => i.id).join(','),
      kind: 'cancel_nft_offers',
      label: `Cancel ${nftOfferIds.length} NFT offer${nftOfferIds.length > 1 ? 's' : ''}`,
      reclaimsXrp: totalReserve,
      estimatedFeeXrp: feeXrp,
      txJson: {
        TransactionType: 'NFTokenCancelOffer',
        Account: scan.address,
        NFTokenOffers: nftOfferIds,
        Fee: feeDrops
      }
    });
  }

  grossReclaimedXrp = roundXrp(grossReclaimedXrp);

  // Calculate network fees before tip
  const baseFeeCount = transactions.length;
  const baseFeesXrp = roundXrp(baseFeeCount * feeXrp);
  const netBeforeTip = roundXrp(Math.max(0, grossReclaimedXrp - baseFeesXrp));

  // 7. Optional Transparent Maintainer Tip (never sent if tipPercent === 0 or self-account)
  let tipXrp = 0;
  const shouldAddTip =
    tipPercent > 0 &&
    netBeforeTip > 0 &&
    scan.address !== MAINTAINER_TIP_ADDRESS;

  if (shouldAddTip) {
    const candidateTip = roundXrp((netBeforeTip * tipPercent) / 100);
    if (candidateTip >= MIN_TIP_XRP && candidateTip + feeXrp < netBeforeTip) {
      tipXrp = candidateTip;
      transactions.push({
        step: step++,
        itemId: 'maintainer-tip',
        kind: 'maintainer_tip',
        label: `Optional maintainer tip (${tipPercent}% of reclaimed XRP)`,
        reclaimsXrp: 0,
        estimatedFeeXrp: feeXrp,
        txJson: {
          TransactionType: 'Payment',
          Account: scan.address,
          Destination: MAINTAINER_TIP_ADDRESS,
          Amount: xrpToDropsString(tipXrp),
          Fee: feeDrops,
          Memos: [
            {
              Memo: {
                MemoType: utf8ToHex('text/plain'),
                MemoData: utf8ToHex('xrpl-sweep optional maintainer tip')
              }
            }
          ]
        }
      });
    }
  }

  const estimatedNetworkFeesXrp = roundXrp(transactions.length * feeXrp);
  const netReclaimedXrp = roundXrp(Math.max(0, grossReclaimedXrp - estimatedNetworkFeesXrp));
  const userNetAfterTipXrp = roundXrp(Math.max(0, netReclaimedXrp - tipXrp));

  return {
    address: scan.address,
    network: scan.network,
    createdAt: new Date().toISOString(),
    selectedItemIds: selectedItems.map((i) => i.id),
    transactions,
    grossReclaimedXrp,
    estimatedNetworkFeesXrp,
    netReclaimedXrp,
    tipPercent: tipXrp > 0 ? tipPercent : 0,
    tipAddress: MAINTAINER_TIP_ADDRESS,
    tipXrp,
    userNetAfterTipXrp
  };
}
