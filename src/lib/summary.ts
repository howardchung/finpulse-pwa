import type { AppState } from '../types';
import { expandTransactionSplits } from './splits';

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

export interface OwnerFinanceData {
  owner: string;
  lastSyncedAt: number;
  summary: OwnerApiSummary;
  accounts: OwnerAccount[];
  transactionCount: number;
  transactions: OwnerTransaction[];
}

export interface OwnerSummary extends OwnerFinanceData {
  version: number;
  revision?: number;
  generatedAt: number;
  balances: AccountBalances;
}

export interface FinpulseCategory {
  id: string;
  name: string;
  kind: 'expense' | 'income' | 'transfer' | string;
}

export interface FinpulseState {
  lastSyncedAt?: number | null;
  accounts?: Array<Partial<OwnerAccount> & { id: string; name: string; balance: number }>;
  transactions?: Array<
    Omit<OwnerTransaction, 'categoryName' | 'categoryKind'> & {
      categoryName?: string;
      categoryKind?: string;
    }
  >;
  categories?: FinpulseCategory[];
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

export function parseFinpulseStateForOwner(
  state: FinpulseState,
  ownerName: string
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

export function buildOwnerFinanceDataFromAppState(
  state: AppState,
  ownerName: string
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

export function buildOwnerSummaryFromAppState(
  state: AppState,
  ownerName: string,
  now = Date.now()
): OwnerSummary {
  const finance = buildOwnerFinanceDataFromAppState(state, ownerName);
  return {
    version: 1,
    generatedAt: now,
    ...finance,
    balances: extractAccountBalances(finance.accounts),
  };
}
