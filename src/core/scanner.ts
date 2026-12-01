import type { Client } from 'xrpl';
import {
  DEFAULT_TX_FEE_DROPS,
  LSF_DEFAULT_RIPPLE,
  MAINNET_RLUSD_CURRENCY,
  MAINNET_RLUSD_ISSUER,
  type XrplNetwork
} from './constants.js';
import type {
  DustSwapQuote,
  ReclaimableItem,
  ReserveSummary,
  ScanProgress,
  ScanResult
} from './types.js';
import {
  dropsToXrpNumber,
  formatCurrencyCode,
  isValidClassicAddressFormat,
  nowRippleEpoch,
  rippleEpochToIso,
  roundXrp
} from './utils.js';
import { connectXrpl, disconnectXrpl } from './xrplClient.js';

export interface RawAccountLine {
  account: string;
  balance: string;
  currency: string;
  limit: string;
  no_ripple?: boolean;
  freeze?: boolean;
  freeze_peer?: boolean;
}

export interface RawLedgerObject {
  LedgerEntryType: string;
  index: string;
  [key: string]: unknown;
}

export interface ClassifyAccountInput {
  address: string;
  network: XrplNetwork;
  endpoint: string;
  ledgerIndex: number;
  balanceDrops: string;
  ownerCount: number;
  accountSequence: number;
  accountFlags: number;
  baseReserveXrp: number;
  ownerReserveIncXrp: number;
  openLedgerFeeDrops: number;
  lines: RawAccountLine[];
  objects: RawLedgerObject[];
  escrowSequences?: Record<string, number>;
  dustQuotes?: Record<string, DustSwapQuote>;
  xrpUsdPrice?: number;
  xrpUsdSource?: string;
  nowRipple?: number;
}

/**
 * Pure, deterministic classifier for XRPL account reserves and reclaimable objects.
 * Designed to be 100% testable offline and reused by both CLI and Web UI.
 */
