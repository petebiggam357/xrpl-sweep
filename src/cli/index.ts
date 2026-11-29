#!/usr/bin/env node
import { Command } from 'commander';
import fs from 'node:fs';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import {
  APP_NAME,
  APP_VERSION,
  DEFAULT_TIP_PERCENT,
  MAINTAINER_TIP_ADDRESS,
  buildSweepPlan,
  executeSweepPlan,
  scanAccount,
  type ScanResult,
  type SweepPlan,
  type XrplNetwork
} from '../core/index.js';
import { startLocalServer } from '../server/index.js';

function parseNetwork(input: string): XrplNetwork {
  const normalized = input.toLowerCase();
  if (normalized === 'mainnet' || normalized === 'testnet' || normalized === 'devnet') {
    return normalized;
  }
  throw new Error(`Unsupported network "${input}". Use mainnet, testnet, or devnet.`);
}

function openBrowser(url: string): void {
  const platform = process.platform;
  let cmd: string;
  let args: string[];

  if (platform === 'darwin') {
    cmd = 'open';
    args = [url];
  } else if (platform === 'win32') {
    cmd = 'cmd';
    args = ['/c', 'start', '', url];
  } else {
    cmd = 'xdg-open';
    args = [url];
  }

  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.unref();
  } catch {
    // User can open URL manually
  }
}

function printScanReport(scan: ScanResult): void {
  const s = scan.summary;
  console.log('');
  console.log(`=== ${APP_NAME} v${APP_VERSION} — XRPL Reserve & Dust Audit ===`);
  console.log(`Account:   ${scan.address}`);
  console.log(`Network:   ${scan.network.toUpperCase()} (${scan.endpoint})`);
  console.log(`Ledger:    #${scan.ledgerIndex}`);
  console.log('');
  console.log('--- Reserve Breakdown ---');
  console.log(`Total Balance:       ${s.totalBalanceXrp.toFixed(6)} XRP`);
  console.log(`Base Reserve:        ${s.baseReserveXrp.toFixed(6)} XRP`);
  console.log(
    `Owner Reserve:       ${s.ownerReserveTotalXrp.toFixed(6)} XRP (${s.ownerCount} objects x ${s.ownerReserveIncXrp} XRP)`
  );
  console.log(`Spendable Now:       ${s.spendableXrp.toFixed(6)} XRP`);
  console.log(`Reclaimable (Safe):  +${s.defaultSelectedReclaimableXrp.toFixed(6)} XRP`);
  console.log(`Reclaimable (Max):   +${s.totalReclaimableXrp.toFixed(6)} XRP`);
  console.log('');

  if (scan.items.length === 0) {
    console.log('No ledger objects found on this account.');
    return;
  }

  console.log('--- Ledger Objects ---');
  for (const item of scan.items) {
    const tag = item.canAutoReclaim
      ? item.defaultSelected
        ? '[SAFE RECLAIM]'
        : '[OPT-IN]      '
      : '[PROTECTED]   ';
    const gain = item.reclaimableReserveXrp + item.reclaimablePrincipalXrp;
    const gainStr = gain > 0 ? ` (+${gain.toFixed(4)} XRP)` : '';
    console.log(`${tag} ${item.title}${gainStr}`);
    console.log(`               ${item.description}`);
    if (item.warning) {
      console.log(`               Warning: ${item.warning}`);
    }
  }
  console.log('');
}

function printPlanReport(plan: SweepPlan): void {
  console.log('');
  console.log('--- Sweep Plan ---');
  console.log(`Account:          ${plan.address} (${plan.network.toUpperCase()})`);
  console.log(`Transactions:     ${plan.transactions.length}`);
  console.log(`Gross Reclaimed:  +${plan.grossReclaimedXrp.toFixed(6)} XRP`);
  console.log(`Network Fees:     -${plan.estimatedNetworkFeesXrp.toFixed(6)} XRP`);
  console.log(`Net Reclaimed:    +${plan.netReclaimedXrp.toFixed(6)} XRP`);
  if (plan.tipXrp > 0) {
    console.log(
      `Maintainer Tip:   -${plan.tipXrp.toFixed(6)} XRP (${plan.tipPercent}% opt-in -> ${plan.tipAddress})`
    );
  } else {
    console.log('Maintainer Tip:   0 XRP (0%)');
  }
  console.log(`You Keep (Net):   +${plan.userNetAfterTipXrp.toFixed(6)} XRP`);
  console.log('');

  for (const tx of plan.transactions) {
    const gain = tx.reclaimsXrp > 0 ? ` -> +${tx.reclaimsXrp.toFixed(4)} XRP` : '';
    console.log(`  ${tx.step}. [${tx.txJson.TransactionType}] ${tx.label}${gain}`);
  }
  console.log('');
}

