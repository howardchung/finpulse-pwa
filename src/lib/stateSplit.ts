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
import { DEFAULT_CATEGORIES, matchCategory, syncDefaultCategories } from './categories';
import { DEFAULT_TAX_CONFIG } from './tax';
import { applyPropertyValuation } from './property';
import { applyTransactionSplits, extractTransactionSplits, isTransactionSplit } from './splits';
import { inferAccountPretax } from './simplefin';

/**
 * The default user: always present, always first (hence the fallback owner
 * for anything without a recognized owner), with its own per-owner synced
 * file (`synced-default.json`). Additional/future owners must be listed
 * explicitly in `user.json`'s `owners` — see `resolveSyncedOwners`.
 */
export const DEFAULT_OWNER = 'Default';
export const DEFAULT_OWNERS = [DEFAULT_OWNER];

/** Lowercase, filename-safe slug for an owner name, e.g. "Alex Smith" -> "alex-smith". */
export function slugifyOwner(owner: string): string {
  const slug = owner
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'owner';
}

/** Stable filename for the default user's synced data, regardless of its display name. */
export const SYNCED_DEFAULT_FILE = 'synced-default.json';

/**
 * Per-owner synced data file on the GitHub `data` branch. The default user
 * (first in the resolved owners list) always uses the stable
 * `synced-default.json` filename so renaming the default user never moves
 * data between files; other owners use `synced-<slug>.json`. Without the
 * owners list this falls back to the slug form for the given owner.
 */
export function syncedFileForOwner(owner: string, owners?: readonly string[]): string {
  const defaultName = owners?.[0];
  if (defaultName && owner.trim().toLowerCase() === defaultName.trim().toLowerCase()) {
    return SYNCED_DEFAULT_FILE;
  }
  return `synced-${slugifyOwner(owner)}.json`;
}

/**
 * Stable per-owner pre-composed summary filename (e.g. `summary-casey.json`).
 * Always uses the owner's slug (never `summary-default.json`) so an external
 * PWA can fetch a single owner's summary in one authenticated GitHub API call
 * without first reading `user.json`.
 */
export function summaryFileForOwner(owner: string): string {
  return `summary-${slugifyOwner(owner)}.json`;
}

/**
 * Resolves the ordered owner list that gets per-owner synced files: the
 * default user first (it is the fallback owner for anything without a
 * recognized owner), then any additional owners explicitly listed in
 * `user.json`'s `owners`. Owners merely referenced by account overrides,
 * manual accounts, or legacy synced accounts/snapshots are intentionally
 * NOT discovered here; `normalizeSyncedOwner` maps such references to the
 * default owner. Account ownership itself lives only in `user.json` (see
 * `extractSyncedState`).
 */
/**
 * The effective default-user name: the persisted `defaultOwnerName` from
 * `user.json` when it is a usable name (non-empty, not the reserved "All"),
 * otherwise the built-in `DEFAULT_OWNER`.
 */
export function resolveDefaultOwnerName(
  user?: Pick<UserState, 'defaultOwnerName'> | null
): string {
  const trimmed = user?.defaultOwnerName?.trim();
  return trimmed && trimmed.toLowerCase() !== 'all' ? trimmed : DEFAULT_OWNER;
}

export function resolveSyncedOwners(
  user?: Pick<UserState, 'owners' | 'defaultOwnerName'> | null
): string[] {
  const seen = new Set<string>();
  const owners: string[] = [];
  const add = (owner?: string | null) => {
    const trimmed = owner?.trim();
    // De-duplicated case-insensitively (owner slugs are lowercased, so
    // "Alex"/"alex" would collide on the same synced file); "All" is the
    // reserved combined-view pseudo-owner, never a real user.
    if (!trimmed || trimmed.toLowerCase() === 'all') return;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      owners.push(trimmed);
    }
  };
  add(resolveDefaultOwnerName(user));
  (user?.owners || []).forEach(add);
  return owners;
}

