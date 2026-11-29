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
  dryRun: boolean;
  succeededCount: number;
  failedCount: number;
  steps: ExecutionStepResult[];
}

interface XamanPayload {
  mode: 'xaman_api' | 'offline_qr';
  uuid?: string;
  nextAlwaysUrl?: string;
  qrDataUrl: string;
  txJson: Record<string, unknown>;
}

const MAINTAINER_TIP_ADDRESS = 'rNTfyfJaYFbcqSwTKxNwTC322zFziC5LiE';

export default function App() {
  const [address, setAddress] = useState('');
  const [network, setNetwork] = useState<XrplNetwork>('mainnet');
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [dustMode, setDustMode] = useState<'swap_to_xrp' | 'return_to_issuer'>('swap_to_xrp');
  const [tipPercent, setTipPercent] = useState<number>(2);
  const [plan, setPlan] = useState<SweepPlan | null>(null);

  // Xaman / QR signing state
  const [showQrPanel, setShowQrPanel] = useState(false);
  const [xamanApiKey, setXamanApiKey] = useState('');
  const [xamanApiSecret, setXamanApiSecret] = useState('');
  const [qrStepIndex, setQrStepIndex] = useState(0);
  const [qrPayload, setQrPayload] = useState<XamanPayload | null>(null);
  const [qrStatusText, setQrStatusText] = useState<string>('');
  const [qrLoading, setQrLoading] = useState(false);

  // Local signing state (ephemeral, never persisted)
  const [showSigner, setShowSigner] = useState(false);
  const [secret, setSecret] = useState('');
  const [mainnetConfirm, setMainnetConfirm] = useState('');
  const [executing, setExecuting] = useState(false);
  const [execResult, setExecResult] = useState<ExecutionResult | null>(null);

  async function handleScan(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setExecResult(null);
    setShowSigner(false);
    setSecret('');
    setMainnetConfirm('');
    setScanning(true);

    try {
      const resp = await fetch('/api/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: address.trim(), network })
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Scan failed');
      setScan(data);
      const defaults = (data.items as ReclaimableItem[])
        .filter((i) => i.canAutoReclaim && i.defaultSelected)
        .map((i) => i.id);
      setSelectedIds(defaults);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setScan(null);
      setPlan(null);
    } finally {
      setScanning(false);
    }
  }

  useEffect(() => {
    if (!scan) {
      setPlan(null);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const resp = await fetch('/api/plan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            scan,
            selectedItemIds: selectedIds,
            dustDisposition: dustMode,
            tipPercent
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
  }, [scan, selectedIds, dustMode, tipPercent]);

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
          ? 'Scan with Xaman mobile app to sign & submit.'
          : 'Offline canonical tx_json QR ready (add optional Xaman API keys for live mobile push).'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setQrLoading(false);
    }
  }

  async function pollXamanStatus() {
    if (!qrPayload?.uuid) return;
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
      if (!resp.ok) throw new Error(st.error || 'Poll failed');
      if (st.signed) {
        setQrStatusText(`Signed! Tx Hash: ${st.txHash || 'submitted'}`);
      } else if (st.cancelled) {
        setQrStatusText('Signing request was cancelled in Xaman.');
      } else if (st.expired) {
        setQrStatusText('Signing request expired — generate a fresh QR.');
      } else {
        setQrStatusText('Waiting for signature in Xaman...');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function exportUnsignedBundle() {
    if (!plan) return;
    const blob = new Blob([JSON.stringify(plan, null, 2)], {
      type: 'application/json'
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `xrpl-sweep-plan-${plan.address.slice(0, 8)}-${plan.network}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleLiveExecute() {
    if (!plan) return;
    if (plan.network === 'mainnet' && mainnetConfirm.trim() !== 'SWEEP') {
      setError('Type SWEEP to confirm Mainnet execution.');
      return;
    }
    if (!secret.trim()) {
      setError('Enter your wallet seed or mnemonic to sign locally.');
      return;
    }

    setError(null);
    setExecuting(true);
    try {
      const resp = await fetch('/api/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan, secret: secret.trim(), dryRun: false })
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Execution failed');
      setExecResult(data);
      setSecret(''); // Wipe from React state immediately
      setMainnetConfirm('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setExecuting(false);
    }
  }

  const totalBal = scan?.summary.totalBalanceXrp || 1;
  const spendPct = scan ? Math.min(100, (scan.summary.spendableXrp / totalBal) * 100) : 0;
  const reclaimPct = scan
    ? Math.min(100 - spendPct, (scan.summary.reclaimableReserveXrp / totalBal) * 100)
    : 0;
  const basePct = scan
    ? Math.min(100 - spendPct - reclaimPct, (scan.summary.baseReserveXrp / totalBal) * 100)
    : 0;
  const lockedPct = Math.max(0, 100 - spendPct - reclaimPct - basePct);

  return (
    <div className="container">
      <div className="header">
        <div className="brand">
          <h1>
            xrpl-sweep <span className="badge">Open Source • Local-First</span>
          </h1>
          <p className="subtitle">
            Scan any XRPL wallet for trapped owner reserves, stale offers, expired checks &amp;
            escrows, and unwanted dust.
          </p>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}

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
      </div>

      {scan && (
        <>
          <div className="card">
            <div className="stats-grid">
              <div className="stat">
                <div className="stat-label">Total Balance</div>
                <div className="stat-value">{scan.summary.totalBalanceXrp.toFixed(4)} XRP</div>
              </div>
              <div className="stat">
                <div className="stat-label">Spendable Now</div>
                <div className="stat-value accent">{scan.summary.spendableXrp.toFixed(4)} XRP</div>
              </div>
              <div className="stat">
                <div className="stat-label">
                  Owner Reserve ({scan.summary.ownerCount} obj)
                </div>
                <div className="stat-value amber">
                  {scan.summary.ownerReserveTotalXrp.toFixed(4)} XRP
                </div>
              </div>
              <div className="stat">
                <div className="stat-label">Max Reclaimable</div>
                <div className="stat-value green">
                  +{scan.summary.totalReclaimableXrp.toFixed(4)} XRP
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
              Select the items you want to reclaim. Safe zero-balance trustlines and expired objects
              are pre-selected.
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
                  <div className="stat-value green">+{plan.userNetAfterTipXrp.toFixed(6)} XRP</div>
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

              <div className="tip-box" style={{ marginBottom: 12 }}>
                <div className="tip-header">
                  <strong>Dust Token Handling</strong>
                  <select
                    style={{ width: 'auto', padding: '6px 10px', fontSize: '0.84rem' }}
                    value={dustMode}
                    onChange={(e) =>
                      setDustMode(e.target.value as 'swap_to_xrp' | 'return_to_issuer')
                    }
                  >
                    <option value="swap_to_xrp">
                      AMM/CLOB Auto-Swap to XRP (fallback: Return to Issuer)
                    </option>
                    <option value="return_to_issuer">Always Return Dust to Issuer</option>
                  </select>
                </div>
              </div>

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
                  disabled={plan.transactions.length === 0}
                  onClick={exportUnsignedBundle}
                >
                  Export Unsigned tx_json Bundle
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
                        {qrPayload?.uuid && (
                          <button
                            type="button"
                            className="btn-success"
                            style={{ padding: '8px 12px', fontSize: '0.84rem' }}
                            onClick={() => void pollXamanStatus()}
                          >
                            Check Signature Status
                          </button>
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
                        onClick={handleLiveExecute}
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
                  <h3 style={{ margin: '0 0 8px', fontSize: '1rem' }}>
                    Execution Results — {execResult.succeededCount} succeeded,{' '}
                    {execResult.failedCount} failed
                  </h3>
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
        xrpl-sweep is 100% open-source (MIT) &amp; runs locally on 127.0.0.1. Optional XRP
        donations: <span className="mono">{MAINTAINER_TIP_ADDRESS}</span>
      </div>
    </div>
  );
}
