<p align="center">
  <img src="docs/banner.svg" alt="xrpl-sweep — Open-Source Cross-Platform XRPL Reserve & Dust Sweeper" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/petebiggam357/xrpl-sweep/releases"><img src="https://img.shields.io/badge/version-0.2.1-38bdf8?style=for-the-badge" alt="Version" /></a>
  <a href="https://github.com/petebiggam357/xrpl-sweep/actions"><img src="https://img.shields.io/badge/platforms-Linux%20%E2%80%A2%20Windows%20%E2%80%A2%20macOS-34d399?style=for-the-badge" alt="Platforms" /></a>
  <a href="SECURITY.md"><img src="https://img.shields.io/badge/custody-Zero%20Custody%20%E2%80%A2%20Local--First-a78bfa?style=for-the-badge" alt="Security" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-64748b?style=for-the-badge" alt="License" /></a>
</p>

<p align="center">
  <strong>Reclaim trapped XRP owner reserves, remove empty MPTokens, &amp; auto-swap liquid dust safely.</strong><br/>
  Desktop App (<code>.AppImage</code>, <code>.exe</code>, <code>.dmg</code>) • Watch-Only Multi-Wallet • Xaman Auto-Advance QR • Ledger WebHID • CLI
</p>

---

## Why `xrpl-sweep`?

Every trustline, MPToken, open DEX offer, check, escrow, and NFT offer on the XRP Ledger locks an **owner reserve** (dynamically governed by XRPL validators, e.g., `0.2 XRP` per object). Over time, active wallets quietly accumulate **2–20+ XRP** trapped in:

