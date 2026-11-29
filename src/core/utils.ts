import { RIPPLE_EPOCH_OFFSET } from './constants.js';

/** Convert drops (string or number) to XRP number rounded to 6 decimal places. */
export function dropsToXrpNumber(drops: string | number): number {
  const value = typeof drops === 'string' ? Number(drops) : drops;
  if (!Number.isFinite(value)) return 0;
  return roundXrp(value / 1_000_000);
}

/** Convert XRP number to integer drops string. */
export function xrpToDropsString(xrp: number): string {
  if (!Number.isFinite(xrp) || xrp <= 0) return '0';
  return String(Math.floor(xrp * 1_000_000 + 1e-9));
}

/** Round XRP to 6 decimal places (1 drop precision). */
export function roundXrp(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/** Current time in Ripple Epoch seconds. */
export function nowRippleEpoch(nowMs: number = Date.now()): number {
  return Math.floor(nowMs / 1000) - RIPPLE_EPOCH_OFFSET;
}

/** Format a Ripple Epoch timestamp to ISO 8601 UTC string. */
export function rippleEpochToIso(rippleSeconds: number): string {
  return new Date((rippleSeconds + RIPPLE_EPOCH_OFFSET) * 1000).toISOString();
}

/** Decode 40-char hex XRPL currency codes (like RLUSD) to readable ASCII when printable. */
export function formatCurrencyCode(code: string): string {
  if (!code) return 'UNKNOWN';
  if (code.length === 3) return code;
  if (/^[0-9A-Fa-f]{40}$/.test(code)) {
    const bytes: number[] = [];
    for (let i = 0; i < code.length; i += 2) {
      const byte = parseInt(code.slice(i, i + 2), 16);
      if (byte !== 0) bytes.push(byte);
    }
    const decoded = String.fromCharCode(...bytes).trim();
    if (decoded.length > 0 && /^[\x20-\x7E]+$/.test(decoded)) {
      return decoded;
    }
    return `${code.slice(0, 6)}...${code.slice(-4)}`;
  }
  return code;
}

/** Convert UTF-8 text to uppercase hex string for XRPL MemoData / MemoType. */
export function utf8ToHex(text: string): string {
  return Buffer.from(text, 'utf8').toString('hex').toUpperCase();
}

/** Basic classic XRPL address validation (r-address, Base58Check length 25–35). */
export function isValidClassicAddressFormat(address: string): boolean {
  return /^r[1-9A-HJ-NP-Za-km-z]{24,34}$/.test(address.trim());
}

/** Clamp a numeric value between min and max. */
export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}
