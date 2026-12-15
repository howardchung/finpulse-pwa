import type { Account, AppState } from '../types';
import { expandTransactionSplits } from './splits';

export interface AccountBalances {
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

export interface OwnerSummary {
  version: number;
  revision?: number;
  generatedAt: number;
  lastSyncedAt: number;
  balances: AccountBalances;
  /** Recorded income totals by YYYY-MM (latest 12 months). */
  monthlyIncome: Record<string, number>;
  /** Category display names referenced by `transactions` (categoryId -> name). */
  categories: Record<string, string>;
  /** Posted expense transactions for the latest 12 months, newest first (transfers & taxes excluded). */
  transactions: SummaryTransaction[];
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

export function extractAccountBalances(
  accounts: Array<Pick<Account, 'name' | 'type' | 'balance'>>
): AccountBalances {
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

export function buildOwnerSummaryFromAppState(
  state: AppState,
  ownerName: string,
  now = Date.now()
): OwnerSummary {
  const target = ownerName.trim().toLowerCase();
  const ownerAccounts = (state.accounts || []).filter(
    (a) => (a.owner || 'Default').trim().toLowerCase() === target
  );
  const accountIdSet = new Set(ownerAccounts.map((a) => a.id));

  const catMap = new Map(
    (state.categories || []).map((c) => [c.id, { name: c.name, kind: c.kind }])
  );

  const expanded = expandTransactionSplits(state.transactions || [])
    .filter((tx) => accountIdSet.has(tx.accountId))
    .sort((a, b) => b.timestamp - a.timestamp);

  const allMonthsSet = new Set<string>();
  for (const tx of expanded) {
    if (tx.date && tx.date.length >= 7) {
      allMonthsSet.add(tx.date.slice(0, 7));
    }
  }
  const keptMonths = new Set(Array.from(allMonthsSet).sort().slice(-MAX_SUMMARY_MONTHS));

  const monthlyIncome: Record<string, number> = {};
  const categories: Record<string, string> = {};
  const transactions: SummaryTransaction[] = [];

  for (const tx of expanded) {
    const ym = tx.date?.slice(0, 7);
    if (!ym || !keptMonths.has(ym)) continue;

    const cid = tx.categoryId || 'uncategorized';
    const cat = catMap.get(cid);
    const cname = cat?.name || 'Uncategorized';
    const ckind = cat?.kind || 'expense';

    if (isTaxesCategory(cid, cname)) continue;
    if (ckind === 'income') {
      monthlyIncome[ym] = roundCents((monthlyIncome[ym] ?? 0) + tx.amount);
      continue;
    }
    if (ckind !== 'expense') continue;

    const baseMerchant = tx.merchant || tx.payee || tx.description;
    const merchant =
      tx.parentTransactionId && tx.memo ? `${baseMerchant} (${tx.memo})` : baseMerchant;

    categories[cid] = cname;
    transactions.push({
      id: tx.id,
      date: tx.date,
      amount: roundCents(tx.amount),
      merchant,
      account: shortAccountLabel(tx.accountName),
      categoryId: cid,
    });
  }

  return {
    version: 2,
    generatedAt: now,
    lastSyncedAt: typeof state.lastSyncedAt === 'number' ? state.lastSyncedAt : now,
    balances: extractAccountBalances(ownerAccounts),
    monthlyIncome,
    categories,
    transactions,
  };
}
