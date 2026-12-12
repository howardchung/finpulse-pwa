import type {
  Account,
  AccountOverride,
  AppState,
  Category,
  CategoryRule,
  NetWorthSnapshot,
  SyncedState,
  TaxConfig,
  Transaction,
  UserState,
} from '../types';
import { DEFAULT_CATEGORIES, matchCategory } from './categories';
import { DEFAULT_TAX_CONFIG } from './tax';
import { applyPropertyValuation } from './property';

/**
 * Extracts a `txId -> categoryId` map from `state.categoryOverrides` plus any
 * legacy inline `tx.manualCategory === true` flags on transactions.
 */
/**
 * Partitions transactions into posted and pending lists. Any transaction with
 * `pending === true` (including legacy pending entries intermixed inside a
 * plain `transactions` array) goes to the pending list. On an id collision a
 * posted entry wins over a pending one. Both lists are sorted newest-first
 * and the `pending` flag is normalized on every entry.
 */
export function splitPendingTransactions(
  transactions: Transaction[] = [],
  pendingTransactions: Transaction[] = []
): { transactions: Transaction[]; pendingTransactions: Transaction[] } {
  const posted = new Map<string, Transaction>();
  for (const tx of transactions) {
    if (!tx?.pending) posted.set(tx.id, { ...tx, pending: false });
  }
  const pending = new Map<string, Transaction>();
  for (const tx of transactions) {
    if (tx?.pending) pending.set(tx.id, { ...tx, pending: true });
  }
  for (const tx of pendingTransactions) {
    if (tx) pending.set(tx.id, { ...tx, pending: true });
  }
  for (const id of posted.keys()) pending.delete(id);

  const byNewest = (a: Transaction, b: Transaction) => b.timestamp - a.timestamp;
  return {
    transactions: Array.from(posted.values()).sort(byNewest),
    pendingTransactions: Array.from(pending.values()).sort(byNewest),
  };
}

export function extractCategoryOverrides(
  state: Pick<AppState, 'transactions' | 'categoryOverrides'> & {
    pendingTransactions?: Transaction[];
  }
): Record<string, string> {
  const overrides: Record<string, string> = {};
  for (const tx of [...(state.transactions || []), ...(state.pendingTransactions || [])]) {
    if (tx.manualCategory && tx.categoryId) {
      overrides[tx.id] = tx.categoryId;
    }
  }
  if (state.categoryOverrides) {
    for (const [txId, categoryId] of Object.entries(state.categoryOverrides)) {
      if (txId && categoryId) {
        overrides[txId] = categoryId;
      }
    }
  }
  return overrides;
}

/**
 * Pure categorization replay: applies manual overrides first, otherwise runs
 * user rules + default rules via `matchCategory`.
 */
export function replayCategorization(
  transactions: Transaction[],
  rules: CategoryRule[],
  categoryOverrides: Record<string, string>
): Transaction[] {
  return transactions.map((tx) => {
    const override = categoryOverrides[tx.id];
    if (override) {
      if (tx.categoryId === override && tx.manualCategory === true) return tx;
      return { ...tx, categoryId: override, manualCategory: true };
    }
    const matched = matchCategory(tx, rules);
    if (tx.categoryId === matched && !tx.manualCategory) return tx;
    const next: Transaction = { ...tx, categoryId: matched };
    delete next.manualCategory;
    return next;
  });
}

export function createDefaultUserState(): UserState {
  return {
    version: 1,
    categories: DEFAULT_CATEGORIES,
    rules: [],
    categoryOverrides: {},
    accountOverrides: {},
    manualAccounts: [],
    manualSnapshots: [],
    taxConfig: { ...DEFAULT_TAX_CONFIG },
    taxConfigs: {},
    categoryBudgets: {},
  };
}

/**
 * Extracts the user-authored subset (`user.json`) from a full `AppState`.
 */
