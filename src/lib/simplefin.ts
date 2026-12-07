import type {
  Account,
  AccountType,
  AppState,
  SimpleFinAccount,
  SimpleFinSyncResponse,
  Transaction,
} from '../types';
import { matchCategory, normalizeMerchant } from './categories';
import { computeCurrentNetWorth } from './analytics';

export async function claimSimpleFinToken(setupToken: string): Promise<string> {
  const res = await fetch('/api/simplefin/claim', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ setupToken }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Failed to claim token (HTTP ${res.status})`);
  }
  if (!data.accessUrl) {
    throw new Error('SimpleFIN did not return an Access URL');
  }
  return data.accessUrl;
}

export async function syncSimpleFinAccounts(
  accessUrl: string,
  options: { startDate?: number; endDate?: number; pending?: boolean } = {}
): Promise<SimpleFinSyncResponse> {
  const res = await fetch('/api/simplefin/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      accessUrl,
      startDate: options.startDate,
      endDate: options.endDate,
      pending: options.pending ?? true,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `SimpleFIN sync failed (HTTP ${res.status})`);
  }
  return data as SimpleFinSyncResponse;
}

export function inferAccountType(sfAccount: SimpleFinAccount): AccountType {
  const name = `${sfAccount.name || ''} ${sfAccount.org?.name || ''}`.toLowerCase();
  const bal = Number(sfAccount.balance || 0);

  if (/(credit|visa|mastercard|amex|sapphire|discover|freedom|card)/i.test(name)) {
    return 'credit';
  }
  if (/(loan|mortgage|auto|student|heloc|debt)/i.test(name)) {
    return 'loan';
  }
  if (/(401k|ira|brokerage|invest|vanguard|fidelity|schwab|roth|wealth|equity)/i.test(name)) {
    return 'investment';
  }
  if (/(saving|hysa|money market|reserve|cd\b)/i.test(name)) {
    return 'savings';
  }
  if (/(checking|everyday|spend|cash)/i.test(name)) {
    return 'checking';
  }
  return bal < 0 ? 'credit' : 'checking';
}

function unixToIsoDate(ts: number): string {
  const d = new Date(ts * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Merges a SimpleFIN /accounts response into AppState while preserving
 * manual account types, manual off-SimpleFIN accounts, manual transaction
 * categorizations, and recording a net worth snapshot for today.
 */
export function mergeSimpleFinPayload(
  prev: AppState,
  payload: SimpleFinSyncResponse,
  accessUrl: string
): AppState {
  const existingAccountsMap = new Map(prev.accounts.map((a) => [a.id, a]));
  const existingTxMap = new Map(prev.transactions.map((t) => [t.id, t]));

  const syncedAccounts: Account[] = payload.accounts.map((sfAcc) => {
    const existing = existingAccountsMap.get(sfAcc.id);
    const balance = Number(sfAcc.balance || 0);
    const availableBalance =
      sfAcc['available-balance'] !== undefined ? Number(sfAcc['available-balance']) : undefined;

    return {
      id: sfAcc.id,
      name: sfAcc.name || 'Unnamed Account',
      institution: sfAcc.org?.name || sfAcc.org?.domain || 'SimpleFIN Institution',
      currency: sfAcc.currency || 'USD',
      balance: Number.isFinite(balance) ? balance : 0,
      availableBalance:
        availableBalance !== undefined && Number.isFinite(availableBalance)
          ? availableBalance
          : undefined,
      balanceDate: sfAcc['balance-date'] || Math.floor(Date.now() / 1000),
      type: existing?.type || inferAccountType(sfAcc),
      owner: existing?.owner || 'Howard',
      isManual: false,
    };
  });

  // Preserve manual accounts added by the user
  const manualAccounts = prev.accounts.filter((a) => a.isManual);
  const allAccounts = [...syncedAccounts, ...manualAccounts];

  const txMap = new Map<string, Transaction>();
  // Keep previous transactions so older history outside the SimpleFIN window is retained
  if (!prev.demoMode) {
    for (const tx of prev.transactions) {
      txMap.set(tx.id, tx);
    }
  }

  for (const sfAcc of payload.accounts) {
    const txs = sfAcc.transactions || [];
    for (const sfTx of txs) {
      const id = `${sfAcc.id}:${sfTx.id}`;
      const existing = existingTxMap.get(id);
      const amount = Number(sfTx.amount || 0);
      const ts = sfTx.transacted_at || sfTx.posted || Math.floor(Date.now() / 1000);
      const description = sfTx.description || sfTx.payee || 'Transaction';
      const payee = sfTx.payee || '';
      const merchant = normalizeMerchant(description, payee);

      const categoryId = existing?.manualCategory
        ? existing.categoryId
        : matchCategory({ description, payee, merchant, amount }, prev.rules);

      txMap.set(id, {
        id,
        accountId: sfAcc.id,
        accountName: sfAcc.name || 'Account',
        date: unixToIsoDate(ts),
        timestamp: ts,
        amount: Number.isFinite(amount) ? amount : 0,
        description,
        payee,
        merchant,
        memo: sfTx.memo,
        pending: Boolean(sfTx.pending),
        categoryId,
        manualCategory: existing?.manualCategory,
      });
    }
  }

  const allTransactions = Array.from(txMap.values()).sort((a, b) => b.timestamp - a.timestamp);

  // Record today's net worth snapshot
  const nw = computeCurrentNetWorth(allAccounts);
  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  const investmentsTotal = Math.round(
    allAccounts.filter((a) => a.type === 'investment').reduce((s, a) => s + a.balance, 0) * 100
  ) / 100;

  const snapshots = prev.demoMode ? [] : [...prev.snapshots.filter((s) => s.date !== todayStr)];
  snapshots.push({
    date: todayStr,
    assets: nw.assets,
    liabilities: nw.liabilities,
    netWorth: nw.netWorth,
    investments: investmentsTotal,
    source: 'sync',
  });
  snapshots.sort((a, b) => a.date.localeCompare(b.date));

  const syncErrors: string[] = [
    ...(payload.errors || []),
    ...((payload.errlist || []).map((e) => e.msg || e.code || 'Sync error')),
  ];

  return {
    ...prev,
    accessUrl,
    demoMode: false,
    lastSyncedAt: payload.syncedAt || Date.now(),
    syncErrors,
    accounts: allAccounts,
    transactions: allTransactions,
    snapshots,
  };
}
