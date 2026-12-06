import type { AppState } from '../types';
import { createDemoState } from './demoData';
import { buildNetWorthSeries, computeMonthlyCashFlow } from './analytics';

const STORAGE_KEY = 'finpulse_pwa_state_v1';

export function loadAppState(): AppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return createDemoState();
    }
    const parsed = JSON.parse(raw) as AppState;
    if (!parsed || !Array.isArray(parsed.accounts) || !Array.isArray(parsed.categories)) {
      return createDemoState();
    }
    return parsed;
  } catch {
    return createDemoState();
  }
}

export function saveAppState(state: AppState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export async function fetchServerState(): Promise<{
  exists: boolean;
  state: AppState | null;
  revision?: number;
}> {
  const res = await fetch('/api/state', {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Failed to load server state (HTTP ${res.status})`);
  }
  return (await res.json()) as {
    exists: boolean;
    state: AppState | null;
    revision?: number;
  };
}

export async function saveServerState(
  state: AppState,
  baseRevision?: number
): Promise<{ ok: boolean; merged: boolean; revision: number; state?: AppState }> {
  const res = await fetch('/api/state', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state, baseRevision }),
  });
  if (!res.ok) {
    throw new Error(`Failed to save server state (HTTP ${res.status})`);
  }
  return (await res.json()) as {
    ok: boolean;
    merged: boolean;
    revision: number;
    state?: AppState;
  };
}

function downloadFile(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function escapeCsv(val: string | number | undefined | null): string {
  const str = String(val ?? '');
  return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

function toCsv(headers: string[], rows: Array<Array<string | number | undefined | null>>): string {
  return [headers, ...rows].map((row) => row.map(escapeCsv).join(',')).join('\n');
}

function todayStamp(): string {
  return new Date().toISOString().slice(0, 10);
}

export function exportStateAsJson(state: AppState): void {
  // Never export SimpleFIN credentials in plaintext backup
  const safeCopy = { ...state, accessUrl: '' };
  downloadFile(
    JSON.stringify(safeCopy, null, 2),
    `finpulse-backup-${todayStamp()}.json`,
    'application/json'
  );
}

export function exportTransactionsAsCsv(state: AppState): void {
  const catMap = new Map(state.categories.map((c) => [c.id, c.name]));
  const headers = ['Date', 'Account', 'Merchant', 'Description', 'Category', 'Amount', 'Pending'];
  const rows = state.transactions.map((t) => [
    t.date,
    t.accountName,
    t.merchant,
    t.description,
    catMap.get(t.categoryId) || t.categoryId,
    t.amount.toFixed(2),
    t.pending ? 'Yes' : 'No',
  ]);
  downloadFile(
    toCsv(headers, rows),
    `finpulse-transactions-${todayStamp()}.csv`,
    'text/csv;charset=utf-8;'
  );
}

export function exportAccountsAsCsv(state: AppState): void {
  const headers = [
    'Name',
    'Institution',
    'Type',
    'Balance',
    'Currency',
    'Manual',
    'Property PIN',
    'Land Value',
    'Building Value',
  ];
  const rows = state.accounts.map((a) => [
    a.name,
    a.institution,
    a.type,
    a.balance.toFixed(2),
    a.currency,
    a.isManual ? 'Yes' : 'No',
    a.propertyMeta?.pin || '',
    a.propertyMeta?.landValue !== undefined ? a.propertyMeta.landValue.toFixed(2) : '',
    a.propertyMeta?.improvementValue !== undefined
      ? a.propertyMeta.improvementValue.toFixed(2)
      : '',
  ]);
  downloadFile(
    toCsv(headers, rows),
    `finpulse-accounts-${todayStamp()}.csv`,
    'text/csv;charset=utf-8;'
  );
}

export function exportNetWorthAsCsv(state: AppState): void {
  const series = buildNetWorthSeries(state.accounts, state.transactions, state.snapshots, 12);
  const headers = ['Date', 'Assets', 'Liabilities', 'Net Worth', 'Source'];
  const rows = series.map((s) => [
    s.date,
    s.assets.toFixed(2),
    s.liabilities.toFixed(2),
    s.netWorth.toFixed(2),
    s.source,
  ]);
  downloadFile(
    toCsv(headers, rows),
    `finpulse-net-worth-${todayStamp()}.csv`,
    'text/csv;charset=utf-8;'
  );
}

export function exportMonthlyCashFlowAsCsv(state: AppState): void {
  const series = computeMonthlyCashFlow(state.transactions, state.categories, 12);
  const headers = ['Month', 'Income', 'Spend', 'Net Cash Flow', 'Savings Rate (%)'];
  const rows = series.map((m) => [
    m.month,
    m.income.toFixed(2),
    m.spend.toFixed(2),
    m.net.toFixed(2),
    m.savingsRate.toFixed(1),
  ]);
  downloadFile(
    toCsv(headers, rows),
    `finpulse-monthly-cash-flow-${todayStamp()}.csv`,
    'text/csv;charset=utf-8;'
  );
}

export function parseImportedState(rawJson: string, currentAccessUrl: string): AppState {
  const parsed = JSON.parse(rawJson) as Partial<AppState>;
  if (
    !parsed ||
    !Array.isArray(parsed.accounts) ||
    !Array.isArray(parsed.transactions) ||
    !Array.isArray(parsed.categories)
  ) {
    throw new Error('Invalid FinPulse backup file. Expected accounts, transactions, and categories.');
  }
  const base = createDemoState();
  return {
    ...base,
    ...parsed,
    // Keep existing SimpleFIN Access URL unless backup explicitly includes one
    accessUrl: parsed.accessUrl || currentAccessUrl,
    rules: Array.isArray(parsed.rules) ? parsed.rules : [],
    snapshots: Array.isArray(parsed.snapshots) ? parsed.snapshots : [],
    syncErrors: [],
    taxConfig: { ...base.taxConfig, ...(parsed.taxConfig || {}) },
  };
}