export function classifyAccountState(input: ClassifyAccountInput): ScanResult {
  const rippleNow = input.nowRipple ?? nowRippleEpoch();
  const inc = input.ownerReserveIncXrp;
  const defaultRippleEnabled = (input.accountFlags & LSF_DEFAULT_RIPPLE) !== 0;

  const items: ReclaimableItem[] = [];

  // 1. Classify Trustlines (RippleState via account_lines)
  for (const line of input.lines) {
    const balanceNum = Number(line.balance);
    const displayCurrency = formatCurrencyCode(line.currency);
    const frozen = Boolean(line.freeze || line.freeze_peer);
    const id = `trustline:${line.currency}:${line.account}`;

    if (balanceNum === 0) {
      if (frozen) {
        items.push({
          id,
          category: 'protected',
          title: `Frozen Trustline: ${displayCurrency}`,
          description: `Zero-balance trustline with ${line.account}, but frozen by issuer.`,
          reclaimableReserveXrp: 0,
          reclaimablePrincipalXrp: 0,
          defaultSelected: false,
          canAutoReclaim: false,
          warning: 'Frozen trustlines cannot be removed until unfrozen by the issuer.',
          meta: {
            currency: line.currency,
            displayCurrency,
            issuer: line.account,
            balance: line.balance,
            limit: line.limit,
            noRipple: Boolean(line.no_ripple),
            frozen: true,
            ledgerEntryType: 'RippleState'
          }
        });
      } else {
        items.push({
          id,
          category: 'empty_trustline',
          title: `Empty Trustline: ${displayCurrency}`,
          description: `Zero balance (limit ${line.limit}) with issuer ${line.account}. Safe to remove.`,
          reclaimableReserveXrp: inc,
          reclaimablePrincipalXrp: 0,
          defaultSelected: true,
          canAutoReclaim: true,
          meta: {
            currency: line.currency,
            displayCurrency,
            issuer: line.account,
            balance: line.balance,
            limit: line.limit,
            noRipple: Boolean(line.no_ripple),
            frozen: false,
            ledgerEntryType: 'RippleState'
          }
        });
      }
    } else if (balanceNum > 0) {
      if (frozen) {
        items.push({
          id,
          category: 'protected',
          title: `Frozen Token Balance: ${line.balance} ${displayCurrency}`,
          description: `Held with issuer ${line.account} (frozen).`,
          reclaimableReserveXrp: 0,
          reclaimablePrincipalXrp: 0,
          defaultSelected: false,
          canAutoReclaim: false,
          warning: 'Frozen token balance cannot be transferred or cleared.',
          meta: {
            currency: line.currency,
            displayCurrency,
            issuer: line.account,
            balance: line.balance,
            limit: line.limit,
            noRipple: Boolean(line.no_ripple),
            frozen: true,
            ledgerEntryType: 'RippleState'
          }
        });
      } else {
        const quote = input.dustQuotes?.[id];
        const hasLiq = Boolean(quote?.hasLiquidity && quote.estimatedXrp > 0);
        const estXrp = hasLiq ? quote!.estimatedXrp : 0;
        items.push({
          id,
          category: 'dust_trustline',
          title: `Token Balance: ${line.balance} ${displayCurrency}`,
          description: hasLiq
            ? `Live AMM/CLOB liquidity detected (~${estXrp.toFixed(6)} XRP). Can auto-swap dust to XRP & close trustline to reclaim ${inc} XRP reserve.`
            : `Non-zero balance with issuer ${line.account} (no XRP DEX/AMM liquidity). Optional: return dust to issuer & close trustline to reclaim ${inc} XRP reserve.`,
          reclaimableReserveXrp: inc,
          reclaimablePrincipalXrp: estXrp,
          defaultSelected: false,
          canAutoReclaim: true,
          warning: hasLiq
            ? 'Auto-swapping sells this entire token balance via XRPL AMM/CLOB pathfinding into XRP, then closes the trustline.'
            : 'No XRP liquidity found. Returning dust to the issuer forfeits this token balance in exchange for unlocking the XRP owner reserve.',
          meta: {
            currency: line.currency,
            displayCurrency,
            issuer: line.account,
            balance: line.balance,
            limit: line.limit,
            noRipple: Boolean(line.no_ripple),
            frozen: false,
            hasXrpLiquidity: hasLiq,
            estimatedSwapXrp: estXrp,
            estimatedSwapDrops: hasLiq ? quote!.estimatedDrops : undefined,
            swapPaths: hasLiq ? quote!.pathsComputed : undefined,
            ledgerEntryType: 'RippleState'
          }
        });
      }
    } else {
      // Negative balance means this account is the issuer of that IOU
      items.push({
        id,
        category: 'protected',
        title: `Issued Trustline: ${displayCurrency} (${line.balance})`,
        description: `Counterparty ${line.account} holds your issued token.`,
        reclaimableReserveXrp: 0,
        reclaimablePrincipalXrp: 0,
        defaultSelected: false,
        canAutoReclaim: false,
        meta: {
          currency: line.currency,
          displayCurrency,
          issuer: line.account,
          balance: line.balance,
          limit: line.limit,
          ledgerEntryType: 'RippleState'
        }
      });
    }
  }

  // 2. Classify Non-Trustline Account Objects
  for (const obj of input.objects) {
    const type = obj.LedgerEntryType;
    if (type === 'RippleState') continue; // Already handled via account_lines

    if (type === 'Offer') {
      const seq = Number(obj.Sequence ?? 0);
      items.push({
        id: `offer:${seq}:${obj.index}`,
        category: 'open_offer',
        title: `Open DEX Offer #${seq}`,
        description: `Active orderbook offer occupying ${inc} XRP owner reserve.`,
        reclaimableReserveXrp: inc,
        reclaimablePrincipalXrp: 0,
        defaultSelected: false,
        canAutoReclaim: seq > 0,
        warning: 'Canceling an open DEX offer removes it from the orderbook. Verify you no longer want this limit order.',
        meta: {
          ledgerIndex: obj.index,
          offerSequence: seq,
          ledgerEntryType: 'Offer'
        }
      });
      continue;
    }

    if (type === 'Check') {
      const checkAccount = String(obj.Account ?? '');
      const expiration = typeof obj.Expiration === 'number' ? obj.Expiration : undefined;
      const isExpired = expiration !== undefined && expiration <= rippleNow;
      const isSender = checkAccount === input.address;

      if (isExpired || isSender) {
        items.push({
          id: `check:${obj.index}`,
          category: 'expired_check',
          title: isExpired ? 'Expired Check' : 'Unclaimed Outgoing Check',
          description: isExpired
            ? `Expired on ${rippleEpochToIso(expiration!)} — safe to cancel and reclaim ${inc} XRP reserve.`
            : `Outgoing check to ${String(obj.Destination ?? 'unknown')} not yet cashed. Canceling reclaims ${inc} XRP reserve.`,
          reclaimableReserveXrp: isSender ? inc : 0,
          reclaimablePrincipalXrp: 0,
          defaultSelected: isExpired,
          canAutoReclaim: true,
          warning: isExpired
            ? undefined
            : 'This outgoing Check has not expired yet. Cancel only if you no longer want the recipient to cash it.',
          meta: {
            ledgerIndex: obj.index,
            checkId: obj.index,
            expirationRipple: expiration,
            ledgerEntryType: 'Check'
          }
        });
      } else {
        items.push({
          id: `check:${obj.index}`,
          category: 'protected',
          title: 'Active Incoming Check',
          description: `Incoming check from ${checkAccount} (not expired).`,
          reclaimableReserveXrp: 0,
          reclaimablePrincipalXrp: 0,
          defaultSelected: false,
          canAutoReclaim: false,
          meta: {
            ledgerIndex: obj.index,
            checkId: obj.index,
            expirationRipple: expiration,
            ledgerEntryType: 'Check'
          }
        });
      }
      continue;
    }

    if (type === 'Escrow') {
      const owner = String(obj.Account ?? '');
      const dest = String(obj.Destination ?? '');
      const amountDrops = typeof obj.Amount === 'string' ? obj.Amount : '0';
      const amountXrp = dropsToXrpNumber(amountDrops);
      const finishAfter = typeof obj.FinishAfter === 'number' ? obj.FinishAfter : undefined;
      const cancelAfter = typeof obj.CancelAfter === 'number' ? obj.CancelAfter : undefined;
      const hasCondition = typeof obj.Condition === 'string' && obj.Condition.length > 0;
      const escrowSeq = input.escrowSequences?.[obj.index];

      const isCancelable = cancelAfter !== undefined && cancelAfter <= rippleNow;
      const isFinishable =
        !isCancelable &&
        !hasCondition &&
        finishAfter !== undefined &&
        finishAfter <= rippleNow &&
        dest === input.address;

      if (isCancelable) {
        items.push({
          id: `escrow:${obj.index}`,
          category: 'cancelable_escrow',
          title: `Expired Escrow (${amountXrp} XRP)`,
          description: `CancelAfter passed (${rippleEpochToIso(cancelAfter!)}). Canceling returns ${amountXrp} XRP + ${owner === input.address ? inc : 0} XRP reserve.`,
          reclaimableReserveXrp: owner === input.address ? inc : 0,
          reclaimablePrincipalXrp: owner === input.address ? amountXrp : 0,
          defaultSelected: escrowSeq !== undefined,
          canAutoReclaim: escrowSeq !== undefined,
          warning:
            escrowSeq === undefined
              ? 'Could not resolve original EscrowCreate sequence from history; cancel manually.'
              : undefined,
          meta: {
            ledgerIndex: obj.index,
            escrowOwner: owner,
            escrowSequence: escrowSeq,
            escrowAmountDrops: amountDrops,
            expirationRipple: cancelAfter,
            ledgerEntryType: 'Escrow'
          }
        });
      } else if (isFinishable) {
        items.push({
          id: `escrow:${obj.index}`,
          category: 'claimable_escrow',
          title: `Claimable Escrow (${amountXrp} XRP)`,
          description: `FinishAfter passed (${rippleEpochToIso(finishAfter!)}). Finishing releases ${amountXrp} XRP to your account.`,
          reclaimableReserveXrp: owner === input.address ? inc : 0,
          reclaimablePrincipalXrp: amountXrp,
          defaultSelected: escrowSeq !== undefined,
          canAutoReclaim: escrowSeq !== undefined,
          warning:
            escrowSeq === undefined
              ? 'Could not resolve original EscrowCreate sequence from history; finish manually.'
              : undefined,
          meta: {
            ledgerIndex: obj.index,
            escrowOwner: owner,
            escrowSequence: escrowSeq,
            escrowAmountDrops: amountDrops,
            ledgerEntryType: 'Escrow'
          }
        });
      } else {
        items.push({
          id: `escrow:${obj.index}`,
          category: 'protected',
          title: `Active Locked Escrow (${amountXrp} XRP)`,
          description: hasCondition
            ? 'Crypto-condition escrow (requires fulfillment secret).'
            : `Locked until ${finishAfter ? rippleEpochToIso(finishAfter) : 'future date'}.`,
          reclaimableReserveXrp: 0,
          reclaimablePrincipalXrp: 0,
          defaultSelected: false,
          canAutoReclaim: false,
          meta: {
            ledgerIndex: obj.index,
            escrowOwner: owner,
            escrowAmountDrops: amountDrops,
            ledgerEntryType: 'Escrow'
          }
        });
      }
      continue;
    }

    if (type === 'NFTokenOffer') {
      const expiration = typeof obj.Expiration === 'number' ? obj.Expiration : undefined;
      const isExpired = expiration !== undefined && expiration <= rippleNow;
      items.push({
        id: `nftoffer:${obj.index}`,
        category: 'nft_offer',
        title: isExpired ? 'Expired NFT Offer' : 'Open NFT Offer',
        description: isExpired
          ? `Expired on ${rippleEpochToIso(expiration!)} — safe to cancel and reclaim ${inc} XRP reserve.`
          : `Active NFT offer occupying ${inc} XRP owner reserve.`,
        reclaimableReserveXrp: inc,
        reclaimablePrincipalXrp: 0,
        defaultSelected: isExpired,
        canAutoReclaim: true,
        warning: isExpired
          ? undefined
          : 'This NFT offer has not expired yet. Cancel only if you no longer want it live.',
        meta: {
          ledgerIndex: obj.index,
          nftOfferId: obj.index,
          expirationRipple: expiration,
          ledgerEntryType: 'NFTokenOffer'
        }
      });
      continue;
    }

    if (type === 'MPToken') {
      const mptAmount = String(obj.MPTAmount ?? '0');
      const mptId = String(obj.MPTokenIssuanceID ?? '');
      const isLocked = (Number(obj.Flags ?? 0) & 1) !== 0; // lsfMPTLocked
      if (mptAmount === '0' && mptId && !isLocked) {
        items.push({
          id: `mpt:${mptId}`,
          category: 'empty_mpt',
          title: `Empty MPToken (${mptId.slice(0, 10)}...)`,
          description: `Zero-balance Multi-Purpose Token (XLS-33). Unauthorizing reclaims ${inc} XRP owner reserve.`,
          reclaimableReserveXrp: inc,
          reclaimablePrincipalXrp: 0,
          defaultSelected: true,
          canAutoReclaim: true,
          meta: {
            ledgerIndex: obj.index,
            mptIssuanceId: mptId,
            balance: '0',
            ledgerEntryType: 'MPToken'
          }
        });
      } else {
        items.push({
          id: `protected:MPToken:${obj.index}`,
          category: 'protected',
          title: `MPToken Balance (${mptAmount})`,
          description: isLocked
            ? `Locked MPToken ${mptId.slice(0, 10)}... occupying ${inc} XRP reserve.`
            : `Non-zero MPToken ${mptId.slice(0, 10)}... occupying ${inc} XRP reserve.`,
          reclaimableReserveXrp: 0,
          reclaimablePrincipalXrp: 0,
          defaultSelected: false,
          canAutoReclaim: false,
          meta: {
            ledgerIndex: obj.index,
            mptIssuanceId: mptId,
            balance: mptAmount,
            ledgerEntryType: 'MPToken'
          }
        });
      }
      continue;
    }

    // All other objects (SignerList, Ticket, NFTokenPage, DID, Credential, etc.)
    items.push({
      id: `protected:${type}:${obj.index}`,
      category: 'protected',
      title: `Protected Object: ${type}`,
      description: `Managed ledger object occupying ${inc} XRP owner reserve (not auto-swept).`,
      reclaimableReserveXrp: 0,
      reclaimablePrincipalXrp: 0,
      defaultSelected: false,
      canAutoReclaim: false,
      meta: {
        ledgerIndex: obj.index,
        ledgerEntryType: type
      }
    });
  }

  const totalBalanceXrp = dropsToXrpNumber(input.balanceDrops);
  const ownerReserveTotalXrp = roundXrp(input.ownerCount * inc);
  const totalReserveXrp = roundXrp(input.baseReserveXrp + ownerReserveTotalXrp);
  const spendableXrp = roundXrp(Math.max(0, totalBalanceXrp - totalReserveXrp));

  const reclaimableReserveXrp = roundXrp(
    items.reduce((acc, item) => acc + (item.canAutoReclaim ? item.reclaimableReserveXrp : 0), 0)
  );
  const reclaimablePrincipalXrp = roundXrp(
    items.reduce((acc, item) => acc + (item.canAutoReclaim ? item.reclaimablePrincipalXrp : 0), 0)
  );
  const totalReclaimableXrp = roundXrp(reclaimableReserveXrp + reclaimablePrincipalXrp);
  const defaultSelectedReclaimableXrp = roundXrp(
    items.reduce(
      (acc, item) =>
        acc +
        (item.defaultSelected && item.canAutoReclaim
          ? item.reclaimableReserveXrp + item.reclaimablePrincipalXrp
          : 0),
      0
    )
  );

  const summary: ReserveSummary = {
    totalBalanceXrp,
    baseReserveXrp: input.baseReserveXrp,
    ownerReserveIncXrp: inc,
    ownerCount: input.ownerCount,
    ownerReserveTotalXrp,
    totalReserveXrp,
    spendableXrp,
    reclaimableReserveXrp,
    reclaimablePrincipalXrp,
    totalReclaimableXrp,
    defaultSelectedReclaimableXrp
  };

  const accountDeleteEligible =
    input.ledgerIndex === 0 || input.accountSequence + 256 <= input.ledgerIndex;
  const accountDeleteReason = accountDeleteEligible
    ? undefined
    : `AccountDelete requires Sequence + 256 <= LedgerIndex (${input.accountSequence + 256} > ${input.ledgerIndex}).`;

  return {
    address: input.address,
    network: input.network,
    endpoint: input.endpoint,
    scannedAt: new Date().toISOString(),
    ledgerIndex: input.ledgerIndex,
    accountSequence: input.accountSequence,
    defaultRippleEnabled,
    openLedgerFeeDrops: input.openLedgerFeeDrops,
    xrpUsdPrice: input.xrpUsdPrice,
    xrpUsdSource: input.xrpUsdSource,
    accountDeleteEligible,
    accountDeleteReason,
    summary,
    items
  };
}

