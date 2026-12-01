import React, { useEffect, useState } from 'react';

type XrplNetwork = 'mainnet' | 'testnet' | 'devnet';

interface ReclaimableItem {
  id: string;
  category: string;
  title: string;
  description: string;
  reclaimableReserveXrp: number;
  reclaimablePrincipalXrp: number;
  defaultSelected: boolean;
  canAutoReclaim: boolean;
  warning?: string;
}

interface ScanResult {
  address: string;
  network: XrplNetwork;
  endpoint: string;
  ledgerIndex: number;
  xrpUsdPrice?: number;
  xrpUsdSource?: string;
  accountDeleteEligible: boolean;
  accountDeleteReason?: string;
  summary: {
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
  };
  items: ReclaimableItem[];
}

interface PlannedTransaction {
  step: number;
  kind: string;
  label: string;
  reclaimsXrp: number;
  estimatedFeeXrp: number;
  txJson: Record<string, unknown>;
}

interface SweepPlan {
  address: string;
  network: XrplNetwork;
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

interface ExecutionStepResult {
  step: number;
  kind: string;
  label: string;
  status: 'success' | 'failed' | 'skipped' | 'dry_run';
  txHash?: string;
  explorerUrl?: string;
  engineResult?: string;
  error?: string;
}

interface ExecutionResult {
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

interface XamanPayload {
  mode: 'xaman_api' | 'offline_qr';
  uuid?: string;
  nextAlwaysUrl?: string;
  qrDataUrl: string;
  txJson: Record<string, unknown>;
}

interface SavedWallet {
  address: string;
  label: string;
  network: XrplNetwork;
  lastReclaimableXrp?: number;
}

interface ScanProgress {
  pct: number;
  stage: string;
  detail: string;
}

const MAINTAINER_TIP_ADDRESS = 'rNTfyfJaYFbcqSwTKxNwTC322zFziC5LiE';
const WATCH_BOOK_KEY = 'xrpl-sweep:watch-wallets:v1';

function loadWatchBook(): SavedWallet[] {
  try {
    const raw = localStorage.getItem(WATCH_BOOK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [address, setAddress] = useState('');
  const [network, setNetwork] = useState<XrplNetwork>('mainnet');
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgress | null>(null);
  const [scanLog, setScanLog] = useState<ScanProgress[]>([]);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoNotice, setDemoNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [scan, setScan] = useState<ScanResult | null>(null);
  const [beforeSpendableXrp, setBeforeSpendableXrp] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [dustMode, setDustMode] = useState<'swap_to_xrp' | 'return_to_issuer'>('swap_to_xrp');
  const [slippageBps, setSlippageBps] = useState<number>(500);
  const [tipPercent, setTipPercent] = useState<number>(2);
  const [plan, setPlan] = useState<SweepPlan | null>(null);

  // Watch-only address book (public r-addresses only, zero secrets)
  const [watchBook, setWatchBook] = useState<SavedWallet[]>(() => loadWatchBook());

  // Optional AccountDelete wizard
  const [enableAccountDelete, setEnableAccountDelete] = useState(false);
  const [deleteDest, setDeleteDest] = useState('');
  const [deleteDestTag, setDeleteDestTag] = useState('');

  // Xaman / QR signing state (with hands-free auto-polling)
  const [showQrPanel, setShowQrPanel] = useState(false);
  const [xamanApiKey, setXamanApiKey] = useState('');
  const [xamanApiSecret, setXamanApiSecret] = useState('');
  const [qrStepIndex, setQrStepIndex] = useState(0);
  const [qrPayload, setQrPayload] = useState<XamanPayload | null>(null);
  const [qrStatusText, setQrStatusText] = useState<string>('');
  const [qrLoading, setQrLoading] = useState(false);

  // Ledger WebHID detection state
  const [ledgerStatus, setLedgerStatus] = useState<string>('');

  // Local signing state (ephemeral, never persisted)
  const [showSigner, setShowSigner] = useState(false);
  const [secret, setSecret] = useState('');
  const [mainnetConfirm, setMainnetConfirm] = useState('');
  const [executing, setExecuting] = useState(false);
  const [execResult, setExecResult] = useState<ExecutionResult | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(WATCH_BOOK_KEY, JSON.stringify(watchBook));
    } catch {
      // ignore storage quota errors
    }
  }, [watchBook]);

  // Live elapsed timer whenever scanning, creating demo, or executing
  useEffect(() => {
    if (!scanning && !demoLoading && !executing) return;
    const started = Date.now();
    setElapsedSec(0);
    const interval = setInterval(() => {
      setElapsedSec((Date.now() - started) / 1000);
    }, 100);
    return () => clearInterval(interval);
  }, [scanning, demoLoading, executing]);

