import { Wallet, type SubmittableTransaction } from 'xrpl';
import { EXPLORER_TX_URLS, MAX_SAFE_FEE_DROPS } from './constants.js';
import type { ExecutionResult, ExecutionStepResult, SweepPlan } from './types.js';
import { connectXrpl, disconnectXrpl } from './xrplClient.js';

export interface ExecuteSweepOptions {
  /** Family seed (s...) or BIP-39 mnemonic. Kept strictly in-memory, never logged or saved. */
  secret?: string;
  /** When true, no transactions are signed or broadcast. */
  dryRun?: boolean;
  /** Optional custom XRPL WebSocket endpoint. */
  customUrl?: string;
  /** Progress callback for streaming UI/CLI updates. */
  onStep?: (stepResult: ExecutionStepResult) => void;
}

/**
 * Derive an ephemeral in-memory XRPL Wallet from a seed or mnemonic.
 */
function walletFromSecret(secret: string): Wallet {
  const trimmed = secret.trim();
  if (trimmed.includes(' ')) {
    return Wallet.fromMnemonic(trimmed);
  }
  return Wallet.fromSeed(trimmed);
}

/**
 * Execute a SweepPlan either in Dry-Run mode or by signing & submitting locally.
 * Pre-flight checks enforce address match and safe fee caps.
 */
export async function executeSweepPlan(
  plan: SweepPlan,
  options: ExecuteSweepOptions = {}
): Promise<ExecutionResult> {
  const startedAt = new Date().toISOString();
  const dryRun = options.dryRun ?? !options.secret;

  if (dryRun) {
    const steps: ExecutionStepResult[] = plan.transactions.map((tx) => {
      const stepRes: ExecutionStepResult = {
        step: tx.step,
        kind: tx.kind,
        label: tx.label,
        status: 'dry_run'
      };
      options.onStep?.(stepRes);
      return stepRes;
    });

    return {
      address: plan.address,
      network: plan.network,
      dryRun: true,
      startedAt,
      finishedAt: new Date().toISOString(),
      succeededCount: 0,
      failedCount: 0,
      steps,
      plan
    };
  }

  if (!options.secret) {
    throw new Error('A wallet seed or mnemonic is required to execute a non-dry-run sweep.');
  }

  const wallet = walletFromSecret(options.secret);
  if (wallet.classicAddress !== plan.address) {
    throw new Error(
      `Secret derives ${wallet.classicAddress}, which does not match plan account ${plan.address}. Aborting for safety.`
    );
  }

  const { client } = await connectXrpl(plan.network, options.customUrl);
  const steps: ExecutionStepResult[] = [];
  let succeededCount = 0;
  let failedCount = 0;
  const explorerBase = EXPLORER_TX_URLS[plan.network];

  try {
    for (const planned of plan.transactions) {
      // Skip maintainer tip automatically if all earlier cleanup steps failed
      if (planned.kind === 'maintainer_tip' && succeededCount === 0) {
        const skipped: ExecutionStepResult = {
          step: planned.step,
          kind: planned.kind,
          label: planned.label,
          status: 'skipped',
          error: 'Skipped tip because no prior cleanup transactions succeeded.'
        };
        steps.push(skipped);
        options.onStep?.(skipped);
        continue;
      }

      try {
        const rawTx = { ...planned.txJson } as unknown as SubmittableTransaction;
        const prepared = await client.autofill(rawTx);
        const preparedFee = Number(prepared.Fee ?? '0');
        const maxAllowedFee =
          planned.kind === 'account_delete' ? 2_000_000 : MAX_SAFE_FEE_DROPS;

        if (preparedFee > maxAllowedFee) {
          throw new Error(
            `Network fee (${preparedFee} drops) exceeds safety cap (${maxAllowedFee} drops).`
          );
        }

        const signed = wallet.sign(prepared);
        const submitted = await client.submitAndWait(signed.tx_blob);
        const meta = submitted.result.meta;
        const engineResult =
          typeof meta === 'object' && meta !== null && 'TransactionResult' in meta
            ? String((meta as { TransactionResult?: string }).TransactionResult)
            : 'UNKNOWN';

        const ok = engineResult === 'tesSUCCESS';
        if (ok) succeededCount++;
        else failedCount++;

        const stepRes: ExecutionStepResult = {
          step: planned.step,
          kind: planned.kind,
          label: planned.label,
          status: ok ? 'success' : 'failed',
          txHash: signed.hash,
          explorerUrl: `${explorerBase}${signed.hash}`,
          engineResult,
          error: ok ? undefined : `Ledger returned ${engineResult}`
        };
        steps.push(stepRes);
        options.onStep?.(stepRes);
      } catch (err) {
        failedCount++;
        const stepRes: ExecutionStepResult = {
          step: planned.step,
          kind: planned.kind,
          label: planned.label,
          status: 'failed',
          error: err instanceof Error ? err.message : String(err)
        };
        steps.push(stepRes);
        options.onStep?.(stepRes);
      }
    }
  } finally {
    await disconnectXrpl(client);
  }

  return {
    address: plan.address,
    network: plan.network,
    dryRun: false,
    startedAt,
    finishedAt: new Date().toISOString(),
    succeededCount,
    failedCount,
    steps,
    plan
  };
}