/**
 * Fetch all paginated account_objects for an XRPL account.
 */
async function fetchAllAccountObjects(
  client: Client,
  account: string
): Promise<RawLedgerObject[]> {
  const all: RawLedgerObject[] = [];
  let marker: unknown = undefined;

  for (let page = 0; page < 50; page++) {
    const resp = await client.request({
      command: 'account_objects',
      account,
      ledger_index: 'validated',
      limit: 400,
      ...(marker ? { marker } : {})
    });
    const objects = (resp.result.account_objects ?? []) as unknown as RawLedgerObject[];
    all.push(...objects);
    marker = resp.result.marker;
    if (!marker) break;
  }

  return all;
}

/**
 * Fetch all paginated account_lines for an XRPL account.
 */
async function fetchAllAccountLines(
  client: Client,
  account: string
): Promise<RawAccountLine[]> {
  const all: RawAccountLine[] = [];
  let marker: unknown = undefined;

  for (let page = 0; page < 50; page++) {
    const resp = await client.request({
      command: 'account_lines',
      account,
      ledger_index: 'validated',
      limit: 400,
      ...(marker ? { marker } : {})
    });
    const lines = (resp.result.lines ?? []) as unknown as RawAccountLine[];
    all.push(...lines);
    marker = resp.result.marker;
    if (!marker) break;
  }

  return all;
}

