import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Landmark,
  LayoutDashboard,
  PieChart,
  Receipt,
  Settings2,
  Tags,
  TrendingUp,
  User,
  WifiOff,
} from 'lucide-react';
import type {
  Account,
  AccountType,
  AppState,
  Category,
  CategoryRule,
  NetWorthSnapshot,
  TaxConfig,
  TransactionSplit,
} from './types';
import {
  fetchServerState,
  loadAppState,
  saveAppState,
  saveServerState,
} from './lib/storage';
import { createDemoState } from './lib/demoData';
import { hydrateGitHubConfigFromLocation } from './lib/githubClient';
import { DEFAULT_OWNER, extractCategoryOverrides, normalizeOwners, replayCategorization, applyOwnerCategoryBudgets, getOwnerTaxConfig, getOwnerProjectionConfig, resolveDefaultOwnerName, resolveSyncedOwners, slugifyOwner } from './lib/stateSplit';
import { applyTransactionSplits, extractTransactionSplits } from './lib/splits';
import type { NetWorthProjectionConfig } from './lib/projection';
import { formatRelativeTime } from './lib/format';
import { DashboardView } from './components/DashboardView';
import { TransactionsView } from './components/TransactionsView';
import { NetWorthView } from './components/NetWorthView';
import { CashFlowView } from './components/CashFlowView';
import { BreakdownView } from './components/BreakdownView';
import { TaxEstimateView } from './components/TaxEstimateView';
import { CategoriesView } from './components/CategoriesView';
import { SimpleFinModal } from './components/SimpleFinModal';
import { ExportModal } from './components/ExportModal';

// Lazy-loaded so the FinPulse bundle excludes Casey's Budget (which also has
// its own standalone entry in src/caseys-budget/main.tsx).
const CaseysBudgetView = React.lazy(() =>
  import('./caseys-budget/CaseysBudgetView').then((m) => ({ default: m.CaseysBudgetView }))
);

type TabKey =
  | 'dashboard'
  | 'transactions'
  | 'networth'
  | 'cashflow'
  | 'breakdown'
  | 'tax'
  | 'categories'
  | 'caseys-budget';

const NAV_ITEMS: Array<{ key: TabKey; label: string; shortLabel: string; icon: React.FC<{ size?: number }> }> = [
  { key: 'dashboard', label: 'Overview', shortLabel: 'Home', icon: LayoutDashboard },
  { key: 'transactions', label: 'Transactions', shortLabel: 'Txns', icon: Receipt },
  { key: 'networth', label: 'Net Worth', shortLabel: 'Worth', icon: TrendingUp },
  { key: 'cashflow', label: 'Monthly Cash Flow', shortLabel: 'Flow', icon: BarChart3 },
  { key: 'breakdown', label: 'Category & Merchant', shortLabel: 'Split', icon: PieChart },
  { key: 'tax', label: 'Federal Tax Est.', shortLabel: 'Taxes', icon: Landmark },
  { key: 'categories', label: 'Categories & Rules', shortLabel: 'Rules', icon: Tags },
];

const VALID_TABS = new Set<TabKey>([...NAV_ITEMS.map((n) => n.key), 'caseys-budget']);

function isCaseysBudgetPath(): boolean {
  return typeof window !== 'undefined' && /^\/caseys-budget(\/|$)/i.test(window.location.pathname);
}

