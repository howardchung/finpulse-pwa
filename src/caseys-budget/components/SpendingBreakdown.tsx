import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, TrendingDown, TrendingUp } from 'lucide-react';
import { formatCompactCurrency, type BudgetItem } from '../lib/sheet';
import {
  aggregateSpending,
  formatYearMonthLabel,
  getTransactionMonths,
  type OwnerTransaction,
  type SpendingView,
} from '../lib/ownerApi';

interface SpendingBreakdownProps {
  transactions: OwnerTransaction[];
  budgetItems: BudgetItem[];
  loading?: boolean;
  error?: string | null;
  needsToken?: boolean;
  onConfigureToken?: () => void;
}

const INITIAL_TX_LIMIT = 15;

function formatTxDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

function shortAccountLabel(name: string): string {
  if (/bus.*chk/i.test(name)) return 'Bus Checking';
  if (/total checking/i.test(name)) return 'Personal Checking';
  if (/sapphire/i.test(name)) return 'Chase Sapphire';
  if (/delta|skymiles/i.test(name)) return 'AmEx Delta';
  if (/savings/i.test(name)) return 'Savings';
  return name.replace(/\s*\(\d+\)\s*$/, '');
}

export function SpendingBreakdown({
  transactions,
  budgetItems,
  loading,
  error,
  needsToken,
  onConfigureToken,
}: SpendingBreakdownProps) {
  const months = useMemo(() => getTransactionMonths(transactions), [transactions]);
  const defaultMonth = months[months.length - 1] ?? '';

  const [selectedView, setSelectedView] = useState<SpendingView>(defaultMonth);
  const [expandedCategory, setExpandedCategory] = useState<string | null>(null);
  const [showAllForCat, setShowAllForCat] = useState<Record<string, boolean>>({});

  const activeView: SpendingView =
    selectedView === '6m' || selectedView === '12m' || months.includes(selectedView)
      ? selectedView
      : defaultMonth;

  const isAggregate = activeView === '6m' || activeView === '12m';

  const summary = useMemo(
    () => aggregateSpending(transactions, budgetItems, activeView),
    [transactions, budgetItems, activeView]
  );

  const periodLabel =
    activeView === '6m'
      ? 'Last 6 Months'
      : activeView === '12m'
        ? 'Last Year'
        : activeView
          ? formatYearMonthLabel(activeView, 'long')
          : 'Actual';

  const targetSummaryLabel = !isAggregate
    ? 'Monthly Target'
    : summary.recordedCount > 0 && summary.recordedCount < summary.windowSize
      ? `Target (${summary.recordedCount} of ${summary.windowSize} mos)`
      : activeView === '6m'
        ? '6-Month Target'
        : 'Annual Target';

  const actualSummaryLabel = !isAggregate
    ? `${activeView ? formatYearMonthLabel(activeView, 'short') : 'Actual'} Spend`
    : `${activeView === '6m' ? 'Last 6m' : 'Last Year'} (${summary.recordedCount} mo${summary.recordedCount === 1 ? '' : 's'})`;

  return (
    <section id="spending" className="card section-card">
      <div className="section-header section-header-row">
        <div>
          <h2 className="section-title">Spending by Category</h2>
          <p className="section-subtitle">
            Live bank transactions vs. monthly budget — tap a category to inspect transactions
          </p>
        </div>

        {months.length > 0 && (
          <div className="filter-pills" role="tablist" aria-label="Spending timeframe">
            {months.map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={activeView === m}
                className={activeView === m ? 'pill pill-active' : 'pill'}
                onClick={() => setSelectedView(m)}
              >
                {formatYearMonthLabel(m, 'short')}
              </button>
            ))}
            <button
              type="button"
              role="tab"
              aria-selected={activeView === '6m'}
              className={activeView === '6m' ? 'pill pill-active' : 'pill'}
              onClick={() => setSelectedView('6m')}
            >
              Last 6m
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeView === '12m'}
              className={activeView === '12m' ? 'pill pill-active' : 'pill'}
              onClick={() => setSelectedView('12m')}
            >
              Last Year
            </button>
          </div>
        )}
      </div>

      {needsToken && transactions.length === 0 ? (
        <div className="empty-state">
          <p>Connect a GitHub token to load live bank balances and transactions from howardchung/data.</p>
          {onConfigureToken && (
            <button type="button" className="btn-primary" onClick={onConfigureToken}>
              Connect GitHub Token
            </button>
          )}
        </div>
      ) : error && transactions.length === 0 ? (
        <div className="empty-state">
          <p>Couldn&rsquo;t load live transactions ({error}).</p>
          {onConfigureToken && (
            <button type="button" className="btn-secondary" onClick={onConfigureToken}>
              Update GitHub Token
            </button>
          )}
        </div>
      ) : null}

      {loading && transactions.length === 0 && (
        <div className="skeleton skeleton-card" aria-label="Loading transactions" />
      )}

      {transactions.length > 0 && (
        <>
          <div className="rocket-summary-strip">
            <div className="rocket-summary-cell">
              <span className="rocket-summary-label">{targetSummaryLabel}</span>
              <span className="rocket-summary-val">
                {formatCompactCurrency(summary.totalTarget)}
              </span>
            </div>
            <div className="rocket-summary-cell">
              <span className="rocket-summary-label">{actualSummaryLabel}</span>
              <span className="rocket-summary-val">
                {formatCompactCurrency(summary.totalActual)}
              </span>
            </div>
            <div className="rocket-summary-cell">
              <span className="rocket-summary-label">Variance</span>
              <span
                className={
                  summary.totalDelta > 0
                    ? 'rocket-summary-val text-over'
                    : 'rocket-summary-val text-under'
                }
              >
                {summary.totalDelta > 0 ? '+' : ''}
                {formatCompactCurrency(summary.totalDelta)}
              </span>
            </div>
          </div>

          {summary.totalIncome > 0 && (
            <div className="spending-income-note">
              <span>
                {periodLabel} recorded income:{' '}
                <strong>{formatCompactCurrency(summary.totalIncome)}</strong>
              </span>
              <span className="muted-inline">Transfers excluded</span>
            </div>
          )}

          <div className="rocket-list">
            {summary.categories.map((cat) => {
              const hasTarget = cat.periodTarget !== null && cat.periodTarget > 0;
              const isOver = cat.delta !== null && cat.delta > 0.01;
              const ratio =
                hasTarget && cat.periodTarget
                  ? Math.min(100, Math.round((Math.max(0, cat.actual) / cat.periodTarget) * 100))
                  : cat.actual > 0
                    ? 100
                    : 0;
              const isExpanded = expandedCategory === cat.categoryId;
              const showAll = Boolean(showAllForCat[cat.categoryId]);
              const visibleTxs = showAll
                ? cat.transactions
                : cat.transactions.slice(0, INITIAL_TX_LIMIT);

              return (
                <div key={cat.categoryId} className="rocket-row">
                  <button
                    type="button"
                    className="rocket-row-btn"
                    onClick={() =>
                      setExpandedCategory(isExpanded ? null : cat.categoryId)
                    }
                    aria-expanded={isExpanded}
                  >
                    <div className="rocket-row-top">
                      <div className="rocket-cat-title">
                        <span>{cat.categoryName}</span>
                        <span className="rocket-subcount">{cat.transactions.length}</span>
                      </div>

                      <div className="rocket-row-right">
                        {cat.delta !== null ? (
                          <span className={isOver ? 'delta-pill delta-over' : 'delta-pill delta-under'}>
                            {isOver ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
                            {isOver ? '+' : ''}
                            {formatCompactCurrency(cat.delta)}
                          </span>
                        ) : (
                          <span className="badge badge-neutral">Unbudgeted</span>
                        )}
                        {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                      </div>
                    </div>

                    <div className="rocket-numbers">
                      <span>
                        {hasTarget && cat.periodTarget !== null ? (
                          <>
                            Target: <strong>{formatCompactCurrency(cat.periodTarget)}</strong>
                            <span className="muted-inline">
                              {!isAggregate
                                ? '/mo'
                                : summary.recordedCount < summary.windowSize
                                  ? ` (${summary.recordedCount} mo${summary.recordedCount === 1 ? '' : 's'})`
                                  : activeView === '6m'
                                    ? ' / 6 mos'
                                    : ' / yr'}
                            </span>
                          </>
                        ) : (
                          <span className="muted-inline">No monthly target mapped</span>
                        )}
                      </span>
                      <span>
                        Spent: <strong>{formatCompactCurrency(cat.actual)}</strong>
                        {cat.avgMonthly !== null && (
                          <span className="muted-inline">
                            {' '}
                            ({formatCompactCurrency(cat.avgMonthly)}/mo)
                          </span>
                        )}
                      </span>
                    </div>

                    <div className="rocket-bar-track">
                      <div
                        className={
                          !hasTarget
                            ? 'rocket-bar-fill rocket-bar-unbudgeted'
                            : isOver
                              ? 'rocket-bar-fill rocket-bar-over'
                              : 'rocket-bar-fill rocket-bar-under'
                        }
                        style={{ width: `${cat.actual > 0 ? Math.max(ratio, 3) : 0}%` }}
                      />
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="rocket-subitems">
                      {cat.budgetItems.length > 0 && (
                        <div className="subitems-group">
                          <div className="subitems-heading">
                            Budget items ({cat.budgetItems.length})
                          </div>
                          {cat.budgetItems.map((item) => (
                            <div key={item.id} className="rocket-subitem-row">
                              <div>
                                <span className="rocket-subitem-name">{item.name}</span>
                                <span className="rocket-subitem-meta">
                                  {item.type}
                                  {item.cadence ? ` · ${item.cadence}` : ''}
                                  {item.account ? ` · ${item.account}` : ''}
                                </span>
                              </div>
                              <div className="rocket-subitem-amt">
                                {formatCompactCurrency(item.monthly)}/mo
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="subitems-group">
                        <div className="subitems-heading">
                          Transactions ({cat.transactions.length})
                        </div>
                        {cat.transactions.length === 0 ? (
                          <div className="muted-sm">No transactions in {periodLabel}.</div>
                        ) : (
                          <>
                            {visibleTxs.map((tx) => (
                              <div key={tx.id} className="tx-row">
                                <div className="tx-left">
                                  <div className="tx-merchant-line">
                                    <span className="tx-merchant">
                                      {tx.merchant || tx.payee || tx.description}
                                    </span>
                                    {tx.pending && (
                                      <span className="badge badge-periodic">Pending</span>
                                    )}
                                  </div>
                                  <span className="tx-meta">
                                    {formatTxDate(tx.date)} · {shortAccountLabel(tx.accountName)}
                                  </span>
                                </div>
                                <div
                                  className={
                                    tx.amount > 0 ? 'tx-amt text-under' : 'tx-amt'
                                  }
                                >
                                  {tx.amount > 0 ? '+' : ''}
                                  {formatCompactCurrency(-tx.amount)}
                                </div>
                              </div>
                            ))}

                            {cat.transactions.length > INITIAL_TX_LIMIT && (
                              <button
                                type="button"
                                className="text-btn tx-more-btn"
                                onClick={() =>
                                  setShowAllForCat((prev) => ({
                                    ...prev,
                                    [cat.categoryId]: !prev[cat.categoryId],
                                  }))
                                }
                              >
                                {showAll
                                  ? 'Show fewer'
                                  : `Show all ${cat.transactions.length} transactions`}
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
