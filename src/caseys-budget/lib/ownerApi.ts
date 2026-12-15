import type { AppState, SyncedState, UserState } from '../../types';
import { expandTransactionSplits } from '../../lib/splits';
import {
  DEFAULT_GITHUB_BRANCH,
  DEFAULT_GITHUB_PATH_PREFIX,
  DEFAULT_GITHUB_REPO,
  isGitHubConfigured,
  pullGitHubJson,
  USER_DATA_FILE,
} from '../../lib/githubClient';
import {
  composeAppState,
  createDefaultUserState,
  resolveSyncedOwners,
  syncedFileForOwner,
} from '../../lib/stateSplit';
import type { BudgetItem } from './sheet';

export const FINPULSE_REPO = DEFAULT_GITHUB_REPO;
export const FINPULSE_BRANCH = DEFAULT_GITHUB_BRANCH;
export const FINPULSE_PATH_PREFIX = DEFAULT_GITHUB_PATH_PREFIX;

/**
 * The owner Casey's Budget always displays. This is intentionally NOT
 * parameterized: never FinPulse's selected owner, a `?owner=` URL param, or
 * a stored preference — forwarding any of those made the view fetch the
 * default user's (e.g. Howard's) transactions instead of Casey's.
 */
export const TARGET_OWNER = 'Casey';

/**
 * Scoped data loader for the standalone Casey's Budget entry: pulls only
 * `user.json` (ownership/categories/rules) and Casey's synced file
 * (`synced-default.json` when Casey is the default user, else
 * `synced-casey.json`) from the GitHub data branch, composes them into an
 * `AppState`, and filters it down to Casey's accounts and their
 * transactions. Other owners' synced files are never fetched.
 */
export async function fetchTargetOwnerState(): Promise<AppState> {
  if (!isGitHubConfigured()) {
    throw new Error('GitHub data connection is not configured.');
  }
  const owner = TARGET_OWNER;

  // user.json first: it decides whether Casey is the default user,
  // whose file is always the stable synced-default.json (see syncedFileForOwner).
  const userPull = await pullGitHubJson<UserState>(USER_DATA_FILE);
  const user: UserState = userPull?.data ?? createDefaultUserState();
  const resolvedOwners = resolveSyncedOwners(user);
  // Canonicalize casing against the persisted owner list (e.g. a user.json
  // spelling of 'CASEY'): composeAppState's owner normalization is
  // case-sensitive, so stamping a differently-cased owner would normalize
  // Casey accounts to the default user and the filter below would drop them
  // (and their transactions) entirely.
  const canonicalOwner =
    resolvedOwners.find((o) => o.toLowerCase() === owner.toLowerCase()) ?? owner;
  const syncedPull = await pullGitHubJson<SyncedState>(
    syncedFileForOwner(canonicalOwner, resolvedOwners)
  );
  const synced: SyncedState = syncedPull?.data ?? {
    version: 1,
    demoMode: false,
    lastSyncedAt: null,
    syncErrors: [],
    accounts: [],
    transactions: [],
    pendingTransactions: [],
    snapshots: [],
  };

  // Accounts in per-owner files carry no owner; stamp the file's owner so
  // compose (which only recognizes owners listed in user.json plus the
  // default user) keeps this target owner instead of normalizing to Default.
  const annotated: SyncedState = {
    ...synced,
    accounts: (synced.accounts || []).map((a) =>
      a.owner ? { ...a } : { ...a, owner: canonicalOwner }
    ),
  };
  const composed = composeAppState(annotated, {
    ...user,
    owners: [...(user.owners || []), canonicalOwner],
  });

  const accounts = composed.accounts.filter(
    (a) => (a.owner || '').trim().toLowerCase() === canonicalOwner.toLowerCase()
  );
  const accountIds = new Set(accounts.map((a) => a.id));
  return {
    ...composed,
    accounts,
    transactions: composed.transactions.filter((t) => accountIds.has(t.accountId)),
    pendingTransactions: (composed.pendingTransactions || []).filter((t) =>
      accountIds.has(t.accountId)
    ),
  };
}

export interface FinpulseCategory {
  id: string;
  name: string;
  kind: 'expense' | 'income' | 'transfer' | string;
}