/**
 * Resolve original EscrowCreate Sequence for claimable/cancelable Escrow objects
 * via their PreviousTxnID.
 */
async function resolveEscrowSequences(
  client: Client,
  objects: RawLedgerObject[]
): Promise<Record<string, number>> {
  const result: Record<string, number> = {};
  const escrows = objects.filter((o) => o.LedgerEntryType === 'Escrow');

  for (const escrow of escrows) {
    const prevTx = typeof escrow.PreviousTxnID === 'string' ? escrow.PreviousTxnID : undefined;
    if (!prevTx) continue;
    try {
      const txResp = await client.request({
        command: 'tx',
        transaction: prevTx
      });
      const txJson = (txResp.result as unknown as { tx_json?: { Sequence?: number }; Sequence?: number });
      const seq = txJson.tx_json?.Sequence ?? txJson.Sequence;
      if (typeof seq === 'number' && seq > 0) {
        result[escrow.index] = seq;
      }
    } catch {
      // Ignore if archival history isn't available on this node
    }
  }

  return result;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('RPC timeout')), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

/**
 * Quote live XRPL AMM + CLOB pathfinding liquidity for positive-balance trustlines
 * using `ripple_path_find` (self-payment from token -> XRP) in parallel batches
 * with a per-quote timeout so large wallets never stall.
 */