  async function runScan(targetAddress: string, targetNetwork: XrplNetwork, preserveResult = false) {
    setError(null);
    if (!preserveResult) {
      setExecResult(null);
      setBeforeSpendableXrp(null);
      setShowSigner(false);
      setShowQrPanel(false);
      setMainnetConfirm('');
    }
    setScanning(true);
    const initialProgress: ScanProgress = {
      pct: 5,
      stage: 'Starting wallet audit',
      detail: `Preparing ${targetNetwork.toUpperCase()} scan for ${targetAddress.trim()}...`
    };
    setScanProgress(initialProgress);
    setScanLog([initialProgress]);

    try {
      const resp = await fetch('/api/scan/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: targetAddress.trim(), network: targetNetwork })
      });

      if (!resp.ok) {
        const errBody = await resp.json().catch(() => ({}));
        throw new Error(errBody.error || `Scan failed (${resp.status})`);
      }

      if (!resp.body) {
        throw new Error('Streaming response unavailable.');
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finalData: ScanResult | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          const evt = JSON.parse(line) as {
            type: 'progress' | 'result' | 'error';
            progress?: ScanProgress;
            data?: ScanResult;
            error?: string;
          };
          if (evt.type === 'progress' && evt.progress) {
            setScanProgress(evt.progress);
            setScanLog((prev) => [...prev, evt.progress!]);
          } else if (evt.type === 'result' && evt.data) {
            finalData = evt.data;
          } else if (evt.type === 'error') {
            throw new Error(evt.error || 'Scan failed');
          }
        }
      }

      if (!finalData) {
        throw new Error('Scan ended without returning account data.');
      }

      const data = finalData;
      setScan(data);
      const defaults = data.items
        .filter((i) => i.canAutoReclaim && i.defaultSelected)
        .map((i) => i.id);
      setSelectedIds(defaults);

      // Update cached reclaimable amount if wallet is in watch book
      setWatchBook((prev) =>
        prev.map((w) =>
          w.address === data.address && w.network === data.network
            ? { ...w, lastReclaimableXrp: data.summary.totalReclaimableXrp }
            : w
        )
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      if (!preserveResult) {
        setScan(null);
        setPlan(null);
      }
    } finally {
      setScanning(false);
    }
  }

  async function handleScan(e: React.FormEvent) {
    e.preventDefault();
    setDemoNotice(null);
    setSecret('');
    await runScan(address, network, false);
  }

  async function handleTryTestnetDemo() {
    setError(null);
    setDemoNotice(null);
    setDemoLoading(true);
    try {
      const resp = await fetch('/api/demo/testnet', { method: 'POST' });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Failed to create Testnet demo wallet');
      setAddress(data.address);
      setNetwork('testnet');
      setSecret(data.seed || '');
      setDemoNotice(
        `Disposable Testnet demo wallet funded (${data.createdObjects} sample locked objects created). Local signer pre-filled with the disposable Testnet seed for a zero-risk test sweep.`
      );
      await runScan(data.address, 'testnet', false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDemoLoading(false);
    }
  }

  function saveCurrentToWatchBook() {
    if (!scan) return;
    if (watchBook.some((w) => w.address === scan.address && w.network === scan.network)) return;
    const label = `Wallet ${watchBook.length + 1} (${scan.address.slice(0, 6)}...)`;
    setWatchBook((prev) => [
      ...prev,
      {
        address: scan.address,
        label,
        network: scan.network,
        lastReclaimableXrp: scan.summary.totalReclaimableXrp
      }
    ]);
  }

  function removeWatchWallet(addr: string, net: XrplNetwork) {
    setWatchBook((prev) => prev.filter((w) => !(w.address === addr && w.network === net)));
  }

  useEffect(() => {
    if (!scan) {
      setPlan(null);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const parsedTag =
          deleteDestTag.trim() !== '' && Number.isInteger(Number(deleteDestTag))
            ? Number(deleteDestTag)
            : undefined;
        const resp = await fetch('/api/plan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            scan,
            selectedItemIds: selectedIds,
            dustDisposition: dustMode,
            slippageBps,
            tipPercent,
            accountDeleteDestination: enableAccountDelete ? deleteDest.trim() : undefined,
            accountDeleteDestinationTag: enableAccountDelete ? parsedTag : undefined
          })
        });
        const data = await resp.json();
        if (!cancelled && resp.ok) {
          setPlan(data);
        }
      } catch {
        // ignore transient planning errors
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [scan, selectedIds, dustMode, slippageBps, tipPercent, enableAccountDelete, deleteDest, deleteDestTag]);