export interface FinpulseState {
  lastSyncedAt?: number | null;
  accounts?: Array<Partial<OwnerAccount> & { id: string; name: string; balance: number }>;
  transactions?: Array<Omit<OwnerTransaction, 'categoryName' | 'categoryKind'> & {
    categoryName?: string;
    categoryKind?: string;
  }>;
  categories?: FinpulseCategory[];
}

export function buildOwnerFinanceDataFromAppState(
  state: AppState,
  ownerName = TARGET_OWNER
): OwnerFinanceData {
  return parseFinpulseStateForOwner(
    {
      lastSyncedAt: state.lastSyncedAt,
      accounts: state.accounts.map((a) => ({
        id: a.id,
        name: a.name,
        institution: a.institution,
        type: a.type,
        currency: a.currency,
        balance: a.balance,
        availableBalance: a.availableBalance ?? a.balance,
        balanceDate: a.balanceDate,
        owner: a.owner || 'Default',
      })),
      transactions: expandTransactionSplits(state.transactions).map((t) => ({
        id: t.id,
        accountId: t.accountId,
        accountName: t.accountName,
        date: t.date,
        timestamp: t.timestamp,
        amount: t.amount,
        merchant: t.merchant,
        description: t.description,
        payee: t.payee,
        pending: t.pending,
        categoryId: t.categoryId,
      })),
      categories: state.categories.map((c) => ({
        id: c.id,
        name: c.name,
        kind: c.kind,
      })),
    },
    ownerName
  );
}

export function parseFinpulseStateForOwner(
  state: FinpulseState,
  ownerName = TARGET_OWNER
): OwnerFinanceData {
  const target = ownerName.trim().toLowerCase();
  const allAccounts = Array.isArray(state.accounts) ? state.accounts : [];
  const allTxs = Array.isArray(state.transactions) ? state.transactions : [];
  const allCats = Array.isArray(state.categories) ? state.categories : [];

  const catMap = new Map<string, FinpulseCategory>();
  for (const c of allCats) {
    if (c?.id) catMap.set(c.id, c);
  }

  const accounts: OwnerAccount[] = allAccounts
    .filter((a) => (a.owner || '').trim().toLowerCase() === target)
    .map((a) => ({
      id: a.id,
      name: a.name,
      institution: a.institution || '',
      type: a.type || 'checking',
      currency: a.currency || 'USD',
      balance: a.balance,
      availableBalance: a.availableBalance ?? a.balance,
      balanceDate: a.balanceDate ?? 0,
      owner: a.owner || ownerName,
    }));
  const accountIdSet = new Set(accounts.map((a) => a.id));

  const transactions: OwnerTransaction[] = allTxs
    .filter((t) => accountIdSet.has(t.accountId))
    .map((t) => {
      const cat = t.categoryId ? catMap.get(t.categoryId) : undefined;
      return {
        ...t,
        categoryId: t.categoryId || 'uncategorized',
        categoryName: t.categoryName || cat?.name || 'Uncategorized',
        categoryKind: t.categoryKind || cat?.kind || 'expense',
      };
    });

  let assets = 0;
  let liabilities = 0;
  for (const acc of accounts) {
    if (acc.balance >= 0) assets += acc.balance;
    else liabilities += Math.abs(acc.balance);
  }

  return {
    owner: ownerName,
    lastSyncedAt: Number(state.lastSyncedAt) || Date.now(),
    summary: {
      accountCount: accounts.length,
      assets,
      liabilities,
      netWorth: assets - liabilities,
    },
    accounts,
    transactionCount: transactions.length,
    transactions,
  };
}

export interface OwnerAccount {
  id: string;
  name: string;
  institution: string;
  type: string;
  currency: string;
  balance: number;
  availableBalance: number;
  balanceDate: number;
  owner: string;
}

export interface OwnerTransaction {
  id: string;
  accountId: string;
  accountName: string;
  date: string; // YYYY-MM-DD
  timestamp: number;
  amount: number; // negative = outflow/expense, positive = inflow
  merchant: string;
  description: string;
  payee: string;
  pending: boolean;
  categoryId: string;
  categoryName: string;
  categoryKind: 'expense' | 'income' | 'transfer' | string;
}

export interface OwnerApiSummary {
  accountCount: number;
  assets: number;
  liabilities: number;
  netWorth: number;
}

