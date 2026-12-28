import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowDown, ArrowUp, ArrowUpDown, Split, X } from 'lucide-react';
import type { AppState, TransactionSplit } from '../types';
import {
  aggregateByCategory,
  aggregateByMerchant,
  computeTotalBudgetForTimeframe,
  filterTransactionsByTimeframe,
  getMonthsForTimeframe,
  type TimeframeKey,
} from '../lib/analytics';
import { getBusinessCategoryIds } from '../lib/categories';
import { formatCurrency, formatSignedCurrency } from '../lib/format';
import { expandTransactionSplits } from '../lib/splits';
import { SplitTransactionModal } from './SplitTransactionModal';

interface BreakdownViewProps {
  state: AppState;
  onCategorizeTransaction: (txId: string, categoryId: string) => void;
  onCategorizeSplit: (txId: string, splitId: string, categoryId: string) => void;
  onSplitTransaction: (txId: string, splits: TransactionSplit[] | null) => void;
}

export const BreakdownView: React.FC<BreakdownViewProps> = ({
  state,
  onCategorizeTransaction,
  onCategorizeSplit,
  onSplitTransaction,
}) => {
  const [groupBy, setGroupBy] = useState<'category' | 'merchant'>('category');
  const [timeframe, setTimeframe] = useState<TimeframeKey>('this_month');
  const [excludeBusiness, setExcludeBusiness] = useState(false);
  const [drilldownSort, setDrilldownSort] = useState<
    'date_desc' | 'date_asc' | 'amount_abs_desc' | 'amount_asc' | 'amount_desc'
  >('date_desc');
  const [selectedDrilldown, setSelectedDrilldown] = useState<{
    title: string;
    txIds: string[];
  } | null>(null);
  const [splittingTxId, setSplittingTxId] = useState<string | null>(null);

  const filteredTxs = useMemo(
    () => filterTransactionsByTimeframe(state.transactions, timeframe),
    [state.transactions, timeframe]
  );

  // Keep the drilldown keyed by (expanded) transaction id and re-derive from
  // current state, so recategorizing a transaction or split updates its row
  // immediately instead of showing the stale snapshot captured when clicked.
  const drilldownTxs = useMemo(() => {
    if (!selectedDrilldown) return [];
    const ids = new Set(selectedDrilldown.txIds);
    return expandTransactionSplits(state.transactions).filter((tx) => ids.has(tx.id));
  }, [selectedDrilldown, state.transactions]);

  const splittingTx = useMemo(
    () => (splittingTxId ? state.transactions.find((t) => t.id === splittingTxId) || null : null),
    [splittingTxId, state.transactions]
  );

  const excludedCategoryIds = useMemo(
    () => (excludeBusiness ? getBusinessCategoryIds(state.categories) : undefined),
    [excludeBusiness, state.categories]
  );

  const aggregationOptions = useMemo(
    () => (excludedCategoryIds ? { excludeCategoryIds: excludedCategoryIds } : undefined),
    [excludedCategoryIds]
  );

  const categoryRows = useMemo(
    () => aggregateByCategory(filteredTxs, state.categories, 'expense', aggregationOptions),
    [filteredTxs, state.categories, aggregationOptions]
  );

  // Pie charts cannot meaningfully render zero/negative slices; net-credit
  // categories remain visible in the ranked table and grand total.
  const pieCategoryRows = useMemo(
    () => categoryRows.filter((r) => r.total > 0).slice(0, 10),
    [categoryRows]
  );

  const merchantRows = useMemo(
    () => aggregateByMerchant(filteredTxs, state.categories, 'expense', aggregationOptions),
    [filteredTxs, state.categories, aggregationOptions]
  );

  const chartMerchantRows = useMemo(() => merchantRows.slice(0, 20), [merchantRows]);
  const hasNegativeMerchant = useMemo(
    () => chartMerchantRows.some((r) => r.total < 0),
    [chartMerchantRows]
  );

  const grandTotal = useMemo(
    () =>
      (groupBy === 'category' ? categoryRows : merchantRows).reduce((s, r) => s + r.total, 0),
    [groupBy, categoryRows, merchantRows]
  );

  const budgetMonths = useMemo(
    () => getMonthsForTimeframe(timeframe, filteredTxs),
    [timeframe, filteredTxs]
  );

  const budgetCategories = useMemo(
    () =>
      excludedCategoryIds
        ? state.categories.filter((c) => !excludedCategoryIds.has(c.id))
        : state.categories,
    [state.categories, excludedCategoryIds]
  );

  const totalBudget = useMemo(
    () => computeTotalBudgetForTimeframe(budgetCategories, budgetMonths),
    [budgetCategories, budgetMonths]
  );

  const totalBudgetPct = totalBudget > 0 ? (grandTotal / totalBudget) * 100 : null;

  const sortedDrilldownTxs = useMemo(() => {
    return [...drilldownTxs].sort((a, b) => {
      switch (drilldownSort) {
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
  }, [drilldownTxs, drilldownSort]);

  return (
    <>
      <div className="card">
        <div className="card-header">
          <div style={{ flex: '1 1 320px', minWidth: 0 }}>
            <h3 className="card-title">
              Spending Aggregation — {groupBy === 'category' ? 'By Category' : 'By Merchant'}
            </h3>
            <p className="card-subtitle num" style={{ fontSize: 14 }}>
              Total:{' '}
              <strong className={grandTotal < 0 ? 'text-emerald' : undefined}>
                {formatCurrency(grandTotal)}
              </strong>
              {totalBudget > 0 && totalBudgetPct !== null ? (
                <>
                  {' '}
                  of <strong>{formatCurrency(totalBudget, true)}</strong> budget
                  {budgetMonths > 1 ? ` (${budgetMonths} mo)` : ''}{' '}
                  <span className={totalBudgetPct > 100 ? 'text-rose' : undefined}>
                    ({Math.round(totalBudgetPct)}%)
                  </span>{' '}
                  · across{' '}
                </>
              ) : (
                ' across '
              )}
              {groupBy === 'category' ? `${categoryRows.length} categories` : `${merchantRows.length} merchants`}
            </p>
            {totalBudget > 0 && totalBudgetPct !== null && (
              <div style={{ marginTop: 8, maxWidth: 460 }}>
                <div className="progress-track">
                  <div
                    className="progress-fill"
                    style={{
                      width: `${Math.max(0, Math.min(100, totalBudgetPct))}%`,
                      background: totalBudgetPct > 100 ? '#ef4444' : 'var(--primary)',
                    }}
                  />
                </div>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <div className="segmented">
              <button
                className={groupBy === 'category' ? 'active' : ''}
                onClick={() => {
                  setGroupBy('category');
                  setSelectedDrilldown(null);
                }}
              >
                By Category
              </button>
              <button
                className={groupBy === 'merchant' ? 'active' : ''}
                onClick={() => {
                  setGroupBy('merchant');
                  setSelectedDrilldown(null);
                }}
              >
                By Merchant
              </button>
            </div>

            <select
              className="select"
              value={timeframe}
              onChange={(e) => {
                setTimeframe(e.target.value as TimeframeKey);
                setSelectedDrilldown(null);
              }}
            >
              <option value="this_month">This Month</option>
              <option value="last_month">Last Month</option>
              <option value="3m">Last 3 Months</option>
              <option value="6m">Last 6 Months</option>
              <option value="ytd">Year to Date</option>
              <option value="12m">Last 12 Months</option>
              <option value="all">All Time</option>
            </select>

            <button
              type="button"
              role="switch"
              aria-checked={excludeBusiness}
              className={`filter-toggle${excludeBusiness ? ' active' : ''}`}
              onClick={() => {
                setExcludeBusiness((v) => !v);
                setSelectedDrilldown(null);
              }}
              title="Exclude Business and Business Goods categories from spending totals"
            >
              <span className="toggle-switch-track" aria-hidden="true">
                <span className="toggle-switch-thumb" />
              </span>
              <span>Exclude Business</span>
            </button>
          </div>
        </div>

        <div className="grid-2" style={{ alignItems: 'start' }}>
          {/* Visual Chart */}
          <div
            style={{
              width: '100%',
              height:
                groupBy === 'merchant'
                  ? Math.max(300, Math.min(20, merchantRows.length) * 26 + 40)
                  : 300,
            }}
          >
            {groupBy === 'category' ? (
              pieCategoryRows.length > 0 ? (
                <ResponsiveContainer>
                  <PieChart>
                    <Pie
                      data={pieCategoryRows}
                      dataKey="total"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={68}
                      outerRadius={112}
                      paddingAngle={2}
                    >
                      {pieCategoryRows.map((entry) => (
                        <Cell key={entry.categoryId} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(val) => formatCurrency(Number(val))} />
                  </PieChart>
                </ResponsiveContainer>
              ) : (
                <div
                  className="text-muted"
                  style={{
                    height: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 13,
                  }}
                >
                  No net-positive spending categories in this timeframe.
                </div>
              )
            ) : (
              <ResponsiveContainer>
                <BarChart
                  data={chartMerchantRows}
                  layout="vertical"
                  margin={{ left: 10, right: 20 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                  <XAxis
                    type="number"
                    tickFormatter={(v) => {
                      const n = Number(v);
                      const sign = n < 0 ? '-' : '';
                      const abs = Math.abs(n);
                      return `${sign}$${abs >= 1000 ? `${(abs / 1000).toFixed(1)}k` : abs}`;
                    }}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                  />
                  <YAxis
                    type="category"
                    dataKey="merchant"
                    width={135}
                    tick={{ fontSize: 11, fill: '#334155' }}
                  />
                  {hasNegativeMerchant && <ReferenceLine x={0} stroke="#94a3b8" />}
                  <Tooltip formatter={(val) => formatCurrency(Number(val))} />
                  <Bar dataKey="total" name="Total" radius={[0, 4, 4, 0]}>
                    {chartMerchantRows.map((entry) => (
                      <Cell
                        key={entry.merchant}
                        fill={entry.total < 0 ? '#10b981' : entry.primaryCategoryColor}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>

          {/* Ranked Table */}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{groupBy === 'category' ? 'Category' : 'Merchant'}</th>
                  <th className="text-right">Txns</th>
                  <th className="text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {groupBy === 'category'
                  ? categoryRows.map((row) => {
                      const scaledBudget =
                        row.monthlyBudget && row.monthlyBudget > 0
                          ? row.monthlyBudget * budgetMonths
                          : null;
                      const budgetPct =
                        scaledBudget !== null ? (row.total / scaledBudget) * 100 : null;
                      return (
                        <tr
                          key={row.categoryId}
                          className="clickable"
                          onClick={() =>
                            setSelectedDrilldown({
                              title: row.name,
                              txIds: row.transactions.map((tx) => tx.id),
                            })
                          }
                        >
                          <td>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                              <span className="cat-dot" style={{ background: row.color }} />
                              {row.name}
                              {row.total < 0 && (
                                <span
                                  className="text-emerald"
                                  style={{ fontSize: 11, fontWeight: 500 }}
                                >
                                  Net credit
                                </span>
                              )}
                            </div>
                            {budgetPct !== null && scaledBudget !== null && (
                              <div style={{ marginTop: 6, width: '100%' }}>
                                <div className="progress-track" style={{ width: '100%' }}>
                                  <div
                                    className="progress-fill"
                                    style={{
                                      width: `${Math.max(0, Math.min(100, budgetPct))}%`,
                                      background: budgetPct > 100 ? '#ef4444' : row.color,
                                    }}
                                  />
                                </div>
                                <span
                                  className="num"
                                  style={{
                                    display: 'inline-block',
                                    marginTop: 4,
                                    fontSize: 13,
                                    color: 'var(--text-muted)',
                                  }}
                                >
                                  {Math.round(budgetPct)}% of {formatCurrency(scaledBudget, true)} budget
                                  {budgetMonths > 1 ? ` (${budgetMonths} mo)` : ''}
                                </span>
                              </div>
                            )}
                          </td>
                          <td className="text-right num text-muted">{row.count}</td>
                          <td
                            className={`text-right num${row.total < 0 ? ' text-emerald' : ''}`}
                            style={{ fontWeight: 700 }}
                          >
                            {formatCurrency(row.total)}
                          </td>
                        </tr>
                      );
                    })
                  : merchantRows.map((row) => (
                      <tr
                        key={row.merchant}
                        className="clickable"
                        onClick={() =>
                          setSelectedDrilldown({
                            title: row.merchant,
                            txIds: row.transactions.map((tx) => tx.id),
                          })
                        }
                      >
                        <td>
                          <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                            {row.merchant}
                            {row.total < 0 && (
                              <span
                                className="text-emerald"
                                style={{ fontSize: 11, fontWeight: 500 }}
                              >
                                Net credit
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 5 }}>
                            <span
                              className="cat-dot"
                              style={{ background: row.primaryCategoryColor, width: 7, height: 7 }}
                            />
                            {row.primaryCategoryName}
                          </div>
                        </td>
                        <td className="text-right num text-muted">{row.count}</td>
                        <td
                          className={`text-right num${row.total < 0 ? ' text-emerald' : ''}`}
                          style={{ fontWeight: 700 }}
                        >
                          {formatCurrency(row.total)}
                        </td>
                      </tr>
                    ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Drilldown panel */}
      {selectedDrilldown && (
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Transactions for {selectedDrilldown.title}</h3>
              <p className="card-subtitle">
                {drilldownTxs.length} matching transactions — click any category to recategorize
              </p>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <select
                className="select"
                value={drilldownSort}
                onChange={(e) => setDrilldownSort(e.target.value as typeof drilldownSort)}
                aria-label="Sort category transactions"
              >
                <option value="date_desc">Sort: Date (Newest)</option>
                <option value="date_asc">Sort: Date (Oldest)</option>
                <option value="amount_abs_desc">Sort: Largest Amount</option>
                <option value="amount_asc">Sort: Amount (Low → High)</option>
                <option value="amount_desc">Sort: Amount (High → Low)</option>
              </select>
              <button
                className="btn btn-sm btn-ghost"
                onClick={() => setSelectedDrilldown(null)}
              >
                <X size={15} /> Close
              </button>
            </div>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th
                    style={{ cursor: 'pointer', userSelect: 'none' }}
                    onClick={() =>
                      setDrilldownSort((s) => (s === 'date_desc' ? 'date_asc' : 'date_desc'))
                    }
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      Date
                      {drilldownSort === 'date_desc' ? (
                        <ArrowDown size={12} />
                      ) : drilldownSort === 'date_asc' ? (
                        <ArrowUp size={12} />
                      ) : (
                        <ArrowUpDown size={12} opacity={0.45} />
                      )}
                    </span>
                  </th>
                  <th>Merchant</th>
                  <th>Account</th>
                  <th>Category</th>
                  <th
                    className="text-right"
                    style={{ cursor: 'pointer', userSelect: 'none' }}
                    onClick={() =>
                      setDrilldownSort((s) =>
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
                      {drilldownSort === 'amount_desc' || drilldownSort === 'amount_abs_desc' ? (
                        <ArrowDown size={12} />
                      ) : drilldownSort === 'amount_asc' ? (
                        <ArrowUp size={12} />
                      ) : (
                        <ArrowUpDown size={12} opacity={0.45} />
                      )}
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedDrilldownTxs.map((tx) => (
                  <tr key={tx.id}>
                    <td className="num text-muted">{tx.date}</td>
                    <td>
                      <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                        {tx.merchant}
                        {tx.parentTransactionId && (
                          <button
                            type="button"
                            className="badge"
                            style={{ cursor: 'pointer', border: '1px solid var(--border)' }}
                            onClick={() => setSplittingTxId(tx.parentTransactionId!)}
                            title="Edit transaction split"
                          >
                            <Split size={10} /> Split
                          </button>
                        )}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{tx.description}</div>
                    </td>
                    <td className="text-muted" style={{ fontSize: 12 }}>
                      {tx.accountName}
                    </td>
                    <td>
                      <select
                        className="cat-select"
                        value={tx.categoryId}
                        onChange={(e) => {
                          if (tx.parentTransactionId && tx.splitId) {
                            onCategorizeSplit(tx.parentTransactionId, tx.splitId, e.target.value);
                          } else {
                            onCategorizeTransaction(tx.id, e.target.value);
                          }
                        }}
                      >
                        {state.categories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td
                      className={`text-right num ${tx.amount >= 0 ? 'text-emerald' : ''}`}
                      style={{ fontWeight: 600 }}
                    >
                      {formatSignedCurrency(tx.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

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
