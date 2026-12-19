import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckSquare,
  Download,
  Search,
  Sparkles,
  Split,
  X,
} from 'lucide-react';
import type { AppState, Transaction, TransactionSplit } from '../types';
import { filterTransactionsByTimeframe, type TimeframeKey } from '../lib/analytics';
import { isTransferTransaction, matchCategory } from '../lib/categories';
import { formatCurrency, formatSignedCurrency } from '../lib/format';
import { exportTransactionsAsCsv } from '../lib/storage';
import { expandTransactionSplits, isTransactionSplit } from '../lib/splits';
import { SplitTransactionModal } from './SplitTransactionModal';

interface TransactionsViewProps {
  state: AppState;
  onCategorizeTransaction: (txId: string, categoryId: string) => void;
  onClearCategoryOverrides: (txIds: string[]) => void;
  onBulkCategorizeTransactions: (
    txIds: string[],
    categoryId: string,
    saveMerchantRules?: boolean
  ) => void;
  onApplyRuleToMerchant: (merchant: string, categoryId: string) => void;
  onSplitTransaction: (txId: string, splits: TransactionSplit[] | null) => void;
}

type SortKey = 'date_desc' | 'date_asc' | 'amount_desc' | 'amount_asc' | 'amount_abs_desc';

export const TransactionsView: React.FC<TransactionsViewProps> = ({
  state,
  onCategorizeTransaction,
  onClearCategoryOverrides,
  onBulkCategorizeTransactions,
  onApplyRuleToMerchant,
  onSplitTransaction,
}) => {
  const [search, setSearch] = useState('');
  const [accountFilter, setAccountFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [flowFilter, setFlowFilter] = useState<
    'all' | 'expense' | 'income' | 'uncategorized' | 'overridden'
  >('all');
  const [hideTransfers, setHideTransfers] = useState(false);
  // Posted transactions and pending transactions are separate lists
  // (pending is filtered out of the synced files' main list); this toggle
  // switches between viewing them.
  const [listScope, setListScope] = useState<'posted' | 'pending'>('posted');
  const pendingTransactions = useMemo(
    () => state.pendingTransactions || [],
    [state.pendingTransactions]
  );
  const [timeframe, setTimeframe] = useState<TimeframeKey>('12m');
  const [sortBy, setSortBy] = useState<SortKey>('date_desc');
  const [pageSize, setPageSize] = useState(50);

  // Multi-select / bulk edit state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkCategoryId, setBulkCategoryId] = useState<string>(
    state.categories[0]?.id || 'uncategorized'
  );
  const [bulkSaveRules, setBulkSaveRules] = useState(false);
  const [bulkStatusMsg, setBulkStatusMsg] = useState<string | null>(null);
  const lastClickedIdxRef = useRef<number | null>(null);

  const [rulePrompt, setRulePrompt] = useState<{
    merchant: string;
    categoryId: string;
    categoryName: string;
    matchingCount: number;
  } | null>(null);
  const [splittingTxId, setSplittingTxId] = useState<string | null>(null);

  const catMap = useMemo(
    () => new Map(state.categories.map((c) => [c.id, c])),
    [state.categories]
  );

  const splittingTx = useMemo(() => {
    if (!splittingTxId) return null;
    return (
      state.transactions.find((t) => t.id === splittingTxId) ||
      pendingTransactions.find((t) => t.id === splittingTxId) ||
      null
    );
  }, [splittingTxId, state.transactions, pendingTransactions]);

  const filtered = useMemo(() => {
    const sourceTxs = listScope === 'pending' ? pendingTransactions : state.transactions;
    const byTime = filterTransactionsByTimeframe(sourceTxs, timeframe);
    const q = search.trim().toLowerCase();

    const list = byTime.filter((tx) => {
      if (accountFilter !== 'all' && tx.accountId !== accountFilter) return false;
      const split = isTransactionSplit(tx);
      if (categoryFilter !== 'all') {
        const matchesCat = split
          ? tx.splits!.some((s) => s.categoryId === categoryFilter)
          : tx.categoryId === categoryFilter;
        if (!matchesCat) return false;
      }
      if (hideTransfers && isTransferTransaction(tx, catMap)) return false;
      if (flowFilter === 'expense' && tx.amount >= 0) return false;
      if (flowFilter === 'income' && tx.amount <= 0) return false;
      if (flowFilter === 'uncategorized') {
        const isUncat = split
          ? tx.splits!.some((s) => s.categoryId === 'uncategorized')
          : tx.categoryId === 'uncategorized';
        if (!isUncat) return false;
      }
      if (flowFilter === 'overridden') {
        const isOverride =
          !split && Boolean(tx.manualCategory || state.categoryOverrides?.[tx.id]);
        if (!isOverride) return false;
      }
      if (q) {
        const splitText = split
          ? tx.splits!
              .map((s) => `${catMap.get(s.categoryId)?.name || s.categoryId} ${s.memo || ''}`)
              .join(' ')
          : '';
        const hay = `${tx.merchant} ${tx.description} ${tx.payee} ${tx.accountName} ${tx.amount} ${splitText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'date_asc':
          return a.timestamp - b.timestamp;
        case 'amount_desc':
          return b.amount - a.amount;
        case 'amount_asc':
          return a.amount - b.amount;
        case 'amount_abs_desc':
          return Math.abs(b.amount) - Math.abs(a.amount);
        case 'date_desc':
        default:
          return b.timestamp - a.timestamp;
      }
    });
  }, [
    state.transactions,
    pendingTransactions,
    listScope,
    timeframe,
    search,
    accountFilter,
    categoryFilter,
    flowFilter,
    hideTransfers,
    sortBy,
    catMap,
    state.categoryOverrides,
  ]);

  const totals = useMemo(() => {
    let inflow = 0;
    let outflow = 0;
    for (const tx of expandTransactionSplits(filtered)) {
      if (categoryFilter !== 'all' && tx.categoryId !== categoryFilter) continue;
      const cat = catMap.get(tx.categoryId);
      if (cat?.kind === 'transfer') continue;
      if (tx.amount >= 0) inflow += tx.amount;
      else outflow += Math.abs(tx.amount);
    }
    return { inflow, outflow, net: inflow - outflow };
  }, [filtered, catMap, categoryFilter]);

  const visibleTxs = filtered.slice(0, pageSize);

  const allVisibleSelected =
    visibleTxs.length > 0 && visibleTxs.every((tx) => selectedIds.has(tx.id));

  const toggleRow = (idx: number, txId: string, shiftKey: boolean) => {
    setBulkStatusMsg(null);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastClickedIdxRef.current !== null) {
        const start = Math.min(lastClickedIdxRef.current, idx);
        const end = Math.max(lastClickedIdxRef.current, idx);
        const shouldSelect = !prev.has(txId);
        for (let i = start; i <= end; i++) {
          const item = visibleTxs[i];
          if (!item) continue;
          if (shouldSelect) next.add(item.id);
          else next.delete(item.id);
        }
      } else {
        if (next.has(txId)) next.delete(txId);
        else next.add(txId);
      }
      return next;
    });
    lastClickedIdxRef.current = idx;
  };

  const toggleSelectAllVisible = () => {
    setBulkStatusMsg(null);
    if (allVisibleSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const tx of visibleTxs) next.delete(tx.id);
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const tx of visibleTxs) next.add(tx.id);
        return next;
      });
    }
  };

  const selectAllFiltered = () => {
    setBulkStatusMsg(null);
    setSelectedIds(new Set(filtered.map((t) => t.id)));
  };

  const selectedOverrideIds = useMemo(() => {
    if (selectedIds.size === 0) return [];
    const sourceTxs = listScope === 'pending' ? pendingTransactions : state.transactions;
    return sourceTxs
      .filter(
        (tx) =>
          selectedIds.has(tx.id) &&
          !isTransactionSplit(tx) &&
          Boolean(tx.manualCategory || state.categoryOverrides?.[tx.id])
      )
      .map((tx) => tx.id);
  }, [selectedIds, listScope, pendingTransactions, state.transactions, state.categoryOverrides]);

  const handleBulkApply = () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    onBulkCategorizeTransactions(ids, bulkCategoryId, bulkSaveRules);
    const catName = catMap.get(bulkCategoryId)?.name || bulkCategoryId;
    setBulkStatusMsg(
      `Updated ${ids.length} transaction${ids.length === 1 ? '' : 's'} to ${catName}${
        bulkSaveRules ? ' and saved merchant auto-rules' : ''
      }.`
    );
    setSelectedIds(new Set());
    setBulkSaveRules(false);
  };

  const handleBulkClearOverrides = () => {
    if (selectedOverrideIds.length === 0) return;
    onClearCategoryOverrides(selectedOverrideIds);
    setBulkStatusMsg(
      `Deleted ${selectedOverrideIds.length} category override${
        selectedOverrideIds.length === 1 ? '' : 's'
      } and reverted to auto-categorization.`
    );
    setSelectedIds(new Set());
    setBulkSaveRules(false);
  };

  const handleClearOverride = (tx: Transaction) => {
    onClearCategoryOverrides([tx.id]);
    setRulePrompt(null);
  };

  const handleCategoryChange = (tx: Transaction, newCategoryId: string) => {
    onCategorizeTransaction(tx.id, newCategoryId);
    const matchingCount = [...state.transactions, ...pendingTransactions].filter(
      (t) =>
        t.id !== tx.id &&
        t.merchant.toLowerCase() === tx.merchant.toLowerCase() &&
        t.categoryId !== newCategoryId
    ).length;
    if (matchingCount > 0) {
      setRulePrompt({
        merchant: tx.merchant,
        categoryId: newCategoryId,
        categoryName: catMap.get(newCategoryId)?.name || newCategoryId,
        matchingCount,
      });
    } else {
      setRulePrompt(null);
    }
  };

  // Auto-dismiss the optional "Apply to all" toast after 8 seconds
  useEffect(() => {
    if (!rulePrompt) return;
    const timer = window.setTimeout(() => setRulePrompt(null), 8_000);
    return () => window.clearTimeout(timer);
  }, [rulePrompt]);

  return (
    <>
      {rulePrompt && (
        <div className="banner banner-info floating-toast" role="status">
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkles size={15} style={{ flexShrink: 0 }} />
            <span>
              Updated! Also apply <strong>{rulePrompt.categoryName}</strong> to{' '}
              <strong>{rulePrompt.matchingCount}</strong> other{' '}
              {rulePrompt.matchingCount === 1 ? 'transaction' : 'transactions'} from{' '}
              <strong>{rulePrompt.merchant}</strong>?
            </span>
          </span>
          <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
            <button
              className="btn btn-primary btn-sm"
              onClick={() => {
                onApplyRuleToMerchant(rulePrompt.merchant, rulePrompt.categoryId);
                setRulePrompt(null);
              }}
            >
              Apply to All &amp; Save Rule
            </button>
            <button
              className="btn btn-sm"
              onClick={() => setRulePrompt(null)}
              aria-label="Dismiss"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {bulkStatusMsg && (
        <div
          className="banner"
          style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', color: '#065f46' }}
        >
          <span>{bulkStatusMsg}</span>
          <button className="btn btn-ghost btn-sm" onClick={() => setBulkStatusMsg(null)}>
            <X size={14} />
          </button>
        </div>
      )}

      {/* Bulk Edit Action Bar */}
      {selectedIds.size > 0 && (
        <div
          className="banner banner-info"
          style={{
            position: 'sticky',
            top: 66,
            zIndex: 15,
            boxShadow: 'var(--shadow-md)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
              <CheckSquare size={15} />
              {selectedIds.size} selected
            </span>
            {filtered.length > selectedIds.size && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={selectAllFiltered}
              >
                Select all {filtered.length} matching
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setSelectedIds(new Set())}
            >
              Clear
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <select
              className="select"
              value={bulkCategoryId}
              onChange={(e) => setBulkCategoryId(e.target.value)}
              aria-label="Bulk target category"
            >
              {state.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={bulkSaveRules}
                onChange={(e) => setBulkSaveRules(e.target.checked)}
              />
              Save merchant rules
            </label>
            <button type="button" className="btn btn-primary btn-sm" onClick={handleBulkApply}>
              Apply to {selectedIds.size}
            </button>
            {selectedOverrideIds.length > 0 && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={handleBulkClearOverrides}
                title="Remove manual category overrides and revert to rule-based categories"
              >
                Delete {selectedOverrideIds.length} Override
                {selectedOverrideIds.length === 1 ? '' : 's'}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <h3 className="card-title">
                {listScope === 'pending' ? 'Pending Transactions' : 'All Connected Transactions'}
              </h3>
              <div className="segmented-control" role="tablist" aria-label="Transaction list">
                <button
                  type="button"
                  role="tab"
                  aria-selected={listScope === 'posted'}
                  className={listScope === 'posted' ? 'active' : ''}
                  onClick={() => {
                    setListScope('posted');
                    setSelectedIds(new Set());
                  }}
                >
                  Posted
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={listScope === 'pending'}
                  className={listScope === 'pending' ? 'active' : ''}
                  onClick={() => {
                    setListScope('pending');
                    setSelectedIds(new Set());
                  }}
                >
                  Pending
                  {pendingTransactions.length > 0 && (
                    <span className="segmented-count num">{pendingTransactions.length}</span>
                  )}
                </button>
              </div>
            </div>
            <p className="card-subtitle num">
              {listScope === 'pending' ? (
                <>
                  Not yet posted — excluded from spending, income, and net worth totals until
                  they settle · Showing {filtered.length} pending · Inflow{' '}
                  <span className="text-emerald">{formatCurrency(totals.inflow)}</span> · Outflow{' '}
                  <span className="text-rose">{formatCurrency(totals.outflow)}</span>
                </>
              ) : (
                <>
                  Showing {filtered.length} transactions · Inflow{' '}
                  <span className="text-emerald">{formatCurrency(totals.inflow)}</span> · Outflow{' '}
                  <span className="text-rose">{formatCurrency(totals.outflow)}</span>
                  {' · '}
                  <span>Tip: Shift-click checkboxes to select a range</span>
                </>
              )}
            </p>
          </div>
          <button className="btn btn-sm" onClick={() => exportTransactionsAsCsv(state)}>
            <Download size={13} /> Export CSV
          </button>
        </div>

        {/* Filter bar */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            marginBottom: 16,
            alignItems: 'center',
          }}
        >
          <div style={{ position: 'relative', flex: '1 1 220px' }}>
            <Search
              size={14}
              style={{
                position: 'absolute',
                left: 10,
                top: '50%',
                transform: 'translateY(-50%)',
                color: '#94a3b8',
              }}
            />
            <input
              className="input"
              style={{ width: '100%', paddingLeft: 32 }}
              placeholder="Search merchant, description, amount..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <select
            className="select"
            value={accountFilter}
            onChange={(e) => setAccountFilter(e.target.value)}
            aria-label="Filter by account"
          >
            <option value="all">All Accounts</option>
            {state.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>

          <select
            className="select"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filter by category"
          >
            <option value="all">All Categories</option>
            {state.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            className="select"
            value={flowFilter}
            onChange={(e) => setFlowFilter(e.target.value as typeof flowFilter)}
            aria-label="Filter by type"
          >
            <option value="all">All Types</option>
            <option value="expense">Expenses Only</option>
            <option value="income">Income Only</option>
            <option value="uncategorized">Uncategorized</option>
            <option value="overridden">Category Overrides</option>
          </select>

          <select
            className="select"
            value={timeframe}
            onChange={(e) => setTimeframe(e.target.value as TimeframeKey)}
            aria-label="Timeframe"
          >
            <option value="this_month">This Month</option>
            <option value="last_month">Last Month</option>
            <option value="3m">Last 3 Months</option>
            <option value="6m">Last 6 Months</option>
            <option value="ytd">Year to Date</option>
            <option value="12m">Last 12 Months</option>
            <option value="all">All Time</option>
          </select>

          <select
            className="select"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            aria-label="Sort transactions"
          >
            <option value="date_desc">Sort: Date (Newest)</option>
            <option value="date_asc">Sort: Date (Oldest)</option>
            <option value="amount_abs_desc">Sort: Largest Amount</option>
            <option value="amount_asc">Sort: Amount (Low → High)</option>
            <option value="amount_desc">Sort: Amount (High → Low)</option>
          </select>

          <button
            type="button"
            role="switch"
            aria-checked={hideTransfers}
            className={`filter-toggle${hideTransfers ? ' active' : ''}`}
            onClick={() => setHideTransfers((v) => !v)}
            title="Hide transactions categorized as Transfers & Payments"
          >
            <span className="toggle-switch-track" aria-hidden="true">
              <span className="toggle-switch-thumb" />
            </span>
            <span>Hide Transfers &amp; Payments</span>
          </button>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th style={{ width: 34 }}>
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAllVisible}
                    aria-label="Select all visible transactions"
                  />
                </th>
                <th
                  style={{ cursor: 'pointer', userSelect: 'none' }}
                  onClick={() => setSortBy((s) => (s === 'date_desc' ? 'date_asc' : 'date_desc'))}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    Date
                    {sortBy === 'date_desc' ? (
                      <ArrowDown size={12} />
                    ) : sortBy === 'date_asc' ? (
                      <ArrowUp size={12} />
                    ) : (
                      <ArrowUpDown size={12} opacity={0.45} />
                    )}
                  </span>
                </th>
                <th>Merchant / Description</th>
                <th>Category</th>
                <th>Account</th>
                <th
                  className="text-right"
                  style={{ cursor: 'pointer', userSelect: 'none' }}
                  onClick={() =>
                    setSortBy((s) =>
                      s === 'amount_abs_desc'
                        ? 'amount_asc'
                        : s === 'amount_asc'
                        ? 'amount_desc'
                        : 'amount_abs_desc'
                    )
                  }
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, justifyContent: 'flex-end' }}>
                    Amount
                    {sortBy === 'amount_desc' || sortBy === 'amount_abs_desc' ? (
                      <ArrowDown size={12} />
                    ) : sortBy === 'amount_asc' ? (
                      <ArrowUp size={12} />
                    ) : (
                      <ArrowUpDown size={12} opacity={0.45} />
                    )}
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visibleTxs.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: 32, color: 'var(--text-muted)' }}>
                    {listScope === 'pending' && pendingTransactions.length === 0
                      ? 'No pending transactions — everything has posted.'
                      : 'No transactions match your filters.'}
                  </td>
                </tr>
              ) : (
                visibleTxs.map((tx, idx) => {
                  const cat = catMap.get(tx.categoryId);
                  const isSelected = selectedIds.has(tx.id);
                  const split = isTransactionSplit(tx);
                  const isOverride =
                    !split && Boolean(tx.manualCategory || state.categoryOverrides?.[tx.id]);
                  const autoCategoryId = isOverride ? matchCategory(tx, state.rules) : null;
                  const autoCategoryName = autoCategoryId
                    ? catMap.get(autoCategoryId)?.name || autoCategoryId
                    : '';
                  return (
                    <tr
                      key={tx.id}
                      style={isSelected ? { background: 'var(--primary-soft)' } : undefined}
                    >
                      <td>
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => {}}
                          onClick={(e) => toggleRow(idx, tx.id, e.shiftKey)}
                          aria-label={`Select ${tx.merchant}`}
                        />
                      </td>
                      <td className="num text-muted" style={{ whiteSpace: 'nowrap' }}>
                        {tx.date}
                      </td>
                      <td>
                        <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                          {tx.merchant}
                          {tx.pending && <span className="badge badge-amber">Pending</span>}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{tx.description}</div>
                      </td>
                      <td>
                        {split ? (
                          <div className="split-cell">
                            <div className="split-list">
                              {tx.splits!.map((s) => {
                                const sCat = catMap.get(s.categoryId);
                                return (
                                  <div key={s.id} className="split-item">
                                    <span
                                      className="cat-dot"
                                      style={{ background: sCat?.color || '#94a3b8' }}
                                    />
                                    <span className="split-item-name">
                                      {sCat?.name || s.categoryId}
                                      {s.memo ? (
                                        <span className="text-muted"> · {s.memo}</span>
                                      ) : null}
                                    </span>
                                    <span className="num split-item-amount">
                                      {formatCurrency(Math.abs(s.amount))}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm split-edit-btn"
                              onClick={() => setSplittingTxId(tx.id)}
                              title="Edit transaction split"
                              aria-label={`Edit split for ${tx.merchant}`}
                            >
                              <Split size={12} /> Edit Split
                            </button>
                          </div>
                        ) : (
                          <div className="cat-cell-controls">
                            <span
                              className="cat-dot"
                              style={{ background: cat?.color || '#94a3b8' }}
                            />
                            <select
                              className={`cat-select${isOverride ? ' cat-select-override' : ''}`}
                              value={tx.categoryId}
                              onChange={(e) => handleCategoryChange(tx, e.target.value)}
                              aria-label={`Category for ${tx.merchant}`}
                            >
                              {state.categories.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name}
                                </option>
                              ))}
                            </select>
                            {isOverride && (
                              <span
                                className="override-badge"
                                title={`Manual category override (auto: ${autoCategoryName})`}
                              >
                                <span>Override</span>
                                <button
                                  type="button"
                                  className="override-clear-btn"
                                  onClick={() => handleClearOverride(tx)}
                                  title={`Delete category override (revert to ${autoCategoryName})`}
                                  aria-label={`Delete category override for ${tx.merchant}`}
                                >
                                  <X size={11} />
                                </button>
                              </span>
                            )}
                            {tx.amount !== 0 && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm split-trigger-btn"
                                onClick={() => setSplittingTxId(tx.id)}
                                title="Split transaction across categories"
                                aria-label={`Split ${tx.merchant}`}
                              >
                                <Split size={13} />
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                      <td style={{ fontSize: 12, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                        {tx.accountName}
                      </td>
                      <td
                        className={`text-right num ${tx.amount >= 0 ? 'text-emerald' : ''}`}
                        style={{ fontWeight: 600, whiteSpace: 'nowrap' }}
                      >
                        {formatSignedCurrency(tx.amount)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {filtered.length > visibleTxs.length && (
          <div style={{ textAlign: 'center', marginTop: 16 }}>
            <button className="btn" onClick={() => setPageSize((s) => s + 50)}>
              Load More ({filtered.length - visibleTxs.length} remaining)
            </button>
          </div>
        )}
      </div>

      {splittingTx && (
        <SplitTransactionModal
          transaction={splittingTx}
          categories={state.categories}
          onClose={() => setSplittingTxId(null)}
          onSave={(txId, splits) => onSplitTransaction(txId, splits)}
          onRemoveSplit={(txId) => onSplitTransaction(txId, null)}
        />
      )}
    </>
  );
};