async function resolveDustSwapQuotes(
  client: Client,
  account: string,
  lines: RawAccountLine[],
  onQuoteProgress?: (completed: number, total: number) => void
): Promise<Record<string, DustSwapQuote>> {
  const quotes: Record<string, DustSwapQuote> = {};
  const positiveLines = lines
    .filter((l) => Number(l.balance) > 0 && !l.freeze && !l.freeze_peer)
    .slice(0, 20); // cap RPC calls for very large wallets

  if (positiveLines.length === 0) return quotes;

  const BATCH_SIZE = 5;
  let completed = 0;

  for (let i = 0; i < positiveLines.length; i += BATCH_SIZE) {
    const batch = positiveLines.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (line) => {
        const id = `trustline:${line.currency}:${line.account}`;
        try {
          const resp = await withTimeout(
            client.request({
              command: 'ripple_path_find',
              source_account: account,
              destination_account: account,
              destination_amount: '-1',
              source_currencies: [{ currency: line.currency, issuer: line.account }]
            }),
            3500
          );

          const alts = (resp.result.alternatives ?? []) as Array<{
            destination_amount?: string;
            paths_computed?: unknown;
          }>;

          const best = alts.find(
            (alt) =>
              typeof alt.destination_amount === 'string' && Number(alt.destination_amount) > 0
          );

          if (best?.destination_amount) {
            quotes[id] = {
              hasLiquidity: true,
              estimatedDrops: best.destination_amount,
              estimatedXrp: dropsToXrpNumber(best.destination_amount),
              pathsComputed: best.paths_computed
            };
          } else {
            quotes[id] = { hasLiquidity: false, estimatedDrops: '0', estimatedXrp: 0 };
          }
        } catch {
          quotes[id] = { hasLiquidity: false, estimatedDrops: '0', estimatedXrp: 0 };
        } finally {
          completed++;
          onQuoteProgress?.(completed, positiveLines.length);
        }
      })
    );
  }

  return quotes;
}

