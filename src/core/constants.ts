export const APP_NAME = 'xrpl-sweep';
export const APP_VERSION = '0.1.0';

/**
 * Maintainer tip / donation XRPL address (Classic address, no Destination Tag required).
 * Tips are strictly opt-in (0%–10%, calculated only on Net Reclaimed XRP) and never hidden.
 */
export const MAINTAINER_TIP_ADDRESS = 'rNTfyfJaYFbcqSwTKxNwTC322zFziC5LiE';

export const DEFAULT_TIP_PERCENT = 2;
export const MIN_TIP_PERCENT = 0;
export const MAX_TIP_PERCENT = 10;
export const MIN_TIP_XRP = 0.001;

/** Ripple Epoch offset in Unix seconds (Jan 1, 2000 00:00:00 UTC). */
export const RIPPLE_EPOCH_OFFSET = 946684800;

/** Default fee estimate per transaction in drops when live open_ledger_fee is unavailable. */
export const DEFAULT_TX_FEE_DROPS = 12;

/** Maximum safety fee cap in drops (0.01 XRP) per transaction. */
export const MAX_SAFE_FEE_DROPS = 10_000;

/** TrustSet flags */
export const TF_SET_NO_RIPPLE = 131072; // 0x00020000
export const TF_CLEAR_NO_RIPPLE = 262144; // 0x00040000

/** AccountRoot flags */
export const LSF_DEFAULT_RIPPLE = 8388608; // 0x00800000

/** Payment flags */
export const TF_PARTIAL_PAYMENT = 131072; // 0x00020000

export type XrplNetwork = 'mainnet' | 'testnet' | 'devnet';

export const NETWORK_ENDPOINTS: Record<XrplNetwork, string[]> = {
  mainnet: [
    'wss://xrplcluster.com',
    'wss://s1.ripple.com',
    'wss://s2.ripple.com'
  ],
  testnet: [
    'wss://s.altnet.rippletest.net:51233',
    'wss://testnet.xrpl-labs.com'
  ],
  devnet: [
    'wss://s.devnet.rippletest.net:51233'
  ]
};

export const EXPLORER_TX_URLS: Record<XrplNetwork, string> = {
  mainnet: 'https://livenet.xrpl.org/transactions/',
  testnet: 'https://testnet.xrpl.org/transactions/',
  devnet: 'https://devnet.xrpl.org/transactions/'
};

export const EXPLORER_ACCOUNT_URLS: Record<XrplNetwork, string> = {
  mainnet: 'https://livenet.xrpl.org/accounts/',
  testnet: 'https://testnet.xrpl.org/accounts/',
  devnet: 'https://devnet.xrpl.org/accounts/'
};