/**
 * Normalizes a persisted `owners` list for `user.json`: trims entries, drops
 * empties and the reserved "All" pseudo-owner, and de-duplicates
 * case-insensitively (first spelling wins). The default user is not included
 * here — `resolveSyncedOwners` always adds it.
 */
export function normalizeOwners(
  owners?: Array<string | null | undefined> | null
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const owner of owners || []) {
    const trimmed = owner?.trim();
    if (!trimmed || trimmed.toLowerCase() === 'all') continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

/** Returns `owner` when it is one of the resolved owners, else the default (first) owner. */
export function normalizeSyncedOwner(
  owner: string | undefined | null,
  owners: readonly string[]
): string {
  const trimmed = owner?.trim();
  return trimmed && owners.includes(trimmed) ? trimmed : owners[0] || DEFAULT_OWNER;
}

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
 * user rules via `matchCategory`.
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

/**
 * Deletes manual category overrides for the given transaction IDs and replays
 * rule-based categorization for those transactions (both posted and pending),
 * leaving all other transactions untouched.
 */
export function clearCategoryOverrides(
  state: Pick<AppState, 'transactions' | 'pendingTransactions' | 'rules' | 'categoryOverrides'>,
  txIds: string[]
): {
  categoryOverrides: Record<string, string>;
  transactions: Transaction[];
  pendingTransactions: Transaction[];
} {
  const idSet = new Set(txIds);
  const nextOverrides = { ...extractCategoryOverrides(state) };
  for (const txId of idSet) {
    delete nextOverrides[txId];
  }
  const rules = state.rules || [];
  const replayTargeted = (list: Transaction[]) =>
    list.map((tx) => (idSet.has(tx.id) ? replayCategorization([tx], rules, nextOverrides)[0] : tx));
  return {
    categoryOverrides: nextOverrides,
    transactions: replayTargeted(state.transactions || []),
    pendingTransactions: replayTargeted(state.pendingTransactions || []),
  };
}

export interface RerunAutoCategorizationResult {
  transactions: Transaction[];
  pendingTransactions: Transaction[];
  categoryOverrides: Record<string, string>;
  updatedCount: number;
}

/**
 * Replays rules + manual overrides over posted and pending transactions (the
 * "Run Rules Now" action) and reports how many transactions were edited.
 *
 * A transaction counts as edited only when its (visible) category changes:
 * manual overrides are preserved so they never count, and split transactions
 * never count because replay never alters their split parts — only the hidden
 * parent `categoryId` behind the splits moves. The count is computed
 * synchronously from the input snapshot here; callers must not derive it from
 * a React state updater, which runs after the handler returns (and may run
 * twice in StrictMode dev), making any counter mutated inside it unreliable.
 */
export function rerunAutoCategorization(
  state: Pick<
    AppState,
    'transactions' | 'pendingTransactions' | 'rules' | 'categoryOverrides' | 'transactionSplits'
  >
): RerunAutoCategorizationResult {
  const overrides = extractCategoryOverrides(state);
  const splitIds = new Set(Object.keys(extractTransactionSplits(state)));
  // replayCategorization maps 1:1 over its input, so before/after align by index.
  const countChanges = (before: Transaction[], after: Transaction[]): number => {
    let count = 0;
    for (let i = 0; i < before.length; i++) {
      const prev = before[i];
      const next = after[i];
      if (!next || splitIds.has(prev.id) || isTransactionSplit(prev) || isTransactionSplit(next)) {
        continue;
      }
      if (next.categoryId !== prev.categoryId) count++;
    }
    return count;
  };

  const prevTransactions = state.transactions || [];
  const prevPending = state.pendingTransactions || [];
  const transactions = replayCategorization(prevTransactions, state.rules || [], overrides);
  const pendingTransactions = replayCategorization(prevPending, state.rules || [], overrides);
  return {
    transactions,
    pendingTransactions,
    categoryOverrides: overrides,
    updatedCount: countChanges(prevTransactions, transactions) + countChanges(prevPending, pendingTransactions),
  };
}

export function createDefaultUserState(): UserState {
  return {
    version: 1,
    defaultOwnerName: DEFAULT_OWNER,
    categories: DEFAULT_CATEGORIES,
    rules: [],
    categoryOverrides: {},
    transactionSplits: {},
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
        owner: acc.owner || resolveDefaultOwnerName(state),
        ...(acc.pretax !== undefined ? { pretax: acc.pretax } : {}),
      };
    }
  }

  const manualSnapshots = (state.snapshots || []).filter((s) => s.source === 'manual');

  return {
    version: state.version || 1,
    backgroundSyncEnabled: state.backgroundSyncEnabled,
    defaultOwnerName: resolveDefaultOwnerName(state),
    owners: state.owners ? normalizeOwners(state.owners) : undefined,
    categories: Array.isArray(state.categories) && state.categories.length > 0
      ? state.categories
      : DEFAULT_CATEGORIES,
    rules: Array.isArray(state.rules) ? state.rules : [],
    categoryOverrides: extractCategoryOverrides(state),
    transactionSplits: extractTransactionSplits(state),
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
 * Extracts the SimpleFIN-synced subset from a full `AppState` (stored per
 * owner in `synced-<owner>.json` files — see `splitSyncedState`). Account
 * ownership is stored exclusively in `user.json` (`accountOverrides` for
 * synced accounts, `manualAccounts[].owner` for manual ones), so synced
 * accounts carry no `owner` here; use `extractUserState` for ownership.
 */
export function extractSyncedState(state: AppState): SyncedState {
  const stripOwner = (acc: Account): Account => {
    const copy = { ...acc };
    delete copy.owner;
    return copy;
  };
  const syncedAccounts = (state.accounts || []).filter((a) => !a.isManual).map(stripOwner);
  const syncedSnapshots = (state.snapshots || []).filter((s) => s.source !== 'manual');
  // Pending transactions are filtered out of the main list saved to the
  // per-owner synced files and stored in their own `pendingTransactions` list. Legacy
  // pending entries intermixed in `state.transactions` are migrated too.
  const { transactions: posted, pendingTransactions } = splitPendingTransactions(
    state.transactions || [],
    state.pendingTransactions || []
  );
  const clean = (tx: Transaction): Transaction => {
    const copy: Transaction = { ...tx };
    delete copy.manualCategory;
    delete copy.splits;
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

export interface OwnerSyncedPart {
  owner: string;
  state: SyncedState;
}

/**
 * Partitions one combined `SyncedState` into per-owner parts (one
 * `synced-<owner>.json` file each), based on ownership recorded in
 * `user.json`. Synced accounts are by `accountOverrides[accountId].owner`
 * (falling back to a legacy in-file `owner`, then the default owner);
 * transactions follow their account; snapshots follow their own `owner`
 * (legacy household snapshots with no owner stay ownerless in the default
 * owner's file); King County `propertyValues` follow the manual account's
 * owner in `user.json`. Account copies have `owner` stripped — ownership
 * lives in `user.json`, and the file an account sits in is derived from it.
 * Every resolved owner gets a part, even when empty, so a future owner's
 * file is created on the next refresh after they are added to `user.json`.
 */
export function splitSyncedState(
  synced: SyncedState,
  user?: Pick<UserState, 'owners' | 'accountOverrides' | 'manualAccounts'> | null
): OwnerSyncedPart[] {
  const syncedAccounts = (synced.accounts || []).filter((a) => !a.isManual);
  const owners = resolveSyncedOwners(user);
  const defaultOwner = owners[0] || DEFAULT_OWNER;
  const normalizeOwner = (owner?: string | null) => normalizeSyncedOwner(owner, owners);

  const partsByOwner = new Map<string, SyncedState>();
  const partFor = (owner: string): SyncedState => {
    let part = partsByOwner.get(owner);
    if (!part) {
      part = {
        version: synced.version || 1,
        revision: synced.revision,
        demoMode: Boolean(synced.demoMode),
        lastSyncedAt: synced.lastSyncedAt ?? null,
        syncErrors: [...(synced.syncErrors || [])],
        accounts: [],
        transactions: [],
        pendingTransactions: [],
        snapshots: [],
        propertyValues: {},
      };
      partsByOwner.set(owner, part);
    }
    return part;
  };
  owners.forEach((owner) => partFor(owner));

  const ownerByAccountId = new Map<string, string>();
  for (const acc of syncedAccounts) {
    // Owners not in the resolved list (e.g. legacy Howard/Casey references in
    // overrides or in-file owners) normalize to the default owner.
    const owner = normalizeOwner(user?.accountOverrides?.[acc.id]?.owner || acc.owner);
    ownerByAccountId.set(acc.id, owner);
    const copy = { ...acc };
    delete copy.owner;
    partFor(owner).accounts.push(copy);
  }

  const ownerForTx = (tx: Transaction): string =>
    ownerByAccountId.get(tx.accountId) || defaultOwner;
  for (const tx of synced.transactions || []) {
    partFor(ownerForTx(tx)).transactions.push({ ...tx });
  }
  for (const tx of synced.pendingTransactions || []) {
    partFor(ownerForTx(tx)).pendingTransactions!.push({ ...tx });
  }

  for (const snap of synced.snapshots || []) {
    // Partitioned by (normalized) owner; the snapshot's own `owner` field is
    // preserved so historical per-owner series (e.g. legacy Howard/Casey
    // snapshots) still sum correctly in the "All" view.
    partFor(normalizeOwner(snap.owner)).snapshots.push({ ...snap });
  }

  const ownerByManualId = new Map<string, string>();
  for (const acc of user?.manualAccounts || []) {
    ownerByManualId.set(acc.id, normalizeOwner(acc.owner));
  }
  for (const [accountId, valuation] of Object.entries(synced.propertyValues || {})) {
    partFor(ownerByManualId.get(accountId) || defaultOwner).propertyValues![accountId] =
      valuation;
  }

  return owners.map((owner) => ({ owner, state: partsByOwner.get(owner)! }));
}

/**
 * Merges per-owner synced parts back into one combined `SyncedState`.
 * Accounts that carry no `owner` (the normal case for per-owner files) are
 * assigned their file's owner; an explicit in-file `owner` (legacy files)
 * is kept. `composeAppState` still overlays `user.json` ownership on top.
 */
export function mergeSyncedStates(parts: OwnerSyncedPart[]): SyncedState {
  const accounts: Account[] = [];
  const seenAccounts = new Set<string>();
  const transactions: Transaction[] = [];
  const seenTxs = new Set<string>();
  const pendingTransactions: Transaction[] = [];
  const seenPending = new Set<string>();
  const snapshots: NetWorthSnapshot[] = [];
  const propertyValues: SyncedState['propertyValues'] = {};
  const syncErrors: string[] = [];
  let version = 1;
  let lastSyncedAt: number | null = null;

  for (const part of parts) {
    const s = part.state;
    version = Math.max(version, s.version || 1);
    if (typeof s.lastSyncedAt === 'number') {
      lastSyncedAt = Math.max(lastSyncedAt ?? 0, s.lastSyncedAt);
    }
    for (const err of s.syncErrors || []) {
      if (!syncErrors.includes(err)) syncErrors.push(err);
    }
    for (const acc of s.accounts || []) {
      if (seenAccounts.has(acc.id)) continue;
      seenAccounts.add(acc.id);
      accounts.push(acc.owner ? { ...acc } : { ...acc, owner: part.owner });
    }
    for (const tx of s.transactions || []) {
      if (seenTxs.has(tx.id)) continue;
      seenTxs.add(tx.id);
      transactions.push(tx);
    }
    for (const tx of s.pendingTransactions || []) {
      if (seenPending.has(tx.id)) continue;
      seenPending.add(tx.id);
      pendingTransactions.push(tx);
    }
    snapshots.push(...(s.snapshots || []));
    Object.assign(propertyValues, s.propertyValues || {});
  }

  return {
    version,
    demoMode: parts.some((p) => p.state.demoMode),
    lastSyncedAt,
    syncErrors,
    accounts,
    transactions,
    pendingTransactions,
    snapshots,
    propertyValues,
  };
}

/** Splits a full `AppState` into per-owner synced parts plus `user.json` ownership. */
export function extractSyncedStates(state: AppState): OwnerSyncedPart[] {
  return splitSyncedState(extractSyncedState(state), extractUserState(state));
}

/**
 * Composes the live `AppState` by replaying `UserState` (`user.json`) over
 * `SyncedState` (merged from the per-owner `synced-<owner>.json` files).
 */
export function composeAppState(
  synced: SyncedState,
  user: UserState,
  accessUrl = ''
): AppState {
  const categoryOverrides = user.categoryOverrides || {};
  const transactionSplits = user.transactionSplits || {};
  const accountOverrides = user.accountOverrides || {};
  const rules = Array.isArray(user.rules) ? user.rules : [];
  const categories =
    Array.isArray(user.categories) && user.categories.length > 0
      ? syncDefaultCategories(user.categories)
      : DEFAULT_CATEGORIES;

  // Overlay user account types & owners onto synced accounts, then append
  // manual accounts. Owners not in the resolved list (explicit `user.json`
  // owners plus the default user) normalize to the default owner, so legacy
  // Howard/Casey ownership references collapse onto Default.
  const resolvedOwners = resolveSyncedOwners(user);
  const syncedAccounts: Account[] = (synced.accounts || [])
    .filter((a) => !a.isManual)
    .map((acc) => {
      const ov = accountOverrides[acc.id];
      const pretax =
        ov?.pretax !== undefined
          ? ov.pretax
          : acc.pretax !== undefined
          ? acc.pretax
          : inferAccountPretax(acc) || undefined;
      return {
        ...acc,
        type: ov?.type || acc.type,
        owner: normalizeSyncedOwner(ov?.owner || acc.owner, resolvedOwners),
        ...(pretax !== undefined ? { pretax } : {}),
        isManual: false,
      };
    });

  const manualAccounts: Account[] = (user.manualAccounts || []).map((acc) => {
    const valuation = (synced.propertyValues || {})[acc.id];
    const valued = valuation ? applyPropertyValuation(acc, valuation) : acc;
    const pretax =
      valued.pretax !== undefined ? valued.pretax : inferAccountPretax(valued) || undefined;
    return {
      ...valued,
      owner: normalizeSyncedOwner(valued.owner, resolvedOwners),
      ...(pretax !== undefined ? { pretax } : {}),
      isManual: true,
    };
  });
  const accounts = [...syncedAccounts, ...manualAccounts];

  // Replay category overrides & rules onto synced transactions. Legacy
  // synced files may still carry pending entries inside `transactions`;
  // splitPendingTransactions migrates them into the separate pending list so
  // `transactions` (and therefore every total) only ever holds posted entries.
  const { transactions: postedTxs, pendingTransactions: pendingTxs } =
    splitPendingTransactions(synced.transactions || [], synced.pendingTransactions || []);
  const transactions = applyTransactionSplits(
    replayCategorization(postedTxs, rules, categoryOverrides),
    transactionSplits
  ).sort((a, b) => b.timestamp - a.timestamp);
  const pendingTransactions = applyTransactionSplits(
    replayCategorization(pendingTxs, rules, categoryOverrides),
    transactionSplits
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
    defaultOwnerName: resolveDefaultOwnerName(user),
    owners: user.owners,
    transactions,
    pendingTransactions,
    categories,
    rules,
    categoryOverrides,
    transactionSplits,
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