/**
 * Fetch the live on-ledger XRP/RLUSD spot rate directly from the XRPL CLOB
 * (zero third-party price APIs or tracking).
 */
async function fetchOnLedgerXrpUsdPrice(
  client: Client,
  network: XrplNetwork
): Promise<{ price?: number; source?: string }> {
  if (network !== 'mainnet') return {};
  try {
    const resp = await client.request({
      command: 'book_offers',
      taker_gets: {
        currency: MAINNET_RLUSD_CURRENCY,
        issuer: MAINNET_RLUSD_ISSUER
      },
      taker_pays: { currency: 'XRP' },
      limit: 5
    });
    const offers = (resp.result.offers ?? []) as Array<{
      TakerGets?: { value?: string };
      TakerPays?: string;
    }>;
    const top = offers.find(
      (o) =>
        o.TakerGets &&
        typeof o.TakerGets === 'object' &&
        Number(o.TakerGets.value) > 0 &&
        typeof o.TakerPays === 'string' &&
        Number(o.TakerPays) > 0
    );
    if (!top?.TakerGets?.value || !top.TakerPays) return {};
    const rlusd = Number(top.TakerGets.value);
    const xrp = Number(top.TakerPays) / 1_000_000;
    const price = rlusd / xrp;
    if (Number.isFinite(price) && price > 0.01 && price < 1000) {
      return {
        price: Math.round(price * 10000) / 10000,
        source: 'XRPL On-Ledger CLOB (XRP/RLUSD)'
      };
    }
    return {};
  } catch {
    return {};
  }
}

export interface ScanAccountOptions {
  network?: XrplNetwork;
  customUrl?: string;
  onProgress?: (progress: ScanProgress) => void;
}