export interface OwnerFinanceData {
  owner: string;
  lastSyncedAt: number;
  summary: OwnerApiSummary;
  accounts: OwnerAccount[];
  transactionCount: number;
  transactions: OwnerTransaction[];
}

export interface AccountBalances {
  businessChecking: number | null;
  businessCheckingAvailable: number | null;
  businessCheckingName: string | null;
  businessSavings: number;
  personalChecking: number | null;
  personalCheckingAvailable: number | null;
  personalCheckingName: string | null;
  personalSavings: number;
  creditCardDebt: number | null;
}

export function extractAccountBalances(accounts: OwnerAccount[]): AccountBalances {
  let businessChecking: number | null = null;
  let businessCheckingAvailable: number | null = null;
  let businessCheckingName: string | null = null;
  let businessSavings = 0;

  let personalChecking: number | null = null;
  let personalCheckingAvailable: number | null = null;
  let personalCheckingName: string | null = null;
  let personalSavings = 0;

  let creditCardDebt: number | null = null;

  for (const acc of accounts) {
    const nameLower = acc.name.toLowerCase();
    const typeLower = acc.type.toLowerCase();

    if (typeLower === 'credit') {
      const owed = acc.balance < 0 ? Math.abs(acc.balance) : 0;
      creditCardDebt = (creditCardDebt ?? 0) + owed;
      continue;
    }
    if (nameLower.includes('ret') || nameLower.includes('401k') || nameLower.includes('ira')) {
      continue;
    }

    const isBusiness = /\bbus\b|business/i.test(acc.name);
    const isSavings = typeLower === 'savings' || /\bsav\b|savings/i.test(acc.name);

    if (isBusiness) {
      if (isSavings) {
        businessSavings += acc.balance;
      } else {
        businessChecking = (businessChecking ?? 0) + acc.balance;
        businessCheckingAvailable =
          (businessCheckingAvailable ?? 0) + (acc.availableBalance || acc.balance);
        businessCheckingName = businessCheckingName
          ? `${businessCheckingName}, ${acc.name}`
          : acc.name;
      }
    } else if (isSavings) {
      personalSavings += acc.balance;
    } else if (typeLower === 'checking') {
      personalChecking = (personalChecking ?? 0) + acc.balance;
      personalCheckingAvailable =
        (personalCheckingAvailable ?? 0) + (acc.availableBalance || acc.balance);
      personalCheckingName = personalCheckingName
        ? `${personalCheckingName}, ${acc.name}`
        : acc.name;
    }
  }

  return {
    businessChecking,
    businessCheckingAvailable,
    businessCheckingName,
    businessSavings,
    personalChecking,
    personalCheckingAvailable,
    personalCheckingName,
    personalSavings,
    creditCardDebt,
  };
}

export type SpendingView = '6m' | '12m' | string; // string is 'YYYY-MM'

export interface SpendingCategoryRow {
  categoryId: string;
  categoryName: string;
  monthlyTarget: number | null;
  periodTarget: number | null;
  fullPeriodTarget: number | null;
  actual: number;
  avgMonthly: number | null;
  delta: number | null;
  budgetItems: BudgetItem[];
  transactions: OwnerTransaction[];
}

export interface SpendingSummary {
  months: string[]; // sorted ascending 'YYYY-MM'
  windowMonths: string[];
  windowSize: number;
  recordedCount: number;
  totalTarget: number;
  totalActual: number;
  totalDelta: number;
  totalIncome: number;
  categories: SpendingCategoryRow[];
}

// Taxes are tracked separately (tax set-aside target, Bills checklist, Tax
// Estimator), so they are excluded from Spending by Category entirely: no
// Taxes row and no contribution to its target/actual totals. This only
// affects aggregateSpending, which solely feeds that section — other views
// receive budget items/transactions unfiltered.
const TAXES_CATEGORY_IDS = new Set(['taxes_paid', 'tax_paid', 'taxes']);
const TAXES_CATEGORY_NAMES = new Set(['taxes', 'taxes paid']);

function isTaxesCategory(categoryId: string, categoryName?: string): boolean {
  return (
    TAXES_CATEGORY_IDS.has(categoryId.trim().toLowerCase()) ||
    TAXES_CATEGORY_NAMES.has((categoryName ?? '').trim().toLowerCase())
  );
}