- Forgotten **zero-balance trustlines** & **empty `MPTokensV1` (`XLS-33`)** objects
- Tiny **dust token balances** (some liquid on XRPL's native AMM/CLOB, others dead)
- **Expired Checks** and **claimable or expired Escrows**
- **Stale DEX Offers** and **expired NFT Offers**
- Abandoned wallets still holding a **Base Reserve** reclaimable via `AccountDelete`

**`xrpl-sweep`** scans every object on your account, quotes live AMM/CLOB XRP liquidity with **`DeliverMin` slippage protection**, shows live **on-ledger XRP/RLUSD USD value** (zero third-party tracking), and lets you sign hands-free with **Xaman QR**, **Ledger WebHID**, **unsigned air-gapped export**, or **ephemeral local signing**.

---

## Desktop Downloads (`.AppImage`, `.exe`, `.dmg`)

Pre-built cross-platform desktop installers are built automatically via GitHub Actions and published on the [**Releases Page**](https://github.com/petebiggam357/xrpl-sweep/releases):

| Operating System | Artifact Filename | Format |
| :--- | :--- | :--- |
| **Linux (x86_64)** | `xrpl-sweep-0.2.1-linux-x86_64.AppImage` | Portable AppImage (`chmod +x` & run) |
| **Windows (x64)** | `xrpl-sweep-0.2.1-win-x64.exe` | NSIS Desktop Installer |
| **macOS (Universal: Apple Silicon + Intel)** | `xrpl-sweep-0.2.1-macos-universal.dmg` | Native Universal macOS Disk Image |

> Every release includes a `SHA256SUMS.txt` file so you can cryptographically verify your download before running it.

---

## Feature Matrix

| Capability | How It Works |
| :--- | :--- |
| **Live Dynamic Reserve Audit & Streaming Progress** | Queries `reserve_base_xrp` and `reserve_inc_xrp` live from `server_info`, streams real-time scan progress (`0% → 100%`) with an animated progress bar, elapsed timer, and step log, and runs parallel AMM/CLOB dust quotes with per-quote timeouts so large wallets never stall. |
| **Safe Empty Trustline & `MPTokensV1` Removal** | Automatically sets `tfSetNoRipple`/`tfClearNoRipple` based on `lsfDefaultRipple` for trustlines, and emits `MPTokenAuthorize` (`tfMPTUnauthorize`) for zero-balance `XLS-33` MPTokens. |
| **AMM / CLOB Dust Auto-Swap + `DeliverMin` Slippage Guard** | Quotes `ripple_path_find` against XRPL's native AMM + CLOB orderbook. Liquid dust auto-swaps to XRP via `tfPartialPayment` with configurable **`DeliverMin` slippage floor (1%–10%)** before closing the trustline; illiquid dust falls back cleanly to returning dust to the issuer. |
| **`AccountDelete` Base-Reserve Reclaim Mode** | Guided opt-in flow for abandoned wallets: cleans objects and appends `AccountDelete` (with optional Destination Tag) to sweep the final Base Reserve to your primary wallet. |
| **Hands-Free Xaman QR & Ledger WebHID** | Auto-polls live Xaman payloads every 2 seconds and **auto-advances** to the next QR step when signed; also supports offline canonical `tx_json` QRs and Ledger USB WebHID (`0x2c97`) detection in Electron. |
| **Watch-Only Multi-Wallet Book & Auto-Rescan** | Save public `r...` addresses locally (zero secrets stored) to track total trapped XRP across wallets, plus automatic **Before → After** spendable balance rescan & **CSV audit receipt** download. |
| **On-Ledger USD Valuation (Zero Tracking)** | Reads the live **XRP/RLUSD** spot price directly from the XRPL Mainnet CLOB (`book_offers`)—no external price APIs or IP leakage. |
| **One-Click Testnet Live Demo** | Click **Try Live Demo on Testnet** to fund a disposable Testnet wallet pre-loaded with sample locked trustlines, offers, and checks—test a complete sweep in 10 seconds with zero risk. |
| **Expired Checks, Escrows & Batched NFT Offers** | Cancels expired Checks (`CheckCancel`), finishes/cancels eligible Escrows (`EscrowFinish`/`EscrowCancel`), and batches multiple `NFTokenOffer` cancellations into a single `NFTokenCancelOffer` tx. |

---

## Architecture

```mermaid
flowchart LR
    Desktop["Electron Desktop App (.AppImage / .exe / .dmg)"] --> Server["Loopback HTTP API (127.0.0.1)"]
    Browser["Local Web UI (127.0.0.1:4173)"] --> Server
    CLI["Cross-Platform CLI (xrpl-sweep)"] --> Core["Core Engine (src/core)"]
    Server --> Core
    Core --> Scanner["Scanner (account_info / lines / objects / ripple_path_find / RLUSD spot)"]
    Core --> Planner["Planner (DeliverMin Dust Swap / MPT / AccountDelete / Opt-In Tip)"]
    Core --> Signer["Signing Layer (Xaman Auto-QR / Ledger WebHID / Unsigned Export / Local)"]
    Scanner <--> XRPL["XRPL WebSocket (Mainnet / Testnet / Devnet)"]
    Signer <--> XRPL
```

---

## Quick Start (From Source)

### Prerequisites
- **Node.js 18.18+** (Linux, macOS, or Windows)

### Install & Build
```bash
git clone https://github.com/petebiggam357/xrpl-sweep.git
cd xrpl-sweep
npm install
npm run build
```

### 1. Launch the Desktop App or Local Web UI
```bash
# Run the hardened Electron Desktop App
npm run dev:desktop

# Or launch the loopback-only Web UI in your default browser (http://127.0.0.1:4173)
node dist/cli/index.js ui
```

### 2. Use the Cross-Platform CLI
```bash
# Read-only reserve & dust audit (Mainnet, Testnet, or Devnet)
node dist/cli/index.js scan rYourClassicAddress --network mainnet

# Build & export an unsigned tx_json sweep plan (for Xaman, Ledger, or air-gapped signing)
node dist/cli/index.js plan rYourClassicAddress --tip 2 --include-dust --out sweep-plan.json

# Dry-run execution preview (zero signing, zero broadcast)
node dist/cli/index.js execute rYourClassicAddress --tip 2

# Live local execution (masked seed prompt; Mainnet requires typing SWEEP)
node dist/cli/index.js execute rYourClassicAddress --tip 2 --live
```

### 3. Build Native Desktop Installers Locally
```bash
npm run dist:linux   # -> release/xrpl-sweep-0.2.1-linux-x86_64.AppImage
npm run dist:win     # -> release/xrpl-sweep-0.2.1-win-x64.exe
npm run dist:mac     # -> release/xrpl-sweep-0.2.1-macos-universal.dmg
```

---

## Security & Zero-Custody Guarantees

- **Hardened Electron Runtime:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, top-level `will-navigate` lock, strict device-permission policy (permitting only Ledger USB `0x2c97` over WebHID), and an embedded loopback-only (`127.0.0.1`) API server on an ephemeral port.
- **No Disk Persistence of Secrets:** Seeds and mnemonics are never written to disk, never logged, never accepted as CLI arguments, and wiped from React memory immediately after signing.
- **Pre-Flight Safety Gate:** Verifies the signing wallet matches the scanned account, enforces a `10,000 drops` (`0.01 XRP`) per-tx fee cap (with protocol-aware cap for `AccountDelete`), enforces `DeliverMin` slippage protection on dust swaps, and requires typing `"SWEEP"` before broadcasting on Mainnet.

---

## Transparent Opt-In Maintainer Tip & Donations

`xrpl-sweep` is **100% free and open-source (MIT)**.

- When building a sweep plan, you control an **optional maintainer tip slider (`0%` to `10%`, default `2%`)** with a one-click **`Set 0% (No Tip)`** button (or `--tip 0` in the CLI).
- The tip is calculated **strictly on Net Reclaimed XRP**—never on your existing wallet balance—and is automatically skipped if no prior cleanup transaction succeeds.
- Every tip is shown transparently as its own unsigned `Payment` transaction before you sign.

**Optional XRP / XRPL Tip & Donation Address** *(Classic XRPL address — no Destination Tag required)*:
```text
rNTfyfJaYFbcqSwTKxNwTC322zFziC5LiE
```

---

## Testing

```bash
npm test
```

Runs **14 Vitest unit tests** covering:
- 40-char hex (`RLUSD`) & 3-char ASCII currency decoding, drops/XRP math, and classic address validation
- Dynamic reserve accounting and full ledger object classification (including `MPTokensV1`)
- `tfSetNoRipple` / `tfClearNoRipple` trustline deletion flags & `MPTokenAuthorize` (`tfMPTUnauthorize`)
- Live AMM/CLOB dust-to-XRP auto-swap with **`DeliverMin` slippage guard** and illiquid return-to-issuer fallback
- `AccountDelete` planning with optional Destination Tag and protocol burn fee
- Batched `NFTokenCancelOffer` generation
- Transparent opt-in maintainer tip math (`0%`, `2%`, `5%`, self-address guard)
- Offline Xaman / air-gapped canonical `tx_json` QR code generation
- RFC-4180 CSV audit receipt export & safe dry-run execution

---

## Contributing & Security

- **Contributing:** See [CONTRIBUTING.md](CONTRIBUTING.md)
- **Security Policy:** See [SECURITY.md](SECURITY.md)
- **License:** [MIT License](LICENSE)
