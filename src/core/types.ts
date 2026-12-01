import type { XrplNetwork } from './constants.js';

export type ReclaimCategory =
  | 'empty_trustline'
  | 'empty_mpt'
  | 'dust_trustline'
  | 'expired_check'
  | 'open_offer'
  | 'claimable_escrow'
  | 'cancelable_escrow'
  | 'nft_offer'
  | 'protected';

export type DustDisposition = 'swap_to_xrp' | 'return_to_issuer' | 'skip';

export interface DustSwapQuote {
  hasLiquidity: boolean;
  estimatedXrp: number;
  estimatedDrops: string;
  pathsComputed?: unknown;
}

export interface ReclaimableItem {
  id: string;
  category: ReclaimCategory;
  title: string;
  description: string;
  reclaimableReserveXrp: number;
  reclaimablePrincipalXrp: number;
  defaultSelected: boolean;
  canAutoReclaim: boolean;
  warning?: string;
  meta: {
    ledgerIndex?: string;
    currency?: string;
    displayCurrency?: string;
    issuer?: string;
    balance?: string;
    limit?: string;
    noRipple?: boolean;
    frozen?: boolean;
    hasXrpLiquidity?: boolean;
    estimatedSwapXrp?: number;
    estimatedSwapDrops?: string;
    swapPaths?: unknown;
    mptIssuanceId?: string;
    offerSequence?: number;
    checkId?: string;
    nftOfferId?: string;
    escrowOwner?: string;
    escrowSequence?: number;
    escrowAmountDrops?: string;
    expirationRipple?: number;
    ledgerEntryType?: string;
  };
}

export interface ReserveSummary {
  totalBalanceXrp: number;
  baseReserveXrp: number;
  ownerReserveIncXrp: number;
  ownerCount: number;
  ownerReserveTotalXrp: number;
  totalReserveXrp: number;
  spendableXrp: number;
  reclaimableReserveXrp: number;
  reclaimablePrincipalXrp: number;
  totalReclaimableXrp: number;
  defaultSelectedReclaimableXrp: number;
}

export interface ScanProgress {
  pct: number;
  stage: string;
  detail: string;
}

export interface ScanResult {
  address: string;
  network: XrplNetwork;
  endpoint: string;
  scannedAt: string;
  ledgerIndex: number;
  accountSequence: number;
  defaultRippleEnabled: boolean;
  openLedgerFeeDrops: number;
  xrpUsdPrice?: number;
  xrpUsdSource?: string;
  accountDeleteEligible: boolean;
  accountDeleteReason?: string;
  summary: ReserveSummary;
  items: ReclaimableItem[];
}

export interface PlannedTransaction {
  step: number;
  itemId: string;
  kind:
    | 'cancel_offer'
    | 'swap_dust'
    | 'return_dust'
    | 'remove_trustline'
    | 'unauthorize_mpt'
    | 'cancel_check'
    | 'finish_escrow'
    | 'cancel_escrow'
    | 'cancel_nft_offers'
    | 'maintainer_tip'
    | 'account_delete';
  label: string;
  reclaimsXrp: number;
  estimatedFeeXrp: number;
  txJson: Record<string, unknown>;
}

export interface SweepPlanOptions {
  selectedItemIds?: string[];
  includeOpenOffers?: boolean;
  includeDust?: boolean;
  dustDisposition?: DustDisposition;
  slippageBps?: number;
  tipPercent?: number;
  accountDeleteDestination?: string;
  accountDeleteDestinationTag?: number;
}

export interface SweepPlan {
  address: string;
  network: XrplNetwork;
  createdAt: string;
  selectedItemIds: string[];
  transactions: PlannedTransaction[];
  grossReclaimedXrp: number;
  estimatedNetworkFeesXrp: number;
  netReclaimedXrp: number;
  tipPercent: number;
  tipAddress: string;
  tipXrp: number;
  userNetAfterTipXrp: number;
  slippageBps: number;
  includesAccountDelete: boolean;
}

export interface ExecutionStepResult {
  step: number;
  kind: PlannedTransaction['kind'];
  label: string;
  status: 'success' | 'failed' | 'skipped' | 'dry_run';
  txHash?: string;
  explorerUrl?: string;
  engineResult?: string;
  error?: string;
}

export interface ExecutionResult {
  address: string;
  network: XrplNetwork;
  dryRun: boolean;
  startedAt: string;
  finishedAt: string;
  succeededCount: number;
  failedCount: number;
  steps: ExecutionStepResult[];
  plan: SweepPlan;
}

export interface XamanPayloadResponse {
  mode: 'xaman_api' | 'offline_qr';
  uuid?: string;
  nextAlwaysUrl?: string;
  qrDataUrl: string;
  txJson: Record<string, unknown>;
}

export interface XamanPayloadStatus {
  uuid: string;
  resolved: boolean;
  signed: boolean;
  cancelled: boolean;
  expired: boolean;
  txHash?: string;
}

export interface TestnetDemoWalletResult {
  address: string;
  seed: string;
  network: 'testnet';
  createdObjects: number;
  notes: string[];
}
