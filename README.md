# xrpl-sweep

**Open-source, cross-platform XRPL Reserve & Dust Sweeper** — scan any XRP Ledger wallet for trapped owner reserves, reclaim locked XRP from empty trustlines, expired checks, claimable/cancelable escrows, stray NFT offers, stale DEX offers, and unwanted token dust.

Runs **100% locally** on **Linux, macOS, and Windows** via both a fast CLI and a loopback-only (`127.0.0.1`) Web UI.

---

## Why `xrpl-sweep`?

The XRP Ledger locks an **owner reserve** (dynamically governed by validators, e.g., `0.2 XRP` per object) for every trustline, open offer, check, escrow, and NFT offer on an account. Active XRPL users routinely accumulate **2–20+ XRP** trapped in forgotten zero-balance trustlines, expired checks, and stale offers without realizing it.

`xrpl-sweep` audits every ledger object on your account, calculates exactly how much XRP you can safely unlock, and builds a deterministic, auditable cleanup plan—with **zero custody** and **zero hidden fees**.

---

## Features

| Capability | Details |
| :--- | :--- |
| **Live Dynamic Reserve Audit** | Reads `reserve_base_xrp` and `reserve_inc_xrp` live from `server_info` (never hardcoded) and paginates all `account_objects` and `account_lines`. |
| **Safe Empty Trustline Removal** | Automatically sets `tfSetNoRipple` or `tfClearNoRipple` based on the account's `lsfDefaultRipple` flag so zero-balance trustlines actually delete and free owner reserves. |
| **Optional Dust Return & Cleanup** | Opt-in 2-step flow that returns unwanted/worthless token dust to the issuer and immediately closes the cleared trustline to unlock its XRP owner reserve. |
| **Expired Checks & Escrows** | Detects expired `Check` objects (`CheckCancel`), finished `Escrow` objects (`EscrowFinish`), and expired `Escrow` objects (`EscrowCancel`, resolving original `OfferSequence` automatically). |
| **Batched NFT Offer Cleanup** | Combines multiple selected `NFTokenOffer` objects into a single `NFTokenCancelOffer` transaction to minimize network fees. |
| **Stale DEX Offer Cancellation** | Opt-in cancellation of forgotten orderbook `Offer` objects (`OfferCancel`). |
| **Protected Object Transparency** | Clearly lists `SignerList`, `Ticket`, `DID`, `Credential`, `MPToken`, `NFTokenPage`, frozen trustlines, and active escrows so 100% of your owner count is accounted for. |
| **Air-Gap / Hardware Wallet Friendly** | Export an unsigned canonical `tx_json` bundle for signing externally (Xaman, Ledger, or XRPL Command Center), or sign ephemerally in memory locally. |
| **Cross-Platform CLI + Local Web UI** | Single TypeScript/React codebase running identically on Linux, macOS, and Windows. |

---

## Architecture

```mermaid
flowchart LR
    CLI["CLI (xrpl-sweep)"] --> Core["Core Engine (src/core)"]
    UI["Local Web UI (127.0.0.1)"] --> Server["Loopback HTTP API (src/server)"]
    Server --> Core
    Core --> Scanner["Scanner (account_info / account_lines / account_objects)"]
    Core --> Planner["Planner (Ordered Unsigned tx_json + Opt-In Tip)"]
    Core --> Executor["Executor (Dry-Run Export or Ephemeral In-Memory Signer)"]
    Scanner <--> XRPL["XRPL Public WebSocket (Mainnet / Testnet / Devnet)"]
    Executor <--> XRPL
```

---

## Quick Start

### Prerequisites
- **Node.js 18.18+** (Linux, macOS, or Windows)

### Install & Build
```bash
git clone https://github.com/petebiggam357/xrpl-sweep.git
cd xrpl-sweep
npm install
npm run build
```

### 1. Launch the Local Web UI (Recommended)
```bash
node dist/cli/index.js ui
```
Opens the local-first dashboard at `http://127.0.0.1:4173` (bound strictly to loopback).

### 2. Use the CLI
```bash
# Read-only reserve & dust audit (Mainnet, Testnet, or Devnet)
node dist/cli/index.js scan rYourClassicAddress --network mainnet

# Build & export an unsigned tx_json sweep plan (safe for hardware/air-gapped wallets)
node dist/cli/index.js plan rYourClassicAddress --tip 2 --out sweep-plan.json

# Dry-run execution preview (no signing, no broadcast)
node dist/cli/index.js execute rYourClassicAddress --tip 2

# Live local execution (prompts with masked stdin; Mainnet requires typing SWEEP)
node dist/cli/index.js execute rYourClassicAddress --tip 2 --live
```

Optional flags for `plan` and `execute`:
- `--network <mainnet|testnet|devnet>` (default: `mainnet`)
- `--rpc <wss://...>` — use your own `rippled`/Clio WebSocket endpoint
- `--tip <0..10>` — optional maintainer tip % on **Net Reclaimed XRP** (default: `2`; set `--tip 0` for zero tip)
- `--include-offers` — include open DEX offers
- `--include-dust` — include non-zero dust trustlines (returns dust to issuer, then removes trustline)

---

## Security Model

- **Zero Custody & Zero Disk Persistence:** Secrets (family seeds / mnemonics) are never written to disk, never logged, never passed via CLI arguments, and cleared from UI state immediately after signing.
- **Loopback-Only Local Server:** The Web UI server binds strictly to `127.0.0.1` with strict CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`.
- **Pre-Flight Safety Gate:** Verifies that the derived signing address matches the planned account, enforces a hard `10,000 drops` (`0.01 XRP`) per-transaction fee cap, and requires explicit `"SWEEP"` confirmation before broadcasting on Mainnet.
- **Unsigned Export Mode:** Never want to paste a seed? Export the unsigned `tx_json` bundle and sign with your hardware wallet or cold-signing workflow.

---

## Transparent Opt-In Maintainer Tip & Donations

`xrpl-sweep` is **100% free and open-source (MIT)**.

- When building a sweep plan, you can choose an **optional maintainer tip from `0%` to `10%`** (default `2%`, one-click `0%` toggle in the UI or `--tip 0` in the CLI).
- The tip is calculated **only on Net Reclaimed XRP**—never on your existing wallet balance—and is automatically skipped if no prior cleanup transaction succeeds.
- Every tip appears transparently as its own unsigned `Payment` transaction before you sign.

**Maintainer Tip / Donation Address (Classic XRPL address — no Destination Tag required):**
```text
rNTfyfJaYFbcqSwTKxNwTC322zFziC5LiE
```

---

## Testing

```bash
npm test
```

Runs the **9 unit tests** (Vitest) covering XRPL currency decoding, dynamic reserve math, object classification, `NoRipple` trustline deletion flags, batched NFT offer cancellation, dust return-to-issuer ordering, transparent opt-in tip logic, and dry-run execution.

---

## Contributing & Security

- See [CONTRIBUTING.md](CONTRIBUTING.md) for local setup and PR guidelines.
- See [SECURITY.md](SECURITY.md) for responsible disclosure.

## License

MIT License — see [LICENSE](LICENSE).
