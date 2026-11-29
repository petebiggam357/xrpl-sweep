import { Client } from 'xrpl';
import { NETWORK_ENDPOINTS, type XrplNetwork } from './constants.js';

export interface ConnectedXrplClient {
  client: Client;
  endpoint: string;
}

/**
 * Connect to an XRPL network with automatic failover across public endpoints
 * or a user-provided custom WebSocket URL.
 */
export async function connectXrpl(
  network: XrplNetwork = 'mainnet',
  customUrl?: string,
  timeoutMs: number = 10_000
): Promise<ConnectedXrplClient> {
  const candidates = customUrl ? [customUrl] : NETWORK_ENDPOINTS[network];
  const errors: string[] = [];

  for (const endpoint of candidates) {
    const client = new Client(endpoint, { connectionTimeout: timeoutMs });
    try {
      await client.connect();
      return { client, endpoint };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${endpoint}: ${msg}`);
      try {
        await client.disconnect();
      } catch {
        // ignore cleanup error
      }
    }
  }

  throw new Error(
    `Unable to connect to XRPL (${network}). Tried:\n- ${errors.join('\n- ')}`
  );
}

/**
 * Safely disconnect an XRPL client without throwing on already-closed sockets.
 */
export async function disconnectXrpl(client: Client): Promise<void> {
  try {
    if (client.isConnected()) {
      await client.disconnect();
    }
  } catch {
    // ignore
  }
}