  // Hands-free Xaman auto-polling every 2s & auto-advance on signature
  useEffect(() => {
    if (!showQrPanel || !qrPayload?.uuid || qrPayload.mode !== 'xaman_api') return;
    let active = true;
    const timer = setInterval(async () => {
      if (!active || !qrPayload.uuid) return;
      try {
        const resp = await fetch('/api/xaman/status', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uuid: qrPayload.uuid,
            apiKey: xamanApiKey.trim() || undefined,
            apiSecret: xamanApiSecret.trim() || undefined
          })
        });
        const st = await resp.json();
        if (!active || !resp.ok) return;
        if (st.signed) {
          setQrStatusText(`Signed! Tx Hash: ${st.txHash || 'submitted'}`);
          if (plan && qrStepIndex < plan.transactions.length - 1) {
            void generateQrForStep(qrStepIndex + 1);
          } else if (scan) {
            void runScan(scan.address, scan.network, true);
          }
        } else if (st.cancelled) {
          setQrStatusText('Signing request cancelled in Xaman.');
        } else if (st.expired) {
          setQrStatusText('Signing request expired — click Refresh QR.');
        }
      } catch {
        // ignore transient poll failure
      }
    }, 2000);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [showQrPanel, qrPayload, qrStepIndex, plan, scan, xamanApiKey, xamanApiSecret]);

  function toggleItem(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  async function generateQrForStep(index: number) {
    if (!plan || !plan.transactions[index]) return;
    setQrLoading(true);
    setQrStatusText('');
    setError(null);
    try {
      const resp = await fetch('/api/xaman/sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          txJson: plan.transactions[index].txJson,
          apiKey: xamanApiKey.trim() || undefined,
          apiSecret: xamanApiSecret.trim() || undefined
        })
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Failed to generate QR payload');
      setQrStepIndex(index);
      setQrPayload(data);
      setQrStatusText(
        data.mode === 'xaman_api'
          ? 'Scan with Xaman mobile app — auto-polling every 2s & auto-advancing on sign.'
          : 'Offline canonical tx_json QR ready (add optional Xaman API keys for hands-free mobile push).'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setQrLoading(false);
    }
  }

  async function detectLedgerDevice() {
    const nav = navigator as unknown as {
      hid?: {
        requestDevice: (opts: { filters: Array<{ vendorId: number }> }) => Promise<Array<{ productName?: string }>>;
      };
    };
    if (!nav.hid) {
      setLedgerStatus('WebHID is not available in this browser — use Electron Desktop or Chrome/Edge, or export unsigned tx_json.');
      return;
    }
    try {
      const devices = await nav.hid.requestDevice({ filters: [{ vendorId: 0x2c97 }] });
      if (devices.length > 0) {
        setLedgerStatus(
          `Ledger detected via WebHID: ${devices[0].productName || 'Ledger Hardware Wallet'}. Export unsigned tx_json or use Xaman/Ledger signing workflow.`
        );
      } else {
        setLedgerStatus('No Ledger USB device selected. Connect & unlock your Ledger with the XRP app open.');
      }
    } catch (err) {
      setLedgerStatus(`Ledger WebHID check: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  function exportUnsignedBundle() {
    if (!plan) return;
    const blob = new Blob([JSON.stringify(plan, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `xrpl-sweep-plan-${plan.address.slice(0, 8)}-${plan.network}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function downloadCsvReceipt() {
    if (!execResult) return;
    const resp = await fetch('/api/receipt/csv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ result: execResult })
    });
    if (!resp.ok) return;
    const csv = await resp.text();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `xrpl-sweep-receipt-${execResult.address.slice(0, 8)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleLiveExecute() {
    if (!plan || !scan) return;
    if (plan.network === 'mainnet' && mainnetConfirm.trim() !== 'SWEEP') {
      setError('Type SWEEP to confirm Mainnet execution.');
      return;
    }
    if (!secret.trim()) {
      setError('Enter your wallet seed or mnemonic to sign locally.');
      return;
    }

    setError(null);
    setBeforeSpendableXrp(scan.summary.spendableXrp);
    setExecuting(true);
    try {
      const resp = await fetch('/api/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan, secret: secret.trim(), dryRun: false })
      });
      const data: ExecutionResult = await resp.json();
      if (!resp.ok) throw new Error((data as unknown as { error?: string }).error || 'Execution failed');
      setExecResult(data);
      setSecret('');
      setMainnetConfirm('');
      // Automatically re-scan to show Before -> After unlocked XRP
      if (!plan.includesAccountDelete) {
        await runScan(scan.address, scan.network, true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setExecuting(false);
    }
  }

  const formatUsd = (xrp: number) =>
    scan?.xrpUsdPrice ? ` (~$${(xrp * scan.xrpUsdPrice).toFixed(2)})` : '';

  const totalBal = scan?.summary.totalBalanceXrp || 1;
  const spendPct = scan ? Math.min(100, (scan.summary.spendableXrp / totalBal) * 100) : 0;
  const reclaimPct = scan
    ? Math.min(100 - spendPct, (scan.summary.reclaimableReserveXrp / totalBal) * 100)
    : 0;
  const basePct = scan
    ? Math.min(100 - spendPct - reclaimPct, (scan.summary.baseReserveXrp / totalBal) * 100)
    : 0;
  const lockedPct = Math.max(0, 100 - spendPct - reclaimPct - basePct);
  const totalWatchReclaimable = watchBook.reduce((s, w) => s + (w.lastReclaimableXrp ?? 0), 0);

  return (
    <div className="container">
      <div className="header">
        <div className="brand">
          <h1>
            xrpl-sweep <span className="badge">v0.2.1 • Open Source • Local-First</span>
          </h1>
          <p className="subtitle">
            Reclaim trapped XRP reserves, auto-swap liquid dust via AMM/CLOB, remove empty MPTs,
            and sign hands-free with Xaman QR or locally.
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary"
          disabled={demoLoading}
          onClick={() => void handleTryTestnetDemo()}
        >
          {demoLoading ? 'Creating Testnet Demo...' : 'Try Live Demo on Testnet'}
        </button>
      </div>

      {error && <div className="error-banner">{error}</div>}
      {demoNotice && (
        <div
          className="tip-box"
          style={{ marginTop: 0, marginBottom: 16, borderColor: 'rgba(52, 211, 153, 0.45)' }}
        >
          <strong>Testnet Demo Ready:</strong> {demoNotice}
        </div>
      )}

      {(scanning || demoLoading || executing) && (
        <div className="progress-card" role="status" aria-live="polite">
          <div className="progress-header">
            <div className="progress-title">
              <span className="spinner" />
              <span>
                {demoLoading
                  ? 'Creating & funding Testnet demo wallet...'
                  : executing
                    ? `Broadcasting sweep transactions on ${network.toUpperCase()}...`
                    : scanProgress?.stage || 'Scanning XRPL wallet...'}
              </span>
            </div>
            <div className="progress-meta">
              {scanning && scanProgress ? `${scanProgress.pct}% • ` : ''}
              {elapsedSec.toFixed(1)}s
            </div>
          </div>

          <div className="progress-track">
            <div
              className="progress-fill"
              style={{
                width: `${
                  scanning && scanProgress
                    ? Math.max(8, scanProgress.pct)
                    : demoLoading || executing
                      ? 65
                      : 100
                }%`
              }}
            />
          </div>

          <div className="progress-detail">
            {demoLoading
              ? 'Requesting XRP from the XRPL Testnet Faucet and creating sample empty trustlines, an open offer, and a short-expiry check...'
              : executing
                ? 'Signing locally in memory and waiting for validated XRPL ledger consensus (~3–5s per transaction)...'
                : scanProgress?.detail || 'Querying XRPL ledger state...'}
          </div>

          {scanning && scanLog.length > 0 && (
            <ul className="progress-log">
              {scanLog.slice(-5).map((entry, idx) => (
                <li key={`${entry.pct}-${idx}`}>
                  <span className="pct-tag">{entry.pct}%</span>
                  <span>{entry.detail}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="card">
        <form className="scan-form" onSubmit={handleScan}>
          <input
            type="text"
            placeholder="Paste XRPL classic address (r...)"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            required
          />
          <select
            value={network}
            onChange={(e) => setNetwork(e.target.value as XrplNetwork)}
          >
            <option value="mainnet">Mainnet</option>
            <option value="testnet">Testnet</option>
            <option value="devnet">Devnet</option>
          </select>
          <button className="btn-primary" type="submit" disabled={scanning}>
            {scanning ? 'Scanning...' : 'Scan Wallet'}
          </button>
        </form>

        {watchBook.length > 0 && (
          <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
            <div className="tip-header" style={{ marginBottom: 8 }}>
              <span style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>
                <strong>Watch-Only Saved Wallets ({watchBook.length})</strong> — Est. trapped across
                saved: <strong style={{ color: 'var(--green)' }}>+{totalWatchReclaimable.toFixed(2)} XRP</strong>
              </span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {watchBook.map((w) => (
                <div
                  key={`${w.network}:${w.address}`}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    background: 'var(--panel-2)',
                    border: '1px solid var(--border)',
                    borderRadius: 8,
                    padding: '5px 9px',
                    fontSize: '0.8rem'
                  }}
                >
                  <button
                    type="button"
                    style={{
                      background: 'transparent',
                      color: 'var(--text)',
                      padding: 0,
                      fontSize: '0.8rem'
                    }}
                    onClick={() => {
                      setAddress(w.address);
                      setNetwork(w.network);
                      void runScan(w.address, w.network, false);
                    }}
                  >
                    {w.label} [{w.network}]
                    {w.lastReclaimableXrp !== undefined ? ` (+${w.lastReclaimableXrp.toFixed(2)})` : ''}
                  </button>
                  <button
                    type="button"
                    style={{
                      background: 'transparent',
                      color: 'var(--muted)',
                      padding: '0 2px',
                      fontSize: '0.8rem'
                    }}
                    onClick={() => removeWatchWallet(w.address, w.network)}
                    title="Remove from watch list"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {scan && (
        <>
          <div className="card">
            <div className="tip-header" style={{ marginBottom: 12 }}>
              <div className="mono" style={{ color: 'var(--muted)' }}>
                {scan.address} • {scan.network.toUpperCase()} • Ledger #{scan.ledgerIndex}
                {scan.xrpUsdPrice ? ` • 1 XRP ≈ $${scan.xrpUsdPrice.toFixed(4)} (${scan.xrpUsdSource})` : ''}
              </div>
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: '6px 10px', fontSize: '0.8rem' }}
                onClick={saveCurrentToWatchBook}
              >
                + Save to Watch List
              </button>
            </div>

            {beforeSpendableXrp !== null && execResult && execResult.succeededCount > 0 && (
              <div
                className="tip-box"
                style={{
                  marginTop: 0,
                  marginBottom: 14,
                  borderColor: 'rgba(52, 211, 153, 0.5)',
                  background: 'rgba(16, 185, 129, 0.1)'
                }}
              >
                <strong>Sweep Complete — Before → After Spendable Balance:</strong>{' '}
                {beforeSpendableXrp.toFixed(4)} XRP →{' '}
                <strong style={{ color: 'var(--green)' }}>
                  {scan.summary.spendableXrp.toFixed(4)} XRP
                </strong>{' '}
                (Δ {(scan.summary.spendableXrp - beforeSpendableXrp >= 0 ? '+' : '')}
                {(scan.summary.spendableXrp - beforeSpendableXrp).toFixed(4)} XRP)
              </div>
            )}

            <div className="stats-grid">
              <div className="stat">
                <div className="stat-label">Total Balance</div>
                <div className="stat-value">
                  {scan.summary.totalBalanceXrp.toFixed(4)} XRP
                </div>
              </div>
              <div className="stat">
                <div className="stat-label">Spendable Now</div>
                <div className="stat-value accent">
                  {scan.summary.spendableXrp.toFixed(4)} XRP
                </div>
              </div>
              <div className="stat">
                <div className="stat-label">Owner Reserve ({scan.summary.ownerCount} obj)</div>
                <div className="stat-value amber">
                  {scan.summary.ownerReserveTotalXrp.toFixed(4)} XRP
                </div>
              </div>
              <div className="stat">
                <div className="stat-label">Max Reclaimable</div>
                <div className="stat-value green">
                  +{scan.summary.totalReclaimableXrp.toFixed(4)} XRP
                  <span style={{ fontSize: '0.85rem', fontWeight: 500 }}>
                    {formatUsd(scan.summary.totalReclaimableXrp)}
                  </span>
                </div>
              </div>
            </div>

            <div className="reserve-bar" title="Account XRP Allocation">
              <div className="bar-spendable" style={{ width: `${spendPct}%` }} />
              <div className="bar-reclaimable" style={{ width: `${reclaimPct}%` }} />
              <div className="bar-locked" style={{ width: `${lockedPct}%` }} />
              <div className="bar-base" style={{ width: `${basePct}%` }} />
            </div>

            <div className="legend">
              <span>
                <span className="legend-dot bar-spendable" />
                Spendable ({scan.summary.spendableXrp.toFixed(2)} XRP)
              </span>
              <span>
                <span className="legend-dot bar-reclaimable" />
                Reclaimable Reserve ({scan.summary.reclaimableReserveXrp.toFixed(2)} XRP)
              </span>
              <span>
                <span className="legend-dot bar-locked" />
                Protected Objects
              </span>
              <span>
                <span className="legend-dot bar-base" />
                Base Reserve ({scan.summary.baseReserveXrp} XRP)
              </span>
            </div>
          </div>

          <div className="card">
            <h2 style={{ margin: '0 0 6px', fontSize: '1.1rem' }}>
              Ledger Objects ({scan.items.length})
            </h2>
            <p className="subtitle" style={{ marginBottom: 12 }}>
              Select the items you want to reclaim. Safe zero-balance trustlines, empty MPTokens,
              and expired objects are pre-selected.
            </p>

            {scan.items.length === 0 ? (
              <p style={{ color: 'var(--muted)' }}>
                This account has no extra ledger objects locking XRP reserves.
              </p>
            ) : (
              <div className="item-list">
                {scan.items.map((item) => {
                  const isChecked = selectedIds.includes(item.id);
                  const gain = item.reclaimableReserveXrp + item.reclaimablePrincipalXrp;
                  return (
                    <div
                      key={item.id}
                      className={`item-row ${isChecked ? 'selected' : ''}`}
                    >
                      <div className="item-left">
                        <input
                          type="checkbox"
                          disabled={!item.canAutoReclaim}
                          checked={isChecked}
                          onChange={() => toggleItem(item.id)}
                          style={{ marginTop: 4 }}
                        />
                        <div>
                          <div className="item-title">
                            {item.title}
                            {item.canAutoReclaim ? (
                              item.defaultSelected ? (
                                <span className="pill pill-safe">Safe</span>
                              ) : (
                                <span className="pill pill-opt">Opt-In</span>
                              )
                            ) : (
                              <span className="pill pill-prot">Protected</span>
                            )}
                          </div>
                          <div className="item-desc">{item.description}</div>
                          {item.warning && <div className="item-warn">⚠ {item.warning}</div>}
                        </div>
                      </div>
                      <div className="item-gain">
                        {gain > 0 ? `+${gain.toFixed(4)} XRP` : '—'}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {plan && (
            <div className="card">
              <h2 style={{ margin: '0 0 10px', fontSize: '1.1rem' }}>
                Sweep Plan ({plan.transactions.length} transactions)
              </h2>

              <div className="stats-grid">
                <div className="stat">
                  <div className="stat-label">Gross Reclaimed</div>
                  <div className="stat-value green">+{plan.grossReclaimedXrp.toFixed(6)} XRP</div>
                </div>
                <div className="stat">
                  <div className="stat-label">Network Fees</div>
                  <div className="stat-value">-{plan.estimatedNetworkFeesXrp.toFixed(6)} XRP</div>
                </div>
                <div className="stat">
                  <div className="stat-label">Opt-In Tip ({plan.tipPercent}%)</div>
                  <div className="stat-value accent">-{plan.tipXrp.toFixed(6)} XRP</div>
                </div>
                <div className="stat">
                  <div className="stat-label">You Keep (Net)</div>
                  <div className="stat-value green">
                    +{plan.userNetAfterTipXrp.toFixed(6)} XRP
                    <span style={{ fontSize: '0.82rem', fontWeight: 500 }}>
                      {formatUsd(plan.userNetAfterTipXrp)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="tip-box">
                <div className="tip-header">
                  <strong>Optional Open-Source Maintainer Tip: {tipPercent}%</strong>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ padding: '6px 10px', fontSize: '0.8rem' }}
                    onClick={() => setTipPercent(0)}
                  >
                    Set 0% (No Tip)
                  </button>
                </div>
                <input
                  className="slider"
                  type="range"
                  min={0}
                  max={10}
                  step={1}
                  value={tipPercent}
                  onChange={(e) => setTipPercent(Number(e.target.value))}
                />
                <div className="subtitle" style={{ marginTop: 0, fontSize: '0.82rem' }}>
                  Calculated only on <strong>Net Reclaimed XRP</strong> — never on your existing
                  balance. Recipient: <span className="mono">{MAINTAINER_TIP_ADDRESS}</span>
                </div>
              </div>

              <div className="tip-box" style={{ marginTop: 12 }}>
                <div className="tip-header">
                  <strong>Dust Swap &amp; Slippage Protection (DeliverMin)</strong>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <select
                      style={{ width: 'auto', padding: '6px 10px', fontSize: '0.84rem' }}
                      value={dustMode}
                      onChange={(e) =>
                        setDustMode(e.target.value as 'swap_to_xrp' | 'return_to_issuer')
                      }
                    >
                      <option value="swap_to_xrp">
                        AMM/CLOB Auto-Swap (fallback: Return to Issuer)
                      </option>
                      <option value="return_to_issuer">Always Return Dust to Issuer</option>
                    </select>
                    <select
                      style={{ width: 'auto', padding: '6px 10px', fontSize: '0.84rem' }}
                      value={slippageBps}
                      onChange={(e) => setSlippageBps(Number(e.target.value))}
                    >
                      <option value={100}>Max Slippage: 1%</option>
                      <option value={300}>Max Slippage: 3%</option>
                      <option value={500}>Max Slippage: 5%</option>
                      <option value={1000}>Max Slippage: 10%</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="tip-box" style={{ marginTop: 12, borderColor: 'rgba(251, 191, 36, 0.35)' }}>
                <div className="tip-header">
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={enableAccountDelete}
                      disabled={!scan.accountDeleteEligible}
                      onChange={(e) => setEnableAccountDelete(e.target.checked)}
                    />
                    <strong>
                      AccountDelete Mode (Burn Abandoned Wallet &amp; Reclaim {scan.summary.baseReserveXrp} XRP Base Reserve)
                    </strong>
                  </label>
                </div>
                {!scan.accountDeleteEligible && scan.accountDeleteReason && (
                  <div className="item-warn">{scan.accountDeleteReason}</div>
                )}
                {enableAccountDelete && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 180px', gap: 8, marginTop: 10 }}>
                    <input
                      type="text"
                      placeholder="Destination XRPL address (r...) to receive remaining XRP"
                      value={deleteDest}
                      onChange={(e) => setDeleteDest(e.target.value)}
                    />
                    <input
                      type="text"
                      placeholder="Dest Tag (optional)"
                      value={deleteDestTag}
                      onChange={(e) => setDeleteDestTag(e.target.value)}
                    />
                  </div>
                )}
              </div>

              {plan.transactions.length > 0 && (
                <ul className="tx-list">
                  {plan.transactions.map((tx) => (
                    <li key={tx.step} className="tx-row">
                      <span>
                        <strong>
                          {tx.step}. [{String(tx.txJson.TransactionType)}]
                        </strong>{' '}
                        {tx.label}
                      </span>
                      <span style={{ color: tx.reclaimsXrp > 0 ? 'var(--green)' : 'var(--muted)' }}>
                        {tx.reclaimsXrp > 0
                          ? `+${tx.reclaimsXrp.toFixed(4)} XRP`
                          : `fee ~${tx.estimatedFeeXrp.toFixed(6)} XRP`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}

              <div className="actions-row">
                <button
                  type="button"
                  className="btn-primary"
                  disabled={plan.transactions.length === 0}
                  onClick={() => {
                    const next = !showQrPanel;
                    setShowQrPanel(next);
                    if (next) void generateQrForStep(0);
                  }}
                >
                  {showQrPanel ? 'Hide Xaman / QR Signer' : 'Sign with Xaman / QR Code'}
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void detectLedgerDevice()}
                >
                  Detect Ledger USB (WebHID)
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={plan.transactions.length === 0}
                  onClick={exportUnsignedBundle}
                >
                  Export Unsigned tx_json
                </button>
                <button
                  type="button"
                  className="btn-success"
                  disabled={plan.transactions.length === 0}
                  onClick={() => setShowSigner((v) => !v)}
                >
                  {showSigner ? 'Hide Local Signer' : 'Sign & Sweep Locally'}
                </button>
              </div>

              {ledgerStatus && (
                <div className="subtitle" style={{ marginTop: 10, color: 'var(--accent)' }}>
                  {ledgerStatus}
                </div>
              )}

              {showQrPanel && plan.transactions.length > 0 && (
                <div
                  style={{
                    marginTop: 16,
                    padding: 16,
                    borderRadius: 12,
                    background: '#090f1d',
                    border: '1px solid var(--border)'
                  }}
                >
                  <div className="tip-header" style={{ marginBottom: 12 }}>
                    <strong>
                      Xaman / Air-Gapped QR Signing — Step {qrStepIndex + 1} of{' '}
                      {plan.transactions.length}: {plan.transactions[qrStepIndex]?.label}
                    </strong>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ padding: '6px 10px', fontSize: '0.8rem' }}
                        disabled={qrStepIndex === 0 || qrLoading}
                        onClick={() => void generateQrForStep(qrStepIndex - 1)}
                      >
                        Prev
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ padding: '6px 10px', fontSize: '0.8rem' }}
                        disabled={qrStepIndex >= plan.transactions.length - 1 || qrLoading}
                        onClick={() => void generateQrForStep(qrStepIndex + 1)}
                      >
                        Next
                      </button>
                    </div>
                  </div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '240px 1fr',
                      gap: 16,
                      alignItems: 'start'
                    }}
                  >
                    <div style={{ textAlign: 'center' }}>
                      {qrPayload?.qrDataUrl ? (
                        <img
                          src={qrPayload.qrDataUrl}
                          alt="XRPL Signing QR Code"
                          style={{
                            width: 220,
                            height: 220,
                            borderRadius: 10,
                            background: '#fff',
                            padding: 6
                          }}
                        />
                      ) : (
                        <div style={{ color: 'var(--muted)', padding: 40 }}>Generating QR...</div>
                      )}
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <div style={{ fontSize: '0.88rem', color: 'var(--green)' }}>
                        {qrStatusText}
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                        <input
                          type="text"
                          placeholder="Optional Xaman API Key"
                          value={xamanApiKey}
                          onChange={(e) => setXamanApiKey(e.target.value)}
                        />
                        <input
                          type="password"
                          placeholder="Optional Xaman API Secret"
                          value={xamanApiSecret}
                          onChange={(e) => setXamanApiSecret(e.target.value)}
                        />
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        <button
                          type="button"
                          className="btn-primary"
                          style={{ padding: '8px 12px', fontSize: '0.84rem' }}
                          disabled={qrLoading}
                          onClick={() => void generateQrForStep(qrStepIndex)}
                        >
                          {xamanApiKey ? 'Create Live Xaman Payload' : 'Refresh Offline QR'}
                        </button>
                        {qrPayload?.nextAlwaysUrl && (
                          <a
                            href={qrPayload.nextAlwaysUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="btn-secondary"
                            style={{
                              padding: '8px 12px',
                              fontSize: '0.84rem',
                              textDecoration: 'none'
                            }}
                          >
                            Open in Xaman
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {showSigner && (
                <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
                  {plan.network === 'mainnet' && (
                    <div className="mainnet-banner">
                      <strong>MAINNET LIVE BROADCAST:</strong> Transactions will execute on the live
                      XRP Ledger. Your secret is used strictly in-memory on 127.0.0.1 and is never
                      saved or logged.
                    </div>
                  )}

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <input
                      type="password"
                      placeholder="Wallet family seed (s...) or BIP-39 mnemonic (in-memory only)"
                      value={secret}
                      onChange={(e) => setSecret(e.target.value)}
                    />
                    {plan.network === 'mainnet' && (
                      <input
                        type="text"
                        placeholder='Type "SWEEP" to confirm Mainnet broadcast'
                        value={mainnetConfirm}
                        onChange={(e) => setMainnetConfirm(e.target.value)}
                      />
                    )}
                    <div>
                      <button
                        type="button"
                        className={plan.network === 'mainnet' ? 'btn-danger' : 'btn-success'}
                        disabled={executing}
                        onClick={() => void handleLiveExecute()}
                      >
                        {executing
                          ? 'Broadcasting...'
                          : `Execute ${plan.transactions.length} Transactions on ${plan.network.toUpperCase()}`}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {execResult && (
                <div style={{ marginTop: 16 }}>
                  <div className="tip-header" style={{ marginBottom: 8 }}>
                    <h3 style={{ margin: 0, fontSize: '1rem' }}>
                      Execution Results — {execResult.succeededCount} succeeded,{' '}
                      {execResult.failedCount} failed
                    </h3>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ padding: '6px 10px', fontSize: '0.8rem' }}
                      onClick={() => void downloadCsvReceipt()}
                    >
                      Download CSV Audit Receipt
                    </button>
                  </div>
                  <ul className="tx-list">
                    {execResult.steps.map((s) => (
                      <li key={s.step} className="tx-row">
                        <span>
                          <strong>[{s.status.toUpperCase()}]</strong> {s.label}
                          {s.error ? ` — ${s.error}` : ''}
                        </span>
                        {s.explorerUrl && s.txHash && (
                          <a
                            href={s.explorerUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="mono"
                            style={{ color: 'var(--accent)' }}
                          >
                            {s.txHash.slice(0, 12)}...
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </>
      )}

      <div className="footer">
        xrpl-sweep v0.2.1 is 100% open-source (MIT) &amp; runs locally on 127.0.0.1. Optional XRP
        donations: <span className="mono">{MAINTAINER_TIP_ADDRESS}</span>
      </div>
    </div>
  );
}