function isTaxesBudgetItem(item: BudgetItem): boolean {
  return (
    TAXES_CATEGORY_NAMES.has(item.type.trim().toLowerCase()) ||
    TAXES_CATEGORY_NAMES.has(item.rocketCategory.trim().toLowerCase()) ||
    TAXES_CATEGORY_NAMES.has(item.name.trim().toLowerCase())
  );
}

// Map FinPulse categoryId -> Budget sheet Column M (Category) names (lowercased, supporting legacy aliases)
const CATEGORY_TO_BUDGET_KEYS: Record<string, string[]> = {
  business_fixed: ['business', 'business (fixed)', 'business fixed', 'business_fixed'],
  business_nonfixed: [
    'business goods',
    'business (non-fixed)',
    'business non-fixed',
    'business nonfixed',
    'business_nonfixed',
  ],
  dining: ['dining', 'dining & drinks'],
  groceries: ['groceries'],
  shopping: ['shopping'],
  healthcare: ['healthcare', 'health & wellness'],
  transport: ['transportation', 'auto & transport'],
  entertainment: ['entertainment', 'entertainment & rec.'],
  travel: ['travel', 'travel & vacation'],
  other: ['other expenses', 'other'],
};

const CANONICAL_CATEGORY_NAMES: Record<string, string> = {
  business_fixed: 'Business',
  business_nonfixed: 'Business Goods',
  dining: 'Dining & Drinks',
  groceries: 'Groceries',
  shopping: 'Shopping',
  healthcare: 'Healthcare',
  transport: 'Transportation',
  entertainment: 'Entertainment',
  travel: 'Travel',
  other: 'Other Expenses',
};

export function getTransactionMonths(transactions: OwnerTransaction[]): string[] {
  const set = new Set<string>();
  for (const tx of transactions) {
    if (tx.date && tx.date.length >= 7) {
      set.add(tx.date.slice(0, 7));
    }
  }
  return Array.from(set).sort();
}

export function formatYearMonthLabel(ym: string, style: 'short' | 'long' = 'short'): string {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) return ym;
  const d = new Date(y, m - 1, 1);
  return style === 'long'
    ? d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
    : d.toLocaleDateString('en-US', { month: 'short' });
}

