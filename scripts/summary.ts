import { applyPropertyValuation } from './property.js';
import {
  matchCategoryServer,
  normalizePersistedOwner,
  resolvePersistedOwners,
  splitPersistedPendingTransactions,
  type PersistedAccount,
  type PersistedSyncedState,
  type PersistedTransaction,
  type PersistedUserState,
} from './sync.js';

export interface SummaryAccount {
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

export interface SummaryTransaction {
  id: string;
  accountId: string;
  accountName: string;
  date: string;
  timestamp: number;
  amount: number;
  merchant: string;
  description: string;
  payee: string;
  pending: boolean;
  categoryId: string;
  categoryName: string;
  categoryKind: 'expense' | 'income' | 'transfer' | string;
}

export interface SummaryBalances {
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

export interface OwnerSummaryPayload {
  version: number;
  revision?: number;
  generatedAt: number;
  owner: string;
  lastSyncedAt: number;
  summary: {
    accountCount: number;
    assets: number;
    liabilities: number;
    netWorth: number;
  };
  balances: SummaryBalances;
  accounts: SummaryAccount[];
  transactionCount: number;
  transactions: SummaryTransaction[];
}

interface CategoryMeta {
  id: string;
  name: string;
  kind: string;
}

const DEFAULT_CATEGORY_META: ReadonlyArray<CategoryMeta> = [
  { id: 'salary', name: 'Salary & W-2', kind: 'income' },
  { id: 'freelance', name: 'Freelance & 1099', kind: 'income' },
  { id: 'investment_inc', name: 'Interest & Dividends', kind: 'income' },
  { id: 'other_income', name: 'Other Income', kind: 'income' },
  { id: 'housing', name: 'Housing & Rent', kind: 'expense' },
  { id: 'groceries', name: 'Groceries', kind: 'expense' },
  { id: 'dining', name: 'Dining', kind: 'expense' },
  { id: 'utilities', name: 'Utilities & Internet', kind: 'expense' },
  { id: 'transport', name: 'Transportation', kind: 'expense' },
  { id: 'healthcare', name: 'Healthcare', kind: 'expense' },
  { id: 'shopping', name: 'Shopping', kind: 'expense' },
  { id: 'entertainment', name: 'Entertainment', kind: 'expense' },
  { id: 'travel', name: 'Travel', kind: 'expense' },
  { id: 'business_fixed', name: 'Business', kind: 'expense' },
  { id: 'business_nonfixed', name: 'Business Goods', kind: 'expense' },
  { id: 'charity', name: 'Charity & Giving', kind: 'expense' },
  { id: 'uncategorized', name: 'Uncategorized', kind: 'expense' },
  { id: 'transfer', name: 'Transfers & Payments', kind: 'transfer' },
];

const DEFAULT_CATEGORY_MAP = new Map<string, CategoryMeta>(
  DEFAULT_CATEGORY_META.map((c) => [c.id, c])
);

function buildCategoryMap(
  userCategories?: Array<Record<string, unknown>>
): Map<string, CategoryMeta> {
  const map = new Map<string, CategoryMeta>();
  if (Array.isArray(userCategories) && userCategories.length > 0) {
    for (const raw of userCategories) {
      const id = typeof raw?.id === 'string' ? raw.id : '';
      if (!id) continue;
      // Built-in metadata stays in sync with DEFAULT_CATEGORY_META, matching syncDefaultCategories.
      const builtIn = DEFAULT_CATEGORY_MAP.get(id);
      if (builtIn) {
        map.set(id, builtIn);
      } else {
        map.set(id, {
          id,
          name: typeof raw.name === 'string' && raw.name ? raw.name : id,
          kind: typeof raw.kind === 'string' && raw.kind ? raw.kind : 'expense',
        });
      }
    }
  } else {
    for (const c of DEFAULT_CATEGORY_META) {
      map.set(c.id, c);
    }
  }
  return map;
}

export function extractSummaryBalances(accounts: SummaryAccount[]): SummaryBalances {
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

/**
 * Builds a pre-composed, self-contained summary payload for a single owner
 * from the combined (or per-owner) `PersistedSyncedState` and `PersistedUserState`.
 *
 * Replays account overrides, property valuations, categorization overrides &
 * rules, transaction splits, and category metadata so external PWAs (like
 * Casey's Budget) can fetch one JSON file via GitHub Contents API without
 * pulling `user.json` or duplicating FinPulse's composition logic.
 */
export function buildOwnerSummaryFromPersistedState(
  synced: PersistedSyncedState,
  userHint: PersistedUserState | null | undefined,
  owner: string,
  now = Date.now()
): OwnerSummaryPayload {
  const resolvedOwners = resolvePersistedOwners(userHint);
  const canonicalOwner =
    resolvedOwners.find((o) => o.toLowerCase() === owner.trim().toLowerCase()) ?? owner.trim();
  const targetLower = canonicalOwner.toLowerCase();

  const accountOverrides = userHint?.accountOverrides || {};
  const categoryOverrides = userHint?.categoryOverrides || {};
  const transactionSplits = userHint?.transactionSplits || {};
  const rules = Array.isArray(userHint?.rules) ? userHint.rules : [];
  const catMap = buildCategoryMap(userHint?.categories);
  const propertyValues = synced.propertyValues || {};

  const toSummaryAccount = (acc: PersistedAccount, resolvedOwner: string, resolvedType: string): SummaryAccount => ({
    id: acc.id,
    name: acc.name,
    institution: acc.institution || '',
    type: resolvedType || 'checking',
    currency: acc.currency || 'USD',
    balance: acc.balance,
    availableBalance: acc.availableBalance ?? acc.balance,
    balanceDate: acc.balanceDate ?? 0,
    owner: resolvedOwner,
  });

  const syncedAccounts: SummaryAccount[] = (synced.accounts || [])
    .filter((a) => !a.isManual)
    .map((acc) => {
      const ov = accountOverrides[acc.id];
      const accOwner = normalizePersistedOwner(ov?.owner || acc.owner, resolvedOwners);
      const accType = ov?.type || acc.type;
      return toSummaryAccount(acc, accOwner, accType);
    })
    .filter((a) => a.owner.trim().toLowerCase() === targetLower);

  const manualAccounts: SummaryAccount[] = (userHint?.manualAccounts || [])
    .map((acc) => {
      const valuation = propertyValues[acc.id];
      const valued = valuation ? applyPropertyValuation(acc, valuation) : acc;
      const accOwner = normalizePersistedOwner(valued.owner, resolvedOwners);
      return toSummaryAccount(valued, accOwner, valued.type);
    })
    .filter((a) => a.owner.trim().toLowerCase() === targetLower);

  const accounts: SummaryAccount[] = [...syncedAccounts, ...manualAccounts];
  const accountIdSet = new Set(accounts.map((a) => a.id));

  // Posted transactions only (pending excluded), newest first.
  const { transactions: postedTxs } = splitPersistedPendingTransactions(
    synced.transactions || [],
    synced.pendingTransactions || []
  );

  const transactions: SummaryTransaction[] = [];
  for (const tx of postedTxs) {
    if (!accountIdSet.has(tx.accountId)) continue;

    const splits = transactionSplits[tx.id];
    if (Array.isArray(splits) && splits.length >= 2) {
      for (const split of splits) {
        const cid = split.categoryId || 'uncategorized';
        const cat = catMap.get(cid);
        transactions.push({
          id: `${tx.id}::split:${split.id}`,
          accountId: tx.accountId,
          accountName: tx.accountName,
          date: tx.date,
          timestamp: tx.timestamp,
          amount: split.amount,
          merchant: tx.merchant,
          description: split.memo ? `${tx.description} (${split.memo})` : tx.description,
          payee: tx.payee,
          pending: false,
          categoryId: cid,
          categoryName: cat?.name || 'Uncategorized',
          categoryKind: cat?.kind || 'expense',
        });
      }
      continue;
    }

    const cid =
      categoryOverrides[tx.id] ||
      matchCategoryServer(tx as PersistedTransaction, rules) ||
      'uncategorized';
    const cat = catMap.get(cid);
    transactions.push({
      id: tx.id,
      accountId: tx.accountId,
      accountName: tx.accountName,
      date: tx.date,
      timestamp: tx.timestamp,
      amount: tx.amount,
      merchant: tx.merchant,
      description: tx.description,
      payee: tx.payee,
      pending: false,
      categoryId: cid,
      categoryName: cat?.name || 'Uncategorized',
      categoryKind: cat?.kind || 'expense',
    });
  }

  transactions.sort((a, b) => b.timestamp - a.timestamp);

  let assets = 0;
  let liabilities = 0;
  for (const acc of accounts) {
    if (acc.balance >= 0) assets += acc.balance;
    else liabilities += Math.abs(acc.balance);
  }

  return {
    version: 1,
    generatedAt: now,
    owner: canonicalOwner,
    lastSyncedAt: typeof synced.lastSyncedAt === 'number' ? synced.lastSyncedAt : now,
    summary: {
      accountCount: accounts.length,
      assets,
      liabilities,
      netWorth: assets - liabilities,
    },
    balances: extractSummaryBalances(accounts),
    accounts,
    transactionCount: transactions.length,
    transactions,
  };
}

/**
 * Returns true if two summary payloads are identical apart from `generatedAt`.
 * Used by the hourly summary job to avoid pushing no-op commits when neither
 * `user.json` nor `synced-<owner>.json` has changed.
 */
export function isSummaryUnchanged(
  existing: Record<string, unknown> | null | undefined,
  next: OwnerSummaryPayload
): boolean {
  if (!existing) return false;
  const { generatedAt: _existingGeneratedAt, ...existingRest } = existing;
  const { generatedAt: _nextGeneratedAt, ...nextRest } = next as unknown as Record<string, unknown>;
  return JSON.stringify(existingRest) === JSON.stringify(nextRest);
}
