import QRCode from 'qrcode';
import type { XamanPayloadResponse, XamanPayloadStatus } from './types.js';

const XAMAN_API_BASE = 'https://xumm.app/api/v1/platform/payload';

export interface XamanCredentials {
  apiKey?: string;
  apiSecret?: string;
}

/**
 * Generate an offline QR code data URL encoding canonical unsigned tx_json
 * (compatible with air-gapped signers, XRPL Command Center, and cold wallets).
 */
export async function generateOfflineTxQr(
  txJson: Record<string, unknown>
): Promise<XamanPayloadResponse> {
  const serialized = JSON.stringify(txJson);
  const qrDataUrl = await QRCode.toDataURL(serialized, {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 280,
    color: {
      dark: '#0f172a',
      light: '#ffffff'
    }
  });

  return {
    mode: 'offline_qr',
    qrDataUrl,
    txJson
  };
}

/**
 * Create a live Xaman (XUMM) signing payload if Xaman API credentials are provided
 * (via parameters or XAMAN_API_KEY / XAMAN_API_SECRET environment variables).
 * Falls back cleanly to an offline canonical tx_json QR code if no credentials are set.
 */
export async function createXamanSignRequest(
  txJson: Record<string, unknown>,
  credentials?: XamanCredentials
): Promise<XamanPayloadResponse> {
  const apiKey = credentials?.apiKey?.trim() || process.env.XAMAN_API_KEY?.trim();
  const apiSecret = credentials?.apiSecret?.trim() || process.env.XAMAN_API_SECRET?.trim();

  if (!apiKey || !apiSecret) {
    return generateOfflineTxQr(txJson);
  }

  const response = await fetch(XAMAN_API_BASE, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': apiKey,
      'X-API-Secret': apiSecret
    },
    body: JSON.stringify({
      txjson: txJson,
      options: {
        submit: true,
        expire: 10
      }
    })
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Xaman API error (${response.status}): ${text || response.statusText}`);
  }

  const data = (await response.json()) as {
    uuid: string;
    next?: { always?: string };
    refs?: { qr_png?: string };
  };

  const signUrl = data.next?.always || `https://xumm.app/sign/${data.uuid}`;
  const qrDataUrl = await QRCode.toDataURL(signUrl, {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 280,
    color: {
      dark: '#0f172a',
      light: '#ffffff'
    }
  });

  return {
    mode: 'xaman_api',
    uuid: data.uuid,
    nextAlwaysUrl: signUrl,
    qrDataUrl,
    txJson
  };
}

/**
 * Poll a live Xaman (XUMM) payload UUID to check whether the user signed it on mobile.
 */
export async function getXamanPayloadStatus(
  uuid: string,
  credentials?: XamanCredentials
): Promise<XamanPayloadStatus> {
  const apiKey = credentials?.apiKey?.trim() || process.env.XAMAN_API_KEY?.trim();
  const apiSecret = credentials?.apiSecret?.trim() || process.env.XAMAN_API_SECRET?.trim();

  if (!apiKey || !apiSecret) {
    throw new Error('Xaman API credentials are required to poll payload status.');
  }

  const safeUuid = uuid.replace(/[^a-zA-Z0-9-]/g, '');
  const response = await fetch(`${XAMAN_API_BASE}/${safeUuid}`, {
    headers: {
      'X-API-Key': apiKey,
      'X-API-Secret': apiSecret
    }
  });

  if (!response.ok) {
    throw new Error(`Xaman status poll failed (${response.status})`);
  }

  const data = (await response.json()) as {
    meta?: {
      resolved?: boolean;
      signed?: boolean;
      cancelled?: boolean;
      expired?: boolean;
    };
    response?: {
      txid?: string;
    };
  };

  return {
    uuid: safeUuid,
    resolved: Boolean(data.meta?.resolved),
    signed: Boolean(data.meta?.signed),
    cancelled: Boolean(data.meta?.cancelled),
    expired: Boolean(data.meta?.expired),
    txHash: data.response?.txid || undefined
  };
}
