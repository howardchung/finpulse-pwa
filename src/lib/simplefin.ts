import type {
  Account,
  AccountType,
  AppState,
  Holding,
  SimpleFinAccount,
  SimpleFinHolding,
  SimpleFinSyncResponse,
  Transaction,
} from '../types';
import { matchCategory, normalizeMerchant } from './categories';
import { computeCurrentNetWorth } from './analytics';

function parseOptionalNumber(val: string | number | undefined | null): number | undefined {
  if (val === undefined || val === null || val === '') return undefined;
  const num = Number(val);
  return Number.isFinite(num) ? num : undefined;
}

export function parseSimpleFinHoldings(
  rawHoldings: SimpleFinHolding[] | undefined,
  accountId: string,
  fallbackCurrency = 'USD'
): Holding[] | undefined {
  if (!Array.isArray(rawHoldings) || rawHoldings.length === 0) return undefined;

  const parsed: Holding[] = [];
  for (let i = 0; i < rawHoldings.length; i++) {
    const h = rawHoldings[i];
    if (!h || typeof h !== 'object') continue;
    const symbol = String(h.symbol || '').trim();
    const description = String(h.description || symbol || 'Holding').trim();
    const shares = parseOptionalNumber(h.shares) ?? 0;
    const marketValue = parseOptionalNumber(h.market_value) ?? 0;
    const costBasis = parseOptionalNumber(h.cost_basis);
    const purchasePrice = parseOptionalNumber(h.purchase_price);
    const currency = String(h.currency || fallbackCurrency || 'USD').trim() || 'USD';
    const created =
      typeof h.created === 'number' && Number.isFinite(h.created) && h.created > 0
        ? h.created
        : undefined;
    const id = h.id ? String(h.id) : `${accountId}:${symbol || description}:${i}`;

    parsed.push({
      id,
      symbol,
      description,
      shares,
      marketValue,
      ...(costBasis !== undefined ? { costBasis } : {}),
      ...(purchasePrice !== undefined ? { purchasePrice } : {}),
      currency,
      ...(created !== undefined ? { created } : {}),
    });
  }

  if (parsed.length === 0) return undefined;
  parsed.sort((a, b) => b.marketValue - a.marketValue || a.symbol.localeCompare(b.symbol));
  return parsed;
}

export function inferAccountPretax(account: { name?: string }): boolean {
  const name = account.name || '';
  return /\b(401\(?k\)?|403\(?b\)?|457\(?b\)?|ira|roth|sep|simple\s+ira|hsa|529|tsp|retirement|pension|pre-?tax)\b/i.test(
    name
  );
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
  if (
    /(401k|ira|brokerage|invest|vanguard|fidelity|schwab|roth|wealth|equity)/i.test(name) ||
    (Array.isArray(sfAccount.holdings) && sfAccount.holdings.length > 0)
  ) {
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
  const existingTxMap = new Map(
    [...(prev.transactions || []), ...(prev.pendingTransactions || [])].map((t) => [t.id, t])
  );

  const syncedAccounts: Account[] = payload.accounts.map((sfAcc) => {
    const existing = existingAccountsMap.get(sfAcc.id);
    const balance = Number(sfAcc.balance || 0);
    const availableBalance =
      sfAcc['available-balance'] !== undefined ? Number(sfAcc['available-balance']) : undefined;

    const holdings = parseSimpleFinHoldings(sfAcc.holdings, sfAcc.id, sfAcc.currency || 'USD');

    const inferredPretax = inferAccountPretax(sfAcc);
    const pretax = existing?.pretax !== undefined ? existing.pretax : inferredPretax || undefined;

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
      owner: existing?.owner || 'Default',
      ...(pretax !== undefined ? { pretax } : {}),
      isManual: false,
      ...(holdings ? { holdings } : {}),
    };
  });

  // Preserve manual accounts added by the user
  const manualAccounts = prev.accounts.filter((a) => a.isManual);
  const allAccounts = [...syncedAccounts, ...manualAccounts];

  // Keep previous posted transactions so older history outside the SimpleFIN
  // window is retained. Pending entries are kept in a separate list: they
  // are rebuilt from this payload for synced accounts (so ones that have
  // since posted/dropped don't linger) and carried over for other accounts.
  const postedMap = new Map<string, Transaction>();
  const pendingMap = new Map<string, Transaction>();
  const payloadAccountIds = new Set(payload.accounts.map((a) => a.id));
  if (!prev.demoMode) {
    for (const tx of prev.transactions || []) {
      if (tx.pending) {
        if (!payloadAccountIds.has(tx.accountId)) pendingMap.set(tx.id, { ...tx, pending: true });
      } else {
        postedMap.set(tx.id, { ...tx, pending: false });
      }
    }
    for (const tx of prev.pendingTransactions || []) {
      if (!payloadAccountIds.has(tx.accountId) && !postedMap.has(tx.id)) {
        pendingMap.set(tx.id, { ...tx, pending: true });
      }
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

      const overrideCat = prev.categoryOverrides?.[id];
      const existingSplits = prev.transactionSplits?.[id] || existing?.splits;
      const isManual = Boolean(overrideCat || existing?.manualCategory);
      const categoryId = overrideCat
        ? overrideCat
        : existing?.manualCategory
          ? existing.categoryId
          : matchCategory({ accountId: sfAcc.id, description, payee, merchant, amount }, prev.rules);

      const tx: Transaction = {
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
        manualCategory: isManual || undefined,
        ...(Array.isArray(existingSplits) && existingSplits.length >= 2
          ? { splits: existingSplits.map((s) => ({ ...s })) }
          : {}),
      };
      if (tx.pending) {
        pendingMap.set(id, tx);
        postedMap.delete(id);
      } else {
        postedMap.set(id, tx);
        pendingMap.delete(id);
      }
    }
  }

  const allTransactions = Array.from(postedMap.values()).sort((a, b) => b.timestamp - a.timestamp);
  const allPendingTransactions = Array.from(pendingMap.values()).sort(
    (a, b) => b.timestamp - a.timestamp
  );

  // Record today's net worth snapshot per account owner
  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  const owners = [...new Set(allAccounts.map((a) => a.owner || 'Default'))];
  const todaysSnapshots = owners.map((owner) => {
    const owned = allAccounts.filter((a) => (a.owner || 'Default') === owner);
    const nw = computeCurrentNetWorth(owned);
    return {
      date: todayStr,
      assets: nw.assets,
      liabilities: nw.liabilities,
      netWorth: nw.netWorth,
      investments:
        Math.round(
          owned.filter((a) => a.type === 'investment').reduce((s, a) => s + a.balance, 0) * 100
        ) / 100,
      source: 'sync' as const,
      owner,
    };
  });

  const snapshots = prev.demoMode
    ? []
    : [
        ...prev.snapshots.filter(
          (s) =>
            !(
              s.date === todayStr &&
              (s.owner === undefined || owners.includes(s.owner))
            )
        ),
        ...todaysSnapshots,
      ];
  snapshots.sort(
    (a, b) => a.date.localeCompare(b.date) || (a.owner ?? '').localeCompare(b.owner ?? '')
  );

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
    pendingTransactions: allPendingTransactions,
    snapshots,
  };
}
