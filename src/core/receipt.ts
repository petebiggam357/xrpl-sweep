import type { ExecutionResult } from './types.js';

function csvEscape(value: string | number | undefined): string {
  if (value === undefined || value === null) return '';
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Export an ExecutionResult as an RFC-4180 CSV audit receipt suitable for
 * accounting, tax tools, or personal recordkeeping.
 */
export function executionResultToCsv(result: ExecutionResult): string {
  const header = [
    'TimestampUTC',
    'Network',
    'Account',
    'Step',
    'Kind',
    'TransactionType',
    'Label',
    'Status',
    'EngineResult',
    'ReclaimedXRP',
    'EstimatedFeeXRP',
    'TxHash',
    'ExplorerURL',
    'Error'
  ].join(',');

  const rows = result.steps.map((step) => {
    const planned = result.plan.transactions.find((t) => t.step === step.step);
    return [
      csvEscape(result.finishedAt),
      csvEscape(result.network),
      csvEscape(result.address),
      csvEscape(step.step),
      csvEscape(step.kind),
      csvEscape(planned ? String(planned.txJson.TransactionType ?? '') : ''),
      csvEscape(step.label),
      csvEscape(step.status),
      csvEscape(step.engineResult),
      csvEscape(planned ? planned.reclaimsXrp.toFixed(6) : '0.000000'),
      csvEscape(planned ? planned.estimatedFeeXrp.toFixed(6) : '0.000000'),
      csvEscape(step.txHash),
      csvEscape(step.explorerUrl),
      csvEscape(step.error)
    ].join(',');
  });

  return [header, ...rows].join('\n');
}