export function extractUserState(state: AppState): UserState {
  const manualAccounts = (state.accounts || []).filter((a) => a.isManual);
  const accountOverrides: Record<string, AccountOverride> = {};
  for (const acc of state.accounts || []) {
    if (!acc.isManual) {
      accountOverrides[acc.id] = {
        type: acc.type,
        owner: acc.owner || 'Howard',
      };
    }
  }

  const manualSnapshots = (state.snapshots || []).filter((s) => s.source === 'manual');

  return {
    version: state.version || 1,
    backgroundSyncEnabled: state.backgroundSyncEnabled,
    owners: state.owners,
    categories: Array.isArray(state.categories) && state.categories.length > 0
      ? state.categories
      : DEFAULT_CATEGORIES,
    rules: Array.isArray(state.rules) ? state.rules : [],
    categoryOverrides: extractCategoryOverrides(state),
    accountOverrides,
    manualAccounts,
    manualSnapshots,
    investmentYtdStartBalance: state.investmentYtdStartBalance,
    investmentYtdContributions: state.investmentYtdContributions,
    taxConfig: { ...DEFAULT_TAX_CONFIG, ...(state.taxConfig || {}) },
    taxConfigs: state.taxConfigs || {},
    categoryBudgets: state.categoryBudgets || {},
    projectionConfig: state.projectionConfig,
    projectionConfigs: state.projectionConfigs || {},
  };
}

/**
 * Extracts the SimpleFIN-synced subset (`synced.json`) from a full `AppState`.
 */
export function extractSyncedState(state: AppState): SyncedState {
  const syncedAccounts = (state.accounts || []).filter((a) => !a.isManual);
  const syncedSnapshots = (state.snapshots || []).filter((s) => s.source !== 'manual');
  // Pending transactions are filtered out of the main list saved to
  // synced.json and stored in their own `pendingTransactions` list. Legacy
  // pending entries intermixed in `state.transactions` are migrated too.
  const { transactions: posted, pendingTransactions } = splitPendingTransactions(
    state.transactions || [],
    state.pendingTransactions || []
  );
  const clean = (tx: Transaction): Transaction => {
    const copy: Transaction = { ...tx };
    delete copy.manualCategory;
    return copy;
  };

  return {
    version: state.version || 1,
    demoMode: Boolean(state.demoMode),
    lastSyncedAt: state.lastSyncedAt ?? null,
    syncErrors: Array.isArray(state.syncErrors) ? state.syncErrors : [],
    accounts: syncedAccounts,
    transactions: posted.map(clean),
    pendingTransactions: pendingTransactions.map(clean),
    snapshots: syncedSnapshots,
    propertyValues: state.propertyValues || {},
  };
}

/**
 * Composes the live `AppState` by replaying `UserState` (`user.json`) over
 * `SyncedState` (`synced.json`).
 */
