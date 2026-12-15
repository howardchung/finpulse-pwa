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

export interface SummaryBalances {
  businessChecking: number | null;
  personalChecking: number | null;
  personalSavings: number;
  creditCardDebt: number | null;
}

export interface SummaryTransaction {
  id: string;
  date: string; // YYYY-MM-DD
  amount: number; // negative = expense, positive = refund
  merchant: string;
  account: string;
  categoryId: string;
}

export interface OwnerSummaryPayload {
  version: number;
  revision?: number;
  generatedAt: number;
  lastSyncedAt: number;
  balances: SummaryBalances;
  /** Recorded income totals by YYYY-MM (latest 12 months). */
  monthlyIncome: Record<string, number>;
  /** Category display names referenced by `transactions` (categoryId -> name). */
  categories: Record<string, string>;
  /** Posted expense transactions for the latest 12 months, newest first (transfers & taxes excluded). */
  transactions: SummaryTransaction[];
}

interface CategoryMeta {
  id: string;
  name: string;
  kind: string;
}

const MAX_SUMMARY_MONTHS = 12;

const TAXES_CATEGORY_IDS = new Set(['taxes_paid', 'tax_paid', 'taxes']);
const TAXES_CATEGORY_NAMES = new Set(['taxes', 'taxes paid']);

function isTaxesCategory(categoryId: string, categoryName?: string): boolean {
  return (
    TAXES_CATEGORY_IDS.has(categoryId.trim().toLowerCase()) ||
    TAXES_CATEGORY_NAMES.has((categoryName ?? '').trim().toLowerCase())
  );
}

export function shortAccountLabel(name: string): string {
  if (/bus.*chk/i.test(name)) return 'Bus Checking';
  if (/total checking/i.test(name)) return 'Personal Checking';
  if (/sapphire/i.test(name)) return 'Chase Sapphire';
  if (/delta|skymiles/i.test(name)) return 'AmEx Delta';
  if (/savings/i.test(name)) return 'Savings';
  return name.replace(/\s*\(\d+\)\s*$/, '').trim() || name;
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

export function extractSummaryBalances(
  accounts: Array<Pick<PersistedAccount, 'name' | 'type' | 'balance'>>
): SummaryBalances {
  let businessChecking: number | null = null;
  let personalChecking: number | null = null;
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
      if (!isSavings) {
        businessChecking = (businessChecking ?? 0) + acc.balance;
      }
    } else if (isSavings) {
      personalSavings += acc.balance;
    } else if (typeLower === 'checking') {
      personalChecking = (personalChecking ?? 0) + acc.balance;
    }
  }

  return {
    businessChecking,
    personalChecking,
    personalSavings,
    creditCardDebt,
  };
}

function roundCents(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Builds a minimal, self-contained summary payload for a single owner with
 * only the data needed by the standalone budget PWA:
 * - 4 live balance figures (businessChecking, personalChecking, personalSavings, creditCardDebt)
 * - Monthly recorded income totals (latest 12 months)
 * - Latest 12 months of posted expense transactions (transfers & taxes excluded,
 *   splits expanded, categories resolved, and account names shortened).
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

  const ownerAccounts: Array<{ id: string; name: string; type: string; balance: number }> = [];
  for (const acc of synced.accounts || []) {
    if (acc.isManual) continue;
    const ov = accountOverrides[acc.id];
    const accOwner = normalizePersistedOwner(ov?.owner || acc.owner, resolvedOwners);
    if (accOwner.trim().toLowerCase() !== targetLower) continue;
    ownerAccounts.push({
      id: acc.id,
      name: acc.name,
      type: ov?.type || acc.type || 'checking',
      balance: acc.balance,
    });
  }
  for (const acc of userHint?.manualAccounts || []) {
    const valuation = propertyValues[acc.id];
    const valued = valuation ? applyPropertyValuation(acc, valuation) : acc;
    const accOwner = normalizePersistedOwner(valued.owner, resolvedOwners);
    if (accOwner.trim().toLowerCase() !== targetLower) continue;
    ownerAccounts.push({
      id: valued.id,
      name: valued.name,
      type: valued.type || 'checking',
      balance: valued.balance,
    });
  }

  const accountIdSet = new Set(ownerAccounts.map((a) => a.id));

  // Posted transactions only (pending excluded), newest first.
  const { transactions: postedTxs } = splitPersistedPendingTransactions(
    synced.transactions || [],
    synced.pendingTransactions || []
  );

  // Determine the latest 12 calendar months present for this owner.
  const allMonthsSet = new Set<string>();
  const ownerPosted: PersistedTransaction[] = [];
  for (const tx of postedTxs) {
    if (!accountIdSet.has(tx.accountId)) continue;
    ownerPosted.push(tx);
    if (tx.date && tx.date.length >= 7) {
      allMonthsSet.add(tx.date.slice(0, 7));
    }
  }
  const keptMonths = new Set(Array.from(allMonthsSet).sort().slice(-MAX_SUMMARY_MONTHS));

  const monthlyIncome: Record<string, number> = {};
  const categories: Record<string, string> = {};
  const transactions: SummaryTransaction[] = [];

  const pushEntry = (
    id: string,
    date: string,
    amount: number,
    merchant: string,
    accountName: string,
    categoryId: string
  ) => {
    const ym = date.slice(0, 7);
    if (!ym || !keptMonths.has(ym)) return;

    const cid = categoryId || 'uncategorized';
    const cat = catMap.get(cid);
    const cname = cat?.name || 'Uncategorized';
    const ckind = cat?.kind || 'expense';

    if (isTaxesCategory(cid, cname)) return;
    if (ckind === 'income') {
      monthlyIncome[ym] = roundCents((monthlyIncome[ym] ?? 0) + amount);
      return;
    }
    if (ckind !== 'expense') return;

    categories[cid] = cname;
    transactions.push({
      id,
      date,
      amount: roundCents(amount),
      merchant,
      account: shortAccountLabel(accountName),
      categoryId: cid,
    });
  };

  for (const tx of ownerPosted) {
    const baseMerchant = tx.merchant || tx.payee || tx.description;
    const splits = transactionSplits[tx.id];
    if (Array.isArray(splits) && splits.length >= 2) {
      for (const split of splits) {
        const label = split.memo ? `${baseMerchant} (${split.memo})` : baseMerchant;
        pushEntry(
          `${tx.id}::split:${split.id}`,
          tx.date,
          split.amount,
          label,
          tx.accountName,
          split.categoryId
        );
      }
      continue;
    }

    const cid =
      categoryOverrides[tx.id] ||
      matchCategoryServer(tx, rules) ||
      'uncategorized';
    pushEntry(tx.id, tx.date, tx.amount, baseMerchant, tx.accountName, cid);
  }

  return {
    version: 2,
    generatedAt: now,
    lastSyncedAt: typeof synced.lastSyncedAt === 'number' ? synced.lastSyncedAt : now,
    balances: extractSummaryBalances(ownerAccounts),
    monthlyIncome,
    categories,
    transactions,
  };
}