function parseHash(): { tab: TabKey; owner: string } {
  const hash = window.location.hash.replace(/^#\/?/, '');
  const [pathPart, queryPart] = hash.split('?');
  const rawTab = (pathPart || '').toLowerCase();
  const defaultTab: TabKey = isCaseysBudgetPath() ? 'caseys-budget' : 'dashboard';
  // The former Future Net Worth page now lives on the Net Worth page;
  // keep its old links landing there instead of on the dashboard.
  const aliasedTab = rawTab === 'future-net-worth' ? 'networth' : rawTab;
  const tab: TabKey = VALID_TABS.has(aliasedTab as TabKey) ? (aliasedTab as TabKey) : defaultTab;
  const params = new URLSearchParams(queryPart || '');
  const rawOwner = (params.get('owner') || '').trim();
  const owner = rawOwner || DEFAULT_OWNER;
  return { tab, owner };
}

function buildHash(tab: TabKey, owner: string): string {
  const existingHash = window.location.hash.replace(/^#\/?/, '');
  const existingQuery = existingHash.includes('?') ? existingHash.split('?')[1] : '';
  const existingParams = new URLSearchParams(existingQuery);
  const params = new URLSearchParams();
  if (owner && owner !== DEFAULT_OWNER) {
    params.set('owner', owner);
  }
  for (const key of ['token', 'gh_token', 'repo', 'branch']) {
    const val = existingParams.get(key);
    if (val) params.set(key, val);
  }
  const qs = params.toString();
  return qs ? `#/${tab}?${qs}` : `#/${tab}`;
}

export const App: React.FC = () => {
  // Hydrate ?token=... / #token=... from URL before initial data fetches
  useMemo(() => hydrateGitHubConfigFromLocation(), []);

  const [state, setState] = useState<AppState>(() => loadAppState());
  const initialRoute = useMemo(() => parseHash(), []);
  const [tab, setTabState] = useState<TabKey>(initialRoute.tab);
  const [selectedOwner, setSelectedOwnerState] = useState<string>(initialRoute.owner);

  const updateHash = (nextTab: TabKey, nextOwner: string) => {
    const targetHash = buildHash(nextTab, nextOwner);
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    }
  };

  const setTab = (next: TabKey) => {
    setTabState(next);
    updateHash(next, selectedOwner);
  };

  const setSelectedOwner = (nextOwner: string) => {
    setSelectedOwnerState(nextOwner);
    updateHash(tab, nextOwner);
  };

  useEffect(() => {
    const onHashChange = () => {
      const parsed = parseHash();
      setTabState(parsed.tab);
      setSelectedOwnerState(parsed.owner);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [isOffline, setIsOffline] = useState(() => !navigator.onLine);
  const [serverSyncStatus, setServerSyncStatus] = useState<'loading' | 'saved' | 'saving' | 'offline'>('loading');
  const hydratedFromServerRef = useRef(false);
  const skipNextServerSaveRef = useRef(false);
  const serverRevisionRef = useRef<number | undefined>(undefined);
  const syncedRevisionRef = useRef<number | undefined>(undefined);
  const pendingSaveRef = useRef<AppState | null>(null);
  const saveTimerRef = useRef<number | null>(null);

  const flushPendingSave = async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const toSave = pendingSaveRef.current;
    if (!toSave || !navigator.onLine) return;
    pendingSaveRef.current = null;
    try {
      const res = await saveServerState(toSave, serverRevisionRef.current);
      serverRevisionRef.current = res.revision;
      if (res.merged && res.state) {
        skipNextServerSaveRef.current = true;
        setState(res.state);
        saveAppState(res.state);
      }
      setServerSyncStatus('saved');
    } catch {
      pendingSaveRef.current = toSave;
      setServerSyncStatus('offline');
    }
  };

  // Hydrate from server on startup (server is source of truth; migrate local state if server is empty)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetchServerState();
        if (cancelled) return;
        hydratedFromServerRef.current = true;
        if (res.exists && res.state) {
          serverRevisionRef.current = res.revision;
          syncedRevisionRef.current = res.syncedRevision;
          skipNextServerSaveRef.current = true;
          setState(res.state);
          saveAppState(res.state);
          if (!cancelled) setServerSyncStatus('saved');
        } else if (initialRoute.tab !== 'caseys-budget') {
          // Seed user.json with current local state
          const saved = await saveServerState(state);
          serverRevisionRef.current = saved.revision;
          if (!cancelled) setServerSyncStatus('saved');
        }
      } catch {
        if (!cancelled) {
          hydratedFromServerRef.current = true;
          setServerSyncStatus('offline');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Flush pending edits when hiding/leaving the tab; auto-refresh when returning
  useEffect(() => {
    const onVisibility = async () => {
      if (document.visibilityState === 'hidden') {
        void flushPendingSave();
        return;
      }
      if (document.visibilityState !== 'visible' || !navigator.onLine || pendingSaveRef.current) {
        return;
      }
      try {
        const res = await fetchServerState();
        const userChanged =
          typeof res.revision === 'number' &&
          (serverRevisionRef.current === undefined || res.revision > serverRevisionRef.current);
        const syncedChanged =
          typeof res.syncedRevision === 'number' &&
          (syncedRevisionRef.current === undefined || res.syncedRevision > syncedRevisionRef.current);
        if (res.exists && res.state && (userChanged || syncedChanged)) {
          serverRevisionRef.current = res.revision;
          syncedRevisionRef.current = res.syncedRevision;
          skipNextServerSaveRef.current = true;
          setState(res.state);
          saveAppState(res.state);
          setServerSyncStatus('saved');
        }
      } catch {
        // Ignore offline/network errors on tab focus
      }
    };
    const onPageHide = () => {
      void flushPendingSave();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist state to localStorage immediately + 10s debounced commit to GitHub data branch
  useEffect(() => {
    saveAppState(state);

    if (!hydratedFromServerRef.current) return;
    if (skipNextServerSaveRef.current) {
      skipNextServerSaveRef.current = false;
      return;
    }
    if (isOffline) {
      pendingSaveRef.current = state;
      setServerSyncStatus('offline');
      return;
    }

    pendingSaveRef.current = state;
    setServerSyncStatus('saving');
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      void flushPendingSave();
    }, 10_000);

    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, isOffline]);

  // Online / offline listeners
  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const pullLatestFromGitHub = async () => {
    const res = await fetchServerState();
    hydratedFromServerRef.current = true;
    if (res.exists && res.state) {
      serverRevisionRef.current = res.revision;
      syncedRevisionRef.current = res.syncedRevision;
      skipNextServerSaveRef.current = true;
      setState(res.state);
      saveAppState(res.state);
      setServerSyncStatus('saved');
    }
  };

  const handleCategorizeTransaction = (txId: string, categoryId: string) => {
    setState((prev) => {
      const nextOverrides = {
        ...extractCategoryOverrides(prev),
        [txId]: categoryId,
      };
      const categorize = (t: (typeof prev.transactions)[number]) =>
        t.id === txId ? { ...t, categoryId, manualCategory: true } : t;
      return {
        ...prev,
        categoryOverrides: nextOverrides,
        transactions: prev.transactions.map(categorize),
        pendingTransactions: (prev.pendingTransactions || []).map(categorize),
      };
    });
  };

  const handleSplitTransaction = (txId: string, splits: TransactionSplit[] | null) => {
    setState((prev) => {
      const nextSplits = { ...extractTransactionSplits(prev) };
      if (splits && splits.length >= 2) {
        nextSplits[txId] = splits.map((s) => ({ ...s }));
      } else {
        delete nextSplits[txId];
      }
      return {
        ...prev,
        transactionSplits: nextSplits,
        transactions: applyTransactionSplits(prev.transactions, nextSplits),
        pendingTransactions: applyTransactionSplits(prev.pendingTransactions || [], nextSplits),
      };
    });
  };

  const handleCategorizeSplit = (txId: string, splitId: string, categoryId: string) => {
    setState((prev) => {
      const nextSplits = { ...extractTransactionSplits(prev) };
      const existing = nextSplits[txId];
      if (!existing || existing.length < 2) return prev;
      nextSplits[txId] = existing.map((s) =>
        s.id === splitId ? { ...s, categoryId } : s
      );
      return {
        ...prev,
        transactionSplits: nextSplits,
        transactions: applyTransactionSplits(prev.transactions, nextSplits),
        pendingTransactions: applyTransactionSplits(prev.pendingTransactions || [], nextSplits),
      };
    });
  };

  const handleBulkCategorizeTransactions = (
    txIds: string[],
    categoryId: string,
    saveMerchantRules = false
  ) => {
    if (txIds.length === 0) return;
    const idSet = new Set(txIds);
    setState((prev) => {
      const nextOverrides = { ...extractCategoryOverrides(prev) };
      let nextRules = prev.rules;

      if (saveMerchantRules) {
        const merchants = new Set<string>();
        for (const tx of [...prev.transactions, ...(prev.pendingTransactions || [])]) {
          if (idSet.has(tx.id)) {
            if (tx.merchant) {
              merchants.add(tx.merchant);
              delete nextOverrides[tx.id];
            } else {
              nextOverrides[tx.id] = categoryId;
            }
          }
        }
        nextRules = [...prev.rules];
        for (const merchant of merchants) {
          const lower = merchant.toLowerCase();
          const existingIdx = nextRules.findIndex(
            (r) =>
              r.pattern.toLowerCase() === lower &&
              !r.accountId &&
              !r.amountSign &&
              r.amountMin === undefined &&
              r.amountMax === undefined
          );
          if (existingIdx >= 0) {
            nextRules[existingIdx] = { ...nextRules[existingIdx], categoryId };
          } else {
            nextRules.unshift({
              id: `rule_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              pattern: merchant,
              categoryId,
              matchField: 'merchant',
            });
          }
        }
        return {
          ...prev,
          rules: nextRules,
          categoryOverrides: nextOverrides,
          transactions: replayCategorization(prev.transactions, nextRules, nextOverrides),
          pendingTransactions: replayCategorization(
            prev.pendingTransactions || [],
            nextRules,
            nextOverrides
          ),
        };
      }

      for (const txId of idSet) {
        nextOverrides[txId] = categoryId;
      }
      const bulkCategorize = (t: (typeof prev.transactions)[number]) =>
        idSet.has(t.id) ? { ...t, categoryId, manualCategory: true } : t;
      return {
        ...prev,
        rules: nextRules,
        categoryOverrides: nextOverrides,
        transactions: prev.transactions.map(bulkCategorize),
        pendingTransactions: (prev.pendingTransactions || []).map(bulkCategorize),
      };
    });
  };

  const handleApplyRuleToMerchant = (merchant: string, categoryId: string) => {
    const lower = merchant.toLowerCase();
    setState((prev) => {
      const existingRule = prev.rules.find(
        (r) =>
          r.pattern.toLowerCase() === lower &&
          !r.accountId &&
          !r.amountSign &&
          r.amountMin === undefined &&
          r.amountMax === undefined
      );
      const nextRules = existingRule
        ? prev.rules.map((r) => (r.id === existingRule.id ? { ...r, categoryId } : r))
        : [
            {
              id: `rule_${Date.now()}`,
              pattern: merchant,
              categoryId,
              matchField: 'merchant' as const,
            },
            ...prev.rules,
          ];

      // Clear per-transaction overrides for this merchant so the rule governs them
      const nextOverrides = { ...extractCategoryOverrides(prev) };
      for (const tx of [...prev.transactions, ...(prev.pendingTransactions || [])]) {
        if (tx.merchant.toLowerCase() === lower) {
          delete nextOverrides[tx.id];
        }
      }

      return {
        ...prev,
        rules: nextRules,
        categoryOverrides: nextOverrides,
        transactions: replayCategorization(prev.transactions, nextRules, nextOverrides),
        pendingTransactions: replayCategorization(
          prev.pendingTransactions || [],
          nextRules,
          nextOverrides
        ),
      };
    });
  };

  const handleUpdateAccountType = (accountId: string, type: AccountType) => {
    setState((prev) => ({
      ...prev,
      accounts: prev.accounts.map((a) => (a.id === accountId ? { ...a, type } : a)),
    }));
  };

  const handleUpdateAccountOwner = (accountId: string, owner: string) => {
    setState((prev) => ({
      ...prev,
      accounts: prev.accounts.map((a) => (a.id === accountId ? { ...a, owner } : a)),
    }));
  };

  // Adds a user to the persisted owners list (`owners` in user.json, via
  // extractUserState). Returns false for empty/reserved/duplicate names;
  // duplicates are matched case-insensitively against the default user and
  // the currently listed owners.
  const handleAddOwner = (name: string): boolean => {
    const trimmed = name.trim();
    if (!trimmed || trimmed.toLowerCase() === 'all') return false;
    const existing = resolveSyncedOwners(state);
    if (existing.some((o) => o.trim().toLowerCase() === trimmed.toLowerCase())) return false;
    setState((prev) => ({
      ...prev,
      owners: normalizeOwners([...(prev.owners || []), trimmed]),
    }));
    return true;
  };

  // Renames the default user (persisted as `defaultOwnerName` in user.json).
  // Migrates live ownership: accounts owned by the old default name (or with
  // no owner) and snapshots recorded under it move to the new name. Returns
  // false for empty/reserved names, the current name, or collisions (by name
  // or filename slug) with other owners.
  const handleRenameDefaultOwner = (name: string): boolean => {
    const trimmed = name.trim();
    if (!trimmed || trimmed.toLowerCase() === 'all') return false;
    const currentName = resolveDefaultOwnerName(state);
    if (trimmed.toLowerCase() === currentName.toLowerCase()) return false;
    const otherOwners = resolveSyncedOwners(state).filter(
      (o) => o.toLowerCase() !== currentName.toLowerCase()
    );
    if (
      otherOwners.some(
        (o) => o.toLowerCase() === trimmed.toLowerCase() || slugifyOwner(o) === slugifyOwner(trimmed)
      )
    ) {
      return false;
    }
    setState((prev) => {
      const oldName = resolveDefaultOwnerName(prev);
      return {
        ...prev,
        defaultOwnerName: trimmed,
        accounts: prev.accounts.map((a) =>
          (a.owner || oldName) === oldName ? { ...a, owner: trimmed } : a
        ),
        snapshots: prev.snapshots.map((s) =>
          s.owner === oldName ? { ...s, owner: trimmed } : s
        ),
      };
    });
    return true;
  };

  // Deletes a non-default user from the persisted owners list (`owners` in
  // user.json). Their accounts (and manual snapshots) are reassigned to the
  // default user rather than deleted. Returns false for the default user,
  // the reserved "All" name, or a user that does not exist.
  const handleDeleteOwner = (name: string): boolean => {
    const trimmed = name.trim();
    if (!trimmed || trimmed.toLowerCase() === 'all') return false;
    const defaultName = resolveDefaultOwnerName(state);
    if (trimmed.toLowerCase() === defaultName.toLowerCase()) return false;
    const target = resolveSyncedOwners(state).find(
      (o) => o.toLowerCase() === trimmed.toLowerCase()
    );
    if (!target) return false;
    setState((prev) => {
      const prevDefault = resolveDefaultOwnerName(prev);
      return {
        ...prev,
        owners: normalizeOwners(
          (prev.owners || []).filter((o) => o.toLowerCase() !== target.toLowerCase())
        ),
        accounts: prev.accounts.map((a) =>
          a.owner?.toLowerCase() === target.toLowerCase() ? { ...a, owner: prevDefault } : a
        ),
        snapshots: prev.snapshots.map((s) =>
          s.source === 'manual' && s.owner?.toLowerCase() === target.toLowerCase()
            ? { ...s, owner: prevDefault }
            : s
        ),
      };
    });
    if (selectedOwner.toLowerCase() === target.toLowerCase()) {
      setSelectedOwner(defaultName);
    }
    return true;
  };

  const ownerOptions = useMemo(() => resolveSyncedOwners(state), [state.owners, state.defaultOwnerName]);

  // Keep the selection on the default user across a rename (or when a
  // renamed default user is loaded and the URL still carries the old
  // placeholder default selection).
  const resolvedDefaultName = resolveDefaultOwnerName(state);
  useEffect(() => {
    if (selectedOwner === DEFAULT_OWNER && resolvedDefaultName !== DEFAULT_OWNER) {
      setSelectedOwner(resolvedDefaultName);
    }
  }, [resolvedDefaultName, selectedOwner]);

  const scopedState = useMemo<AppState>(() => {
    if (selectedOwner === 'All') return state;
    const accounts = state.accounts.filter((a) => (a.owner || resolvedDefaultName) === selectedOwner);
    const accIds = new Set(accounts.map((a) => a.id));
    const transactions = state.transactions.filter((t) => accIds.has(t.accountId));
    const pendingTransactions = (state.pendingTransactions || []).filter((t) =>
      accIds.has(t.accountId)
    );
    // Snapshots are recorded per owner: per-person views get only their own
    // owner's snapshots; All keeps everything (the series aggregates/sums
    // per-owner snapshots by date, with legacy household ones as fallback)
    return {
      ...state,
      accounts,
      transactions,
      pendingTransactions,
      snapshots:
        selectedOwner === 'All'
          ? state.snapshots
          : state.snapshots.filter((s) => s.owner === selectedOwner),
      categories: applyOwnerCategoryBudgets(state.categories, state.categoryBudgets, selectedOwner),
      taxConfig: getOwnerTaxConfig(state, selectedOwner),
      projectionConfig: getOwnerProjectionConfig(state, selectedOwner),
    };
  }, [state, selectedOwner]);

  const handleAddManualAccount = (account: Omit<Account, 'id' | 'balanceDate' | 'isManual'>) => {
    const newAcc: Account = {
      ...account,
      owner: account.owner || (selectedOwner === 'All' ? resolvedDefaultName : selectedOwner),
      id: `manual_${Date.now()}`,
      balanceDate: Math.floor(Date.now() / 1000),
      isManual: true,
    };
    setState((prev) => ({
      ...prev,
      accounts: [...prev.accounts, newAcc],
    }));
  };

  const handleDeleteManualAccount = (accountId: string) => {
    setState((prev) => ({
      ...prev,
      accounts: prev.accounts.filter((a) => a.id !== accountId),
    }));
  };

  const handleUpdateManualAccount = (
    accountId: string,
    patch: Partial<Pick<Account, 'name' | 'balance' | 'propertyMeta'>>
  ) => {
    setState((prev) => ({
      ...prev,
      accounts: prev.accounts.map((a) =>
        a.id === accountId
          ? { ...a, ...patch, balanceDate: Math.floor(Date.now() / 1000) }
          : a
      ),
    }));
  };

  const handleAddManualSnapshot = (snapshot: NetWorthSnapshot) => {
    setState((prev) => {
      const next = [
        ...prev.snapshots.filter(
          (s) => !(s.date === snapshot.date && (s.owner ?? '') === (snapshot.owner ?? ''))
        ),
        snapshot,
      ].sort(
        (a, b) => a.date.localeCompare(b.date) || (a.owner ?? '').localeCompare(b.owner ?? '')
      );
      return { ...prev, snapshots: next };
    });
  };

  const handleUpdateProjectionConfig = (patch: Partial<NetWorthProjectionConfig>) => {
    setState((prev) => {
      if (selectedOwner === 'All') {
        return {
          ...prev,
          projectionConfig: { ...(prev.projectionConfig ?? {}), ...patch } as NetWorthProjectionConfig,
        };
      }
      const current = prev.projectionConfigs?.[selectedOwner] ?? prev.projectionConfig;
      return {
        ...prev,
        projectionConfigs: {
          ...(prev.projectionConfigs || {}),
          [selectedOwner]: { ...(current ?? {}), ...patch } as NetWorthProjectionConfig,
        },
      };
    });
  };

  const handleUpdateTaxConfig = (patch: Partial<TaxConfig>) => {
    setState((prev) => {
      if (selectedOwner === 'All') {
        return { ...prev, taxConfig: { ...prev.taxConfig, ...patch } };
      }
      const current = prev.taxConfigs?.[selectedOwner] ?? prev.taxConfig;
      return {
        ...prev,
        taxConfigs: {
          ...(prev.taxConfigs || {}),
          [selectedOwner]: { ...current, ...patch },
        },
      };
    });
  };

  const handleAddCategory = (cat: Omit<Category, 'id'>) => {
    const id = `cat_${Date.now()}`;
    const { monthlyBudget, ...rest } = cat;
    setState((prev) => {
      const base: Category = {
        ...rest,
        id,
        // In the All view the budget is shared; for a specific owner it lives
        // in that owner's budget map so other owners are unaffected.
        monthlyBudget: selectedOwner === 'All' ? monthlyBudget : undefined,
      };
      if (selectedOwner === 'All') {
        return { ...prev, categories: [...prev.categories, base] };
      }
      const ownerBudgets = { ...(prev.categoryBudgets?.[selectedOwner] || {}) };
      if (monthlyBudget !== undefined) ownerBudgets[id] = monthlyBudget;
      return {
        ...prev,
        categories: [...prev.categories, base],
        categoryBudgets: {
          ...(prev.categoryBudgets || {}),
          [selectedOwner]: ownerBudgets,
        },
      };
    });
  };

  const handleUpdateCategoryBudget = (categoryId: string, monthlyBudget: number | undefined) => {
    setState((prev) => {
      if (selectedOwner === 'All') {
        return {
          ...prev,
          categories: prev.categories.map((c) =>
            c.id === categoryId ? { ...c, monthlyBudget } : c
          ),
        };
      }
      const ownerBudgets = { ...(prev.categoryBudgets?.[selectedOwner] || {}) };
      // null records an explicit clear so it does not fall back to the shared budget
      ownerBudgets[categoryId] = monthlyBudget ?? null;
      return {
        ...prev,
        categoryBudgets: {
          ...(prev.categoryBudgets || {}),
          [selectedOwner]: ownerBudgets,
        },
      };
    });
  };

  const handleDeleteCategory = (categoryId: string) => {
    setState((prev) => {
      const nextOverrides = { ...extractCategoryOverrides(prev) };
      for (const [txId, catId] of Object.entries(nextOverrides)) {
        if (catId === categoryId) {
          delete nextOverrides[txId];
        }
      }
      const nextSplits: Record<string, TransactionSplit[]> = {};
      for (const [txId, splits] of Object.entries(extractTransactionSplits(prev))) {
        nextSplits[txId] = splits.map((s) =>
          s.categoryId === categoryId ? { ...s, categoryId: 'uncategorized' } : s
        );
      }
      const nextRules = prev.rules.filter((r) => r.categoryId !== categoryId);
      const clearDeleted = (t: (typeof prev.transactions)[number]) =>
        t.categoryId === categoryId ? { ...t, categoryId: 'uncategorized' } : t;
      const replayed = applyTransactionSplits(
        replayCategorization(prev.transactions, nextRules, nextOverrides).map(clearDeleted),
        nextSplits
      );
      const replayedPending = applyTransactionSplits(
        replayCategorization(
          prev.pendingTransactions || [],
          nextRules,
          nextOverrides
        ).map(clearDeleted),
        nextSplits
      );
      let categoryBudgets = prev.categoryBudgets;
      if (categoryBudgets) {
        categoryBudgets = Object.fromEntries(
          Object.entries(categoryBudgets).map(([owner, budgets]) => {
            const next = { ...budgets };
            delete next[categoryId];
            return [owner, next];
          })
        );
      }
      return {
        ...prev,
        categories: prev.categories.filter((c) => c.id !== categoryId),
        rules: nextRules,
        categoryOverrides: nextOverrides,
        transactionSplits: nextSplits,
        transactions: replayed,
        pendingTransactions: replayedPending,
        categoryBudgets,
      };
    });
  };

  const handleAddRule = (rule: Omit<CategoryRule, 'id'>) => {
    setState((prev) => ({
      ...prev,
      rules: [{ ...rule, id: `rule_${Date.now()}` }, ...prev.rules],
    }));
  };

  const handleUpdateRuleCategory = (ruleId: string, categoryId: string) => {
    setState((prev) => ({
      ...prev,
      rules: prev.rules.map((r) => (r.id === ruleId ? { ...r, categoryId } : r)),
    }));
  };

  const handleDeleteRule = (ruleId: string) => {
    setState((prev) => ({
      ...prev,
      rules: prev.rules.filter((r) => r.id !== ruleId),
    }));
  };

  const handleRerunAutoCategorize = () => {
    let updated = 0;
    setState((prev) => {
      const overrides = extractCategoryOverrides(prev);
      const nextTxs = replayCategorization(prev.transactions, prev.rules, overrides);
      for (let i = 0; i < prev.transactions.length; i++) {
        if (nextTxs[i].categoryId !== prev.transactions[i].categoryId) {
          updated++;
        }
      }
      const prevPending = prev.pendingTransactions || [];
      const nextPending = replayCategorization(prevPending, prev.rules, overrides);
      for (let i = 0; i < prevPending.length; i++) {
        if (nextPending[i].categoryId !== prevPending[i].categoryId) {
          updated++;
        }
      }
      return {
        ...prev,
        categoryOverrides: overrides,
        transactions: nextTxs,
        pendingTransactions: nextPending,
      };
    });
    return updated;
  };

  const currentNav = NAV_ITEMS.find((n) => n.key === tab) || NAV_ITEMS[0];

  if (tab === 'caseys-budget') {
    return (
      <React.Suspense
        fallback={<div style={{ padding: 24 }}>Loading Casey&rsquo;s Budget…</div>}
      >
        {/* CaseysBudgetView always targets Casey internally — never `selectedOwner`. */}
        <CaseysBudgetView
          state={state}
          isOffline={isOffline}
          onPullFromGitHub={pullLatestFromGitHub}
        />
      </React.Suspense>
    );
  }

  return (
    <div className="finpulse-root">
      <div className="app-shell">
      {/* Desktop Sidebar */}
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">FP</div>
          <div>
            <div className="brand-title">FinPulse</div>
            <div className="brand-sub">SimpleFIN Money PWA</div>
          </div>
        </div>

        <nav className="nav-list">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                className={`nav-item ${tab === item.key ? 'active' : ''}`}
                onClick={() => setTab(item.key)}
              >
                <Icon size={17} />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="sync-status-pill">
            <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <span className={`status-dot ${state.demoMode ? 'demo' : 'live'}`} />
              {state.demoMode ? 'Demo Data' : 'SimpleFIN Live'}
            </span>
            <span style={{ fontSize: 11, color: '#94a3b8' }}>
              {formatRelativeTime(state.lastSyncedAt)}
            </span>
          </div>
          <div style={{ fontSize: 11, color: '#94a3b8', padding: '0 4px' }}>
            Storage:{' '}
            {serverSyncStatus === 'saved'
              ? 'Saved to server'
              : serverSyncStatus === 'saving'
              ? 'Saving to server...'
              : serverSyncStatus === 'loading'
              ? 'Loading...'
              : 'Local cache (offline)'}
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="main-area">
        <header className="topbar">
          <div className="topbar-title-row">
            <h1 className="topbar-title">{currentNav.label}</h1>
          </div>
          <div className="topbar-actions">
            <label className="topbar-owner">
              <User size={14} />
              <select
                className="select"
                value={selectedOwner}
                onChange={(e) => setSelectedOwner(e.target.value)}
                aria-label="Filter by account owner"
              >
                {ownerOptions.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
                <option value="All">All Accounts</option>
              </select>
            </label>
            {isOffline && (
              <span className="badge badge-amber">
                <WifiOff size={12} /> <span className="hide-mobile">Offline Mode</span>
              </span>
            )}
            <button
              className="btn btn-sm"
              onClick={() => setShowSyncModal(true)}
              title="SimpleFIN & GitHub Token Settings"
              aria-label="SimpleFIN & GitHub Token Settings"
            >
              <Settings2 size={13} /> <span>Settings</span>
            </button>
          </div>
        </header>

        <main className="page-content">
          {tab === 'dashboard' && (
            <DashboardView
              state={scopedState}
              allAccounts={state.accounts}
              ownerOptions={ownerOptions}
              selectedOwner={selectedOwner}
              onNavigate={(k) => setTab(k as TabKey)}
              onOpenSync={() => setShowSyncModal(true)}
              onUpdateAccountType={handleUpdateAccountType}
              onUpdateAccountOwner={handleUpdateAccountOwner}
              onAddOwner={handleAddOwner}
              onRenameDefaultOwner={handleRenameDefaultOwner}
              onDeleteOwner={handleDeleteOwner}
              onAddManualAccount={handleAddManualAccount}
              onUpdateManualAccount={handleUpdateManualAccount}
              onDeleteManualAccount={handleDeleteManualAccount}
            />
          )}
          {tab === 'transactions' && (
            <TransactionsView
              state={scopedState}
              onCategorizeTransaction={handleCategorizeTransaction}
              onBulkCategorizeTransactions={handleBulkCategorizeTransactions}
              onApplyRuleToMerchant={handleApplyRuleToMerchant}
              onSplitTransaction={handleSplitTransaction}
            />
          )}
          {tab === 'networth' && (
            <NetWorthView
              state={scopedState}
              selectedOwner={selectedOwner}
              onAddManualSnapshot={handleAddManualSnapshot}
              onUpdateInvestmentYtdBaseline={(startBalance, contributions) =>
                setState((prev) => ({
                  ...prev,
                  investmentYtdStartBalance: startBalance,
                  investmentYtdContributions: contributions,
                }))
              }
              onUpdateProjectionConfig={handleUpdateProjectionConfig}
            />
          )}
          {tab === 'cashflow' && <CashFlowView state={scopedState} />}
          {tab === 'breakdown' && (
            <BreakdownView
              state={scopedState}
              onCategorizeTransaction={handleCategorizeTransaction}
              onCategorizeSplit={handleCategorizeSplit}
              onSplitTransaction={handleSplitTransaction}
            />
          )}
          {tab === 'tax' && (
            <TaxEstimateView state={scopedState} onUpdateTaxConfig={handleUpdateTaxConfig} />
          )}
          {tab === 'categories' && (
            <CategoriesView
              state={scopedState}
              onAddCategory={handleAddCategory}
              onUpdateCategoryBudget={handleUpdateCategoryBudget}
              onDeleteCategory={handleDeleteCategory}
              onAddRule={handleAddRule}
              onUpdateRuleCategory={handleUpdateRuleCategory}
              onDeleteRule={handleDeleteRule}
              onRerunAutoCategorize={handleRerunAutoCategorize}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="mobile-nav" aria-label="Primary navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              className={`mobile-nav-btn ${tab === item.key ? 'active' : ''}`}
              onClick={() => setTab(item.key)}
              aria-label={item.label}
              aria-current={tab === item.key ? 'page' : undefined}
            >
              <Icon size={18} />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* GitHub Data & Sync Modal */}
      {showSyncModal && (
        <SimpleFinModal
          state={state}
          onClose={() => setShowSyncModal(false)}
          onPullFromGitHub={pullLatestFromGitHub}
          onLoadDemo={() => {
            setState(createDemoState());
          }}
          onOpenExport={() => {
            setShowSyncModal(false);
            setShowExportModal(true);
          }}
        />
      )}

      {/* Export & Backup Modal */}
      {showExportModal && (
        <ExportModal
          state={state}
          onClose={() => setShowExportModal(false)}
          onImportState={(restored) => setState(restored)}
        />
      )}
      </div>
    </div>
  );
};

export default App;
