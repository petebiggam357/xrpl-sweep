import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  APP_NAME,
  APP_VERSION,
  MAINTAINER_TIP_ADDRESS,
  buildSweepPlan,
  createTestnetDemoWallet,
  createXamanSignRequest,
  executeSweepPlan,
  executionResultToCsv,
  getXamanPayloadStatus,
  scanAccount,
  type DustDisposition,
  type ExecutionResult,
  type XrplNetwork
} from '../core/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

const MAX_BODY_BYTES = 256 * 1024;

function setSecurityHeaders(res: http.ServerResponse): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none';"
  );
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  setSecurityHeaders(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

async function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;

    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Request body exceeds maximum size.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve((raw ? JSON.parse(raw) : {}) as T);
      } catch {
        reject(new Error('Invalid JSON request body.'));
      }
    });

    req.on('error', reject);
  });
}

function resolveWebDistDir(): string {
  // When running from dist/server/index.js -> dist/web
  const fromDist = path.resolve(__dirname, '../web');
  if (fs.existsSync(fromDist)) return fromDist;
  // When running from src/server/index.ts via tsx -> ../../dist/web
  return path.resolve(__dirname, '../../dist/web');
}

function parseNetwork(value: unknown): XrplNetwork {
  if (value === 'testnet' || value === 'devnet' || value === 'mainnet') {
    return value;
  }
  return 'mainnet';
}

export interface StartServerOptions {
  port?: number;
}

/**
 * Start the loopback-only (127.0.0.1) xrpl-sweep local API & Web UI server.
 */
export function startLocalServer(
  options: StartServerOptions = {}
): Promise<{ server: http.Server; url: string; port: number }> {
  const requestedPort = options.port ?? 4173;
  const webDir = resolveWebDistDir();

  const server = http.createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = reqUrl.pathname;

    try {
      // API routes
      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, {
          ok: true,
          name: APP_NAME,
          version: APP_VERSION,
          tipAddress: MAINTAINER_TIP_ADDRESS
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/scan') {
        const body = await readJsonBody<{
          address?: string;
          network?: XrplNetwork;
          customUrl?: string;
        }>(req);

        if (!body.address) {
          sendJson(res, 400, { error: 'Missing required field: address' });
          return;
        }

        const result = await scanAccount(body.address, {
          network: parseNetwork(body.network),
          customUrl: body.customUrl
        });
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/scan/stream') {
        const body = await readJsonBody<{
          address?: string;
          network?: XrplNetwork;
          customUrl?: string;
        }>(req);

        if (!body.address) {
          sendJson(res, 400, { error: 'Missing required field: address' });
          return;
        }

        setSecurityHeaders(res);
        res.writeHead(200, {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'X-Accel-Buffering': 'no'
        });
        res.flushHeaders?.();

        const writeEvent = (payload: unknown) => {
          if (!res.writableEnded) {
            res.write(`${JSON.stringify(payload)}\n`);
          }
        };

        try {
          const result = await scanAccount(body.address, {
            network: parseNetwork(body.network),
            customUrl: body.customUrl,
            onProgress: (progress) => writeEvent({ type: 'progress', progress })
          });
          writeEvent({ type: 'result', data: result });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          writeEvent({ type: 'error', error: message });
        } finally {
          if (!res.writableEnded) res.end();
        }
        return;
      }

      if (method === 'POST' && pathname === '/api/plan') {
        const body = await readJsonBody<{
          scan?: Parameters<typeof buildSweepPlan>[0];
          selectedItemIds?: string[];
          includeOpenOffers?: boolean;
          includeDust?: boolean;
          dustDisposition?: DustDisposition;
          slippageBps?: number;
          tipPercent?: number;
          accountDeleteDestination?: string;
          accountDeleteDestinationTag?: number;
        }>(req);

        if (!body.scan) {
          sendJson(res, 400, { error: 'Missing required field: scan' });
          return;
        }

        const plan = buildSweepPlan(body.scan, {
          selectedItemIds: body.selectedItemIds,
          includeOpenOffers: body.includeOpenOffers,
          includeDust: body.includeDust,
          dustDisposition: body.dustDisposition,
          slippageBps: body.slippageBps,
          tipPercent: body.tipPercent,
          accountDeleteDestination: body.accountDeleteDestination,
          accountDeleteDestinationTag: body.accountDeleteDestinationTag
        });
        sendJson(res, 200, plan);
        return;
      }

      if (method === 'POST' && pathname === '/api/execute') {
        const body = await readJsonBody<{
          plan?: Parameters<typeof executeSweepPlan>[0];
          secret?: string;
          dryRun?: boolean;
          customUrl?: string;
        }>(req);

        if (!body.plan) {
          sendJson(res, 400, { error: 'Missing required field: plan' });
          return;
        }

        const result = await executeSweepPlan(body.plan, {
          secret: body.secret,
          dryRun: body.dryRun ?? !body.secret,
          customUrl: body.customUrl
        });
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/xaman/sign') {
        const body = await readJsonBody<{
          txJson?: Record<string, unknown>;
          apiKey?: string;
          apiSecret?: string;
        }>(req);

        if (!body.txJson) {
          sendJson(res, 400, { error: 'Missing required field: txJson' });
          return;
        }

        const payload = await createXamanSignRequest(body.txJson, {
          apiKey: body.apiKey,
          apiSecret: body.apiSecret
        });
        sendJson(res, 200, payload);
        return;
      }

      if (method === 'POST' && pathname === '/api/xaman/status') {
        const body = await readJsonBody<{
          uuid?: string;
          apiKey?: string;
          apiSecret?: string;
        }>(req);

        if (!body.uuid) {
          sendJson(res, 400, { error: 'Missing required field: uuid' });
          return;
        }

        const status = await getXamanPayloadStatus(body.uuid, {
          apiKey: body.apiKey,
          apiSecret: body.apiSecret
        });
        sendJson(res, 200, status);
        return;
      }

      if (method === 'POST' && pathname === '/api/demo/testnet') {
        const demo = await createTestnetDemoWallet();
        sendJson(res, 200, demo);
        return;
      }

      if (method === 'POST' && pathname === '/api/receipt/csv') {
        const body = await readJsonBody<{ result?: ExecutionResult }>(req);
        if (!body.result) {
          sendJson(res, 400, { error: 'Missing required field: result' });
          return;
        }
        const csv = executionResultToCsv(body.result);
        setSecurityHeaders(res);
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="xrpl-sweep-receipt.csv"'
        });
        res.end(csv);
        return;
      }

      // Static Web UI serving
      if (method === 'GET' && !pathname.startsWith('/api/')) {
        const safeRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const resolved = path.resolve(webDir, safeRel);
        if (!resolved.startsWith(webDir)) {
          sendJson(res, 403, { error: 'Forbidden' });
          return;
        }

        const targetFile = fs.existsSync(resolved) && fs.statSync(resolved).isFile()
          ? resolved
          : path.join(webDir, 'index.html');

        if (!fs.existsSync(targetFile)) {
          sendJson(res, 404, {
            error: 'Web UI bundle not found. Run `npm run build` first.'
          });
          return;
        }

        const ext = path.extname(targetFile);
        setSecurityHeaders(res);
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream'
        });
        fs.createReadStream(targetFile).pipe(res);
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, { error: message });
    }
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(requestedPort, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : requestedPort;
      resolve({ server, url: `http://127.0.0.1:${port}`, port });
    });
  });
}
