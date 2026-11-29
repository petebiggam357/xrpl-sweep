# Security Policy

## Local-First Guarantees

`xrpl-sweep` is designed so that private keys never leave your machine:

1. **Read-Only by Default:** `scan` and `plan` only query public XRPL ledger state (`server_info`, `fee`, `account_info`, `account_lines`, `account_objects`, `tx`).
2. **Ephemeral In-Memory Signing:** If you choose to sign locally, your seed or mnemonic is held strictly in memory for the duration of the sweep and is never written to disk, environment files, or logs.
3. **Loopback-Only UI Server:** `xrpl-sweep ui` binds strictly to `127.0.0.1` and never exposes an interface to your LAN or the public internet.
4. **Unsigned Export:** For maximum security on high-value accounts, export the unsigned `tx_json` bundle and sign externally with a hardware wallet (Ledger, Trezor, Keystone, Xaman, or XRPL Command Center).

## Reporting a Vulnerability

If you discover a security issue in `xrpl-sweep`, please report it privately via GitHub Security Advisories on this repository rather than opening a public issue. Include reproduction steps and affected versions.
