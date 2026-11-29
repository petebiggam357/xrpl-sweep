<p align="center">
  <img src="docs/banner.svg" alt="xrpl-sweep — Open-Source Cross-Platform XRPL Reserve & Dust Sweeper" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/petebiggam357/xrpl-sweep/releases"><img src="https://img.shields.io/badge/version-0.1.0-38bdf8?style=for-the-badge" alt="Version" /></a>
  <a href="https://github.com/petebiggam357/xrpl-sweep/actions"><img src="https://img.shields.io/badge/platforms-Linux%20%E2%80%A2%20Windows%20%E2%80%A2%20macOS-34d399?style=for-the-badge" alt="Platforms" /></a>
  <a href="SECURITY.md"><img src="https://img.shields.io/badge/custody-Zero%20Custody%20%E2%80%A2%20Local--First-a78bfa?style=for-the-badge" alt="Security" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-64748b?style=for-the-badge" alt="License" /></a>
</p>

<p align="center">
  <strong>Reclaim trapped XRP owner reserves &amp; sweep unwanted token dust safely.</strong><br/>
  Desktop App (<code>.AppImage</code>, <code>.exe</code>, <code>.dmg</code>) • Loopback Web UI • Cross-Platform CLI • Xaman QR Signing • AMM/CLOB Auto-Swap
</p>

---

## Why `xrpl-sweep`?

Every trustline, open DEX offer, check, escrow, and NFT offer on the XRP Ledger locks an **owner reserve** (dynamically set by XRPL validators, e.g., `0.2 XRP` per object). Over time, active wallets quietly accumulate **2–20+ XRP** trapped in:

