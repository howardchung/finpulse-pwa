import type { AppState, SyncedState, UserState } from '../types';
import { createDemoState } from './demoData';
import { syncDefaultCategories } from './categories';
import { buildNetWorthSeries, computeMonthlyCashFlow } from './analytics';
import {
  isGitHubConfigured,
  pullGitHubJson,
  pushGitHubSummaryFile,
  pushGitHubUserState,
  USER_DATA_FILE,
} from './githubClient';
import {
  composeAppState,
  createDefaultUserState,
  extractCategoryOverrides,
  extractUserState,
  mergeSyncedStates,
  resolveSyncedOwners,
  splitPendingTransactions,
  summaryFileForOwner,
  syncedFileForOwner,
  type OwnerSyncedPart,
} from './stateSplit';
import { buildOwnerSummaryFromAppState } from './summary';
import {
  applyTransactionSplits,
  expandTransactionSplits,
  extractTransactionSplits,
} from './splits';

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
    parsed.categories = syncDefaultCategories(parsed.categories);
    parsed.rules = Array.isArray(parsed.rules) ? parsed.rules : [];
    // Migrate any pending entries still intermixed in `transactions` (states
    // saved before the split) into the separate pending list.
    const split = splitPendingTransactions(
      Array.isArray(parsed.transactions) ? parsed.transactions : [],
      Array.isArray(parsed.pendingTransactions) ? parsed.pendingTransactions : []
    );
    parsed.transactions = split.transactions;
    parsed.pendingTransactions = split.pendingTransactions;
    if (!parsed.categoryOverrides) {
      parsed.categoryOverrides = extractCategoryOverrides(parsed);
    }
    parsed.transactionSplits = extractTransactionSplits(parsed);
    parsed.transactions = applyTransactionSplits(parsed.transactions, parsed.transactionSplits);
    parsed.pendingTransactions = applyTransactionSplits(
      parsed.pendingTransactions,
      parsed.transactionSplits
    );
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

export interface ServerStateResult {
  exists: boolean;
  state: AppState | null;
  revision?: number;
  /**
   * Change-detection fingerprint for the synced files (not a single file's
   * revision): the sum of the per-owner `synced-<owner>.json` revisions.
   * Any owner's file being bumped by the daily refresh changes the sum.
   */
  syncedRevision?: number;
}

const EMPTY_SYNCED_STATE: SyncedState = {
  version: 1,
  demoMode: false,
  lastSyncedAt: null,
  syncErrors: [],
  accounts: [],
  transactions: [],
  pendingTransactions: [],
  snapshots: [],
};

export async function fetchServerState(): Promise<ServerStateResult> {
  if (!isGitHubConfigured()) {
    throw new Error('GitHub sync not configured');
  }

  // user.json first: it owns account ownership (accountOverrides/manualAccounts)
  // and the owner list that determines which per-owner synced files exist.
  const userPull = await pullGitHubJson<UserState>(USER_DATA_FILE);
  const userData: UserState | null = userPull?.data ?? null;
  const effectiveUser: UserState = userData ?? createDefaultUserState();

  const owners = resolveSyncedOwners(effectiveUser);
  const partPulls = await Promise.all(
    owners.map((owner) => pullGitHubJson<SyncedState>(syncedFileForOwner(owner, owners)))
  );
  const parts: OwnerSyncedPart[] = owners.flatMap((owner, i) =>
    partPulls[i]?.data ? [{ owner, state: partPulls[i]!.data }] : []
  );

  let effectiveSynced: SyncedState;
  let syncedRevision: number;
  if (parts.length > 0) {
    effectiveSynced = mergeSyncedStates(parts);
    syncedRevision = parts.reduce(
      (sum, part) => sum + (typeof part.state.revision === 'number' ? part.state.revision : 0),
      0
    );
  } else {
    // No per-owner synced files (fresh deployment): compose from user.json
    // alone over an empty synced state, unless user.json is missing too.
    if (!userData) {
      return { exists: false, state: null };
    }
    effectiveSynced = EMPTY_SYNCED_STATE;
    syncedRevision = 0;
  }

  const composed = composeAppState(effectiveSynced, effectiveUser);
  return {
    exists: true,
    state: composed,
    revision: typeof userPull?.data?.revision === 'number' ? userPull.data.revision : 0,
    syncedRevision,
  };
}

export async function saveServerState(
  state: AppState,
  baseRevision?: number
): Promise<{ ok: boolean; merged: boolean; revision: number; state?: AppState }> {
  const result = await pushGitHubUserState(extractUserState(state), baseRevision);

  // Best-effort refresh of per-owner pre-composed summary files (e.g.
  // `summary-casey.json`) so standalone PWAs immediately reflect category
  // overrides, rules, splits, and account changes without waiting for the
  // next daily GitHub Actions refresh.
  if (!state.demoMode) {
    const owners = resolveSyncedOwners(state);
    await Promise.allSettled(
      owners.map((owner) => {
        const summary = buildOwnerSummaryFromAppState(state, owner);
        return pushGitHubSummaryFile(summaryFileForOwner(owner), summary, owner);
      })
    );
  }

  return result;
}

export async function fetchSp500YtdFromGitHub<T = unknown>(): Promise<T> {
  if (!isGitHubConfigured()) {
    throw new Error('Configure your GitHub token in Sync Settings to load S&P 500 YTD data.');
  }
  const pulled = await pullGitHubJson<T>('sp500-ytd.json');
  if (!pulled?.data) {
    throw new Error('No sp500-ytd.json found yet in the data repository. Run the daily GitHub Actions workflow.');
  }
  return pulled.data;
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
  const headers = ['Date', 'Account', 'Merchant', 'Description', 'Category', 'Amount', 'Pending', 'Split'];
  // Export posted and pending transactions together (the Pending column
  // distinguishes them), newest first. Split transactions are expanded so
  // each split part appears with its own category and amount.
  const allTxs = expandTransactionSplits([
    ...(state.transactions || []),
    ...(state.pendingTransactions || []),
  ]).sort((a, b) => b.timestamp - a.timestamp);
  const rows = allTxs.map((t) => [
    t.date,
    t.accountName,
    t.merchant,
    t.description,
    catMap.get(t.categoryId) || t.categoryId,
    t.amount.toFixed(2),
    t.pending ? 'Yes' : 'No',
    t.parentTransactionId ? 'Yes' : 'No',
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
  const series = buildNetWorthSeries(state.snapshots, 12);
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
  const merged: AppState = {
    ...base,
    ...parsed,
    // Keep existing SimpleFIN Access URL unless backup explicitly includes one
    accessUrl: parsed.accessUrl || currentAccessUrl,
    rules: Array.isArray(parsed.rules) ? parsed.rules : [],
    snapshots: Array.isArray(parsed.snapshots) ? parsed.snapshots : [],
    syncErrors: [],
    taxConfig: { ...base.taxConfig, ...(parsed.taxConfig || {}) },
    propertyValues: parsed.propertyValues || {},
  };
  // Normalize the posted/pending split for backups saved before it existed.
  const split = splitPendingTransactions(
    merged.transactions || [],
    Array.isArray(parsed.pendingTransactions) ? parsed.pendingTransactions : []
  );
  merged.transactions = split.transactions;
  merged.pendingTransactions = split.pendingTransactions;
  merged.categoryOverrides = extractCategoryOverrides(merged);
  merged.transactionSplits = extractTransactionSplits(merged);
  merged.transactions = applyTransactionSplits(merged.transactions, merged.transactionSplits);
  merged.pendingTransactions = applyTransactionSplits(
    merged.pendingTransactions,
    merged.transactionSplits
  );
  return merged;
}
