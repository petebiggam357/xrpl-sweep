# Contributing to xrpl-sweep

Contributions, bug reports, and feature PRs are welcome!

## Local Development

```bash
npm install
npm test
npm run typecheck
npm run build
```

To iterate on the Web UI with Vite hot-reload alongside the local API server:

```bash
# Terminal 1: local loopback API
npm run dev:ui -- --no-open

# Terminal 2: Vite dev server (proxies /api to 127.0.0.1:4173)
npm run dev:web
```

## Guidelines

- Keep `src/core/` pure and unit-tested with Vitest (`tests/`).
- Never log, persist, or transmit wallet secrets.
- Keep all fees and optional maintainer tips 100% transparent and opt-in (default-safe, 0% selectable).
- Update `README.md` whenever CLI flags, supported ledger object types, or test counts change.