export function aggregateSpending(
  transactions: OwnerTransaction[],
  budgetItems: BudgetItem[],
  view: SpendingView
): SpendingSummary {
  const months = getTransactionMonths(transactions);
  const isAggregate = view === '6m' || view === '12m';
  const windowSize = view === '6m' ? 6 : view === '12m' ? 12 : 1;

  const windowMonths = isAggregate
    ? months.slice(-windowSize)
    : view && months.includes(view)
      ? [view]
      : months.length > 0
        ? [months[months.length - 1]]
        : [];

  const windowSet = new Set(windowMonths);
  const recordedCount = windowMonths.length;

  // Build monthly targets and grouped line items by Column M (Category) on the Budget sheet
  const budgetMonthlyTargets = new Map<string, number>();
  const budgetItemsByKey = new Map<string, BudgetItem[]>();
  const hasExplicitBusinessGoods = budgetItems.some((item) => {
    const type = item.type.trim().toLowerCase();
    if (type === 'income' || isTaxesBudgetItem(item)) return false;
    const key = item.rocketCategory.trim().toLowerCase();
    return CATEGORY_TO_BUDGET_KEYS.business_nonfixed.includes(key);
  });
  for (const item of budgetItems) {
    const type = item.type.trim().toLowerCase();
    if (type === 'income') continue;
    if (isTaxesBudgetItem(item)) continue;
    let catKey = item.rocketCategory.trim().toLowerCase();
    // When the sheet still uses a single "Business" category without explicit
    // "Business Goods" entries, partition items into Business (scheduled/recurring)
    // vs Business Goods (ongoing/discretionary) so targets align with business_fixed
    // and business_nonfixed without double-counting.
    if (catKey === 'business' && !hasExplicitBusinessGoods) {
      const cadence = item.cadence.trim().toLowerCase();
      const isNonFixed = !item.recurring && (cadence === 'ongoing' || item.discretionary);
      catKey = isNonFixed ? 'business goods' : 'business';
    }
    if (catKey) {
      budgetMonthlyTargets.set(catKey, (budgetMonthlyTargets.get(catKey) ?? 0) + item.monthly);
      const list = budgetItemsByKey.get(catKey) ?? [];
      list.push(item);
      budgetItemsByKey.set(catKey, list);
    }
  }

  const resolveBudgetKey = (cid: string, cname: string): string | null => {
    const keys = CATEGORY_TO_BUDGET_KEYS[cid] ?? [];
    for (const key of keys) {
      if (budgetMonthlyTargets.has(key)) return key;
    }
    const nameKey = cname.trim().toLowerCase();
    if (nameKey && budgetMonthlyTargets.has(nameKey)) return nameKey;
    return null;
  };

  // Group expense transactions within windowMonths by categoryId
  const catTxMap = new Map<string, { name: string; txs: OwnerTransaction[]; spent: number }>();
  let totalIncome = 0;

  for (const tx of transactions) {
    const ym = tx.date?.slice(0, 7);
    if (!ym || !windowSet.has(ym)) continue;

    const cid = tx.categoryId || 'uncategorized';
    const cname = tx.categoryName || CANONICAL_CATEGORY_NAMES[cid] || 'Uncategorized';
    if (isTaxesCategory(cid, cname)) continue;

    if (tx.categoryKind === 'income') {
      totalIncome += tx.amount;
      continue;
    }
    if (tx.categoryKind !== 'expense') continue;
    const existing = catTxMap.get(cid);
    const spent = -tx.amount; // expenses are negative in SimpleFIN

    if (existing) {
      existing.txs.push(tx);
      existing.spent += spent;
    } else {
      catTxMap.set(cid, { name: cname, txs: [tx], spent });
    }
  }

  // Ensure every budgeted category appears even if $0 spent in the selected month
  for (const [cid, keys] of Object.entries(CATEGORY_TO_BUDGET_KEYS)) {
    const hasTarget = keys.some((k) => (budgetMonthlyTargets.get(k) ?? 0) > 0);
    if (hasTarget && !catTxMap.has(cid)) {
      catTxMap.set(cid, {
        name: CANONICAL_CATEGORY_NAMES[cid] ?? cid,
        txs: [],
        spent: 0,
      });
    }
  }

  const multiplier = Math.max(1, recordedCount);
  const categories: SpendingCategoryRow[] = [];

  for (const [cid, entry] of catTxMap.entries()) {
    const matchedKey = resolveBudgetKey(cid, entry.name);
    const monthlyTarget =
      matchedKey !== null ? (budgetMonthlyTargets.get(matchedKey) ?? 0) : null;
    const matchedBudgetItems = matchedKey
      ? [...(budgetItemsByKey.get(matchedKey) ?? [])].sort((a, b) => b.monthly - a.monthly)
      : [];

    const periodTarget = monthlyTarget !== null ? monthlyTarget * multiplier : null;
    const fullPeriodTarget = monthlyTarget !== null ? monthlyTarget * windowSize : null;
    const actual = entry.spent;
    const avgMonthly = isAggregate && recordedCount > 1 ? actual / recordedCount : null;
    const delta = periodTarget !== null ? actual - periodTarget : null;

    const sortedTxs = [...entry.txs].sort((a, b) => b.timestamp - a.timestamp);

    categories.push({
      categoryId: cid,
      categoryName: entry.name,
      monthlyTarget,
      periodTarget,
      fullPeriodTarget,
      actual,
      avgMonthly,
      delta,
      budgetItems: matchedBudgetItems,
      transactions: sortedTxs,
    });
  }

  // Sort: budgeted categories first (by actual spend desc, then target desc), then unbudgeted by actual spend desc
  categories.sort((a, b) => {
    const aHasTarget = a.monthlyTarget !== null ? 0 : 1;
    const bHasTarget = b.monthlyTarget !== null ? 0 : 1;
    if (aHasTarget !== bHasTarget) return aHasTarget - bHasTarget;
    return b.actual - a.actual || (b.monthlyTarget ?? 0) - (a.monthlyTarget ?? 0);
  });

  const totalTarget = categories.reduce((s, c) => s + (c.periodTarget ?? 0), 0);
  const totalActual = categories.reduce((s, c) => s + c.actual, 0);

  return {
    months,
    windowMonths,
    windowSize,
    recordedCount,
    totalTarget,
    totalActual,
    totalDelta: totalActual - totalTarget,
    totalIncome,
    categories,
  };
}