export function composeAppState(
  synced: SyncedState,
  user: UserState,
  accessUrl = ''
): AppState {
  const categoryOverrides = user.categoryOverrides || {};
  const accountOverrides = user.accountOverrides || {};
  const rules = Array.isArray(user.rules) ? user.rules : [];
  const categories =
    Array.isArray(user.categories) && user.categories.length > 0
      ? user.categories
      : DEFAULT_CATEGORIES;

  // Overlay user account types & owners onto synced accounts, then append manual accounts
  const syncedAccounts: Account[] = (synced.accounts || [])
    .filter((a) => !a.isManual)
    .map((acc) => {
      const ov = accountOverrides[acc.id];
      return {
        ...acc,
        type: ov?.type || acc.type,
        owner: ov?.owner || acc.owner || 'Howard',
        isManual: false,
      };
    });

  const manualAccounts: Account[] = (user.manualAccounts || []).map((acc) => {
    const valuation = (synced.propertyValues || {})[acc.id];
    const valued = valuation ? applyPropertyValuation(acc, valuation) : acc;
    return { ...valued, isManual: true };
  });
  const accounts = [...syncedAccounts, ...manualAccounts];

  // Replay category overrides & rules onto synced transactions. Legacy
  // synced.json files may still carry pending entries inside `transactions`;
  // splitPendingTransactions migrates them into the separate pending list so
  // `transactions` (and therefore every total) only ever holds posted entries.
  const { transactions: postedTxs, pendingTransactions: pendingTxs } =
    splitPendingTransactions(synced.transactions || [], synced.pendingTransactions || []);
  const transactions = replayCategorization(postedTxs, rules, categoryOverrides).sort(
    (a, b) => b.timestamp - a.timestamp
  );
  const pendingTransactions = replayCategorization(
    pendingTxs,
    rules,
    categoryOverrides
  ).sort((a, b) => b.timestamp - a.timestamp);

  // Merge synced + manual net worth snapshots (manual wins on same
  // date+owner; snapshots are recorded per owner, household ones have none)
  const snapMap = new Map<string, NetWorthSnapshot>();
  for (const s of synced.snapshots || []) {
    snapMap.set(`${s.date}|${s.owner ?? ''}`, s);
  }
  for (const s of user.manualSnapshots || []) {
    snapMap.set(`${s.date}|${s.owner ?? ''}`, s);
  }
  const snapshots = Array.from(snapMap.values()).sort(
    (a, b) => a.date.localeCompare(b.date) || (a.owner ?? '').localeCompare(b.owner ?? '')
  );

  return {
    version: Math.max(synced.version || 1, user.version || 1),
    accessUrl,
    demoMode: Boolean(synced.demoMode),
    backgroundSyncEnabled: user.backgroundSyncEnabled,
    lastSyncedAt: synced.lastSyncedAt ?? null,
    syncErrors: Array.isArray(synced.syncErrors) ? synced.syncErrors : [],
    accounts,
    owners: user.owners,
    transactions,
    pendingTransactions,
    categories,
    rules,
    categoryOverrides,
    snapshots,
    investmentYtdStartBalance: user.investmentYtdStartBalance,
    investmentYtdContributions: user.investmentYtdContributions,
    taxConfig: { ...DEFAULT_TAX_CONFIG, ...(user.taxConfig || {}) },
    taxConfigs: user.taxConfigs || {},
    categoryBudgets: user.categoryBudgets || {},
    projectionConfig: user.projectionConfig,
    projectionConfigs: user.projectionConfigs || {},
    propertyValues: synced.propertyValues || {},
  };
}

/**
 * Resolves the tax config for a given owner, falling back to the shared/global
 * config for new owners and the "All" view.
 */
export function getOwnerTaxConfig(
  state: Pick<AppState, 'taxConfig' | 'taxConfigs'>,
  owner: string
): TaxConfig {
  if (owner === 'All') return state.taxConfig;
  return state.taxConfigs?.[owner] ?? state.taxConfig;
}

/**
 * Resolves the Future Net Worth projection assumptions for a given owner,
 * falling back to the shared config for "All" (or owners without their own).
 */
export function getOwnerProjectionConfig(
  state: Pick<AppState, 'projectionConfig' | 'projectionConfigs'>,
  owner: string
): AppState['projectionConfig'] {
  if (owner === 'All') return state.projectionConfig;
  return state.projectionConfigs?.[owner] ?? state.projectionConfig;
}

/**
 * Overlays a specific owner's category budgets onto the shared category list.
 * Categories without an owner-specific entry keep their shared `monthlyBudget`;
 * a stored `null` means the owner explicitly cleared the budget.
 */
export function applyOwnerCategoryBudgets(
  categories: Category[],
  categoryBudgets: AppState['categoryBudgets'],
  owner: string
): Category[] {
  if (owner === 'All') return categories;
  const budgets = categoryBudgets?.[owner];
  if (!budgets) return categories;
  return categories.map((cat) => {
    if (!Object.prototype.hasOwnProperty.call(budgets, cat.id)) return cat;
    return { ...cat, monthlyBudget: budgets[cat.id] ?? undefined };
  });
}