/**
 * Read-only live scan of any XRPL account for trapped owner reserves and dust.
 */
export async function scanAccount(
  address: string,
  options: ScanAccountOptions = {}
): Promise<ScanResult> {
  const trimmed = address.trim();
  if (!isValidClassicAddressFormat(trimmed)) {
    throw new Error(`Invalid XRPL classic address: "${address}". Expected an r-address.`);
  }

  const emit = (pct: number, stage: string, detail: string) => {
    options.onProgress?.({ pct, stage, detail });
  };

  const network = options.network ?? 'mainnet';
  emit(10, 'Connecting to XRPL', `Opening WebSocket connection to ${network.toUpperCase()}...`);
  const { client, endpoint } = await connectXrpl(network, options.customUrl);

  try {
    emit(25, 'Connected to ledger', `Connected to ${endpoint}. Reading server reserves & account info...`);

    let accountInfoResp;
    const [serverInfoResp, feeResp, acctRes] = await Promise.all([
      client.request({ command: 'server_info' }),
      client.request({ command: 'fee' }).catch(() => null),
      client
        .request({
          command: 'account_info',
          account: trimmed,
          ledger_index: 'validated'
        })
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes('actNotFound') || msg.includes('Account not found')) {
            throw new Error(
              `Account ${trimmed} was not found on ${network.toUpperCase()}. Make sure it is activated (funded with at least 1 XRP) or switch networks.`
            );
          }
          throw err;
        })
    ]);
    accountInfoResp = acctRes;

    emit(45, 'Scanning ledger objects', 'Fetching all trustlines (account_lines) and owner objects (account_objects)...');
    const [lines, objects] = await Promise.all([
      fetchAllAccountLines(client, trimmed),
      fetchAllAccountObjects(client, trimmed)
    ]);

    const validatedLedger = serverInfoResp.result.info.validated_ledger;
    const baseReserveXrp = validatedLedger?.reserve_base_xrp ?? 1;
    const ownerReserveIncXrp = validatedLedger?.reserve_inc_xrp ?? 0.2;
    const ledgerIndex = validatedLedger?.seq ?? 0;

    const openLedgerFeeDrops = Number(
      feeResp?.result.drops.open_ledger_fee ??
        feeResp?.result.drops.base_fee ??
        DEFAULT_TX_FEE_DROPS
    );

    const accountData = accountInfoResp.result.account_data;
    const positiveLineCount = lines.filter(
      (l) => Number(l.balance) > 0 && !l.freeze && !l.freeze_peer
    ).length;

    emit(
      65,
      'Analyzing liquidity & escrows',
      `Found ${lines.length} trustlines and ${objects.length} ledger objects. Checking AMM/CLOB quotes (${Math.min(positiveLineCount, 20)} tokens) & spot rate...`
    );

    const [escrowSequences, dustQuotes, spotRate] = await Promise.all([
      resolveEscrowSequences(client, objects),
      resolveDustSwapQuotes(client, trimmed, lines, (done, total) => {
        const pct = 68 + Math.round((done / Math.max(1, total)) * 27);
        emit(
          pct,
          'Quoting AMM/CLOB liquidity',
          `Checked ${done}/${total} non-zero token balances for XRP swap paths...`
        );
      }),
      fetchOnLedgerXrpUsdPrice(client, network)
    ]);

    emit(98, 'Computing reserve breakdown', 'Finalizing reclaimable XRP summary...');

    const result = classifyAccountState({
      address: trimmed,
      network,
      endpoint,
      ledgerIndex,
      balanceDrops: accountData.Balance,
      ownerCount: accountData.OwnerCount,
      accountSequence: accountData.Sequence,
      accountFlags: accountData.Flags ?? 0,
      baseReserveXrp,
      ownerReserveIncXrp,
      openLedgerFeeDrops: Number.isFinite(openLedgerFeeDrops)
        ? openLedgerFeeDrops
        : DEFAULT_TX_FEE_DROPS,
      lines,
      objects,
      escrowSequences,
      dustQuotes,
      xrpUsdPrice: spotRate.price,
      xrpUsdSource: spotRate.source
    });

    emit(100, 'Scan complete', `Audit ready for ${trimmed}.`);
    return result;
  } finally {
    await disconnectXrpl(client);
  }
}