async function promptLine(question: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

async function promptMaskedSecret(question: string): Promise<string> {
  if (!process.stdin.isTTY) {
    return promptLine(question);
  }
  return new Promise((resolve) => {
    process.stdout.write(question);
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    let secret = '';
    const onData = (ch: string) => {
      if (ch === '\r' || ch === '\n' || ch === '\u0004') {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener('data', onData);
        process.stdout.write('\n');
        resolve(secret.trim());
      } else if (ch === '\u0003') {
        stdin.setRawMode(false);
        process.stdout.write('\nAborted.\n');
        process.exit(1);
      } else if (ch === '\u007f' || ch === '\b') {
        if (secret.length > 0) {
          secret = secret.slice(0, -1);
          process.stdout.write('\b \b');
        }
      } else {
        secret += ch;
        process.stdout.write('*');
      }
    };
    stdin.on('data', onData);
  });
}

const program = new Command();

program
  .name(APP_NAME)
  .description(
    'Open-source, cross-platform XRPL Reserve & Dust Sweeper — reclaim trapped XRP reserves safely.'
  )
  .version(APP_VERSION);

program
  .command('scan <address>')
  .description('Read-only scan of an XRPL account for trapped owner reserves and dust')
  .option('-n, --network <network>', 'XRPL network (mainnet | testnet | devnet)', 'mainnet')
  .option('--rpc <url>', 'Custom XRPL WebSocket RPC URL')
  .option('--json', 'Output raw JSON report', false)
  .action(async (address: string, opts: { network: string; rpc?: string; json: boolean }) => {
    const network = parseNetwork(opts.network);
    const scan = await scanAccount(address, { network, customUrl: opts.rpc });
    if (opts.json) {
      console.log(JSON.stringify(scan, null, 2));
    } else {
      printScanReport(scan);
    }
  });

program
  .command('plan <address>')
  .description('Build an auditable unsigned sweep plan (tx_json bundle)')
  .option('-n, --network <network>', 'XRPL network (mainnet | testnet | devnet)', 'mainnet')
  .option('--rpc <url>', 'Custom XRPL WebSocket RPC URL')
  .option('--tip <percent>', 'Optional maintainer tip % (0 to 10)', String(DEFAULT_TIP_PERCENT))
  .option('--include-offers', 'Include open DEX offers', false)
  .option('--include-dust', 'Include non-zero dust trustlines (returns dust to issuer)', false)
  .option('-o, --out <file>', 'Write unsigned sweep plan JSON to a file')
  .action(
    async (
      address: string,
      opts: {
        network: string;
        rpc?: string;
        tip: string;
        includeOffers: boolean;
        includeDust: boolean;
        out?: string;
      }
    ) => {
      const network = parseNetwork(opts.network);
      const scan = await scanAccount(address, { network, customUrl: opts.rpc });
      const plan = buildSweepPlan(scan, {
        tipPercent: Number(opts.tip),
        includeOpenOffers: opts.includeOffers,
        includeDust: opts.includeDust
      });

      printPlanReport(plan);

      if (opts.out) {
        fs.writeFileSync(opts.out, JSON.stringify(plan, null, 2), 'utf8');
        console.log(`Unsigned sweep plan saved to ${opts.out}`);
      }
    }
  );

program
  .command('execute <address>')
  .description('Execute a reserve sweep (defaults to dry-run unless --live is passed)')
  .option('-n, --network <network>', 'XRPL network (mainnet | testnet | devnet)', 'mainnet')
  .option('--rpc <url>', 'Custom XRPL WebSocket RPC URL')
  .option('--tip <percent>', 'Optional maintainer tip % (0 to 10)', String(DEFAULT_TIP_PERCENT))
  .option('--include-offers', 'Include open DEX offers', false)
  .option('--include-dust', 'Include non-zero dust trustlines (returns dust to issuer)', false)
  .option('--live', 'Actually sign and broadcast transactions (prompts securely for seed)', false)
  .action(
    async (
      address: string,
      opts: {
        network: string;
        rpc?: string;
        tip: string;
        includeOffers: boolean;
        includeDust: boolean;
        live: boolean;
      }
    ) => {
      const network = parseNetwork(opts.network);
      const scan = await scanAccount(address, { network, customUrl: opts.rpc });
      const plan = buildSweepPlan(scan, {
        tipPercent: Number(opts.tip),
        includeOpenOffers: opts.includeOffers,
        includeDust: opts.includeDust
      });

      printPlanReport(plan);

      if (plan.transactions.length === 0) {
        console.log('Nothing selected to sweep. Exiting.');
        return;
      }

      if (!opts.live) {
        console.log('Dry-run mode (no transactions signed). Pass --live to execute.');
        return;
      }

      if (network === 'mainnet') {
        console.log('*** WARNING: MAINNET LIVE EXECUTION ***');
        const confirm = await promptLine('Type SWEEP to confirm Mainnet broadcast: ');
        if (confirm !== 'SWEEP') {
          console.log('Aborted by user.');
          return;
        }
      }

      const secret = await promptMaskedSecret(
        'Enter wallet seed (s...) or mnemonic (kept strictly in memory): '
      );

      console.log('');
      const result = await executeSweepPlan(plan, {
        secret,
        dryRun: false,
        customUrl: opts.rpc,
        onStep: (step) => {
          const icon =
            step.status === 'success'
              ? '[OK]  '
              : step.status === 'skipped'
                ? '[SKIP]'
                : '[FAIL]';
          console.log(
            `${icon} Step ${step.step}: ${step.label}${step.txHash ? ` (${step.txHash})` : ''}${step.error ? ` — ${step.error}` : ''}`
          );
        }
      });

      console.log('');
      console.log(
        `Done. Succeeded: ${result.succeededCount}, Failed: ${result.failedCount}.`
      );
      console.log(`Optional donations address: ${MAINTAINER_TIP_ADDRESS}`);
    }
  );

program
  .command('ui')
  .description('Launch the local-first, loopback-only (127.0.0.1) Web UI')
  .option('-p, --port <port>', 'Local port to bind on 127.0.0.1', '4173')
  .option('--no-open', 'Do not automatically open the browser')
  .action(async (opts: { port: string; open: boolean }) => {
    const port = Number(opts.port) || 4173;
    const { url } = await startLocalServer({ port });
    console.log(`${APP_NAME} v${APP_VERSION} local UI running at ${url} (loopback only)`);
    console.log('Press Ctrl+C to stop.');
    if (opts.open) {
      openBrowser(url);
    }
  });

program.parseAsync(process.argv).catch((err) => {
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