- Forgotten **zero-balance trustlines** from old airdrops or tokens
- Tiny **dust token balances** (some liquid on XRPL's AMM/CLOB, others dead)
- **Expired Checks** and **claimable or expired Escrows**
- **Stale DEX Offers** and **expired NFT Offers**

**`xrpl-sweep`** scans every object on your account, quotes live AMM/CLOB XRP liquidity for dust tokens, and builds a deterministic, human-auditable sweep plan you can sign with **Xaman QR**, an **unsigned air-gapped bundle**, or **ephemeral local signing**—with **zero custody** and **zero hidden fees**.

---

## Desktop Downloads (`.AppImage`, `.exe`, `.dmg`)

Pre-built cross-platform desktop installers are built automatically via GitHub Actions and published on the [**Releases Page**](https://github.com/petebiggam357/xrpl-sweep/releases):

| Operating System | Artifact Filename | Format |
| :--- | :--- | :--- |
| **Linux (x86_64)** | `xrpl-sweep-0.1.0-linux-x86_64.AppImage` | Portable AppImage (`chmod +x` & run) |
| **Windows (x64)** | `xrpl-sweep-0.1.0-win-x64.exe` | NSIS Desktop Installer |
| **macOS (Apple Silicon / Intel)** | `xrpl-sweep-0.1.0-macos-arm64.dmg` / `x64.dmg` | Native macOS Disk Image |

> Every release includes a `SHA256SUMS.txt` file so you can cryptographically verify your download before running it.

---

## Feature Matrix

| Capability | How It Works |
| :--- | :--- |
| **Live Dynamic Reserve Audit** | Queries `reserve_base_xrp` and `reserve_inc_xrp` live from `server_info` (never hardcoded) and paginates all `account_lines` and `account_objects`. |
| **Safe Empty Trustline Removal** | Automatically selects `tfSetNoRipple` or `tfClearNoRipple` based on the account's `lsfDefaultRipple` flag so zero-balance trustlines actually delete and free owner reserves. |
| **AMM / CLOB Dust Auto-Swap** | Queries `ripple_path_find` against XRPL's native AMM + CLOB orderbook. Liquid dust auto-swaps to XRP via `tfPartialPayment` self-payment before closing the trustline; illiquid dust cleanly falls back to returning dust to the issuer so the XRP reserve is still reclaimed. |
| **Xaman (XUMM) QR & Air-Gapped Signing** | Step through every transaction with a scannable QR code—supports both **live Xaman mobile push/QR** (with optional free Xaman API keys) and **offline canonical `tx_json` QR codes** for cold wallets. |
| **Expired Checks & Escrows** | Identifies expired/outgoing `Check` objects (`CheckCancel`), finished `Escrow` objects (`EscrowFinish`), and expired `Escrow` objects (`EscrowCancel`, resolving original `OfferSequence` from ledger history). |
| **Batched NFT Offer Cleanup** | Combines multiple selected `NFTokenOffer` objects into a single `NFTokenCancelOffer` transaction to minimize network fees. |
| **Stale DEX Offer Cancellation** | Opt-in cancellation of forgotten orderbook `Offer` objects (`OfferCancel`). |
| **Protected Object Transparency** | Reports `SignerList`, `Ticket`, `DID`, `Credential`, `MPToken`, `NFTokenPage`, frozen trustlines, and active escrows so 100% of your owner reserve is explained. |
| **Cross-Platform Desktop + CLI** | Run as a hardened Electron desktop app, a local loopback Web UI (`127.0.0.1`), or a scriptable terminal CLI on Linux, macOS, and Windows. |

---

## Architecture

```mermaid
flowchart LR
    Desktop["Electron Desktop App (.AppImage / .exe / .dmg)"] --> Server["Loopback HTTP API (127.0.0.1)"]
    Browser["Local Web UI (127.0.0.1:4173)"] --> Server
    CLI["Cross-Platform CLI (xrpl-sweep)"] --> Core["Core Engine (src/core)"]
    Server --> Core
    Core --> Scanner["Scanner (account_info / account_lines / account_objects / ripple_path_find)"]
    Core --> Planner["Planner (Ordered tx_json + AMM Dust Swap + Opt-In Tip)"]
    Core --> Signer["Signing Layer (Xaman QR / Unsigned Export / Ephemeral Local)"]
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
npm run dist:linux   # -> release/xrpl-sweep-0.1.0-linux-x86_64.AppImage
npm run dist:win     # -> release/xrpl-sweep-0.1.0-win-x64.exe
npm run dist:mac     # -> release/xrpl-sweep-0.1.0-macos-*.dmg
```

---

## Security & Zero-Custody Guarantees

- **Hardened Electron Runtime:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, top-level `will-navigate` lock (external links open safely in the OS browser), and embedded loopback-only (`127.0.0.1`) server on an ephemeral port.
- **No Disk Persistence of Secrets:** Seeds and mnemonics are never written to disk, never logged, never accepted as CLI arguments, and wiped from React memory immediately after signing.
- **Pre-Flight Safety Gate:** Verifies the signing wallet matches the scanned account, enforces a `10,000 drops` (`0.01 XRP`) per-transaction fee cap, and requires typing `"SWEEP"` before broadcasting on Mainnet.
- **Xaman QR & Unsigned Export:** Keep your private keys completely off your computer by scanning step-by-step QR codes with **Xaman** or exporting the canonical unsigned `tx_json` bundle.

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

Runs **11 Vitest unit tests** covering:
- 40-char hex (`RLUSD`) & 3-char ASCII currency decoding, drops/XRP math, and classic address validation
- Dynamic reserve accounting and full ledger object classification
- `tfSetNoRipple` / `tfClearNoRipple` trustline deletion flags
- Live AMM/CLOB dust-to-XRP auto-swap (`tfPartialPayment` + `SendMax` + `Paths`) and illiquid return-to-issuer fallback
- Batched `NFTokenCancelOffer` generation
- Transparent opt-in maintainer tip math (`0%`, `2%`, `5%`, self-address guard)
- Offline Xaman / air-gapped canonical `tx_json` QR code generation
- Safe dry-run execution

---

## Contributing & Security

- **Contributing:** See [CONTRIBUTING.md](CONTRIBUTING.md)
- **Security Policy:** See [SECURITY.md](SECURITY.md)
- **License:** [MIT License](LICENSE)
