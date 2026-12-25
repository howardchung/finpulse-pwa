import {
  splitPersistedPendingTransactions,
  type PersistedAccount,
  type PersistedAppState,
  type PersistedRule,
  type PersistedSnapshot,
  type PersistedTransaction,
} from './sync.js';

export interface RevisionedAppState extends PersistedAppState {
  revision?: number;
}

/**
 * Smart conflict merger used when a client submits PUT /api/state with a stale
 * baseRevision (e.g. a daily SimpleFIN background sync or another device updated
 * the server while the client tab was open).
 *
 * Strategy:
 * - Preserves newer SimpleFIN balances, transactions, and snapshots from the server.
 * - Preserves user's manual category edits, new rules, custom categories, and tax config
 *   from the incoming client state.
 */
export function mergeConflictingStates(
  serverState: RevisionedAppState,
  clientState: RevisionedAppState
): RevisionedAppState {
  const serverSyncTs = serverState.lastSyncedAt ?? 0;
  const clientSyncTs = clientState.lastSyncedAt ?? 0;
  const serverIsNewerSync = serverSyncTs >= clientSyncTs;

  // 1. Merge Categories (union by id; client edits to names/budgets win on overlap)
  const catMap = new Map<string, Record<string, unknown>>();
  for (const c of serverState.categories || []) {
    const id = String(c.id || '');
    if (id) catMap.set(id, c);
  }
  for (const c of clientState.categories || []) {
    const id = String(c.id || '');
    if (id) catMap.set(id, c);
  }
  const categories = Array.from(catMap.values());

  // 2. Merge Rules (union by normalized condition key; client wins on overlap)
  const ruleKey = (r: PersistedRule) =>
    [
      r.pattern.trim().toLowerCase(),
      r.matchField,
      r.accountId || '',
      r.amountSign || '',
      r.amountMin ?? '',
      r.amountMax ?? '',
    ].join('|');
  const ruleMap = new Map<string, PersistedRule>();
  for (const r of serverState.rules || []) {
    ruleMap.set(ruleKey(r), r);
  }
  for (const r of clientState.rules || []) {
    ruleMap.set(ruleKey(r), r);
  }
  const rules = Array.from(ruleMap.values());

  // 3. Merge Accounts (prefer balances from newer sync, union manual accounts)
  const accMap = new Map<string, PersistedAccount>();
  const primaryAccounts = serverIsNewerSync ? serverState.accounts : clientState.accounts;
  const secondaryAccounts = serverIsNewerSync ? clientState.accounts : serverState.accounts;

  for (const acc of secondaryAccounts || []) {
    accMap.set(acc.id, acc);
  }
  for (const acc of primaryAccounts || []) {
    const other = accMap.get(acc.id);
    const clientAcc = clientState.accounts.find((a) => a.id === acc.id);
    if (other && acc.isManual && other.isManual) {
      accMap.set(acc.id, clientAcc || acc);
    } else {
      // Preserve user's owner, type & pretax edits from client state
      const pretax = clientAcc?.pretax !== undefined ? clientAcc.pretax : acc.pretax;
      accMap.set(acc.id, {
        ...acc,
        type: clientAcc?.type || acc.type,
        owner: clientAcc?.owner || acc.owner,
        ...(pretax !== undefined ? { pretax } : {}),
      });
    }
  }
  const accounts = Array.from(accMap.values());

  // 4. Merge Transactions (union by id; keep newly synced server txns + preserve manual categories).
  // Posted and pending entries are merged in one id-keyed map (each side's
  // pending list plus any legacy pending entries inside its transactions),
  // then partitioned back into separate lists at the end.
  const mergeTxLists = (
    serverTxs: PersistedTransaction[],
    clientTxs: PersistedTransaction[]
  ): PersistedTransaction[] => {
    const map = new Map<string, PersistedTransaction>();
    for (const tx of serverTxs) map.set(tx.id, tx);
    for (const cTx of clientTxs) {
      const sTx = map.get(cTx.id);
      if (!sTx) {
        map.set(cTx.id, cTx);
      } else {
        // Both have this transaction: preserve manual categorization (client takes precedence if manually edited)
        const base = serverIsNewerSync ? sTx : cTx;
        if (cTx.manualCategory) {
          map.set(cTx.id, { ...base, categoryId: cTx.categoryId, manualCategory: true });
        } else if (sTx.manualCategory) {
          map.set(cTx.id, { ...base, categoryId: sTx.categoryId, manualCategory: true });
        } else {
          map.set(cTx.id, base);
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => b.timestamp - a.timestamp);
  };
  const allMergedTxs = mergeTxLists(
    [
      ...(serverState.transactions || []),
      ...(serverState.pendingTransactions || []),
    ],
    [
      ...(clientState.transactions || []),
      ...(clientState.pendingTransactions || []),
    ]
  );
  const { transactions, pendingTransactions } =
    splitPersistedPendingTransactions(allMergedTxs);

  // 5. Merge Net Worth Snapshots (union by date+owner; newer sync wins on same date+owner)
  const snapMap = new Map<string, PersistedSnapshot>();
  const firstSnaps = serverIsNewerSync ? clientState.snapshots : serverState.snapshots;
  const secondSnaps = serverIsNewerSync ? serverState.snapshots : clientState.snapshots;
  for (const s of firstSnaps || []) snapMap.set(`${s.date}|${s.owner ?? ''}`, s);
  for (const s of secondSnaps || []) snapMap.set(`${s.date}|${s.owner ?? ''}`, s);
  const snapshots = Array.from(snapMap.values()).sort(
    (a, b) => a.date.localeCompare(b.date) || (a.owner ?? '').localeCompare(b.owner ?? '')
  );

  // Per-owner config maps merge at the owner level so edits made on different
  // devices/owners are not dropped when one side has no entry for the other.
  const mergeOwnerMaps = <T>(
    server?: Record<string, T>,
    client?: Record<string, T>
  ): Record<string, T> | undefined => {
    if (!server && !client) return undefined;
    return { ...(server || {}), ...(client || {}) };
  };

  // King County valuations: keep the newest fetched value for each property.
  let propertyValues: RevisionedAppState['propertyValues'];
  if (serverState.propertyValues || clientState.propertyValues) {
    propertyValues = { ...(serverState.propertyValues || {}) };
    for (const [accountId, valuation] of Object.entries(clientState.propertyValues || {})) {
      const existing = propertyValues[accountId];
      if (!existing || (valuation.fetchedAt || 0) >= (existing.fetchedAt || 0)) {
        propertyValues[accountId] = valuation;
      }
    }
  }

  return {
    ...serverState,
    ...clientState,
    accessUrl: clientState.accessUrl || serverState.accessUrl,
    demoMode: serverState.demoMode && clientState.demoMode,
    lastSyncedAt: Math.max(serverSyncTs, clientSyncTs) || null,
    syncErrors: serverIsNewerSync ? serverState.syncErrors : clientState.syncErrors,
    accounts,
    transactions,
    pendingTransactions,
    categories,
    rules,
    snapshots,
    taxConfigs: mergeOwnerMaps(serverState.taxConfigs, clientState.taxConfigs),
    categoryBudgets: mergeOwnerMaps(serverState.categoryBudgets, clientState.categoryBudgets),
    transactionSplits: mergeOwnerMaps(serverState.transactionSplits, clientState.transactionSplits),
    propertyValues,
  };
}
